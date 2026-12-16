import { type CoverRoadLaneUV, type TargetStore } from '../data/storeAnalysis'
import { getFallbackLanesForGeohash } from './amapRoadNetwork'

export type CoverPipelinePhase = 'amap-instant' | 'generating' | 'ai-ready' | 'error'

export interface RealSceneCoverAsset {
  geohash: string
  imageUrl: string
  hasClassifiedOutline: boolean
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
  percent?: number
  message?: string
  item?: (Omit<RealSceneCoverAsset, 'roadLanesUV'> & { roadLanesUV?: CoverRoadLaneUV[] }) | null
  error?: string
}

// GET only checks the cache and resumes polling. It never starts a paid job.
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

      const asset = data.item
        ? {
            ...data.item,
            roadLanesUV: data.item.roadLanesUV?.length
              ? data.item.roadLanesUV
              : getFallbackLanesForGeohash(store.geohash),
          }
        : null

      if (data.status === 'READY' && asset) {
        emit({
          phase: 'ai-ready',
          percent: 100,
          statusLabel: asset.hasClassifiedOutline ? '高楼白蓝、低层白红描边底图已缓存' : '可生成分色底图（1 张）· 高楼白蓝，低层白红',
          needsManualTrigger: !asset.hasClassifiedOutline,
          asset,
        })
        return
      }

      if (data.status === 'RUNNING') {
        emit({
          phase: 'generating',
          percent: data.percent ?? 10,
          statusLabel: data.message || '正在按建筑特征生成白蓝、白红描边…',
          needsManualTrigger: false,
          asset,
        })
        pollTimer = window.setTimeout(poll, 2500)
        return
      }

      if (data.status === 'ERROR') {
        emit({
          phase: 'error',
          percent: 0,
          statusLabel: data.error || '生成失败，请重试',
          needsManualTrigger: true,
          asset,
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

export function triggerSceneGeneration(
  store: TargetStore,
  onProgress: (state: CoverPipelineProgress) => void,
  asset: RealSceneCoverAsset | null,
  captureSatellite?: () => Promise<{ base64: string | null; roadLanesUV: CoverRoadLaneUV[] }>,
): () => void {
  let cancelled = false
  let stopPolling: (() => void) | null = null

  ;(async () => {
    onProgress({
      phase: 'generating',
      percent: 8,
      statusLabel: asset ? '正在为原底图生成建筑分色描边…' : '正在获取高德卫星底图和路网…',
      needsManualTrigger: false,
      asset,
    })

    let satelliteBase64: string | null = null
    let roadLanesUV: CoverRoadLaneUV[] = asset?.roadLanesUV ?? []
    if (!asset && captureSatellite) {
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
          asset,
        })
      }
    }
  })()

  return () => {
    cancelled = true
    stopPolling?.()
  }
}
