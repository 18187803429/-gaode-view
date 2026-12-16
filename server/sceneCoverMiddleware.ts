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
  amap3DBase64?: string
  roadLanesUV?: SceneCoverManifestItem['roadLanesUV']
}

interface ActiveJobState {
  status: 'RUNNING' | 'ERROR'
  error?: string
  startedAt: number
}

const DEFAULT_BASE_URL = 'https://grsai.dakka.com.cn'
const MODEL_NAME = 'gpt-image-2.6'

const COVER_STYLE = 'amap3d-building-v3'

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

function isMapCapture(source: unknown): source is string {
  return typeof source === 'string' && /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(source)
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

export function getCachedItem(projectRoot: string, geohash: string, allowLegacy = false): SceneCoverManifestItem | null {
  const dir = ensureGeneratedDir(projectRoot)
  const hit = readManifest(dir)[geohash]
  if (!hit) return null
  const imageUrl = hit.imageUrl.split('?')[0]
  const current = imageUrl === `/generated/${geohash}_${COVER_STYLE}.png`
  if (!current && !allowLegacy) return null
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
    hasClassifiedOutline: current,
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

function scenePrompt(hasStyleRef: boolean) {
  return [
    'Use image 1, an oblique AMap 3D map, as the sole geometry reference. Lock its center, camera, scale and perspective. Preserve every building footprint, relative height, roof shape, setback and occlusion. Do not add, merge, relocate or remove buildings.',
    'Preserve street directions, intersections, plazas and green spaces. Keep the bright sunny miniature 3D city treatment with lush green trees and clean dark asphalt with white lane markings.',
    hasStyleRef
      ? 'Match image 2 ONLY for building materials, details, stroke colors, line weight and glow. Ignore its camera, composition and layout.'
      : '',
    'Render towers with blue-grey reflective glass curtain walls, fine regular window grids, subtle sky reflections and silver stepped flat roofs with recessed roof details. Give low blocks broad silver or graphite roofs, short concrete facades and repeated bays. Preserve sunlit faces, natural shadows and window detail.',
    'Use luminous turquoise cyan (#28E5F4) for towers and high-rise blocks, warm amber-orange (#FFA343) for low commercial buildings, podiums and warehouses. Choose by architecture, independent of distance. Keep one hue per volume, separating a tower from its podium.',
    'Trace only visible roof perimeters, major roof steps, exterior vertical corners and exposed wall bases. Follow perspective precisely and stop at occlusions. Use continuous fine lines about 2 px at 1440 px width, a brighter core of the same hue and a tight soft halo. No heavy white borders or red strokes.',
    'Do not outline windows, roof equipment, roads, vehicles, foliage, paths or lawns. Deliver one full-color 4:3 city map. No wireframe-only render, labels, text, pins, radar rings, compass, UI, borders or watermark.',
  ].filter(Boolean).join(' ')
}

// Shared by the interactive API and the explicit preset generation script.
export async function generateSceneCover(options: SceneOptions, req: GenerateRequestBody) {
  const { projectRoot, apiKey, baseUrl = DEFAULT_BASE_URL } = options
  const { geohash } = req
  if (!/^[a-z0-9]{1,12}$/i.test(geohash)) throw new Error('无效的点位编码')
  const cached = getCachedItem(projectRoot, geohash)
  if (cached) return cached

  const dir = ensureGeneratedDir(projectRoot)
  const filename = `${geohash}_${COVER_STYLE}.png`
  const target = path.join(dir, filename)
  // Reuse a completed download if the previous manifest write was interrupted.
  if (!fs.existsSync(target)) {
    const source = req.amap3DBase64
    if (!isMapCapture(source)) throw new Error('缺少高德 3D 底图，请等待地图加载后重试')

    const style = path.join(projectRoot, 'public', 'style-boss-neon.png')
    const images = [source]
    if (fs.existsSync(style)) images.push(pngDataUrl(style))
    const url = await callGrsaiSingleShot({
      apiKey,
      baseUrl,
      prompt: scenePrompt(images.length === 2),
      images,
    })
    await downloadImageToFile(url, target)
  }

  const item: SceneCoverManifestItem = {
    geohash,
    lng: req.lng,
    lat: req.lat,
    city: req.city || '',
    district: req.district || '',
    imageUrl: `/generated/${filename}`,
    hasClassifiedOutline: true,
    roadLanesUV: req.roadLanesUV,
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

      // Keep pre-3D covers available only for the offline demo.
      const item = getCachedItem(options.projectRoot, geohash, urlObj.searchParams.has('offline'))
      const job = activeJobs.get(geohash)
      if (job?.status === 'RUNNING') {
        const elapsedSec = (Date.now() - job.startedAt) / 1000
        sendJson(res, 200, {
          status: 'RUNNING',
          percent: Math.min(96, 10 + Math.floor(elapsedSec)),
          message: '正在精绘建筑和青蓝、橙金描边…',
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
        if (cached) {
          sendJson(res, 200, { status: 'READY', cacheStatus: 'CDN_HIT', item: cached })
          return
        }
        if (!isMapCapture(body.amap3DBase64)) {
          sendJson(res, 400, { status: 'ERROR', error: '缺少高德 3D 底图，请等待地图加载后重试' })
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
