import { type CoverRoadLaneUV, type TargetStore } from '../data/storeAnalysis'
import { getFallbackLanesForGeohash } from './amapRoadNetwork'

export type CoverPipelinePhase =
  | 'amap-instant' // Stage 1: Real AMap satellite displayed (0 credits, waiting for user click to generate)
  | 'ai-step1' // Step 1/2: Generating real-scene base image
  | 'ai-step2' // Step 2/2: Base image ALREADY visible! Extracting 3D building edge wireframe
  | 'ai-ready' // Both base + 3D edge wireframe cached & active
  | 'error'

export interface RealSceneCoverAsset {
  geohash: string
  cacheStatus: 'CDN_HIT' | 'GENERATED' | 'PARTIAL'
  imageUrl: string
  edgeImageUrl: string | null
  roadLanesUV: CoverRoadLaneUV[]
  generatedAt: string
}

export interface CoverPipelineProgress {
  phase: CoverPipelinePhase
  percent: number
  statusLabel: string
  needsManualTrigger: boolean
  asset: RealSceneCoverAsset | null
}

interface ServerStatusResponse {
  status: 'READY' | 'RUNNING' | 'MISS' | 'ERROR'
  cacheStatus?: 'CDN_HIT' | 'GENERATED' | 'MISS'
  step?: 1 | 2
  percent?: number
  message?: string
  partialImageUrl?: string | null
  item?: {
    geohash: string
    imageUrl: string
    edgeImageUrl: string
    roadLanesUV?: CoverRoadLaneUV[]
    generatedAt: string
  } | null
  error?: string
}

/**
 * Checks cache or resumes an already-running job for `store.geohash`.
 * NEVER auto-spends API credits! If cache MISS, stays cleanly on Stage 1 real AMap satellite
 * until the user explicitly clicks "生成该点位双图（2张）".
 */
export function inspectOrResumeCoverPipeline(
  store: TargetStore,
  onProgress: (state: CoverPipelineProgress) => void,
): () => void {
  let cancelled = false
  let pollTimer = 0
  const ac = new AbortController()

  const emit = (state: CoverPipelineProgress) => {
    if (!cancelled) onProgress(state)
  }

  const poll = async () => {
    if (cancelled) return
    try {
      const res = await fetch(
        `/api/scene-cover?geohash=${encodeURIComponent(store.geohash)}`,
        { signal: ac.signal },
      )
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as ServerStatusResponse

      if (data.status === 'READY' && data.item) {
        emit({
          phase: 'ai-ready',
          percent: 100,
          statusLabel: `已缓存双图（${store.geohash} · 0 消耗复用）`,
          needsManualTrigger: false,
          asset: {
            geohash: data.item.geohash,
            cacheStatus: data.cacheStatus === 'GENERATED' ? 'GENERATED' : 'CDN_HIT',
            imageUrl: data.item.imageUrl,
            edgeImageUrl: data.item.edgeImageUrl,
            roadLanesUV:
              data.item.roadLanesUV && data.item.roadLanesUV.length > 0
                ? data.item.roadLanesUV
                : getFallbackLanesForGeohash(store.geohash),
            generatedAt: data.item.generatedAt,
          },
        })
        return
      }

      if (data.status === 'RUNNING') {
        const isStep2 = data.step === 2 && Boolean(data.partialImageUrl)
        emit({
          phase: isStep2 ? 'ai-step2' : 'ai-step1',
          percent: data.percent ?? (isStep2 ? 60 : 20),
          statusLabel: data.message || (isStep2 ? '第 1 张已就绪，正在生成第 2/2 张 3D 棱线...' : '正在生成第 1/2 张 3D 实景建筑...'),
          needsManualTrigger: false,
          asset: isStep2 && data.partialImageUrl
            ? {
                geohash: store.geohash,
                cacheStatus: 'PARTIAL',
                imageUrl: data.partialImageUrl,
                edgeImageUrl: null,
                roadLanesUV: getFallbackLanesForGeohash(store.geohash),
                generatedAt: '',
              }
            : null,
        })
        pollTimer = window.setTimeout(poll, 2500)
        return
      }

      if (data.status === 'ERROR') {
        emit({
          phase: 'error',
          percent: 0,
          statusLabel: data.error || '生成失败，当前展示高德真实卫星图',
          needsManualTrigger: true,
          asset: null,
        })
        return
      }

      // Cache MISS -> stay on Stage 1 Real AMap Satellite (0 credits spent!)
      emit({
        phase: 'amap-instant',
        percent: 0,
        statusLabel: `新点位 (${store.geohash}) · 当前为高德实时卫星（未耗积分）`,
        needsManualTrigger: true,
        asset: null,
      })
    } catch {
      if (!cancelled) {
        emit({
          phase: 'amap-instant',
          percent: 0,
          statusLabel: '当前展示高德实时卫星底图',
          needsManualTrigger: true,
          asset: null,
        })
      }
    }
  }

  poll()

  return () => {
    cancelled = true
    window.clearTimeout(pollTimer)
    ac.abort()
  }
}

/**
 * Explicitly triggered by user click: launches at most 1 job (2 images max: 1 base + 1 edge)
 * and polls true server-side step progress.
 */
export function triggerExplicitDualGeneration(
  store: TargetStore,
  onProgress: (state: CoverPipelineProgress) => void,
  captureSatellite?: () => Promise<{ base64: string | null; roadLanesUV: CoverRoadLaneUV[] }>,
): () => void {
  let cancelled = false
  let stopPolling: (() => void) | null = null

  ;(async () => {
    onProgress({
      phase: 'ai-step1',
      percent: 8,
      statusLabel: '正在抓取高德真实卫星底图与路网车道，准备生成双图（共 2 张）...',
      needsManualTrigger: false,
      asset: null,
    })

    let satelliteBase64: string | null = null
    let roadLanesUV: CoverRoadLaneUV[] = []
    if (captureSatellite) {
      try {
        const cap = await captureSatellite()
        satelliteBase64 = cap.base64
        roadLanesUV = cap.roadLanesUV
      } catch {
        satelliteBase64 = null
      }
    }
    if (cancelled) return

    try {
      const res = await fetch('/api/scene-cover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          geohash: store.geohash,
          lng: store.lngLat[0],
          lat: store.lngLat[1],
          city: store.city,
          district: store.district,
          satelliteBase64: satelliteBase64 || undefined,
          roadLanesUV: roadLanesUV.length > 0 ? roadLanesUV : undefined,
        }),
      })
      const data = (await res.json()) as ServerStatusResponse
      if (!res.ok || data.status === 'ERROR') {
        throw new Error(data.error || `HTTP ${res.status}`)
      }
      if (cancelled) return
      // Hand off to true server polling
      stopPolling = inspectOrResumeCoverPipeline(store, onProgress)
    } catch (err) {
      if (!cancelled) {
        onProgress({
          phase: 'error',
          percent: 0,
          statusLabel: `生成请求失败：${err instanceof Error ? err.message : '网络异常'}`,
          needsManualTrigger: true,
          asset: null,
        })
      }
    }
  })()

  return () => {
    cancelled = true
    stopPolling?.()
  }
}
