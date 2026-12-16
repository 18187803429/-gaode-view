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
  hasClassifiedOutline?: boolean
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
  status: 'RUNNING' | 'ERROR'
  error?: string
  startedAt: number
}

const DEFAULT_BASE_URL = 'https://grsai.dakka.com.cn'
const MODEL_NAME = 'gpt-image-2.6'

const COVER_STYLE = 'building-v2'

// A location can have only one paid generation in flight.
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

function getCachedItem(projectRoot: string, geohash: string): SceneCoverManifestItem | null {
  const dir = ensureGeneratedDir(projectRoot)
  const hit = readManifest(dir)[geohash]
  if (!hit) return null
  const imageUrl = hit.imageUrl.split('?')[0]
  const file = path.join(dir, path.basename(imageUrl))
  if (!fs.existsSync(file)) return null
  // Older entries may still list a separate mask. Only expose the actual cover.
  return {
    geohash,
    lng: hit.lng,
    lat: hit.lat,
    city: hit.city,
    district: hit.district,
    generatedAt: hit.generatedAt,
    model: hit.model,
    roadLanesUV: hit.roadLanesUV,
    imageUrl: `${imageUrl}?v=${Math.floor(fs.statSync(file).mtimeMs)}`,
    hasClassifiedOutline: imageUrl === `/generated/${geohash}_${COVER_STYLE}.png`,
  }
}

interface SceneOptions {
  projectRoot: string
  apiKey: string
  baseUrl?: string
}

function pngDataUrl(file: string) {
  return `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`
}

function scenePrompt(editExisting: boolean, hasStyleRef: boolean) {
  return [
    editExisting
      ? 'Edit image 1 in place. ONLY replace any existing outline strokes with the specified two-tone architectural outlines, or add them where absent. Remove old cyan fringes on low buildings. Keep the exact framing, camera, building geometry, road and crosswalk positions, colors and daylight unchanged.'
      : 'Use image 1 as the satellite layout. Preserve street directions, intersections, plazas, green spaces and building footprints. Render a bright sunny 45-degree oblique miniature 3D city with blue glass, silver rooftops, lush green trees and clean dark asphalt with white lane markings.',
    hasStyleRef
      ? 'Image 2 shows ONLY how thin architectural strokes follow the roof edges and corners. Ignore its layout and colors. Use the following new palette.'
      : '',
    'Deliver ONE full-color 4:3 city map with the following outlines already integrated into the image.',
    'Classify each building by visible architecture, not by screen size, distance or random color distribution. Use exactly two types of outline.',
    'Tall towers, high-rise residential and office blocks with many repeated floors, vertical facades and prominent height: a pearl WHITE hairline inside an electric BLUE (#00BFFF) border.',
    'Low-rise factory halls, warehouses, shops, retail podiums and other low buildings with broad roofs, short walls or few floors: a pearl WHITE hairline inside a logo RED (#FF3045) border.',
    'Use one consistent white-and-color pair per architectural volume. Distinguish a low retail podium from the high tower above it. No orange, gold or amber strokes.',
    'Trace only visible roof perimeters, major roof steps, vertical exterior corners and visible wall bases. Follow the actual perspective and stop at occlusions.',
    'Use crisp continuous thin lines (about 2 px at 1440 px width) with a narrow halo matching the assigned blue or red. Keep the colored edge visible around the fine white core. Preserve facade textures, windows and natural shadows.',
    'Do not outline window grids, roof equipment, roads, vehicles, foliage, paths or lawns. No wireframe-only render, labels, text, pins, radar rings, compass, UI, borders or watermark.',
  ].filter(Boolean).join(' ')
}

// Shared by the interactive API and the explicit preset generation script.
export async function generateSceneCover(options: SceneOptions, req: GenerateRequestBody) {
  const { projectRoot, apiKey, baseUrl = DEFAULT_BASE_URL } = options
  const { geohash } = req
  if (!/^[a-z0-9]{1,12}$/i.test(geohash)) throw new Error('无效的点位编码')
  const cached = getCachedItem(projectRoot, geohash)
  if (cached?.hasClassifiedOutline) return cached

  const dir = ensureGeneratedDir(projectRoot)
  const filename = `${geohash}_${COVER_STYLE}.png`
  const target = path.join(dir, filename)
  // Reuse a completed download if the previous manifest write was interrupted.
  if (!fs.existsSync(target)) {
    // Some locations have only a cyan-v1 render. Edit that in place visually,
    // keeping the previous file on disk until and after the new image is cached.
    const base = path.join(dir, `${geohash}_base.png`)
    const original = fs.existsSync(base) || !cached
      ? base
      : path.join(dir, path.basename(cached.imageUrl.split('?')[0]))
    const editExisting = fs.existsSync(original)
    const source = editExisting
      ? pngDataUrl(original)
      : req.satelliteBase64?.startsWith('data:image/')
        ? req.satelliteBase64
        : await fetchFallbackSatelliteBase64(req.lng, req.lat)
    if (!source) throw new Error('未获取到卫星底图，请稍后重试')

    const style = path.join(projectRoot, 'public', 'style-boss-neon.png')
    const images = [source]
    if (fs.existsSync(style)) images.push(pngDataUrl(style))
    const url = await callGrsaiSingleShot({
      apiKey,
      baseUrl,
      prompt: scenePrompt(editExisting, images.length === 2),
      images,
    })
    await downloadImageToFile(url, target)
  }

  const item: SceneCoverManifestItem = {
    geohash,
    lng: cached?.lng ?? req.lng,
    lat: cached?.lat ?? req.lat,
    city: cached?.city || req.city || '',
    district: cached?.district || req.district || '',
    imageUrl: `/generated/${filename}`,
    hasClassifiedOutline: true,
    roadLanesUV: cached?.roadLanesUV ?? req.roadLanesUV,
    generatedAt: new Date().toISOString().slice(0, 10),
    model: MODEL_NAME,
  }
  const latest = readManifest(dir)
  latest[geohash] = item
  writeManifest(dir, latest)
  return item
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

export function createSceneCoverMiddleware(options: SceneOptions) {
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

      const item = getCachedItem(options.projectRoot, geohash)
      const job = activeJobs.get(geohash)
      if (job?.status === 'RUNNING') {
        const elapsedSec = (Date.now() - job.startedAt) / 1000
        sendJson(res, 200, {
          status: 'RUNNING',
          percent: Math.min(96, 10 + Math.floor(elapsedSec)),
          message: '正在按建筑特征生成白蓝、白红描边…',
          item,
        })
      } else if (job?.status === 'ERROR') {
        activeJobs.delete(geohash)
        sendJson(res, 200, { status: 'ERROR', error: job.error, item })
      } else {
        sendJson(res, 200, item
          ? { status: 'READY', cacheStatus: 'CDN_HIT', percent: 100, item }
          : { status: 'MISS', cacheStatus: 'MISS', item: null })
      }
      return
    }

    // Only an explicit POST can start a paid request.
    if (req.method === 'POST') {
      try {
        const body = JSON.parse(await readJsonBody(req)) as GenerateRequestBody
        const { geohash } = body
        if (typeof geohash !== 'string' || !/^[a-z0-9]{1,12}$/i.test(geohash)) {
          sendJson(res, 400, { status: 'ERROR', error: '无效的点位编码' })
          return
        }
        const cached = getCachedItem(options.projectRoot, geohash)
        if (cached?.hasClassifiedOutline) {
          sendJson(res, 200, { status: 'READY', cacheStatus: 'CDN_HIT', item: cached })
          return
        }
        if (!options.apiKey) {
          sendJson(res, 500, { status: 'ERROR', error: 'GRSAI_API_KEY not configured on server' })
          return
        }
        if (activeJobs.get(geohash)?.status !== 'RUNNING') {
          const job: ActiveJobState = { status: 'RUNNING', startedAt: Date.now() }
          activeJobs.set(geohash, job)
          generateSceneCover(options, body).then(
            () => activeJobs.delete(geohash),
            (err) => {
              job.status = 'ERROR'
              job.error = err instanceof Error ? err.message : String(err)
            },
          )
        }
        sendJson(res, 202, { status: 'RUNNING', item: cached })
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
