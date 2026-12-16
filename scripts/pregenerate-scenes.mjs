import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const ENV_PATH = path.join(ROOT, '.env.local')
const OUT_DIR = path.join(ROOT, 'public', 'generated')

function loadEnvLocal() {
  const map = {}
  if (!fs.existsSync(ENV_PATH)) return map
  for (const line of fs.readFileSync(ENV_PATH, 'utf-8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const idx = trimmed.indexOf('=')
    if (idx > 0) {
      map[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim()
    }
  }
  return map
}

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz'
function encodeGeohash([lng, lat], precision = 7) {
  let latMin = -90, latMax = 90, lngMin = -180, lngMax = 180
  let isEven = true, bit = 0, ch = 0, hash = ''
  while (hash.length < precision) {
    if (isEven) {
      const mid = (lngMin + lngMax) / 2
      if (lng >= mid) { ch |= 1 << (4 - bit); lngMin = mid } else { lngMax = mid }
    } else {
      const mid = (latMin + latMax) / 2
      if (lat >= mid) { ch |= 1 << (4 - bit); latMin = mid } else { latMax = mid }
    }
    isEven = !isEven
    if (bit < 4) bit++
    else { hash += BASE32[ch]; bit = 0; ch = 0 }
  }
  return hash
}

function lngLatToTile(lng, lat, zoom) {
  const n = Math.pow(2, zoom)
  const x = Math.floor(((lng + 180) / 360) * n)
  const latRad = (lat * Math.PI) / 180
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n)
  return { x, y }
}

async function fetchAmapSatelliteBase64(lng, lat) {
  const { x, y } = lngLatToTile(lng, lat, 16)
  const url = `https://webst01.is.autonavi.com/appmaptile?style=6&x=${x}&y=${y}&z=16`
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
  })
  if (!res.ok) throw new Error(`Satellite tile HTTP ${res.status}`)
  const buf = Buffer.from(await res.arrayBuffer())
  const ct = res.headers.get('content-type') || 'image/jpeg'
  return `data:${ct};base64,${buf.toString('base64')}`
}

async function callGrsai(apiKey, baseUrl, prompt, images) {
  const hosts = [baseUrl, 'https://grsaiapi.com'].filter((v, i, a) => v && a.indexOf(v) === i)
  let lastErr = ''
  for (const host of hosts) {
    const url = `${host.replace(/\/$/, '')}/v1/api/generate`
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-image-2.6',
          prompt,
          images,
          aspectRatio: '4:3',
          quality: 'auto',
          replyType: 'json',
        }),
      })
      const text = await res.text()
      const data = JSON.parse(text)
      if (!res.ok || data.status === 'failed' || data.status === 'violation') {
        lastErr = data.error || data.msg || `HTTP ${res.status}: ${text.slice(0, 180)}`
        continue
      }
      const outUrl = data.results?.[0]?.url
      if (outUrl) return { url: outUrl, credits: data.usage?.credits }
      lastErr = `No result URL: ${text.slice(0, 180)}`
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e)
    }
  }
  throw new Error(lastErr)
}

async function downloadFile(url, targetPath) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Download HTTP ${res.status}`)
  fs.writeFileSync(targetPath, Buffer.from(await res.arrayBuffer()))
}

const TARGETS = [
  { city: '成都市', district: '锦江区 · 太古里东街口', lngLat: [104.08152, 30.65382] },
  { city: '上海市', district: '静安区 · 静安寺南京西路', lngLat: [121.445324, 31.223698] },
  { city: '北京市', district: '朝阳区 · 三里屯太古里南区', lngLat: [116.454128, 39.935584] },
]

async function main() {
  const env = loadEnvLocal()
  const apiKey = env.GRSAI_API_KEY
  const baseUrl = env.GRSAI_BASE_URL || 'https://grsai.dakka.com.cn'
  if (!apiKey) {
    console.error('Missing GRSAI_API_KEY in .env.local')
    process.exit(1)
  }

  fs.mkdirSync(OUT_DIR, { recursive: true })
  const manifestPath = path.join(OUT_DIR, 'manifest.json')
  const manifest = fs.existsSync(manifestPath)
    ? JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
    : {}

  const tasks = TARGETS.map(async (t) => {
    const [lng, lat] = t.lngLat
    const geohash = encodeGeohash(t.lngLat, 7)
    console.log(`[${t.city}] (${geohash}) Fetching real AMap satellite tile...`)
    const satBase64 = await fetchAmapSatelliteBase64(lng, lat)

    const basePrompt = [
      'Strictly preserve the exact road layout, street intersections, crosswalks, building footprints, commercial blocks, plazas, and green park distribution shown in the input satellite map.',
      'Re-render this exact urban area as a crisp, bright daytime 45-degree oblique 3D architectural aerial visualization in a clean modern Chinese commercial district style.',
      'Use a refined warm Morandi daylight color palette: light concrete and modern glass-facade buildings with neat realistic rooftops, soft sage-green street trees, clean asphalt roads with tidy white lane markings, and gentle sunny shadows.',
      'Strictly NO text, NO street labels, NO POI icons, NO map pins, NO watermarks, NO borders.',
    ].join(' ')

    console.log(`[${t.city}] Step 1/2 Generating 3D real-scene base image via gpt-image-2.6...`)
    const baseRes = await callGrsai(apiKey, baseUrl, basePrompt, [satBase64])
    const baseFile = `${geohash}_base.png`
    await downloadFile(baseRes.url, path.join(OUT_DIR, baseFile))
    console.log(`[${t.city}] Step 1/2 saved -> ${baseFile} (credits: ${baseRes.credits ?? '?'})`)

    const edgePrompt = [
      'Trace a razor-sharp, pixel-aligned 3D architectural massing wireframe (clean 3D cuboid/prism structural edges) over EVERY building in the reference aerial image — including all central halls, surrounding office blocks, and background towers — using crisp, thin, straight 1.5px pure-white (#FFFFFF) vector lines on a 100% pitch-black (#000000) background.',
      'For each building, draw ONLY its clean 3D volumetric prism edges: (1) the outer 3D roof perimeter and main roof ridge/step edges, (2) the vertical 3D corner edges connecting roof corners straight down to the ground, and (3) the visible bottom wall base perimeter.',
      'Keep wall faces and roof surfaces clean black inside each 3D wireframe box: NO dense interior window grids, NO small window mullions, NO thick cartoon marker lines, NO wobbly hand-drawn loops.',
      'STRICTLY OMIT ALL roads, streets, lane markings, crosswalks, curbs, sidewalks, trees, foliage, lawns, and cars — everything outside the thin 1.5px 3D building prism edges MUST be pure pitch black (#000000).',
    ].join(' ')

    console.log(`[${t.city}] Step 2/2 Extracting clean 3D architectural edge wireframe via gpt-image-2.6...`)
    const edgeRes = await callGrsai(apiKey, baseUrl, edgePrompt, [baseRes.url])
    const edgeFile = `${geohash}_edge.png`
    await downloadFile(edgeRes.url, path.join(OUT_DIR, edgeFile))
    console.log(`[${t.city}] Step 2/2 saved -> ${edgeFile} (credits: ${edgeRes.credits ?? '?'})`)

    manifest[geohash] = {
      geohash,
      lng,
      lat,
      city: t.city,
      district: t.district,
      imageUrl: `/generated/${baseFile}`,
      edgeImageUrl: `/generated/${edgeFile}`,
      generatedAt: new Date().toISOString().slice(0, 10),
      model: 'gpt-image-2.6',
    }
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8')
  })

  const results = await Promise.allSettled(tasks)
  for (let i = 0; i < results.length; i++) {
    if (results[i].status === 'rejected') {
      console.error(`[${TARGETS[i].city}] FAILED:`, results[i].reason)
    }
  }
  console.log('Done. Manifest keys:', Object.keys(manifest))
}

main()
