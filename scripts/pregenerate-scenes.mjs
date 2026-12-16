import { loadEnv, runnerImport } from 'vite'

// Reuse the H5 presets and server generator without starting a dev server.
const { module: { PRESET_LOCATIONS } } = await runnerImport('./src/data/storeAnalysis.ts', { configFile: false })
const { module: { generateSceneCover } } = await runnerImport('./server/sceneCoverMiddleware.ts', { configFile: false })
const projectRoot = process.cwd()
const env = loadEnv('development', projectRoot, 'GRSAI_')
const options = {
  projectRoot,
  apiKey: env.GRSAI_API_KEY?.trim(),
  baseUrl: env.GRSAI_BASE_URL?.trim() || undefined,
}
if (!options.apiKey) throw new Error('Missing GRSAI_API_KEY')

for (const { city, district, geohash, lngLat: [lng, lat] } of PRESET_LOCATIONS) {
  try {
    const item = await generateSceneCover(options, { city, district, geohash, lng, lat })
    console.log(`[${city}] 建筑分色描边底图 ${item.imageUrl}`)
  } catch (error) {
    console.error(`[${city}] 生成失败`, error)
    process.exitCode = 1
  }
}
