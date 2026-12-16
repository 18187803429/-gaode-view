export type LngLat = [number, number]

const EARTH_RADIUS_M = 6378137
const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz'

/**
 * Haversine straight-line distance in meters between two GCJ-02 points.
 */
export function calcDistanceMeters(a: LngLat, b: LngLat): number {
  const [lng1, lat1] = a
  const [lng2, lat2] = b
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const rLat1 = (lat1 * Math.PI) / 180
  const rLat2 = (lat2 * Math.PI) / 180
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rLat1) * Math.cos(rLat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return Math.round(2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h))))
}

/**
 * Offset a GCJ-02 coordinate by east/north meters.
 */
export function offsetLngLat(origin: LngLat, eastMeters: number, northMeters: number): LngLat {
  const [lng, lat] = origin
  const dLat = (northMeters / EARTH_RADIUS_M) * (180 / Math.PI)
  const dLng =
    (eastMeters / (EARTH_RADIUS_M * Math.cos((lat * Math.PI) / 180))) * (180 / Math.PI)
  return [Number((lng + dLng).toFixed(6)), Number((lat + dLat).toFixed(6))]
}

/**
 * Convert point relative to origin into local East/North meter offsets.
 */
export function toLocalMeters(origin: LngLat, target: LngLat): { east: number; north: number } {
  const [lng0, lat0] = origin
  const [lng1, lat1] = target
  const north = ((lat1 - lat0) * Math.PI * EARTH_RADIUS_M) / 180
  const east =
    ((lng1 - lng0) * Math.PI * EARTH_RADIUS_M * Math.cos((lat0 * Math.PI) / 180)) / 180
  return { east, north }
}

/**
 * Encodes a GCJ-02 [lng, lat] coordinate into a Geohash string.
 * Precision 7 represents a ~153m x 153m urban grid — ideal for sharing AI-generated
 * real-scene cover images across nearby store lookups in the same block!
 */
export function encodeGeohash([lng, lat]: LngLat, precision = 7): string {
  let latMin = -90
  let latMax = 90
  let lngMin = -180
  let lngMax = 180
  let isEven = true
  let bit = 0
  let ch = 0
  let hash = ''

  while (hash.length < precision) {
    if (isEven) {
      const mid = (lngMin + lngMax) / 2
      if (lng >= mid) {
        ch |= 1 << (4 - bit)
        lngMin = mid
      } else {
        lngMax = mid
      }
    } else {
      const mid = (latMin + latMax) / 2
      if (lat >= mid) {
        ch |= 1 << (4 - bit)
        latMin = mid
      } else {
        latMax = mid
      }
    }
    isEven = !isEven
    if (bit < 4) {
      bit++
    } else {
      hash += BASE32[ch]
      bit = 0
      ch = 0
    }
  }
  return hash
}
