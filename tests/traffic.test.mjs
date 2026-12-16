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
