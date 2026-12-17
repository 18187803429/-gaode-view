import { calcDistanceMeters, type LngLat } from '../utils/geo'

interface DrivingStep {
  road?: string
  instruction?: string
  action?: string
  assistant_action?: string
  path?: Array<{ lng: number; lat: number } | { getLng(): number; getLat(): number }>
}

const coveredRoad = /地下|地库|车库|停车楼|隧道|下穿|地道|涵洞|室内|garage|underground|tunnel/i

// Keep separate polylines on either side of a garage or tunnel. Flattening
// first would turn the entrance and exit into a straight, visible shortcut.
export function surfacePaths(steps: DrivingStep[], usedEdges = new Set<string>()): LngLat[][] {
  const paths: LngLat[][] = []
  let path: LngLat[] = []
  const finish = () => {
    if (path.length >= 2) paths.push(path)
    path = []
  }
  for (const step of steps) {
    const description = [step.road, step.instruction, step.action, step.assistant_action].join(' ')
    if (coveredRoad.test(description) || !step.path?.length) {
      finish()
      continue
    }
    for (const [index, point] of step.path.entries()) {
      if (!point || typeof point !== 'object') {
        finish()
        continue
      }
      const lng = 'getLng' in point ? point.getLng() : point.lng
      const lat = 'getLat' in point ? point.getLat() : point.lat
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        finish()
        continue
      }
      const prev = path[path.length - 1]
      const next: LngLat = [lng, lat]
      if (prev) {
        if (prev[0] === lng && prev[1] === lat) continue
        // Driving can omit the connecting geometry between instructions.
        // Never draw a straight line across that gap.
        if (index === 0 && calcDistanceMeters(prev, next) > 8) {
          finish()
        } else {
          // Parallel carriageways have different coordinates. Identical edges
          // in separate queries would put two streams on top of one another.
          const key = [prev.join(','), next.join(',')].sort().join('/')
          if (usedEdges.has(key)) finish()
          else usedEdges.add(key)
        }
      }
      path.push(next)
    }
  }
  finish()
  return paths
}
