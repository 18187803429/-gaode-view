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
  canUpgrade?: boolean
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

const COVER_STYLE = 'amap3d-detail-v6'
const PREVIOUS_STYLE = 'amap3d-silhouette-v5'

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

export function getCachedItem(
  projectRoot: string,
  geohash: string,
  mode: 'display' | 'offline' | 'latest' = 'display',
): SceneCoverManifestItem | null {
  const dir = ensureGeneratedDir(projectRoot)
  const hit = readManifest(dir)[geohash]
  if (!hit) return null
  const imageUrl = hit.imageUrl.split('?')[0]
  const current = imageUrl === `/generated/${geohash}_${COVER_STYLE}.png`
  // v5 uses the same 3D projection, lane data and silhouette rules. Keep it
  // for display and batch cache checks until a user requests a new render.
  const previous = imageUrl === `/generated/${geohash}_${PREVIOUS_STYLE}.png`
  if (!current && mode !== 'offline' && !(previous && mode === 'display')) return null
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
    hasClassifiedOutline: current || previous,
    canUpgrade: previous && mode === 'display',
  }
}

interface SceneOptions {
  projectRoot: string
  apiKey: string
  baseUrl?: string
}

// The map controls layout, the swatch controls building design, the example controls stroke placement.
const SCENE_PROMPT = [
  'Restyle Image 1 (AMap 3D geometry) to look like an uninterrupted full-screen 4:3 view of the very same stylized miniature city game as Image 2. Image 2 is the primary art direction: closely match its building designs, facade texture scale, colors, softness, lighting and fine luminous line quality. Use Image 1 for the exact camera, street graph, traffic lines, parks, water, building masses, heights, roof shapes and occlusions. Do not copy the layout of Image 2.',
  'Stylized miniature city simulation in clear daylight. Use crisp hand-painted game textures, deep petrol-blue shadows, silver-blue midtones and soft directional light. Clear air, no fog, white veil, washed-out highlights or full-frame bloom. Keep miniature green tree clusters. Avoid photographic realism, mirrored clouds, gritty noise and harsh black shadows.',
  'Finish every visible building, including low halls and podiums. No blank white massing models. On towers, group fine blue glass panes into vertical bays with alternating cool reflections, recessed mullions and a few tiny warm window pixels. Give low buildings shaded entrances and window bands. On curved shopping centers, wrap recessed ribbon windows around each tier, following the actual footprint and openings.',
  'Break up broad empty roofs with small groups of recessed skylights, subtle panel tones, screened service cores or planted terraces. Vary the arrangement by roof size and leave breathing room. Avoid repeated identical slabs and roof clutter. Keep the original silhouette unchanged. Model all these details through material tones and contact shadows only, without edge strokes or glow.',
  'Image 3 is the reference for stroke placement ONLY. Ignore its camera and layout. Follow its clean contours even when Image 2 contains extra strokes. Apply the luminous line ONLY to the outer silhouette of each whole building, like a game object selection shader. Use the exterior boundary of one solid screen-space mask combining roof, walls and attachments. Draw one continuous delicate rim where the building ends against its surroundings, stopping at occlusions. Never draw a line with the same building on both sides. A rooftop must never form a closed luminous loop. Leave the front lip where a silver roof meets its own facade unlit. Interior details stay unlit. No outlining of roof-to-wall seams, wall corners, roof insets, terraces, courtyards, windows, floors, equipment or individual faces. No wireframe.',
  'Every rim has a fine pearl WHITE (#FFFFFF) core inside a slightly wider colored edge with a tight soft glow like Image 2. About 2 pixels total at 1440px. Sample the AMap block hues for the colored edge. Cool blue or lavender blocks get luminous sky BLUE (#00BFFF) plus WHITE. Warm tan or pink blocks get coral RED (#FF4057) plus WHITE. For neutral blocks use blue-white for towers and red-white for low buildings. Keep the color on the thin rim only.',
  'Use natural charcoal asphalt and white lane markings. Preserve only the existing narrow AMap traffic lines in their original colors and positions. No outlines or glow on roads, plots, paths, vehicles, vegetation or water. No colored road fills. No text, pins, labels, rings, interface, compass, watermark or borders.',
].join(' ')

// Shared by the interactive API and the explicit preset generation script.
export async function generateSceneCover(options: SceneOptions, req: GenerateRequestBody) {
  const { projectRoot, apiKey, baseUrl = DEFAULT_BASE_URL } = options
  const { geohash } = req
  if (!/^[a-z0-9]{1,12}$/i.test(geohash)) throw new Error('无效的点位编码')
  const cached = getCachedItem(projectRoot, geohash, 'latest')
  if (cached) return cached

  const dir = ensureGeneratedDir(projectRoot)
  const filename = `${geohash}_${COVER_STYLE}.png`
  const target = path.join(dir, filename)
  // Reuse a completed download if the previous manifest write was interrupted.
  if (!fs.existsSync(target)) {
    const source = req.amap3DBase64
    if (!isMapCapture(source)) throw new Error('缺少高德 3D 底图，请等待地图加载后重试')

    const references = ['style-boss-neon.png', 'style-building-silhouette.png'].map(filename => {
      const file = path.join(projectRoot, 'public', filename)
      return `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`
    })
    const url = await callGrsaiSingleShot({
      apiKey,
      baseUrl,
      prompt: SCENE_PROMPT,
      images: [source, ...references],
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
      const item = getCachedItem(options.projectRoot, geohash, urlObj.searchParams.has('offline') ? 'offline' : 'display')
      const job = activeJobs.get(geohash)
      if (job?.status === 'RUNNING') {
        const elapsedSec = (Date.now() - job.startedAt) / 1000
        sendJson(res, 200, {
          status: 'RUNNING',
          percent: Math.min(96, 10 + Math.floor(elapsedSec)),
          message: '正在为建筑外轮廓添加蓝白、红白细描边…',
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
        const cached = getCachedItem(options.projectRoot, geohash, 'latest')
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
