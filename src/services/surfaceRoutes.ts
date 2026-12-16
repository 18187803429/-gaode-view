import type { LngLat } from '../utils/geo'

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
export function surfacePaths(steps: DrivingStep[]): LngLat[][] {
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
    for (const point of step.path) {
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
      if (!prev || prev[0] !== lng || prev[1] !== lat) path.push([lng, lat])
    }
  }
  finish()
  return paths
}
