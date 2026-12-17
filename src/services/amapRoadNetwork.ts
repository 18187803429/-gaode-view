import AMapLoader from '@amap/amap-jsapi-loader'
import {
  COVER_ROAD_LANES,
  type CoverRoadLaneUV,
  type RoadFlowTrack,
  type TargetStore,
} from '../data/storeAnalysis'
import { surfacePaths } from './surfaceRoutes'
import { offsetLngLat, type LngLat } from '../utils/geo'

// Calibrated only for the original offline images, never for live AMap routes.
export const CACHED_COVER_ROAD_LANES: Record<string, CoverRoadLaneUV[]> = {
  // 成都 · 太古里 (wm6n2km_base.png — verified 0.0% tree overlap on actual 1448x1086 asphalt lanes)
  wm6n2km: [
    {
      id: 'cd-west-6lane',
      name: '红星路主干道（左侧6车道）',
      congestion: 'slow',
      points: [
        [0.0124, 0.7835],
        [0.5486, 0.0127],
      ],
      carCount: 14,
      speed: 0.066,
      laneOffset: 0.0042,
    },
    {
      id: 'cd-south-4lane',
      name: '东大街横干道（下侧4车道）',
      congestion: 'smooth',
      points: [
        [0.0, 0.525],
        [0.9944, 0.9439],
      ],
      carCount: 14,
      speed: 0.062,
      laneOffset: 0.0038,
    },
    {
      id: 'cd-north-4lane',
      name: '大慈寺路横干道（上侧4车道）',
      congestion: 'smooth',
      points: [
        [0.0, 0.0474],
        [0.9988, 0.2899],
      ],
      carCount: 10,
      speed: 0.072,
      laneOffset: 0.0036,
    },
    {
      id: 'cd-east-ave',
      name: '纱帽街（右侧干道）',
      congestion: 'smooth',
      points: [
        [0.8157, 0.0107],
        [0.409, 0.9909],
      ],
      carCount: 10,
      speed: 0.068,
      laneOffset: 0.0036,
    },
  ],
  // 上海 · 静安寺 (wtw3es1_base.png — verified on actual 1448x1086 asphalt lanes)
  wtw3es1: [
    {
      id: 'sh-east-8lane',
      name: '常德路主干道（右侧8车道）',
      congestion: 'smooth',
      points: [
        [0.7243, 0.0044],
        [1.0, 0.6808],
      ],
      carCount: 14,
      speed: 0.068,
      laneOffset: 0.0042,
    },
    {
      id: 'sh-south-ave',
      name: '南京西路横干道（下侧干道）',
      congestion: 'slow',
      points: [
        [0.2249, 0.9828],
        [0.9585, 0.537],
      ],
      carCount: 12,
      speed: 0.06,
      laneOffset: 0.0038,
    },
    {
      id: 'sh-west-ave',
      name: '华山路支干道（中下纵道）',
      congestion: 'smooth',
      points: [
        [0.2973, 0.5289],
        [0.5218, 0.9968],
      ],
      carCount: 10,
      speed: 0.068,
      laneOffset: 0.0036,
    },
  ],
  // 北京 · 三里屯 (wx4g1yp_base.png — verified 0.3% tree overlap on actual 1448x1086 asphalt lanes)
  wx4g1yp: [
    {
      id: 'bj-west-8lane',
      name: '新东路主干道（左侧8车道）',
      congestion: 'slow',
      points: [
        [0.151, 0.0001],
        [0.1205, 1.0],
      ],
      carCount: 16,
      speed: 0.066,
      laneOffset: 0.0045,
    },
    {
      id: 'bj-east-ave',
      name: '三里屯路（右侧纵道）',
      congestion: 'smooth',
      points: [
        [0.7749, 0.0],
        [0.8775, 0.9997],
      ],
      carCount: 12,
      speed: 0.07,
      laneOffset: 0.0036,
    },
    {
      id: 'bj-mideast-st',
      name: '南街联络道（中右纵道）',
      congestion: 'smooth',
      points: [
        [0.6923, 0.6477],
        [0.7344, 0.9983],
      ],
      carCount: 6,
      speed: 0.064,
      laneOffset: 0.0032,
    },
  ],
  // 成都 · 蜀味园区 (wm3zd8q_base.png)
  wm3zd8q: [
    {
      id: 'sw-main-6lane',
      name: '园区主干道（6车道）',
      congestion: 'smooth',
      points: [
        [0.0, 0.4043],
        [1.0, 0.8097],
      ],
      carCount: 16,
      speed: 0.07,
      laneOffset: 0.0045,
    },
    {
      id: 'sw-east-cross',
      name: '园区东纵道',
      congestion: 'smooth',
      points: [
        [0.8374, 0.0208],
        [0.6362, 0.6621],
      ],
      carCount: 10,
      speed: 0.068,
      laneOffset: 0.0038,
    },
  ],
  // 北京 · 长安街天安门 (wx4g09n_base.png)
  wx4g09n: [
    {
      id: 'tam-changan-10lane',
      name: '长安街主干道（10车道）',
      congestion: 'smooth',
      points: [
        [0.0026, 0.8823],
        [1.0, 0.7491],
      ],
      carCount: 18,
      speed: 0.068,
      laneOffset: 0.005,
    },
    {
      id: 'tam-west-ave',
      name: '西侧南北联络道',
      congestion: 'smooth',
      points: [
        [0.185, 0.3604],
        [0.1335, 0.8411],
      ],
      carCount: 8,
      speed: 0.064,
      laneOffset: 0.0036,
    },
  ],
  // 广州 · 广州南站 (ws0dc8b_base.png)
  ws0dc8b: [
    {
      id: 'gz-sw-6lane',
      name: '南站西外环干道（6车道）',
      congestion: 'slow',
      points: [
        [0.012, 0.368],
        [0.228, 0.628],
        [0.576, 0.985],
      ],
      carCount: 14,
      speed: 0.064,
      laneOffset: 0.0042,
    },
    {
      id: 'gz-se-6lane',
      name: '南站南横干道（6车道）',
      congestion: 'smooth',
      points: [
        [0.679, 1.0],
        [1.0, 0.6004],
      ],
      carCount: 12,
      speed: 0.068,
      laneOffset: 0.0042,
    },
    {
      id: 'gz-ne-6lane',
      name: '南站北外环干道（6车道）',
      congestion: 'smooth',
      points: [
        [0.3502, 0.0088],
        [1.0, 0.355],
      ],
      carCount: 12,
      speed: 0.07,
      laneOffset: 0.004,
    },
  ],
}

export function hasCalibratedCoverRoadLanes(geohash: string): boolean {
  return Boolean(CACHED_COVER_ROAD_LANES[geohash]?.length)
}

export function getFallbackLanesForGeohash(geohash: string): CoverRoadLaneUV[] {
  return CACHED_COVER_ROAD_LANES[geohash] ?? COVER_ROAD_LANES
}

// In-memory cache of real AMap Driving API road polylines keyed by geohash
const realRoadCache = new Map<string, RoadFlowTrack[]>()

/* eslint-disable @typescript-eslint/no-explicit-any */
let drivingPluginCtor: any = null

async function queryOneDrivingRoute(
  driving: any, start: LngLat, end: LngLat, usedEdges: Set<string>,
): Promise<LngLat[][] | null> {
  return new Promise((resolve) => {
    let expired = false
    const timer = window.setTimeout(() => {
      expired = true
      resolve(null)
    }, 4000)
    try {
      driving.search(start, end, (status: string, result: any) => {
        if (expired) return
        window.clearTimeout(timer)
        if (status !== 'complete' || !result?.routes?.length) {
          resolve(null)
          return
        }
        resolve(surfacePaths(result.routes[0].steps ?? [], usedEdges))
      })
    } catch {
      window.clearTimeout(timer)
      resolve(null)
    }
  })
}

/**
 * Fetches REAL road network polylines around `store.lngLat` directly from AMap JS API 2.0 (`AMap.Driving`).
 * Used by BOTH the Fullscreen AMap 3D Map AND Stage-1 / newly generated Local Card projections!
 */
export async function fetchRealAmapRoadPolylines(store: TargetStore): Promise<RoadFlowTrack[]> {
  if (realRoadCache.has(store.geohash)) {
    return realRoadCache.get(store.geohash)!
  }

  const apiKey = (import.meta.env.VITE_AMAP_JS_KEY || '').trim()
  if (!apiKey) {
    return []
  }

  try {
    if (!drivingPluginCtor) {
      window._AMapSecurityConfig = {
        serviceHost: `${window.location.origin}/_AMapService`,
      }
      const AMap = await AMapLoader.load({
        key: apiKey,
        version: '2.0',
        plugins: ['AMap.Driving'],
      })
      drivingPluginCtor = AMap.Driving
    }

    const origin = store.lngLat
    // 4 real cross-corridors spanning ~800m across the target district
    const corridors: Array<{ id: string; name: string; start: LngLat; end: LngLat; cars: number; speed: number }> = [
      {
        id: 'amap-real-ew-north',
        name: '高德真实路网 · 北干道',
        start: offsetLngLat(origin, -440, 140),
        end: offsetLngLat(origin, 440, 160),
        cars: 16,
        speed: 0.88,
      },
      {
        id: 'amap-real-ew-south',
        name: '高德真实路网 · 南干道',
        start: offsetLngLat(origin, -440, -150),
        end: offsetLngLat(origin, 440, -130),
        cars: 16,
        speed: 0.74,
      },
      {
        id: 'amap-real-ns-west',
        name: '高德真实路网 · 西干道',
        start: offsetLngLat(origin, -150, 420),
        end: offsetLngLat(origin, -130, -420),
        cars: 14,
        speed: 0.82,
      },
      {
        id: 'amap-real-ns-east',
        name: '高德真实路网 · 东干道',
        start: offsetLngLat(origin, 160, 420),
        end: offsetLngLat(origin, 140, -420),
        cars: 14,
        speed: 0.92,
      },
    ]

    const tracks: RoadFlowTrack[] = []
    const usedEdges = new Set<string>()
    // Query sequentially with lightweight single Driving instance (respects AMap QPS cleanly)
    const driving = new drivingPluginCtor({ policy: 0 })
    for (const c of corridors) {
      const paths = await queryOneDrivingRoute(driving, c.start, c.end, usedEdges)
      if (!paths) continue
      for (const [index, path] of paths.entries()) {
        tracks.push({
          id: `surface-${c.id}-${index}`,
          name: c.name,
          congestion: c.speed < 0.8 ? 'slow' : 'smooth',
          speedMultiplier: c.speed,
          carCount: Math.ceil(c.cars / paths.length),
          path,
        })
      }
    }

    // A made-up fallback could run directly through the hidden section.
    if (tracks.length) realRoadCache.set(store.geohash, tracks)
    return tracks
  } catch {
    return []
  }
}

/**
 * Projects real AMap GCJ-02 road tracks onto normalized [0..1, 0..1] screen UV using AMap's
 * own untransformed layout dimensions (`map.getSize()`), so CSS 3D compass sway NEVER skews road tracks!
 */
export function projectAmapRoadsToUV(
  amapInstance: any,
  tracks: RoadFlowTrack[],
  fallbackWidth: number,
  fallbackHeight: number,
): CoverRoadLaneUV[] {
  if (!amapInstance) return []
  const mapSize = typeof amapInstance.getSize === 'function' ? amapInstance.getSize() : null
  const width = mapSize?.width > 0 ? mapSize.width : fallbackWidth
  const height = mapSize?.height > 0 ? mapSize.height : fallbackHeight
  if (width <= 0 || height <= 0) return []

  const lanes: CoverRoadLaneUV[] = []

  for (const track of tracks) {
    let uvPts: [number, number][] = []
    const finish = () => {
      if (uvPts.length >= 2) {
        lanes.push({
          id: track.id,
          name: track.name,
          congestion: track.congestion,
          points: uvPts,
          carCount: track.carCount,
          speed: 0.064 * track.speedMultiplier,
          laneOffset: 0.0055,
        })
      }
      uvPts = []
    }
    for (const ll of track.path) {
      try {
        const px = amapInstance.lngLatToContainer(ll)
        const u = px.getX() / width
        const v = px.getY() / height
        if (u >= -0.25 && u <= 1.25 && v >= -0.25 && v <= 1.25) {
          uvPts.push([Number(u.toFixed(4)), Number(v.toFixed(4))])
          continue
        }
      } catch {
        // A failed projection breaks the road, just like leaving the viewport.
      }
      finish()
    }
    finish()
  }
  return lanes
}
