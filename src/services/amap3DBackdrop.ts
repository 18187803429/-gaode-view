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
    // At 16.4 the standard map can render only flat land-use blocks.
    zoom: 17,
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

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('高德 3D 地图加载超时')), 15000)
      map.on('complete', () => {
        window.clearTimeout(timer)
        requestAnimationFrame(() => resolve())
      })
    })
    if (!(map.getPitch() > 0)) throw new Error('当前无法显示高德 3D 地图')

    // After a location switch, 'complete' can fire with just the sky drawn.
    // Probe a small preview before enabling either interactive or batch generation.
    const deadline = performance.now() + 5000
    while (host.isConnected) {
      if (renderMapCanvas(host, true)) return map
      if (performance.now() >= deadline) throw new Error('高德 3D 底图为空，请稍后重试')
      await new Promise(resolve => window.setTimeout(resolve, 150))
    }
    throw new Error('地图容器已移除')
  } catch (error) {
    map.destroy()
    throw error
  }
}

// Draw only visible map canvases, never the sibling radar, cars, pins or weather.
function renderMapCanvas(host: HTMLElement, preview = false) {
  const layers = Array.from(host.querySelectorAll('canvas')).filter((canvas) =>
    canvas.width && canvas.height && canvas.clientWidth && canvas.clientHeight &&
    getComputedStyle(canvas).visibility !== 'hidden' && getComputedStyle(canvas).opacity !== '0',
  )
  if (!layers.length) return null
  const output = document.createElement('canvas')
  output.width = preview ? 64 : Math.max(...layers.map(layer => layer.width))
  output.height = preview ? 48 : Math.max(...layers.map(layer => layer.height))
  const ctx = output.getContext('2d')
  if (!ctx) throw new Error('无法读取高德 3D 底图')
  for (const layer of layers) ctx.drawImage(layer, 0, 0, output.width, output.height)

  // Exclude the sky at the top. A blank map can still be a valid PNG.
  const y = Math.floor(output.height / 4)
  const pixels = ctx.getImageData(0, y, output.width, output.height - y).data
  const colors = new Uint32Array(pixels.buffer)
  return colors.every(color => color === colors[0]) ? null : output
}

export function captureAmap3D(host: HTMLElement): string {
  const output = renderMapCanvas(host)
  if (!output) throw new Error('高德 3D 底图为空，请稍后重试')
  return output.toDataURL('image/png')
}

// The card's projection is locked. Read the actual visible building silhouettes
// once, before revealing the map, without including the roads or radar overlay.
export async function captureStreetClearance(host: HTMLElement, map: any) {
  const features = map.getFeatures()
  const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  async function redraw() {
    map.render()
    await nextFrame()
    await nextFrame()
  }
  try {
    map.setFeatures(['building'])
    await redraw()
    const canvas = renderMapCanvas(host)
    if (!canvas) return null
    const { width, height } = canvas
    const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
    const clear = new Uint8Array(width * height)
    for (let i = 0; i < clear.length; i++) {
      // Empty areas in the building-only pass are transparent or black.
      clear[i] = data[4 * i + 3] < 16 || data[4 * i] + data[4 * i + 1] + data[4 * i + 2] < 45 ? 1 : 0
    }
    // AMap also includes building meshes in the road pass. Intersect its
    // alpha channel with the clear ground from the first pass.
    map.setFeatures(['road'])
    await redraw()
    const streets = renderMapCanvas(host)
    if (!streets || streets.width !== width || streets.height !== height) return null
    const pixels = streets.getContext('2d')!.getImageData(0, 0, width, height).data
    const road = new Uint8Array(clear.length)
    for (let i = 0; i < road.length; i++) {
      if (clear[i] && pixels[4 * i + 3] > 128) road[i] = 1
    }
    const sample = (mask: Uint8Array) => (u: number, v: number) => {
      if (!(u >= 0 && v >= 0 && u < 1 && v < 1)) return 0
      return mask[Math.floor(v * height) * width + Math.floor(u * width)]
    }
    return { open: sample(clear), road: sample(road) }
  } finally {
    map.setFeatures(features)
    await redraw()
  }
}
