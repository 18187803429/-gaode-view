import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

export interface SceneCoverManifestItem {
  geohash: string
  lng: number
  lat: number
  city: string
  district: string
  imageUrl: string
  edgeImageUrl: string
  roadLanesUV?: Array<{
    id: string
    name: string
    congestion: 'smooth' | 'slow' | 'congested'
    points: [number, number][]
    carCount: number
    speed: number
    laneOffset: number
  }>
  generatedAt: string
  model: string
}

interface GenerateRequestBody {
  geohash: string
  lng: number
  lat: number
  city?: string
  district?: string
  satelliteBase64?: string
  roadLanesUV?: SceneCoverManifestItem['roadLanesUV']
}

interface ActiveJobState {
  geohash: string
  status: 'RUNNING' | 'READY' | 'ERROR'
  step: 1 | 2
  percent: number
  message: string
  partialImageUrl: string | null
  item: SceneCoverManifestItem | null
  error?: string
  startedAt: number
}

const DEFAULT_BASE_URL = 'https://grsai.dakka.com.cn'
const MODEL_NAME = 'gpt-image-2.6'

// Strict in-memory lock: guarantees at most 1 job (2 images max: 1 base + 1 edge) per geohash
const activeJobs = new Map<string, ActiveJobState>()

function ensureGeneratedDir(projectRoot: string): string {
  const dir = path.join(projectRoot, 'public', 'generated')
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true })
  }
  return dir
}

function readManifest(dir: string): Record<string, SceneCoverManifestItem> {
  const file = path.join(dir, 'manifest.json')
  if (!fs.existsSync(file)) return {}
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as Record<string, SceneCoverManifestItem>
  } catch {
    return {}
  }
}

function writeManifest(dir: string, data: Record<string, SceneCoverManifestItem>) {
  const file = path.join(dir, 'manifest.json')
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf-8')
}

function lngLatToTile(lng: number, lat: number, zoom: number): { x: number; y: number } {
  const n = Math.pow(2, zoom)
  const x = Math.floor(((lng + 180) / 360) * n)
  const latRad = (lat * Math.PI) / 180
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n)
  return { x, y }
}

async function fetchFallbackSatelliteBase64(lng: number, lat: number): Promise<string | null> {
  try {
    const { x, y } = lngLatToTile(lng, lat, 16)
    const url = `https://webst01.is.autonavi.com/appmaptile?style=6&x=${x}&y=${y}&z=16`
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    })
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    const contentType = res.headers.get('content-type') || 'image/jpeg'
    return `data:${contentType};base64,${buf.toString('base64')}`
  } catch {
    return null
  }
}

/**
 * Single-shot Grsai call (NEVER auto-retries across multiple hosts to avoid duplicate billing!).
 */
async function callGrsaiSingleShot(options: {
  apiKey: string
  baseUrl: string
  prompt: string
  images: string[]
}): Promise<string> {
  const endpoint = `${options.baseUrl.replace(/\/$/, '')}/v1/api/generate`
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${options.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL_NAME,
      prompt: options.prompt,
      images: options.images,
      aspectRatio: '4:3',
      quality: 'auto',
      replyType: 'json',
    }),
  })

  const text = await response.text()
  let json: {
    status?: string
    results?: Array<{ url?: string }>
    error?: string
    msg?: string
  }
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error(`Non-JSON response (${response.status}): ${text.slice(0, 160)}`)
  }

  if (!response.ok || json.status === 'failed' || json.status === 'violation') {
    throw new Error(json.error || json.msg || `HTTP ${response.status}`)
  }

  const imageUrl = json.results?.[0]?.url
  if (!imageUrl) {
    throw new Error(`Empty result URL from API`)
  }
  return imageUrl
}

async function downloadImageToFile(url: string, targetPath: string): Promise<void> {
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`Failed to download generated image (${res.status})`)
  }
  const buf = Buffer.from(await res.arrayBuffer())
  fs.writeFileSync(targetPath, buf)
}

function getCachedItem(projectRoot: string, safeHash: string): SceneCoverManifestItem | null {
  const dir = ensureGeneratedDir(projectRoot)
  const manifest = readManifest(dir)
  const hit = manifest[safeHash]
  if (!hit) return null
  const baseFile = path.join(projectRoot, 'public', hit.imageUrl.split('?')[0].replace(/^\//, ''))
  const edgeFile = path.join(projectRoot, 'public', hit.edgeImageUrl.split('?')[0].replace(/^\//, ''))
  if (fs.existsSync(baseFile) && fs.existsSync(edgeFile)) {
    const baseVer = Math.floor(fs.statSync(baseFile).mtimeMs)
    const edgeVer = Math.floor(fs.statSync(edgeFile).mtimeMs)
    return {
      ...hit,
      imageUrl: `${hit.imageUrl.split('?')[0]}?v=${baseVer}`,
      edgeImageUrl: `${hit.edgeImageUrl.split('?')[0]}?v=${edgeVer}`,
    }
  }
  return null
}

function startDualGenerationJob(
  projectRoot: string,
  apiKey: string,
  baseUrl: string,
  req: GenerateRequestBody,
): ActiveJobState {
  const safeHash = req.geohash.replace(/[^a-z0-9]/gi, '').slice(0, 12) || 'custom'

  // 1. Strict cache check: NEVER regenerate if both images already exist!
  const cached = getCachedItem(projectRoot, safeHash)
  if (cached) {
    return {
      geohash: safeHash,
      status: 'READY',
      step: 2,
      percent: 100,
      message: `命中已缓存双图 (${safeHash})`,
      partialImageUrl: cached.imageUrl,
      item: cached,
      startedAt: Date.now(),
    }
  }

  // 2. Strict in-flight dedup: NEVER spawn a duplicate job for the same geohash!
  const running = activeJobs.get(safeHash)
  if (running && running.status === 'RUNNING') {
    return running
  }

  const dir = ensureGeneratedDir(projectRoot)
  const baseFileName = `${safeHash}_base.png`
  const edgeFileName = `${safeHash}_edge.png`
  const baseAbsPath = path.join(dir, baseFileName)
  const edgeAbsPath = path.join(dir, edgeFileName)

  const state: ActiveJobState = {
    geohash: safeHash,
    status: 'RUNNING',
    step: 1,
    percent: 10,
    message: '第 1/2 张：正在根据真实卫星图生成 3D 实景建筑（约需 40~70 秒）...',
    partialImageUrl: fs.existsSync(baseAbsPath) ? `/generated/${baseFileName}` : null,
    item: null,
    startedAt: Date.now(),
  }
  activeJobs.set(safeHash, state)

  // Fire-and-forget async background job (client polls GET /api/scene-cover?geohash=xxx)
  ;(async () => {
    try {
      let edgeRefInput: string

      // Resume protection: if base.png already exists on disk, do NOT spend another credit on Step 1!
      if (fs.existsSync(baseAbsPath)) {
        const existingBuf = fs.readFileSync(baseAbsPath)
        edgeRefInput = `data:image/png;base64,${existingBuf.toString('base64')}`
        state.partialImageUrl = `/generated/${baseFileName}`
      } else {
        const refImage =
          req.satelliteBase64 && req.satelliteBase64.startsWith('data:image/')
            ? req.satelliteBase64
            : await fetchFallbackSatelliteBase64(req.lng, req.lat)

        // Load public/city.png as the exact bright 3D miniature CG art-style reference!
        const styleRefPath = path.join(projectRoot, 'public', 'city.png')
        const styleRefBase64 = fs.existsSync(styleRefPath)
          ? `data:image/png;base64,${fs.readFileSync(styleRefPath).toString('base64')}`
          : null

        const baseImages: string[] = []
        if (refImage) baseImages.push(refImage)
        if (styleRefBase64) baseImages.push(styleRefBase64)

        const basePrompt = styleRefBase64
          ? [
              'Reference image 1 is the real satellite map layout (use its exact road directions, intersections, plaza blocks, and building footprints).',
              'Reference image 2 is the EXACT target art style to replicate: bright, crisp, clean sunny daytime 45-degree oblique 3D architectural CG rendering.',
              'Re-render image 1 in the exact clean vibrant miniature 3D visual style of image 2: bright white and light-silver modern buildings with crisp glass windows and tidy rooftops, lush fresh sunlit green street trees, clean smooth dark-gray asphalt avenues with crisp white lane markings and zebra crossings, cozy commercial courtyard details, cheerful bright sunlit clarity — NOT dull gray satellite photography.',
              'Strictly NO text, NO street names, NO labels, NO icons, NO pins, NO watermarks.',
            ].join(' ')
          : [
              'Strictly preserve the road layout, intersections, and building footprints of the satellite map.',
              'Render as a bright, crisp, clean sunny daytime 45-degree oblique 3D architectural CG visualization with bright white-silver modern glass buildings, fresh green street trees, and clean dark asphalt roads with crisp white crosswalks. No text, no labels, no icons.',
            ].join(' ')

        const baseRemoteUrl = await callGrsaiSingleShot({
          apiKey,
          baseUrl,
          prompt: basePrompt,
          images: baseImages,
        })
        await downloadImageToFile(baseRemoteUrl, baseAbsPath)
        edgeRefInput = baseRemoteUrl
        state.partialImageUrl = `/generated/${baseFileName}`
      }

      // Immediately notify frontend that Step 1 real-scene base image is ready to display!
      state.step = 2
      state.percent = 55
      state.message = '第 1 张实景建筑已就绪！第 2/2 张：正在提取 3D 建筑棱线图...'

      if (!fs.existsSync(edgeAbsPath)) {
        const edgePrompt = [
          'Trace a razor-sharp, pixel-aligned 3D architectural massing wireframe (clean 3D cuboid/prism structural edges) over EVERY building in the reference aerial image — including all central halls, surrounding office blocks, and background towers — using crisp, thin, straight 1.5px pure-white (#FFFFFF) vector lines on a 100% pitch-black (#000000) background.',
          'For each building, draw ONLY its clean 3D volumetric prism edges: (1) the outer 3D roof perimeter and main roof ridge/step edges, (2) the vertical 3D corner edges connecting roof corners straight down to the ground, and (3) the visible bottom wall base perimeter.',
          'Keep wall faces and roof surfaces clean black inside each 3D wireframe box: NO dense interior window grids, NO small window mullions, NO thick cartoon marker lines, NO wobbly hand-drawn loops.',
          'STRICTLY OMIT ALL roads, streets, lane markings, crosswalks, curbs, sidewalks, trees, foliage, lawns, and cars — everything outside the thin 1.5px 3D building prism edges MUST be pure pitch black (#000000).',
        ].join(' ')

        const edgeRemoteUrl = await callGrsaiSingleShot({
          apiKey,
          baseUrl,
          prompt: edgePrompt,
          images: [edgeRefInput],
        })
        await downloadImageToFile(edgeRemoteUrl, edgeAbsPath)
      }

      const item: SceneCoverManifestItem = {
        geohash: safeHash,
        lng: req.lng,
        lat: req.lat,
        city: req.city || '',
        district: req.district || '',
        imageUrl: `/generated/${baseFileName}`,
        edgeImageUrl: `/generated/${edgeFileName}`,
        generatedAt: new Date().toISOString().slice(0, 10),
        model: MODEL_NAME,
      }

      const latest = readManifest(dir)
      latest[safeHash] = item
      writeManifest(dir, latest)

      state.status = 'READY'
      state.percent = 100
      state.message = `双图生成完毕并永久缓存 (${safeHash})`
      state.item = item
    } catch (err) {
      state.status = 'ERROR'
      state.error = err instanceof Error ? err.message : String(err)
      state.message = `生成异常：${state.error}`
    }
  })()

  return state
}

function readJsonBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')))
    req.on('error', reject)
  })
}

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(payload))
}

export function createSceneCoverMiddleware(options: {
  projectRoot: string
  apiKey: string
  baseUrl?: string
}) {
  const baseUrl = options.baseUrl || DEFAULT_BASE_URL

  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (!req.url || !req.url.startsWith('/api/scene-cover')) {
      next()
      return
    }

    const urlObj = new URL(req.url, 'http://localhost')

    // GET /api/scene-cover?geohash=xxx -> check disk cache OR live job progress (0 credits!)
    if (req.method === 'GET') {
      const geohash = (urlObj.searchParams.get('geohash') || '').replace(/[^a-z0-9]/gi, '')
      if (!geohash) {
        sendJson(res, 200, { status: 'MISS', cacheStatus: 'MISS', item: null })
        return
      }

      const cached = getCachedItem(options.projectRoot, geohash)
      if (cached) {
        sendJson(res, 200, { status: 'READY', cacheStatus: 'CDN_HIT', percent: 100, item: cached })
        return
      }

      const job = activeJobs.get(geohash)
      if (job) {
        if (job.status === 'RUNNING') {
          // Estimate gentle honest progress within current step without ever freezing at 92%
          const elapsedSec = Math.floor((Date.now() - job.startedAt) / 1000)
          const estPct =
            job.step === 1
              ? Math.min(48, 10 + Math.floor(elapsedSec * 0.55))
              : Math.min(96, 55 + Math.floor(Math.max(0, elapsedSec - 50) * 0.55))
          sendJson(res, 200, {
            status: 'RUNNING',
            step: job.step,
            percent: estPct,
            message: job.message,
            partialImageUrl: job.partialImageUrl,
            item: null,
          })
          return
        }
        if (job.status === 'READY' && job.item) {
          sendJson(res, 200, { status: 'READY', cacheStatus: 'GENERATED', percent: 100, item: job.item })
          return
        }
        if (job.status === 'ERROR') {
          activeJobs.delete(geohash)
          sendJson(res, 200, { status: 'ERROR', error: job.error || '生成失败', item: null })
          return
        }
      }

      sendJson(res, 200, { status: 'MISS', cacheStatus: 'MISS', item: null })
      return
    }

    // POST /api/scene-cover -> explicitly triggered by user click, starts at most 1 job (2 images max!)
    if (req.method === 'POST') {
      if (!options.apiKey) {
        sendJson(res, 500, { status: 'ERROR', error: 'GRSAI_API_KEY not configured on server' })
        return
      }
      try {
        const raw = await readJsonBody(req)
        const body = JSON.parse(raw) as GenerateRequestBody
        const job = startDualGenerationJob(options.projectRoot, options.apiKey, baseUrl, body)
        sendJson(res, 202, {
          status: job.status,
          step: job.step,
          percent: job.percent,
          message: job.message,
          partialImageUrl: job.partialImageUrl,
          item: job.item,
        })
      } catch (err) {
        sendJson(res, 500, {
          status: 'ERROR',
          error: err instanceof Error ? err.message : String(err),
        })
      }
      return
    }

    next()
  }
}
