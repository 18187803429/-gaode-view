import { type CoverRoadLaneUV, type TargetStore } from '../data/storeAnalysis'
import { hasAmapKey } from './amap3DBackdrop'

export type CoverPipelinePhase = 'amap-instant' | 'generating' | 'ai-ready' | 'error'

export interface RealSceneCoverAsset {
  geohash: string
  imageUrl: string
  hasClassifiedOutline: boolean
  canUpgrade?: boolean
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
        `/api/scene-cover?geohash=${encodeURIComponent(store.geohash)}${hasAmapKey ? '' : '&offline=1'}`,
        { signal: ac.signal },
      )
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = (await res.json()) as ServerStatusResponse

      const asset = data.item
        ? {
            ...data.item,
            roadLanesUV: data.item.roadLanesUV ?? [],
          }
        : null

      if (data.status === 'READY' && asset) {
        emit({
          phase: 'ai-ready',
          percent: 100,
          statusLabel: asset.canUpgrade
            ? '已显示缓存 · 可升级建筑立面与屋顶细节'
            : asset.hasClassifiedOutline
              ? '建筑外轮廓已缓存 · 蓝白、红白细描边'
              : '离线预览 · 旧版缓存（未配置高德地图 Key）',
          needsManualTrigger: Boolean(asset.canUpgrade && hasAmapKey),
          asset,
        })
        return
      }

      if (data.status === 'RUNNING') {
        emit({
          phase: 'generating',
          percent: data.percent ?? 10,
          statusLabel: data.message || '正在为建筑外轮廓添加蓝白、红白细描边…',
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

      emit({
        phase: 'amap-instant',
        percent: 0,
        statusLabel: `高德 3D 底图 (${store.geohash}) · 未耗积分`,
        needsManualTrigger: true,
        asset: null,
      })
    } catch {
      if (!cancelled) {
        emit({
          phase: 'amap-instant',
          percent: 0,
          statusLabel: '当前展示高德 3D 底图',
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
  captureMap: () => { base64: string; roadLanesUV: CoverRoadLaneUV[] },
): () => void {
  let cancelled = false
  let stopPolling: (() => void) | null = null

  ;(async () => {
    onProgress({
      phase: 'generating',
      percent: 8,
      statusLabel: '正在获取高德 3D 底图和路网…',
      needsManualTrigger: false,
      asset: null,
    })

    try {
      const { base64, roadLanesUV } = captureMap()
      const res = await fetch('/api/scene-cover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          geohash: store.geohash,
          lng: store.lngLat[0],
          lat: store.lngLat[1],
          city: store.city,
          district: store.district,
          amap3DBase64: base64,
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
