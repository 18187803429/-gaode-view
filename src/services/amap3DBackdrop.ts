import AMapLoader from '@amap/amap-jsapi-loader'
import type { LngLat } from '../utils/geo'

export const hasAmapKey = Boolean(import.meta.env.VITE_AMAP_JS_KEY?.trim())

// Shared camera and layers for the H5 card and preset generation.
export async function createAmap3DBackdrop(host: HTMLElement, center: LngLat) {
  if (!hasAmapKey) throw new Error('未配置高德地图 Key')
  window._AMapSecurityConfig = { serviceHost: `${window.location.origin}/_AMapService` }
  const AMap = await AMapLoader.load({
    key: import.meta.env.VITE_AMAP_JS_KEY!.trim(),
    version: '2.0',
    plugins: ['AMap.Buildings'],
  })
  if (!host.isConnected) throw new Error('地图容器已移除')

  const map = new AMap.Map(host, {
    viewMode: '3D',
    pitch: 46,
    rotation: -8,
    zoom: 16.4,
    center,
    mapStyle: 'amap://styles/normal',
    features: ['bg', 'road', 'building'],
    showBuildingBlock: true,
    buildingAnimation: false,
    showLabel: false,
    showIndoorMap: false,
    WebGLParams: { preserveDrawingBuffer: true },
    dragEnable: false,
    zoomEnable: false,
    rotateEnable: false,
    pitchEnable: false,
    keyboardEnable: false,
    doubleClickZoom: false,
    scrollWheel: false,
    touchZoom: false,
    animateEnable: false,
  })

  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('高德 3D 地图加载超时')), 15000)
    map.on('complete', () => {
      window.clearTimeout(timer)
      requestAnimationFrame(() => resolve())
    })
  }).catch((error) => {
    map.destroy()
    throw error
  })
  if (!host.isConnected || !(map.getPitch() > 0)) {
    map.destroy()
    throw new Error('当前无法显示高德 3D 地图')
  }
  return map
}

// Draw only visible map canvases, never the sibling radar, cars, pins or weather.
export function captureAmap3D(host: HTMLElement): string {
  const layers = Array.from(host.querySelectorAll('canvas')).filter((canvas) =>
    canvas.width && canvas.height && canvas.clientWidth && canvas.clientHeight &&
    getComputedStyle(canvas).visibility !== 'hidden' && getComputedStyle(canvas).opacity !== '0',
  )
  const output = document.createElement('canvas')
  output.width = Math.max(0, ...layers.map(layer => layer.width))
  output.height = Math.max(0, ...layers.map(layer => layer.height))
  const ctx = output.getContext('2d')
  if (!ctx || !output.width || !output.height) throw new Error('高德 3D 底图尚未就绪')
  for (const layer of layers) ctx.drawImage(layer, 0, 0, output.width, output.height)

  // A cleared WebGL buffer also produces a valid data URL. Avoid a paid job for it.
  const pixels = ctx.getImageData(0, 0, output.width, output.height).data
  const colors = new Uint32Array(pixels.buffer)
  if (colors.every(color => color === colors[0])) throw new Error('高德 3D 底图为空，请稍后重试')
  return output.toDataURL('image/png')
}
