import type { CoverRoadLaneUV } from '../data/storeAnalysis'

type Point = [number, number]
type Sample = (u: number, v: number) => number

// Work in cover pixels, independent of the phone width and device pixel ratio.
export const guideWidth = 720
const step = 4
const maxShift = 54
const states = maxShift * 2 + 1

function resample(points: Point[], height: number) {
  const samples: Point[] = []
  let remaining = 0
  for (let i = 1; i < points.length; i++) {
    const [u, v] = points[i - 1]
    const dx = (points[i][0] - u) * guideWidth
    const dy = (points[i][1] - v) * height
    const length = Math.hypot(dx, dy)
    if (!length) continue
    for (; remaining < length; remaining += step) {
      samples.push([u * guideWidth + dx * remaining / length, v * height + dy * remaining / length])
    }
    remaining -= length
  }
  return samples
}

// Match the entire sequence of road cross-sections. Independent nearest-pixel
// snaps can jump to another street or follow the edge of a tower at a bend.
function matchRoad(points: Point[], height: number, road: Sample) {
  const samples = resample(points, height)
  const normals: Point[] = []
  const from = new Uint8Array(samples.length * states)
  const previous = new Float32Array(states)
  const next = new Float32Array(states)
  let best = maxShift
  for (let i = 0; i < samples.length; i++) {
    const [x, y] = samples[i]
    const a = samples[Math.max(0, i - 3)]
    const b = samples[Math.min(samples.length - 1, i + 3)]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    const nx = (a[1] - b[1]) / length
    const ny = (b[0] - a[0]) / length
    normals.push([nx, ny])
    const cross = (s: number) => road((x + nx * s) / guideWidth, (y + ny * s) / height)
    const lastBest = best
    best = 0
    for (let j = 0; j < states; j++) {
      const shift = j - maxShift
      // Require pavement on both sides. Prefer a broad continuous strip,
      // with a distance penalty to stay on the original road at junctions.
      const core = cross(shift) + cross(shift - 3) + cross(shift + 3)
      const support = core >= 2
        ? core + 0.5 * (cross(shift - 5) + cross(shift + 5))
        : -2
      let score = previous[lastBest] - 16
      let parent = lastBest
      for (let k = Math.max(0, j - 2); k <= Math.min(states - 1, j + 2); k++) {
        const value = previous[k] - Math.abs(k - j) * 1.5
        if (value > score) {
          score = value
          parent = k
        }
      }
      next[j] = score + support - Math.abs(shift) * 0.023
      from[i * states + j] = parent
      if (next[j] > next[best]) best = j
    }
    previous.set(next)
  }
  for (let i = samples.length - 1; i >= 0; i--) {
    const shift = best - maxShift
    samples[i][0] += normals[i][0] * shift
    samples[i][1] += normals[i][1] * shift
    best = from[i * states + best]
  }
  return samples
}

export function fitRoadLanes(
  lanes: CoverRoadLaneUV[],
  aspect: number,
  road: Sample,
  blocked: (u: number, v: number) => boolean,
): CoverRoadLaneUV[] {
  const height = Math.round(guideWidth / aspect)
  const result: CoverRoadLaneUV[] = []
  const occupied = new Uint8Array(guideWidth * height)
  for (const lane of lanes) {
    const points = matchRoad(lane.points, height, road)
    let run: Point[] = []
    let borders = 0
    const finish = () => {
      // A broad, uniform grey area without road edges is often a plaza or roof.
      if (run.length >= 17 && borders >= run.length * 0.18) {
        const fraction = run.length / points.length
        result.push({
          ...lane,
          points: run.map(([x, y]) => [x / guideWidth, y / height]),
          carCount: Math.max(1, Math.round(lane.carCount * fraction)),
          speed: lane.speed / fraction,
          laneOffset: 0,
        })
        // Driving often returns the same blocks for two different queries.
        for (const [x, y] of run) {
          for (let row = Math.max(0, Math.round(y) - 6); row <= Math.min(height - 1, Math.round(y) + 6); row++) {
            occupied.fill(1, row * guideWidth + Math.max(0, Math.round(x) - 6),
              row * guideWidth + Math.min(guideWidth, Math.round(x) + 7))
          }
        }
      }
      run = []
      borders = 0
    }
    for (let i = 1; i < points.length - 1; i++) {
      const [px, py] = points[i - 1]
      const [cx, cy] = points[i]
      const [qx, qy] = points[i + 1]
      const x = (px + 2 * cx + qx) / 4
      const y = (py + 2 * cy + qy) / 4
      const dx = qx - px
      const dy = qy - py
      const span = Math.hypot(dx, dy)
      const cross = (s: number) => road((x - dy * s / span) / guideWidth, (y + dx * s / span) / height)
      const prev = run[run.length - 1]
      const foldsBack = (cx - px) * (qx - cx) + (cy - py) * (qy - cy) <= 0
      if (foldsBack || span < step || span > step * 3 || occupied[Math.floor(y) * guideWidth + Math.floor(x)] ||
          cross(0) + cross(-2) + cross(2) < 2 || blocked(x / guideWidth, y / height)) {
        finish()
        continue
      }
      // Never join disconnected matches with a shortcut, even across a thin barrier.
      if (prev) {
        const distance = Math.hypot(x - prev[0], y - prev[1])
        if (distance > step * 1.6) finish()
        for (let d = 1; run.length && d < distance; d++) {
          const u = (prev[0] + (x - prev[0]) * d / distance) / guideWidth
          const v = (prev[1] + (y - prev[1]) * d / distance) / height
          if (blocked(u, v)) finish()
        }
      }
      if ((!cross(-15) || !cross(-22)) && (!cross(15) || !cross(22))) borders++
      run.push([x, y])
    }
    finish()
  }
  return result
}
