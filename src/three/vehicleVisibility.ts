// A building silhouette is authoritative. Asphalt classification is noisy
// at lane markings, crosswalks, shadows and antialiased road edges.
export type TrafficSample = 'blocked' | 'uncertain' | 'road'

export interface VehicleVisibility {
  visible: boolean
  transitionSeconds: number
}

export function updateVehicleVisibility(
  state: VehicleVisibility,
  roadSamples: number,
  dt: number,
): boolean {
  // Negative means at least one of the nine probes hit a hard obstruction.
  if (roadSamples < 0) {
    state.visible = false
    state.transitionSeconds = 0
    return false
  }

  // Require a clear majority to enter, but keep driving while the surface
  // is ambiguous. Only change state on sustained evidence in either direction.
  const changing = state.visible ? roadSamples < 4 : roadSamples >= 6
  state.transitionSeconds = changing ? state.transitionSeconds + dt : 0
  if (state.transitionSeconds >= (state.visible ? 0.12 : 0.1)) {
    state.visible = !state.visible
    state.transitionSeconds = 0
  }
  return state.visible
}
