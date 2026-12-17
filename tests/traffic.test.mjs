import assert from 'node:assert/strict'
import test from 'node:test'
import { runnerImport } from 'vite'

const { module: { surfacePaths } } = await runnerImport('./src/services/surfaceRoutes.ts', { configFile: false })
const { module: { isAsphalt } } = await runnerImport('./src/utils/roadDetector.ts', { configFile: false })
const point = lng => ({ lng, lat: 30 })

test('garage and tunnel steps split the road instead of bridging the hidden span', () => {
  const paths = surfacePaths([
    { road: '东街', path: [point(1), point(2)] },
    { instruction: '驶入地下停车库', path: [point(2), point(3)] },
    { road: '西街', path: [point(3), point(4)] },
    { road: '下穿隧道', path: [point(4), point(5)] },
    { road: '南路', path: [point(5), point(6)] },
  ])
  assert.deepEqual(paths, [
    [[1, 30], [2, 30]],
    [[3, 30], [4, 30]],
    [[5, 30], [6, 30]],
  ])
  assert.deepEqual(surfacePaths([{ road: '地下车库', path: [point(1), point(2)] }]), [])
})

test('continuous outdoor steps keep bends, de-duplicate joins and split invalid geometry', () => {
  const bend = { getLng: () => 2, getLat: () => 31 }
  assert.deepEqual(surfacePaths([
    { path: [point(1), bend] },
    { path: [bend, point(3), point(NaN), point(5), point(6)] },
  ]), [[[1, 30], [2, 31], [3, 30]], [[5, 30], [6, 30]]])
})

test('accept visible asphalt, reject blue glass, roof, neon and foliage', () => {
  assert.ok(isAsphalt(76, 121, 153))
  assert.ok(isAsphalt(85, 89, 98))
  for (const rgb of [[30, 121, 165], [180, 198, 212], [0, 191, 255], [255, 64, 87], [97, 178, 118]]) {
    assert.equal(isAsphalt(...rgb), false)
  }
})

const { module: { updateVehicleVisibility } } =
  await runnerImport('./src/three/vehicleVisibility.ts', { configFile: false })

test('short marking gaps and uncertain edge pixels do not toggle the car', () => {
  for (const fps of [30, 60, 120]) {
    const car = { visible: true, transitionSeconds: 0 }
    for (let frame = 0; frame < fps; frame++) {
      const samples = frame % 5 < 2 ? 0 : 5
      assert.equal(updateVehicleVisibility(car, samples, 1 / fps), true)
    }
    for (let frame = 0; frame < fps / 5; frame++) updateVehicleVisibility(car, 0, 1 / fps)
    assert.equal(car.visible, false)
    for (let frame = 0; frame < fps; frame++) {
      assert.equal(updateVehicleVisibility(car, frame % 2 ? 9 : 4, 1 / fps), false)
    }
    for (let frame = 0; frame < fps / 5; frame++) updateVehicleVisibility(car, 8, 1 / fps)
    assert.equal(car.visible, true)
  }
})

test('a building overrides the road grace period and resets recovery immediately', () => {
  const car = { visible: true, transitionSeconds: 0 }
  assert.equal(updateVehicleVisibility(car, 2, 0.05), true)
  assert.equal(updateVehicleVisibility(car, -1, 0), false)
  assert.equal(updateVehicleVisibility(car, 9, 0.05), false)
  assert.equal(updateVehicleVisibility(car, -1, 0.01), false)
  assert.equal(updateVehicleVisibility(car, 9, 0.05), false)
  assert.equal(updateVehicleVisibility(car, 9, 0.05), true)
})

const { module: { fitRoadLanes, guideWidth } } =
  await runnerImport('./src/utils/fitRoadLanes.ts', { configFile: false })

const lane = {
  id: 'surface-test', name: 'test', points: [[0.04, 0.5], [0.96, 0.5]],
  carCount: 16, speed: 0.06, laneOffset: 0.0055, congestion: 'smooth',
}
const fit = (road, tracks = [lane], blocked = (u, v) => !road(u, v)) =>
  fitRoadLanes(tracks, 4 / 3, (u, v) => Number(road(u, v)), blocked)

test('follow local road displacement in either direction without jumping to a parallel street', () => {
  for (const sign of [-1, 1]) {
    const center = u => 0.5 + sign * (0.03 + 0.027 * Math.sin(5 * u))
    const road = (u, v) => Math.abs(v - center(u)) < 0.012 || Math.abs(v - (0.5 + sign * 0.085)) < 0.01
    const runs = fit(road)
    assert.equal(runs.length, 1)
    assert.equal(runs[0].laneOffset, 0)
    assert.ok(runs[0].points.length > 100)
    assert.ok(runs[0].points.every(([u, v]) => Math.abs(v - center(u)) < 0.01))
  }
})

test('split a road behind a building even when the facade has asphalt colors', () => {
  const road = (_, v) => Math.abs(v - 0.5) < 0.016
  const blocked = u => u > 0.39 && u < 0.58
  const runs = fit(road, [lane], blocked)
  assert.equal(runs.length, 2)
  assert.ok(runs[0].points.every(([u]) => u <= 0.39))
  assert.ok(runs[1].points.every(([u]) => u >= 0.58))
  assert.ok(runs.reduce((n, run) => n + run.carCount, 0) <= lane.carCount)
})

test('discard repeated traffic, isolated gaps, distant streets and unbounded paved areas', () => {
  const road = (_, v) => Math.abs(v - 0.5) < 0.012
  const reverse = { ...lane, points: [...lane.points].reverse() }
  assert.equal(fit(road, [lane, reverse]).length, 1)
  assert.deepEqual(fit((u, v) => road(u, v) && Math.abs(u - 0.5) * guideWidth < 22), [])
  assert.deepEqual(fit((_, v) => Math.abs(v - 0.72) < 0.012), [])
  assert.deepEqual(fit(() => true), [])
  assert.deepEqual(fit(() => false), [])
})

test('independent Driving searches cannot duplicate a shared block or bridge a missing step', () => {
  const edges = new Set()
  const step = (...points) => ({ path: points.map(point) })
  assert.deepEqual(surfacePaths([step(1, 2), step(3, 4)], edges), [
    [[1, 30], [2, 30]], [[3, 30], [4, 30]],
  ])
  assert.deepEqual(surfacePaths([step(5, 2, 1, 6)], edges), [
    [[5, 30], [2, 30]], [[1, 30], [6, 30]],
  ])
  assert.deepEqual(surfacePaths([step(1, 2)], edges), [])
})
