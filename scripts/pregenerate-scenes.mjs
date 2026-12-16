import { chromium } from 'playwright-core'
import { createServer, loadEnv, runnerImport } from 'vite'

const { module: { PRESET_LOCATIONS } } = await runnerImport('./src/data/storeAnalysis.ts', { configFile: false })
const { module: { generateSceneCover, getCachedItem } } = await runnerImport('./server/sceneCoverMiddleware.ts', { configFile: false })
const projectRoot = process.cwd()
const env = loadEnv('development', projectRoot, ['VITE_AMAP_', 'GRSAI_'])
const options = {
  projectRoot,
  apiKey: env.GRSAI_API_KEY?.trim(),
  baseUrl: env.GRSAI_BASE_URL?.trim() || undefined,
}

const pending = PRESET_LOCATIONS.filter(store => !getCachedItem(projectRoot, store.geohash))
if (!pending.length) {
  console.log('高德 3D 建筑精绘均已缓存')
  process.exit(0)
}
if (!env.VITE_AMAP_JS_KEY?.trim()) throw new Error('Missing VITE_AMAP_JS_KEY')
if (!options.apiKey) throw new Error('Missing GRSAI_API_KEY')

// Use Vite's AMap security proxy and the same 3D map as the card, without the app overlays.
const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome' })
  const page = await browser.newPage({ viewport: { width: 480, height: 360 }, deviceScaleFactor: 2 })
  const url = server.resolvedUrls.local[0]
  await page.route(url, route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><div id="map" style="position:absolute;inset:0"></div>',
  }))
  await page.goto(url)
  for (const { city, district, geohash, lngLat } of pending) {
    try {
      const amap3DBase64 = await page.evaluate(async center => {
        const { createAmap3DBackdrop, captureAmap3D } = await import('/src/services/amap3DBackdrop.ts')
        const host = document.getElementById('map')
        const map = await createAmap3DBackdrop(host, center)
        try {
          return captureAmap3D(host)
        } finally {
          map.destroy()
        }
      }, lngLat)
      const [lng, lat] = lngLat
      const item = await generateSceneCover(options, { city, district, geohash, lng, lat, amap3DBase64 })
      console.log(`[${city}] 高德 3D 建筑精绘 ${item.imageUrl}`)
    } catch (error) {
      console.error(`[${city}] 生成失败`, error)
      process.exitCode = 1
    }
  }
} finally {
  await browser?.close()
  await server.close()
}
