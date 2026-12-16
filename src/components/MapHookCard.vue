<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AMapLoader from '@amap/amap-jsapi-loader'
import * as THREE from 'three'
import {
  ChevronRight,
  Sparkles,
  Radar,
  Loader2,
  CheckCircle2,
  Eye,
  RotateCcw,
  Star,
  X,
  Wand2,
} from 'lucide-vue-next'
import CompassDial from './CompassDial.vue'
import {
  CATEGORY_META,
  buildAnalysisConclusion,
  getCompetitorsWithinRadius,
  type CompetitorCategory,
  type CompetitorStore,
  type CoverRoadLaneUV,
  type RoadFlowTrack,
  type TargetStore,
} from '../data/storeAnalysis'
import {
  fetchRealAmapRoadPolylines,
  getFallbackLanesForGeohash,
  hasCalibratedCoverRoadLanes,
  projectAmapRoadsToUV,
} from '../services/amapRoadNetwork'
import { analyzeCoverRoadSurface, type RoadSurfaceAnalysis } from '../utils/roadDetector'
import { toLocalMeters } from '../utils/geo'
import { getCategoryIconSvg, svgToDataUrl } from '../utils/markerIcons'
import {
  applyRadarTheme,
  createBuildingEdgeOutlineOverlay,
  createCompetitorRippleMaterial,
  createCyanRadarMaterial,
  createFlowArcMaterial,
  createGoldReticleMaterial,
  createTargetLightPillar,
  type RadarThemeKey,
} from '../three/radarShaders'
import {
  createInstancedTrafficSystem,
  type TrafficSystemHandle,
  type TrafficTrackInput,
} from '../three/trafficCars'
import {
  inspectOrResumeCoverPipeline,
  triggerExplicitDualGeneration,
  type CoverPipelineProgress,
} from '../services/realScenePipeline'
import { createWeather3DSystem, type Weather3DHandle } from '../three/weatherEffect'
import { buildWeatherInfo, type LiveWeatherInfo } from '../services/amapWeather'

const props = withDefaults(
  defineProps<{
    store: TargetStore
    radarTheme?: RadarThemeKey
    weather?: LiveWeatherInfo
  }>(),
  {
    radarTheme: 'sky-coral',
  },
)

const emit = defineEmits<{
  openFullscreen: []
  'update:radarTheme': [theme: RadarThemeKey]
}>()

const containerRef = ref<HTMLDivElement | null>(null)
const amapBackdropRef = ref<HTMLDivElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const coverImgRef = ref<HTMLImageElement | null>(null)

const webglFallback = ref(false)
const forceShowRawAmap = ref(false)
const amapBackdropReady = ref(false)
const selectedPoi = ref<CompetitorStore | null>(null)
const isHoveringPoi = ref(false)

// Interactive Compass Sway (rigid unified 3D plane tilt — cars & outlines NEVER drift off roads!)
const swayEnabled = ref(true)
const compassRotation = ref(0)
const swayTransform = ref('scale(1.09) rotateX(0deg) rotateY(0deg) rotateZ(0deg) translate3d(0px, 0px, 0px)')
let pointerTiltX = 0 // -1..1
let pointerTiltY = 0 // -1..1
let swayImpulse = 0
let smoothSwayX = 0
let smoothSwayY = 0
let smoothRotX = 0
let smoothRotY = 0
let smoothRoll = 0

interface PoiAnchorPos {
  left: number
  top: number
  placement: 'top' | 'bottom'
  arrowOffset: number
}
const poiAnchor = ref<PoiAnchorPos>({ left: 160, top: 120, placement: 'top', arrowOffset: 0 })

const pipelineState = ref<CoverPipelineProgress>({
  phase: 'amap-instant',
  percent: 0,
  statusLabel: '检查本地缓存...',
  needsManualTrigger: false,
  asset: null,
})

const activeWeather = computed<LiveWeatherInfo>(
  () => props.weather ?? buildWeatherInfo('rain', props.store.city),
)
const conclusion500 = computed(() => buildAnalysisConclusion(props.store, 500))
const competitors500 = computed(() => getCompetitorsWithinRadius(props.store, 500))
const showAiCover = computed(
  () =>
    (pipelineState.value.phase === 'ai-ready' || pipelineState.value.phase === 'ai-step2') &&
    Boolean(pipelineState.value.asset?.imageUrl) &&
    !forceShowRawAmap.value,
)

interface PinRecord {
  store: CompetitorStore
  px: number
  pz: number
  angle: number
  normRadius: number
  baseY: number
  sprite: THREE.Sprite
  stemMesh: THREE.Mesh
  rippleMesh: THREE.Mesh
  rippleMat: THREE.ShaderMaterial
  boost: number
  hitProgress: number
  hitCooldown: number
}

/* eslint-disable @typescript-eslint/no-explicit-any */
let amapBgInstance: any = null
let cancelPipeline: (() => void) | null = null

let renderer: THREE.WebGLRenderer | null = null
let scene: THREE.Scene | null = null
let camera: THREE.PerspectiveCamera | null = null
let trafficSystem: TrafficSystemHandle | null = null
let weatherSystem: Weather3DHandle | null = null
let radarMat: THREE.ShaderMaterial | null = null
let buildingEdgeMat: THREE.ShaderMaterial | null = null
let buildingEdgeTex: THREE.Texture | null = null
let buildingBaseTex: THREE.Texture | null = null
let targetPillarMat: THREE.ShaderMaterial | null = null
let liveAmapRoadTracks: RoadFlowTrack[] = []
let goldReticleMat: THREE.ShaderMaterial | null = null
let targetPinSprite: THREE.Sprite | null = null
let poiArcMesh: THREE.Mesh | null = null
let poiArcMat: THREE.ShaderMaterial | null = null
let selectedRecord: PinRecord | null = null
let centerWorld = new THREE.Vector3(0, 0, 0)
// Sized to fill ~80% of the map container width while strictly representing the 500m radius
const radarRadius = 5.55
let pinRecords: PinRecord[] = []
let competitorGroup: THREE.Group | null = null
let categoryTextures: Record<CompetitorCategory, THREE.Texture> | null = null
let sharedRippleGeo: THREE.PlaneGeometry | null = null
let sharedStemGeo: THREE.CylinderGeometry | null = null

let rafId = 0
let resizeObserver: ResizeObserver | null = null
let intersectionObserver: IntersectionObserver | null = null
let isDocumentHidden = false
let isInViewport = true
let startTime = 0
let lastTime = 0
let currentImgAspect = 1600 / 1000
let currentRoadAnalysis: RoadSurfaceAnalysis | null = null
const disposables: Array<() => void> = []

function screenUvToImageUv(
  screenU: number,
  screenV: number,
  containerAspect: number,
  imgAspect: number,
): [number, number] {
  if (containerAspect > imgAspect) {
    const visibleV = imgAspect / containerAspect
    const vMin = (1 - visibleV) * 0.5
    return [screenU, vMin + screenV * visibleV]
  }
  const visibleU = containerAspect / imgAspect
  const uMin = (1 - visibleU) * 0.5
  return [uMin + screenU * visibleU, screenV]
}

function imageUvToScreenUv(
  imgU: number,
  imgV: number,
  containerAspect: number,
  imgAspect: number,
): [number, number] {
  if (containerAspect > imgAspect) {
    const visibleV = imgAspect / containerAspect
    const vMin = (1 - visibleV) * 0.5
    return [imgU, (imgV - vMin) / visibleV]
  }
  const visibleU = containerAspect / imgAspect
  const uMin = (1 - visibleU) * 0.5
  return [(imgU - uMin) / visibleU, imgV]
}

function unprojectScreenUvToGround(
  screenU: number,
  screenV: number,
  cam: THREE.PerspectiveCamera,
): THREE.Vector3 {
  const raycaster = new THREE.Raycaster()
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0)
  const ndc = new THREE.Vector2(screenU * 2 - 1, 1 - screenV * 2)
  raycaster.setFromCamera(ndc, cam)
  const hit = new THREE.Vector3()
  raycaster.ray.intersectPlane(ground, hit)
  return hit
}

function createTextureFromSvg(svg: string): THREE.Texture {
  const texture = new THREE.Texture()
  const img = new Image()
  img.onload = () => {
    texture.image = img
    texture.colorSpace = THREE.SRGBColorSpace
    texture.needsUpdate = true
  }
  img.src = svgToDataUrl(svg)
  disposables.push(() => texture.dispose())
  return texture
}

function createTargetLabelTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 320
  canvas.height = 96
  const ctx = canvas.getContext('2d')!

  ctx.shadowColor = 'rgba(15, 23, 42, 0.28)'
  ctx.shadowBlur = 12
  ctx.shadowOffsetY = 4

  // Reference-matched chamfered warm-gold tech plate ("目标门店")
  const x = 22
  const y = 14
  const w = 276
  const h = 58
  const c = 13

  const traceChamfer = () => {
    ctx.beginPath()
    ctx.moveTo(x + c, y)
    ctx.lineTo(x + w - c, y)
    ctx.lineTo(x + w, y + c)
    ctx.lineTo(x + w, y + h - c)
    ctx.lineTo(x + w - c, y + h)
    ctx.lineTo(x + c, y + h)
    ctx.lineTo(x, y + h - c)
    ctx.lineTo(x, y + c)
    ctx.closePath()
  }

  traceChamfer()
  const bgGrad = ctx.createLinearGradient(0, y, 0, y + h)
  bgGrad.addColorStop(0, 'rgba(255, 253, 245, 0.98)')
  bgGrad.addColorStop(1, 'rgba(254, 243, 215, 0.97)')
  ctx.fillStyle = bgGrad
  ctx.fill()

  ctx.shadowColor = 'transparent'
  ctx.lineWidth = 3.5
  ctx.strokeStyle = '#e59a24'
  ctx.stroke()

  // Downward golden pointer caret
  ctx.beginPath()
  ctx.moveTo(151, y + h)
  ctx.lineTo(169, y + h)
  ctx.lineTo(160, y + h + 10)
  ctx.closePath()
  ctx.fillStyle = '#e59a24'
  ctx.fill()

  ctx.font = '700 32px "PingFang SC", "Microsoft YaHei", sans-serif'
  ctx.fillStyle = '#78350f'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('目标门店', 160, y + h / 2 + 1)
  void text

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  disposables.push(() => tex.dispose())
  return tex
}

async function initAmapBackdrop() {
  const host = amapBackdropRef.value
  const apiKey = (import.meta.env.VITE_AMAP_JS_KEY || '').trim()
  if (!host || !apiKey) return

  window._AMapSecurityConfig = {
    serviceHost: `${window.location.origin}/_AMapService`,
  }

  try {
    const AMap = await AMapLoader.load({
      key: apiKey,
      version: '2.0',
      plugins: ['AMap.Buildings'],
    })
    if (!amapBackdropRef.value) return

    amapBgInstance = new AMap.Map(amapBackdropRef.value, {
      viewMode: '3D',
      pitch: 46,
      rotation: -8,
      zoom: 16.4,
      center: props.store.lngLat,
      mapStyle: 'amap://styles/normal',
      showBuildingBlock: true,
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

    const satLayer = new AMap.TileLayer.Satellite({ zIndex: 2 })
    const roadLayer = new AMap.TileLayer.RoadNet({ zIndex: 3, opacity: 0.75 })
    amapBgInstance.add([satLayer, roadLayer])
    amapBackdropReady.value = true
    refreshRealAmapRoadsForCard()
  } catch (err) {
    console.warn('Stage-1 AMap backdrop skipped:', err)
  }
}

async function refreshRealAmapRoadsForCard() {
  const targetId = props.store.id
  const tracks = await fetchRealAmapRoadPolylines(props.store)
  if (props.store.id !== targetId) return
  liveAmapRoadTracks = tracks
  if (camera && containerRef.value) {
    const aspect =
      Math.max(containerRef.value.clientWidth, 280) /
      Math.max(containerRef.value.clientHeight, 200)
    buildTrafficLayer(camera, aspect)
  }
}

function getActiveProjectedLanes(containerAspect: number): {
  lanes: CoverRoadLaneUV[]
  alreadyScreenSpace: boolean
} {
  // When showing Stage-1 real AMap satellite backdrop, project REAL AMap Driving polylines directly!
  if (!showAiCover.value && amapBgInstance && containerRef.value && liveAmapRoadTracks.length > 0) {
    const w = containerRef.value.clientWidth
    const h = containerRef.value.clientHeight
    const projected = projectAmapRoadsToUV(amapBgInstance, liveAmapRoadTracks, w, h)
    if (projected.length > 0) {
      return { lanes: projected, alreadyScreenSpace: true }
    }
  }
  // Stage-2 AI 3D image: prefer verified asphalt calibration, or auto-detected straight asphalt avenues from base.png!
  const gh = props.store.geohash
  let coverLanes: CoverRoadLaneUV[]
  if (hasCalibratedCoverRoadLanes(gh)) {
    coverLanes = getFallbackLanesForGeohash(gh)
  } else if (currentRoadAnalysis && currentRoadAnalysis.detectedLanes.length > 0) {
    coverLanes = currentRoadAnalysis.detectedLanes
  } else {
    coverLanes = getFallbackLanesForGeohash(gh)
  }
  void containerAspect
  return { lanes: coverLanes, alreadyScreenSpace: false }
}

function buildTrafficLayer(cam: THREE.PerspectiveCamera, containerAspect: number) {
  if (!scene) return
  if (trafficSystem) {
    scene.remove(trafficSystem.group)
    trafficSystem.dispose()
    trafficSystem = null
  }

  const { lanes, alreadyScreenSpace } = getActiveProjectedLanes(containerAspect)
  const tracks: TrafficTrackInput[] = lanes.map((lane) => {
    const pts = lane.points.map(([u, v]) => {
      if (alreadyScreenSpace) {
        return unprojectScreenUvToGround(u, v, cam)
      }
      const [su, sv] = imageUvToScreenUv(u, v, containerAspect, currentImgAspect)
      return unprojectScreenUvToGround(su, sv, cam)
    })
    return {
      points: pts,
      carCount: lane.carCount,
      speed: lane.speed,
      // Tight realistic lane offset so miniature vehicles stay squarely inside painted asphalt lanes
      laneOffset: lane.laneOffset * 6.5,
    }
  })

  const projVec = new THREE.Vector3()
  const activeAnalysis = showAiCover.value ? currentRoadAnalysis : null
  const visibilityTest = activeAnalysis
    ? (worldPos: THREE.Vector3): number => {
        projVec.set(worldPos.x, 0, worldPos.z).project(cam)
        const su = projVec.x * 0.5 + 0.5
        const sv = -projVec.y * 0.5 + 0.5
        const [iu, iv] = screenUvToImageUv(su, sv, containerAspect, currentImgAspect)
        return activeAnalysis.sampleRoadClearance(iu, iv)
      }
    : undefined

  trafficSystem = createInstancedTrafficSystem({
    tracks,
    carScale: 0.235,
    upAxis: 'y',
    groundElevation: 0.012,
    visibilityTest,
  })
  scene.add(trafficSystem.group)
}

function updateSelectedPoiAnchor(rec: PinRecord | null) {
  const container = containerRef.value
  if (!rec || !container || !camera) return
  const rect = container.getBoundingClientRect()
  const projected = rec.sprite.position.clone().project(camera)
  const sx = (projected.x * 0.5 + 0.5) * rect.width
  const sy = (-projected.y * 0.5 + 0.5) * rect.height

  // Clamp horizontally so the refined 224px POI card never overflows map edges
  const halfW = 116
  const clampedX = Math.max(halfW, Math.min(rect.width - halfW, sx))
  const arrowOffset = Math.max(-84, Math.min(84, sx - clampedX))
  const placement: 'top' | 'bottom' = sy > 138 ? 'top' : 'bottom'
  const anchorY = placement === 'top' ? Math.max(54, sy - 22) : Math.min(rect.height - 118, sy + 24)

  poiAnchor.value = {
    left: clampedX,
    top: anchorY,
    placement,
    arrowOffset,
  }
}

function clearPoiArc() {
  if (poiArcMesh && scene) {
    scene.remove(poiArcMesh)
    poiArcMesh.geometry.dispose()
    poiArcMat?.dispose()
    poiArcMesh = null
    poiArcMat = null
  }
}

function selectPoi(rec: PinRecord | null) {
  clearPoiArc()
  selectedRecord = rec
  selectedPoi.value = rec?.store ?? null
  if (!rec || !scene) return

  updateSelectedPoiAnchor(rec)

  const startPt = new THREE.Vector3(rec.px, rec.baseY, rec.pz)
  const endPt = new THREE.Vector3(centerWorld.x, 0.72, centerWorld.z)
  const dist = startPt.distanceTo(endPt)
  const midPt = new THREE.Vector3(
    (startPt.x + endPt.x) * 0.5,
    Math.max(1.55, Math.min(2.6, 1.15 + dist * 0.34)),
    (startPt.z + endPt.z) * 0.5,
  )
  const curve = new THREE.QuadraticBezierCurve3(startPt, midPt, endPt)
  const tubeGeo = new THREE.TubeGeometry(curve, 44, 0.055, 8, false)
  const meta = CATEGORY_META[rec.store.category]
  poiArcMat = createFlowArcMaterial(meta.glowColor)
  poiArcMesh = new THREE.Mesh(tubeGeo, poiArcMat)
  poiArcMesh.renderOrder = 16
  scene.add(poiArcMesh)
}

function findHitPoi(clientX: number, clientY: number, hitRadiusPx = 28): PinRecord | null {
  const container = containerRef.value
  if (!container || !camera || pinRecords.length === 0) return null

  const rect = container.getBoundingClientRect()
  const clickX = clientX - rect.left
  const clickY = clientY - rect.top

  let closest: PinRecord | null = null
  let minDist = hitRadiusPx
  const projected = new THREE.Vector3()

  for (const rec of pinRecords) {
    projected.copy(rec.sprite.position).project(camera)
    if (projected.z > 1) continue
    const sx = (projected.x * 0.5 + 0.5) * rect.width
    const sy = (-projected.y * 0.5 + 0.5) * rect.height
    const d = Math.hypot(sx - clickX, sy - clickY)
    if (d < minDist) {
      minDist = d
      closest = rec
    }
  }
  return closest
}

function handleStageClick(ev: MouseEvent) {
  const hit = findHitPoi(ev.clientX, ev.clientY, 30)
  if (hit) {
    selectPoi(hit)
  } else {
    selectPoi(null)
  }
}

function handleStagePointerMove(ev: PointerEvent) {
  if (ev.pointerType !== 'mouse') return
  isHoveringPoi.value = Boolean(findHitPoi(ev.clientX, ev.clientY, 26))
  if (swayEnabled.value && containerRef.value) {
    const rect = containerRef.value.getBoundingClientRect()
    pointerTiltX = ((ev.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2
    pointerTiltY = ((ev.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2
  }
}

function handleStagePointerLeave() {
  isHoveringPoi.value = false
  pointerTiltX = 0
  pointerTiltY = 0
}

function handleDeviceOrientation(ev: DeviceOrientationEvent) {
  if (!swayEnabled.value) return
  if (typeof ev.gamma === 'number' && typeof ev.beta === 'number') {
    pointerTiltX = Math.max(-1, Math.min(1, ev.gamma / 28))
    pointerTiltY = Math.max(-1, Math.min(1, (ev.beta - 42) / 28))
  }
}

function toggleCompassSway() {
  swayEnabled.value = !swayEnabled.value
  if (swayEnabled.value) {
    // Immediate playful sway impulse so tapping the compass feels tactile right away
    swayImpulse = 1.0
  } else {
    pointerTiltX = 0
    pointerTiltY = 0
  }
}

function rebuildCompetitorPins() {
  if (!scene || !competitorGroup || !categoryTextures || !sharedRippleGeo || !sharedStemGeo) return

  selectPoi(null)

  for (const rec of pinRecords) {
    competitorGroup.remove(rec.sprite)
    competitorGroup.remove(rec.stemMesh)
    competitorGroup.remove(rec.rippleMesh)
    ;(rec.sprite.material as THREE.SpriteMaterial).dispose()
    ;(rec.stemMesh.material as THREE.MeshBasicMaterial).dispose()
    rec.rippleMat.dispose()
  }
  pinRecords = []

  const visibleCompetitors = competitors500.value.slice(0, 22)
  for (let i = 0; i < visibleCompetitors.length; i++) {
    const store = visibleCompetitors[i]
    const { east, north } = toLocalMeters(props.store.lngLat, store.lngLat)
    const normX = Math.max(-0.88, Math.min(0.88, east / 500))
    const normZ = Math.max(-0.88, Math.min(0.88, -north / 500))

    const px = centerWorld.x + normX * radarRadius * 0.92
    const pz = centerWorld.z + normZ * radarRadius * 0.92
    const angle = Math.atan2(-normZ, normX)
    const normRadius = Math.min(0.94, Math.hypot(normX, normZ) * 0.92)

    const meta = CATEGORY_META[store.category]
    const rippleMat = createCompetitorRippleMaterial(meta.color)
    rippleMat.uniforms.uPhase.value = (i * 0.27) % 1
    const rippleMesh = new THREE.Mesh(sharedRippleGeo, rippleMat)
    rippleMesh.position.set(px, 0.045, pz)
    rippleMesh.renderOrder = 4
    competitorGroup.add(rippleMesh)

    // Crisp translucent white-tinted pin stem anchoring icon cleanly to ground center dot (reference match)
    const stemMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffffff'),
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    })
    const stemMesh = new THREE.Mesh(sharedStemGeo, stemMat)
    const baseY = store.relation === 'direct' ? 0.56 : 0.46
    stemMesh.position.set(px, 0.04, pz)
    stemMesh.scale.set(1, baseY - 0.14, 1)
    stemMesh.renderOrder = 9
    competitorGroup.add(stemMesh)

    const spriteMat = new THREE.SpriteMaterial({
      map: categoryTextures[store.category],
      transparent: true,
      depthTest: false,
      opacity: 0.96,
    })
    const sprite = new THREE.Sprite(spriteMat)
    const baseSize = store.relation === 'direct' ? 0.66 : 0.58
    sprite.scale.set(baseSize, baseSize, 1)
    sprite.position.set(px, baseY, pz)
    sprite.renderOrder = 10 + (store.relation === 'direct' ? 2 : 0)
    competitorGroup.add(sprite)

    pinRecords.push({
      store,
      px,
      pz,
      angle,
      normRadius,
      baseY,
      sprite,
      stemMesh,
      rippleMesh,
      rippleMat,
      boost: 0,
      hitProgress: 1,
      hitCooldown: 0,
    })
  }
}

function syncBuildingOutlineCoverUv(containerAspect: number) {
  if (!buildingEdgeMat) return
  if (containerAspect > currentImgAspect) {
    const visibleV = currentImgAspect / containerAspect
    buildingEdgeMat.uniforms.uUvScale.value.set(1, visibleV)
    buildingEdgeMat.uniforms.uUvOffset.value.set(0, (1 - visibleV) * 0.5)
  } else {
    const visibleU = containerAspect / currentImgAspect
    buildingEdgeMat.uniforms.uUvScale.value.set(visibleU, 1)
    buildingEdgeMat.uniforms.uUvOffset.value.set((1 - visibleU) * 0.5, 0)
  }
}

let edgeLoadToken = 0

/**
 * Pre-bakes a high-resolution isotropic 3-channel coaxial neon field (R=Core, G=Blue Wrapper, B=Neon Halo)
 * with Trilinear Anisotropic Mipmaps so diagonal 3D building lines render 100% RULER-STRAIGHT & SILKY SMOOTH
 * (zero sub-pixel skipping, zero staircase beads / dashed artifacts!).
 */
function buildCoaxialNeonEdgeTexture(rawImg: HTMLImageElement): THREE.Texture {
  const w = rawImg.naturalWidth || 1448
  const h = rawImg.naturalHeight || 1086

  const cleanCanvas = document.createElement('canvas')
  cleanCanvas.width = w
  cleanCanvas.height = h
  const cleanCtx = cleanCanvas.getContext('2d', { willReadFrequently: true })!
  cleanCtx.drawImage(rawImg, 0, 0, w, h)

  // Strip faint interior roof wisps/mullions while keeping bright primary straight 3D prism edges smooth
  const imgData = cleanCtx.getImageData(0, 0, w, h)
  const d = imgData.data
  for (let i = 0; i < d.length; i += 4) {
    const luma = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114
    const v = Math.max(0, Math.min(255, ((luma - 142) / 72) * 255))
    d[i] = v
    d[i + 1] = v
    d[i + 2] = v
    d[i + 3] = 255
  }
  cleanCtx.putImageData(imgData, 0, 0)

  const blurPass = (radiusPx: number): Uint8ClampedArray => {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const ctx = c.getContext('2d', { willReadFrequently: true })!
    ctx.fillStyle = '#000000'
    ctx.fillRect(0, 0, w, h)
    ctx.filter = `blur(${radiusPx}px)`
    ctx.drawImage(cleanCanvas, 0, 0, w, h)
    return ctx.getImageData(0, 0, w, h).data
  }

  const coreBuf = blurPass(0.9)
  const sheathBuf = blurPass(2.5)
  const haloBuf = blurPass(6.0)

  const outCanvas = document.createElement('canvas')
  outCanvas.width = w
  outCanvas.height = h
  const outCtx = outCanvas.getContext('2d')!
  const outImg = outCtx.createImageData(w, h)
  const out = outImg.data

  for (let i = 0; i < out.length; i += 4) {
    out[i] = Math.min(255, coreBuf[i] * 1.55) // R: fine pure-white straight core
    out[i + 1] = Math.min(255, sheathBuf[i] * 3.15) // G: crisp solid blue wrapper around core
    out[i + 2] = Math.min(255, haloBuf[i] * 4.6) // B: soft neon-blue outer aura
    out[i + 3] = 255
  }
  outCtx.putImageData(outImg, 0, 0)

  const tex = new THREE.CanvasTexture(outCanvas)
  tex.generateMipmaps = true
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.anisotropy = renderer ? renderer.capabilities.getMaxAnisotropy() : 8
  tex.needsUpdate = true
  return tex
}

function loadEdgeMaskTexture(edgeUrl: string | null) {
  if (!buildingEdgeMat) return
  const token = ++edgeLoadToken
  if (!edgeUrl) {
    buildingEdgeMat.uniforms.uHasEdgeMask.value = 0
    return
  }
  const img = new Image()
  img.crossOrigin = 'anonymous'
  img.onload = () => {
    if (token !== edgeLoadToken || !buildingEdgeMat) return
    const tex = buildCoaxialNeonEdgeTexture(img)
    buildingEdgeTex?.dispose()
    buildingEdgeTex = tex
    buildingEdgeMat.uniforms.uEdgeMaskTex.value = tex
    buildingEdgeMat.uniforms.uHasEdgeMask.value = 1
  }
  img.src = edgeUrl
}

function attachBaseTextureToOutline(img: HTMLImageElement) {
  if (!buildingEdgeMat) return
  buildingBaseTex?.dispose()
  const tex = new THREE.Texture(img)
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = false
  tex.needsUpdate = true
  buildingBaseTex = tex
  buildingEdgeMat.uniforms.uBaseTex.value = tex
  buildingEdgeMat.uniforms.uBaseTexSize.value.set(img.naturalWidth || 1443, img.naturalHeight || 1090)
  buildingEdgeMat.uniforms.uHasBaseTex.value = 1
}

async function captureCurrentAmapSatellite(): Promise<{
  base64: string | null
  roadLanesUV: CoverRoadLaneUV[]
}> {
  await new Promise((r) => window.setTimeout(r, 950))
  const host = amapBackdropRef.value
  const container = containerRef.value
  let base64: string | null = null
  if (host) {
    const amapCanvas = host.querySelector('canvas') as HTMLCanvasElement | null
    if (amapCanvas && amapCanvas.width > 0 && amapCanvas.height > 0) {
      try {
        const dataUrl = amapCanvas.toDataURL('image/jpeg', 0.85)
        if (dataUrl && dataUrl.length > 2000) base64 = dataUrl
      } catch {
        base64 = null
      }
    }
  }
  const roadLanesUV =
    amapBgInstance && container && liveAmapRoadTracks.length > 0
      ? projectAmapRoadsToUV(
          amapBgInstance,
          liveAmapRoadTracks,
          container.clientWidth,
          container.clientHeight,
        )
      : []
  return { base64, roadLanesUV }
}

function initThreeScene() {
  const container = containerRef.value
  const canvas = canvasRef.value
  if (!container || !canvas) return

  const width = Math.max(container.clientWidth, 300)
  const height = Math.max(container.clientHeight, 220)
  const aspect = width / height

  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'high-performance',
    })
  } catch {
    webglFallback.value = true
    return
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(width, height, false)
  renderer.outputColorSpace = THREE.SRGBColorSpace

  scene = new THREE.Scene()
  camera = new THREE.PerspectiveCamera(36, aspect, 0.1, 120)
  camera.position.set(0, 12.2, 13.4)
  camera.lookAt(0, 0, 0)
  camera.updateMatrixWorld()

  const ambient = new THREE.AmbientLight(0xffffff, 1.35)
  const sun = new THREE.DirectionalLight(0xfff6e0, 1.75)
  sun.position.set(10, 18, 8)
  scene.add(ambient, sun)

  const [centerSU, centerSV] = imageUvToScreenUv(0.5, 0.52, aspect, currentImgAspect)
  centerWorld = unprojectScreenUvToGround(centerSU, centerSV, camera)

  // 0. Digital-Twin Dedicated Dual-Image 3D Building Edge Wireframe + LiDAR Scan Shader
  const buildingOutline = createBuildingEdgeOutlineOverlay(props.radarTheme)
  buildingEdgeMat = buildingOutline.material
  syncBuildingOutlineCoverUv(aspect)
  scene.add(buildingOutline.mesh)
  disposables.push(buildingOutline.dispose)

  if (pipelineState.value.asset?.edgeImageUrl) {
    loadEdgeMaskTexture(pipelineState.value.asset.edgeImageUrl)
  }
  if (coverImgRef.value && coverImgRef.value.complete && coverImgRef.value.naturalWidth > 0) {
    attachBaseTextureToOutline(coverImgRef.value)
  }

  // 1. Clean ground radar disc (no outer 3D wave fence or floating wave ribbon)
  const radarGeo = new THREE.PlaneGeometry(radarRadius * 2, radarRadius * 2)
  radarGeo.rotateX(-Math.PI / 2)
  radarMat = createCyanRadarMaterial(props.radarTheme)
  const radarMesh = new THREE.Mesh(radarGeo, radarMat)
  radarMesh.position.set(centerWorld.x, 0.03, centerWorld.z)
  radarMesh.renderOrder = 2
  scene.add(radarMesh)
  disposables.push(() => {
    radarGeo.dispose()
    radarMat?.dispose()
  })

  // 2. Reference-grade 3-ring golden-amber HUD reticle + vertical holographic light pillar
  const reticleGeo = new THREE.PlaneGeometry(2.85, 2.85)
  reticleGeo.rotateX(-Math.PI / 2)
  goldReticleMat = createGoldReticleMaterial()
  const reticleMesh = new THREE.Mesh(reticleGeo, goldReticleMat)
  reticleMesh.position.set(centerWorld.x, 0.055, centerWorld.z)
  reticleMesh.renderOrder = 3
  scene.add(reticleMesh)
  disposables.push(() => {
    reticleGeo.dispose()
    goldReticleMat?.dispose()
  })

  const pillar = createTargetLightPillar('y', props.radarTheme)
  targetPillarMat = pillar.material
  pillar.mesh.position.set(centerWorld.x, 0.06, centerWorld.z)
  pillar.mesh.scale.set(1.15, 2.35, 1.15)
  scene.add(pillar.mesh)
  disposables.push(pillar.dispose)

  // 3. Target Store official mascot marker (/center.png) + "目标门店" badge
  const textureLoader = new THREE.TextureLoader()
  const targetCenterTex = textureLoader.load('/center.png')
  targetCenterTex.colorSpace = THREE.SRGBColorSpace
  disposables.push(() => targetCenterTex.dispose())

  const targetPinMat = new THREE.SpriteMaterial({
    map: targetCenterTex,
    transparent: true,
    depthTest: false,
  })
  targetPinSprite = new THREE.Sprite(targetPinMat)
  targetPinSprite.scale.set(1.52, 1.52 * (170 / 159), 1)
  targetPinSprite.position.set(centerWorld.x, 1.02, centerWorld.z)
  targetPinSprite.renderOrder = 14
  scene.add(targetPinSprite)
  disposables.push(() => targetPinMat.dispose())

  const labelTex = createTargetLabelTexture(props.store.name)
  const labelMat = new THREE.SpriteMaterial({
    map: labelTex,
    transparent: true,
    depthTest: false,
  })
  const labelSprite = new THREE.Sprite(labelMat)
  labelSprite.scale.set(1.95, 0.58, 1)
  labelSprite.position.set(centerWorld.x, 2.22, centerWorld.z)
  labelSprite.renderOrder = 15
  scene.add(labelSprite)
  disposables.push(() => labelMat.dispose())

  // 4. Competitor pins group
  categoryTextures = {
    hotpot: createTextureFromSvg(getCategoryIconSvg('hotpot', 64)),
    spicy: createTextureFromSvg(getCategoryIconSvg('spicy', 64)),
    noodle: createTextureFromSvg(getCategoryIconSvg('noodle', 64)),
    bbq: createTextureFromSvg(getCategoryIconSvg('bbq', 64)),
  }
  // Compact water-ripple plane: crisp jewel-like base rings at rest, expands cleanly when swept!
  sharedRippleGeo = new THREE.PlaneGeometry(1.22, 1.22)
  sharedRippleGeo.rotateX(-Math.PI / 2)
  sharedStemGeo = new THREE.CylinderGeometry(0.018, 0.032, 1.0, 8, 1, true)
  sharedStemGeo.translate(0, 0.5, 0)
  disposables.push(() => {
    sharedRippleGeo?.dispose()
    sharedStemGeo?.dispose()
  })

  competitorGroup = new THREE.Group()
  scene.add(competitorGroup)
  rebuildCompetitorPins()

  // 5. Bidirectional 3D InstancedMesh traffic flow
  buildTrafficLayer(camera, aspect)

  // 6. Real-time 3D Weather Particle Layer
  weatherSystem = createWeather3DSystem(activeWeather.value.mode)
  scene.add(weatherSystem.group)

  startTime = performance.now()
  lastTime = startTime
  const TAU = Math.PI * 2

  const animate = (now: number) => {
    rafId = requestAnimationFrame(animate)
    if (isDocumentHidden || !isInViewport || !renderer || !scene || !camera) {
      lastTime = now
      return
    }

    const elapsed = (now - startTime) / 1000
    const dt = (now - lastTime) / 1000
    lastTime = now

    const sweepAngle = (elapsed * 0.58) % TAU
    const revealVal = Math.min(1, elapsed / 0.9)
    if (radarMat) {
      radarMat.uniforms.uTime.value = elapsed
      radarMat.uniforms.uSweepAngle.value = sweepAngle
      radarMat.uniforms.uReveal.value = revealVal
    }
    if (buildingEdgeMat) {
      buildingEdgeMat.uniforms.uTime.value = elapsed
      buildingEdgeMat.uniforms.uSweepAngle.value = sweepAngle
      const targetOp = showAiCover.value ? 1.0 : 0.0
      buildingEdgeMat.uniforms.uOpacity.value +=
        (targetOp - buildingEdgeMat.uniforms.uOpacity.value) * Math.min(1, dt * 7)
    }
    if (targetPillarMat) {
      targetPillarMat.uniforms.uTime.value = elapsed
    }
    if (goldReticleMat) {
      goldReticleMat.uniforms.uTime.value = elapsed
    }
    if (poiArcMat) {
      poiArcMat.uniforms.uTime.value = elapsed
    }

    // Rigid unified 3D sway (wait briefly until AMap locks initial layout size, then sway as 1 flat layer!)
    const canSway = swayEnabled.value && elapsed > 0.35
    swayImpulse = Math.max(0, swayImpulse - dt * 1.4)
    const boost = 1 + swayImpulse * 1.2
    const targetX = canSway ? (Math.sin(elapsed * 0.9) * 8.0 + pointerTiltX * 6.5) * boost : 0
    const targetY = canSway ? (Math.cos(elapsed * 0.68) * 4.5 + pointerTiltY * 4.2) * boost : 0
    const targetRotY = canSway ? (Math.sin(elapsed * 0.9) * 3.8 + pointerTiltX * 3.5) * boost : 0
    const targetRotX = canSway ? (Math.cos(elapsed * 0.68) * 2.6 - pointerTiltY * 2.6) * boost : 0
    const targetRoll = canSway ? (Math.sin(elapsed * 0.9) * 1.3 + pointerTiltX * 1.0) * boost : 0

    const lerp = Math.min(1, dt * 5.2)
    smoothSwayX += (targetX - smoothSwayX) * lerp
    smoothSwayY += (targetY - smoothSwayY) * lerp
    smoothRotX += (targetRotX - smoothRotX) * lerp
    smoothRotY += (targetRotY - smoothRotY) * lerp
    smoothRoll += (targetRoll - smoothRoll) * lerp

    compassRotation.value = smoothRotY * 3.4
    swayTransform.value = `scale(1.09) rotateX(${smoothRotX.toFixed(2)}deg) rotateY(${smoothRotY.toFixed(2)}deg) rotateZ(${smoothRoll.toFixed(2)}deg) translate3d(${smoothSwayX.toFixed(1)}px, ${smoothSwayY.toFixed(1)}px, 0px)`

    if (targetPinSprite) {
      if (elapsed < 0.85) {
        const t = elapsed / 0.85
        const bounce = 1 + Math.sin(t * Math.PI * 2.5) * Math.exp(-t * 4.5) * 0.25
        const dropY = 3.2 * (1 - Math.min(1, t * 1.4)) * (1 - Math.min(1, t * 1.4))
        targetPinSprite.position.y = 1.02 + dropY + (bounce - 1) * 0.45
      } else {
        targetPinSprite.position.y = 1.02 + Math.sin(elapsed * 2.6) * 0.08
      }
    }

    const activePoiId = selectedPoi.value?.id ?? null

    for (const rec of pinRecords) {
      const isSelected = rec.store.id === activePoiId
      rec.hitCooldown = Math.max(0, rec.hitCooldown - dt)

      // Strictly trigger ONLY at the exact moment the rotating radar sweep line touches this POI!
      // Both shader angle and rec.angle use atan2(-dz, dx), so diff=0 is the exact leading line.
      const angleDiff = (((sweepAngle - rec.angle) % TAU) + TAU) % TAU
      const lineTouch = angleDiff < 0.14

      if (isSelected) {
        rec.boost = 1.15
        rec.hitProgress = (elapsed * 0.45) % 1
      } else if (lineTouch && rec.hitCooldown <= 0) {
        rec.boost = 1.15
        rec.hitProgress = 0.05
        rec.hitCooldown = 5.0
      } else {
        rec.boost = Math.max(0, rec.boost - dt * 0.52)
        rec.hitProgress = Math.min(1, rec.hitProgress + dt * 0.56)
      }

      rec.rippleMat.uniforms.uTime.value = elapsed
      rec.rippleMat.uniforms.uBoost.value = rec.boost
      rec.rippleMat.uniforms.uHitProgress.value = rec.hitProgress

      // Keep original neat base size when idle, expand & brighten cleanly when touched by rotating line
      const rippleScale = isSelected ? 1.48 : 0.85 + rec.boost * 0.65
      rec.rippleMesh.scale.set(rippleScale, 1, rippleScale)

      const liftY = rec.baseY + rec.boost * (isSelected ? 0.24 : 0.15)
      rec.sprite.position.y = liftY
      rec.stemMesh.scale.set(1, Math.max(0.15, liftY - 0.14), 1)
      const scaleFactor = isSelected ? 1.28 : 1 + rec.boost * 0.16
      const baseScale = rec.store.relation === 'direct' ? 0.66 : 0.58
      rec.sprite.scale.set(baseScale * scaleFactor, baseScale * scaleFactor, 1)
    }

    const weatherSpeedFactor =
      activeWeather.value.mode === 'rain'
        ? 0.76
        : activeWeather.value.mode === 'snow'
          ? 0.65
          : 1.0
    trafficSystem?.update(dt * weatherSpeedFactor)
    weatherSystem?.update(dt, elapsed)
    renderer.render(scene, camera)
  }

  rafId = requestAnimationFrame(animate)

  resizeObserver = new ResizeObserver(() => {
    if (!containerRef.value || !renderer || !camera) return
    const w = Math.max(containerRef.value.clientWidth, 280)
    const h = Math.max(containerRef.value.clientHeight, 200)
    const nextAspect = w / h
    camera.aspect = nextAspect
    camera.updateProjectionMatrix()
    renderer.setSize(w, h, false)
    syncBuildingOutlineCoverUv(nextAspect)
    buildTrafficLayer(camera, nextAspect)
    if (selectedRecord) {
      updateSelectedPoiAnchor(selectedRecord)
    }
  })
  resizeObserver.observe(container)

  intersectionObserver = new IntersectionObserver(
    (entries) => {
      isInViewport = entries[0]?.isIntersecting ?? true
    },
    { threshold: 0.05 },
  )
  intersectionObserver.observe(container)
}

function applyPipelineProgress(next: CoverPipelineProgress) {
  pipelineState.value = next
  if (next.asset?.edgeImageUrl) {
    loadEdgeMaskTexture(next.asset.edgeImageUrl)
  } else {
    loadEdgeMaskTexture(null)
  }
}

/**
 * Checks disk cache or resumes an in-flight job ONLY (0 API credits spent!).
 */
function inspectCurrentStoreCache() {
  cancelPipeline?.()
  forceShowRawAmap.value = false
  startTime = performance.now()
  loadEdgeMaskTexture(null)
  cancelPipeline = inspectOrResumeCoverPipeline(props.store, applyPipelineProgress)
}

/**
 * Explicitly triggered by user click: generates at most 2 images (1 base + 1 edge) for this location.
 */
function handleManualGenerateDual() {
  if (pipelineState.value.phase === 'ai-step1' || pipelineState.value.phase === 'ai-step2') return
  cancelPipeline?.()
  forceShowRawAmap.value = false
  cancelPipeline = triggerExplicitDualGeneration(
    props.store,
    applyPipelineProgress,
    captureCurrentAmapSatellite,
  )
}

/**
 * Pure local visual cross-fade replay (0 API calls, 0 credits!).
 */
function replayLocalCrossFade() {
  if (!pipelineState.value.asset) return
  forceShowRawAmap.value = true
  startTime = performance.now()
  window.setTimeout(() => {
    forceShowRawAmap.value = false
  }, 650)
}

function toggleCompareRawAmap() {
  forceShowRawAmap.value = !forceShowRawAmap.value
}

function handleVisibilityChange() {
  isDocumentHidden = document.hidden
  if (!isDocumentHidden) {
    lastTime = performance.now()
  }
}

function onCoverImageLoad() {
  const img = coverImgRef.value
  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    currentImgAspect = img.naturalWidth / img.naturalHeight
    currentRoadAnalysis = analyzeCoverRoadSurface(img)
    attachBaseTextureToOutline(img)
    if (camera && containerRef.value) {
      const aspect =
        Math.max(containerRef.value.clientWidth, 280) /
        Math.max(containerRef.value.clientHeight, 200)
      syncBuildingOutlineCoverUv(aspect)
      buildTrafficLayer(camera, aspect)
    }
  }
}

watch(showAiCover, () => {
  if (camera && containerRef.value) {
    const aspect =
      Math.max(containerRef.value.clientWidth, 280) /
      Math.max(containerRef.value.clientHeight, 200)
    buildTrafficLayer(camera, aspect)
  }
})

watch(
  () => activeWeather.value.mode,
  (nextMode) => {
    weatherSystem?.setMode(nextMode)
  },
)

watch(
  () => props.radarTheme,
  (nextTheme) => {
    applyRadarTheme(nextTheme, {
      radarMat,
      pillarMat: targetPillarMat,
    })
  },
)

watch(
  () => props.store.id,
  () => {
    if (amapBgInstance) {
      amapBgInstance.setCenter(props.store.lngLat, true)
    }
    liveAmapRoadTracks = []
    currentRoadAnalysis = null
    rebuildCompetitorPins()
    inspectCurrentStoreCache()
    refreshRealAmapRoadsForCard()
  },
)

onMounted(() => {
  document.addEventListener('visibilitychange', handleVisibilityChange)
  window.addEventListener('deviceorientation', handleDeviceOrientation)
  initAmapBackdrop()
  initThreeScene()
  inspectCurrentStoreCache()
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  window.removeEventListener('deviceorientation', handleDeviceOrientation)
  cancelPipeline?.()
  cancelAnimationFrame(rafId)
  resizeObserver?.disconnect()
  intersectionObserver?.disconnect()
  clearPoiArc()
  trafficSystem?.dispose()
  weatherSystem?.dispose()
  weatherSystem = null
  for (const rec of pinRecords) {
    ;(rec.sprite.material as THREE.SpriteMaterial).dispose()
    ;(rec.stemMesh.material as THREE.MeshBasicMaterial).dispose()
    rec.rippleMat.dispose()
  }
  buildingEdgeTex?.dispose()
  buildingEdgeTex = null
  buildingBaseTex?.dispose()
  buildingBaseTex = null
  disposables.forEach((fn) => fn())
  disposables.length = 0
  renderer?.dispose()
  amapBgInstance?.destroy()
  amapBgInstance = null
  renderer = null
  scene = null
  camera = null
})
</script>

<template>
  <div class="hook-card-wrapper">
    <section class="hook-card" aria-label="商圈开店实景雷达地图，可点击餐饮 POI 查看信息">
      <!-- Pure, Uncluttered 3D Map Stage (ONLY top legend + interactive sway compass + anchored POI tooltip!) -->
      <div
        class="scene-stage"
        :class="{ 'is-poi-hover': isHoveringPoi }"
        ref="containerRef"
        @click="handleStageClick"
        @pointermove="handleStagePointerMove"
        @pointerleave="handleStagePointerLeave"
      >
        <!-- Synchronized 3D Sway Layer (map + blue building outlines + weather + Three.js cars/radar sway as 1 unit!) -->
        <div class="stage-sway-layer" :style="{ transform: swayTransform }">
          <!-- Layer 0 (Stage 1): Instant Real AMap 3D Satellite Backdrop -->
          <div
            ref="amapBackdropRef"
            class="amap-stage1-backdrop"
            :style="{ filter: activeWeather.mapFilter }"
          ></div>

          <!-- Layer 1 (Stage 2): Geohash-Cached AI Real-Scene Cover -->
          <img
            v-if="pipelineState.asset"
            ref="coverImgRef"
            :src="pipelineState.asset.imageUrl"
            :style="{ filter: activeWeather.mapFilter }"
            alt="AI 实景写实重绘街区"
            class="city-cover-img"
            :class="{ 'is-visible': showAiCover }"
            @load="onCoverImageLoad"
          />

          <!-- Weather Atmospheric On-Map Layer -->
          <div class="weather-atmosphere" :class="activeWeather.overlayClass"></div>

          <!-- Layer 2: Continuous Three.js WebGL2 Layer (Steady Blue Building Outlines + Radar + Weather + Cars + POIs) -->
          <canvas v-if="!webglFallback" ref="canvasRef" class="three-overlay"></canvas>

          <div v-else class="fallback-radar">
            <div class="fallback-ring"></div>
            <div class="fallback-pin">{{ store.name }}</div>
          </div>
        </div>

        <!-- Soft airy edge blend -->
        <div class="stage-vignette"></div>

        <!-- Top-Left Frosted Crystal Bento HUD (Key Analysis Conclusion Highlights) -->
        <div class="top-conclusion-hud" @click.stop>
          <div class="hud-score-medallion">
            <div class="medallion-num">
              {{ conclusion500.score }}<small>分</small>
            </div>
            <span class="medallion-grade">{{ conclusion500.grade }}级</span>
          </div>
          <div class="hud-body">
            <div class="hud-row-main">
              <span class="hud-chip chip-danger">
                <i class="chip-dot"></i>
                同类火锅 <b>{{ conclusion500.directCount }}家</b>
              </span>
              <span class="hud-chip chip-neutral">
                最近 <b>{{ conclusion500.nearestDirect?.distanceMeters ?? '--' }}m</b>
              </span>
            </div>
            <div class="hud-row-sub">
              <span>500m <b>{{ conclusion500.totalCount }}家</b></span>
              <span class="hud-dot">·</span>
              <span>均价 <b>¥{{ conclusion500.avgDirectPrice ?? 103 }}</b></span>
              <span class="hud-opp-pill">
                空档 ¥{{ store.plannedAvgPrice - 12 }}-{{ store.plannedAvgPrice + 15 }}
              </span>
            </div>
          </div>
        </div>

        <!-- Clean Borderless Interactive Compass (tap to sway/recenter 3D map, no border & no text label) -->
        <div class="top-right-compass" @click.stop>
          <CompassDial
            :rotation="compassRotation"
            :size="38"
            interactive
            @reset="toggleCompassSway"
          />
        </div>

        <!-- Executive Frosted Floating POI Inspection Card right over the clicked marker! -->
        <transition name="bubble-pop">
          <div
            v-if="selectedPoi"
            class="poi-map-bubble"
            :class="`place-${poiAnchor.placement}`"
            :style="{
              left: `${poiAnchor.left}px`,
              top: `${poiAnchor.top}px`,
              '--poi-accent': CATEGORY_META[selectedPoi.category].color,
            }"
            @click.stop
          >
            <div class="bubble-head">
              <span
                class="poi-cat-pill"
                :style="{ backgroundColor: CATEGORY_META[selectedPoi.category].color }"
              >
                {{ CATEGORY_META[selectedPoi.category].shortLabel }}
              </span>
              <strong class="bubble-title">{{ selectedPoi.name }}</strong>
              <span
                class="poi-rel-badge"
                :class="selectedPoi.relation === 'direct' ? 'is-direct' : 'is-indirect'"
              >
                {{ selectedPoi.relation === 'direct' ? '直接竞品' : '互补引流' }}
              </span>
              <button
                type="button"
                class="poi-close-btn"
                aria-label="关闭门店详情"
                @click.stop="selectPoi(null)"
              >
                <X :size="11" />
              </button>
            </div>

            <div class="bubble-stats-grid">
              <div class="b-stat">
                <span class="b-stat-val">{{ selectedPoi.distanceMeters }}<small>m</small></span>
                <span class="b-stat-lbl">直线距离</span>
              </div>
              <div class="b-stat-divider"></div>
              <div class="b-stat">
                <span class="b-stat-val is-amber">
                  <Star :size="10" fill="#f59e0b" color="#f59e0b" />
                  {{ selectedPoi.rating }}
                </span>
                <span class="b-stat-lbl">口碑评分</span>
              </div>
              <div class="b-stat-divider"></div>
              <div class="b-stat">
                <span class="b-stat-val">
                  {{ selectedPoi.avgPrice ? `¥${selectedPoi.avgPrice}` : '--' }}
                </span>
                <span class="b-stat-lbl">人均消费</span>
              </div>
            </div>

            <div class="bubble-sub">
              <span class="poi-tag">
                <i
                  class="poi-tag-dot"
                  :style="{ backgroundColor: CATEGORY_META[selectedPoi.category].color }"
                ></i>
                {{ selectedPoi.tag }}
              </span>
              <span class="poi-walk-hint">
                约 {{ Math.max(1, Math.round(selectedPoi.distanceMeters / 75)) }} 分钟步行
              </span>
            </div>

            <span
              class="bubble-arrow"
              :style="{ transform: `translateX(calc(-50% + ${poiAnchor.arrowOffset}px)) rotate(45deg)` }"
            ></span>
          </div>
        </transition>
      </div>

      <!-- Summary & "看结论" CTA moved cleanly BELOW the map! -->
      <div class="hook-below-footer">
        <div class="hook-metrics">
          <div class="hook-title-row">
            <span class="grade-tag">
              <Sparkles :size="12" />
              选址评分 {{ conclusion500.score }} · {{ conclusion500.grade }}
            </span>
            <span class="district-text">{{ store.district }}</span>
          </div>
          <p class="hook-headline">
            500m 扫描 <strong>{{ conclusion500.totalCount }}</strong> 家 · 直接竞品
            <strong class="danger-num">{{ conclusion500.directCount }}</strong> 家 · 最近
            <strong>{{ conclusion500.nearestDirect?.distanceMeters ?? '--' }}m</strong>
          </p>
        </div>

        <button type="button" class="cta-btn" @click="emit('openFullscreen')">
          <Radar :size="14" />
          <span>看结论</span>
          <ChevronRight :size="15" />
        </button>
      </div>
    </section>

    <!-- Theme & Plan B Interactive Control Bar -->
    <div class="planb-status-bar">
      <div class="theme-switcher">
        <button
          type="button"
          class="theme-pill"
          :class="{ active: radarTheme === 'sky-coral' }"
          @click="emit('update:radarTheme', 'sky-coral')"
        >
          <i class="swatch swatch-sky"></i>冰青蓝白
        </button>
        <button
          type="button"
          class="theme-pill"
          :class="{ active: radarTheme === 'red-gold' }"
          @click="emit('update:radarTheme', 'red-gold')"
        >
          <i class="swatch swatch-red"></i>暖金沙盘
        </button>
      </div>

      <div class="planb-actions">
        <button
          v-if="pipelineState.needsManualTrigger"
          type="button"
          class="planb-gen-btn"
          @click="handleManualGenerateDual"
        >
          <Wand2 :size="11" />
          <span>生成实景双图 (2张)</span>
        </button>
        <template v-else-if="pipelineState.asset">
          <button
            type="button"
            class="planb-mini-btn"
            :class="{ active: forceShowRawAmap }"
            @click="toggleCompareRawAmap"
          >
            <Eye :size="11" />
            <span>{{ forceShowRawAmap ? '切回精绘' : '对比卫星' }}</span>
          </button>
          <button type="button" class="planb-mini-btn" @click="replayLocalCrossFade">
            <RotateCcw :size="11" />
            <span>重演</span>
          </button>
        </template>
      </div>
    </div>

    <div class="cache-footnote">
      <CheckCircle2 v-if="pipelineState.phase === 'ai-ready'" :size="12" class="status-ok-icon" />
      <Loader2
        v-else-if="pipelineState.phase === 'ai-step1' || pipelineState.phase === 'ai-step2'"
        :size="12"
        class="spin-icon status-busy-icon"
      />
      <span>
        {{
          forceShowRawAmap
            ? `对比中：阶段 1 真实高德卫星底图 (${store.geohash})`
            : pipelineState.statusLabel
        }}
        <template v-if="pipelineState.phase === 'ai-step1' || pipelineState.phase === 'ai-step2'">
          ({{ pipelineState.percent }}%)
        </template>
      </span>
    </div>
  </div>
</template>

<style scoped>
.hook-card-wrapper {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.hook-card {
  position: relative;
  width: 100%;
  border-radius: 20px;
  overflow: hidden;
  background: #ffffff;
  box-shadow:
    0 12px 30px -10px rgba(225, 29, 72, 0.14),
    0 4px 14px rgba(15, 23, 42, 0.06),
    0 0 0 1px rgba(255, 240, 240, 0.95);
  -webkit-tap-highlight-color: transparent;
}

.scene-stage {
  position: relative;
  width: 100%;
  aspect-ratio: 4 / 3.15;
  overflow: hidden;
  background: #f1f5f9;
  cursor: default;
  perspective: 960px;
}

.scene-stage.is-poi-hover {
  cursor: pointer;
}

.stage-sway-layer {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  transform-origin: center center;
  transform-style: flat;
  isolation: isolate;
  will-change: transform;
}

.top-right-compass {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 7;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.amap-stage1-backdrop {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  z-index: 1;
  pointer-events: none;
  transition: filter 0.6s ease;
}

.city-cover-img {
  position: absolute;
  inset: 0;
  z-index: 2;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0;
  transition: opacity 0.72s cubic-bezier(0.22, 1, 0.36, 1), filter 0.6s ease;
  pointer-events: none;
  user-select: none;
}

.city-cover-img.is-visible {
  opacity: 1;
}

/* On-Map Atmospheric Weather Overlay */
.weather-atmosphere {
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  transition: background 0.6s ease, opacity 0.6s ease;
}

.weather-overlay-sunny {
  background:
    radial-gradient(circle at 86% 12%, rgba(255, 224, 130, 0.42) 0%, rgba(255, 193, 7, 0.12) 34%, transparent 64%),
    linear-gradient(125deg, rgba(255, 243, 196, 0.18) 0%, transparent 48%, rgba(255, 214, 102, 0.08) 100%);
}

.weather-overlay-rain {
  background:
    linear-gradient(180deg, rgba(148, 179, 206, 0.28) 0%, rgba(100, 132, 165, 0.16) 55%, rgba(71, 98, 128, 0.24) 100%);
}

.weather-overlay-cloudy {
  background:
    radial-gradient(ellipse at 25% 22%, rgba(255, 255, 255, 0.42) 0%, transparent 56%),
    radial-gradient(ellipse at 78% 36%, rgba(226, 232, 240, 0.38) 0%, transparent 58%);
  animation: cloudDrift 14s ease-in-out infinite alternate;
}

@keyframes cloudDrift {
  0% {
    transform: translateX(-4%) scale(1.04);
  }
  100% {
    transform: translateX(5%) scale(1.06);
  }
}

.weather-overlay-snow {
  background:
    linear-gradient(180deg, rgba(224, 242, 254, 0.34) 0%, rgba(186, 230, 253, 0.14) 50%, rgba(241, 245, 249, 0.32) 100%);
}

.stage-vignette {
  position: absolute;
  inset: 0;
  z-index: 3;
  pointer-events: none;
  background:
    linear-gradient(
      to bottom,
      rgba(255, 255, 255, 0.28) 0%,
      transparent 20%,
      transparent 82%,
      rgba(255, 255, 255, 0.22) 100%
    );
}

.three-overlay {
  position: absolute;
  inset: 0;
  z-index: 4;
  width: 100%;
  height: 100%;
  pointer-events: none;
}

/* Top-Left Frosted Crystal Bento HUD (high-craft executive site insights) */
.top-conclusion-hud {
  position: absolute;
  top: 9px;
  left: 9px;
  z-index: 6;
  max-width: calc(100% - 62px);
  padding: 5px 8px 5px 5px;
  border-radius: 14px;
  background: linear-gradient(135deg, rgba(255, 255, 255, 0.88), rgba(255, 250, 250, 0.82));
  backdrop-filter: blur(16px) saturate(1.45);
  -webkit-backdrop-filter: blur(16px) saturate(1.45);
  border: 1px solid rgba(255, 255, 255, 0.94);
  box-shadow:
    0 8px 24px -6px rgba(15, 23, 42, 0.16),
    0 2px 6px rgba(225, 29, 72, 0.08),
    inset 0 1px 0 rgba(255, 255, 255, 0.85);
  display: flex;
  align-items: center;
  gap: 7px;
}

.hud-score-medallion {
  flex-shrink: 0;
  min-width: 38px;
  padding: 3px 6px;
  border-radius: 10px;
  background: linear-gradient(145deg, #ff2e3b 0%, #ff6340 100%);
  box-shadow:
    0 4px 10px rgba(255, 51, 66, 0.32),
    inset 0 1px 0 rgba(255, 255, 255, 0.38);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  line-height: 1;
  color: #ffffff;
}

.medallion-num {
  font-size: 13px;
  font-weight: 800;
  letter-spacing: -0.02em;
  font-variant-numeric: tabular-nums;
}

.medallion-num small {
  font-size: 8.5px;
  font-weight: 700;
  margin-left: 0.5px;
  opacity: 0.92;
}

.medallion-grade {
  margin-top: 2px;
  padding: 1px 4px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.22);
  font-size: 8.5px;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.hud-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.hud-row-main {
  display: flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.hud-chip {
  display: inline-flex;
  align-items: center;
  gap: 3.5px;
  padding: 1.5px 6px;
  border-radius: 6px;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.3;
}

.hud-chip.chip-danger {
  background: rgba(255, 241, 242, 0.92);
  border: 1px solid rgba(254, 205, 211, 0.75);
  color: #475569;
}

.hud-chip.chip-danger b {
  color: #e11d48;
  font-weight: 800;
}

.chip-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: #ff3b30;
  box-shadow: 0 0 0 2px rgba(255, 59, 48, 0.18);
  flex-shrink: 0;
}

.hud-chip.chip-neutral {
  background: rgba(241, 245, 249, 0.88);
  border: 1px solid rgba(226, 232, 240, 0.8);
  color: #475569;
}

.hud-chip.chip-neutral b {
  color: #0f172a;
  font-weight: 800;
}

.hud-row-sub {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 9.8px;
  color: #64748b;
  white-space: nowrap;
  overflow: hidden;
}

.hud-row-sub b {
  color: #1e293b;
  font-weight: 700;
}

.hud-dot {
  color: #cbd5e1;
}

.hud-opp-pill {
  padding: 0.5px 5px;
  border-radius: 5px;
  background: linear-gradient(135deg, #fff7ed, #ffedd5);
  border: 1px solid rgba(251, 146, 60, 0.32);
  color: #c2410c;
  font-weight: 700;
  font-size: 9.5px;
}

/* Executive Frosted Floating POI Inspection Card */
.poi-map-bubble {
  --poi-accent: #ff3b30;
  position: absolute;
  z-index: 9;
  width: 224px;
  padding: 9px 10px;
  border-radius: 15px;
  background:
    radial-gradient(130% 75% at 0% 0%, color-mix(in srgb, var(--poi-accent) 13%, transparent) 0%, transparent 68%),
    rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(16px) saturate(1.4);
  -webkit-backdrop-filter: blur(16px) saturate(1.4);
  border: 1px solid rgba(255, 255, 255, 0.96);
  box-shadow:
    0 16px 34px -8px rgba(15, 23, 42, 0.26),
    0 4px 12px rgba(15, 23, 42, 0.08),
    0 0 0 1px rgba(15, 23, 42, 0.06);
}

.poi-map-bubble.place-top {
  transform: translate(-50%, -100%);
}

.poi-map-bubble.place-bottom {
  transform: translate(-50%, 0);
}

.bubble-arrow {
  position: absolute;
  left: 50%;
  width: 11px;
  height: 11px;
  background: rgba(255, 255, 255, 0.97);
  pointer-events: none;
}

.poi-map-bubble.place-top .bubble-arrow {
  bottom: -6px;
  border-right: 1px solid rgba(15, 23, 42, 0.08);
  border-bottom: 1px solid rgba(15, 23, 42, 0.08);
}

.poi-map-bubble.place-bottom .bubble-arrow {
  top: -6px;
  border-left: 1px solid rgba(15, 23, 42, 0.08);
  border-top: 1px solid rgba(15, 23, 42, 0.08);
}

.bubble-head {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-bottom: 7px;
}

.poi-cat-pill {
  padding: 2px 6px;
  border-radius: 6px;
  color: #ffffff;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.02em;
  box-shadow: 0 2px 6px color-mix(in srgb, var(--poi-accent) 36%, transparent);
  flex-shrink: 0;
}

.bubble-title {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 800;
  color: #0f172a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.poi-rel-badge {
  flex-shrink: 0;
  padding: 1.5px 5px;
  border-radius: 5px;
  font-size: 9px;
  font-weight: 700;
}

.poi-rel-badge.is-direct {
  background: #fff1f2;
  color: #e11d48;
  border: 1px solid #ffe4e6;
}

.poi-rel-badge.is-indirect {
  background: #f0f9ff;
  color: #0284c7;
  border: 1px solid #e0f2fe;
}

.poi-close-btn {
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 50%;
  background: rgba(241, 245, 249, 0.9);
  color: #64748b;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background 0.15s ease, color 0.15s ease;
}

.poi-close-btn:hover {
  background: #ffe4e6;
  color: #e11d48;
}

.bubble-stats-grid {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 5.5px 6px;
  margin-bottom: 6px;
  border-radius: 10px;
  background: rgba(248, 250, 252, 0.95);
  border: 1px solid rgba(226, 232, 240, 0.78);
}

.b-stat {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1.5px;
  line-height: 1.15;
}

.b-stat-divider {
  width: 1px;
  height: 20px;
  background: rgba(226, 232, 240, 0.9);
}

.b-stat-val {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 11.5px;
  font-weight: 800;
  color: #0f172a;
  font-variant-numeric: tabular-nums;
}

.b-stat-val small {
  font-size: 9px;
  font-weight: 700;
  color: #475569;
  margin-left: 0.5px;
}

.b-stat-val.is-amber {
  color: #d97706;
}

.b-stat-lbl {
  font-size: 8.8px;
  color: #94a3b8;
  font-weight: 600;
}

.bubble-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 9.8px;
}

.poi-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 9.5px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 6px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
  color: #334155;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.poi-tag-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  flex-shrink: 0;
}

.poi-walk-hint {
  flex-shrink: 0;
  font-size: 9.5px;
  font-weight: 600;
  color: #64748b;
}

/* Summary & "看结论" CTA Section cleanly BELOW the map */
.hook-below-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 12px;
  background: #ffffff;
  border-top: 1px solid #f7ebeb;
}

.hook-metrics {
  min-width: 0;
  flex: 1;
}

.hook-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 3px;
}

.grade-tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 11px;
  font-weight: 700;
  color: #dc2626;
  background: linear-gradient(135deg, #fff1f2, #ffe4e6);
  white-space: nowrap;
}

.district-text {
  font-size: 11px;
  color: #64748b;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hook-headline {
  margin: 0;
  font-size: 11.5px;
  color: #334155;
  line-height: 1.35;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hook-headline strong {
  color: #0f172a;
  font-weight: 800;
}

.hook-headline .danger-num {
  color: #ff3b30;
}

.cta-btn {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 9px 13px;
  border: none;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 700;
  color: #ffffff;
  background: linear-gradient(135deg, #ff2e3b, #ff5f40);
  box-shadow: 0 5px 14px rgba(255, 59, 48, 0.34);
  cursor: pointer;
  transition: transform 0.16s ease, box-shadow 0.16s ease;
}

.cta-btn:hover {
  transform: translateY(-1px);
  box-shadow: 0 7px 18px rgba(255, 59, 48, 0.44);
}

.cta-btn:active {
  transform: scale(0.95);
}

/* Theme & Plan B Control Bar */
.planb-status-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 13px;
  background: #ffffff;
  border: 1px solid #f1e6e6;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.03);
}

.theme-switcher {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px;
  border-radius: 999px;
  background: #f8f5f5;
}

.theme-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 9px;
  border-radius: 999px;
  border: none;
  background: transparent;
  color: #64748b;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.18s ease;
}

.theme-pill.active {
  background: #ffffff;
  color: #1f2937;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
}

.swatch {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  display: inline-block;
}

.swatch-sky {
  background: linear-gradient(135deg, #0ea5e9, #bae6fd);
}

.swatch-red {
  background: linear-gradient(135deg, #f59e0b, #fef3c7);
}

.planb-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.planb-gen-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px;
  border-radius: 999px;
  border: none;
  background: linear-gradient(135deg, #ff2e3b, #ff5f40);
  color: #ffffff;
  font-size: 10.5px;
  font-weight: 700;
  cursor: pointer;
  box-shadow: 0 3px 10px rgba(255, 59, 48, 0.28);
}

.planb-mini-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 4px 8px;
  border-radius: 8px;
  border: 1px solid #fde2e2;
  background: #fff7f7;
  color: #b91c1c;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.planb-mini-btn.active {
  background: #ff3b30;
  border-color: #ff3b30;
  color: #ffffff;
}

.cache-footnote {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 0 4px;
  font-size: 10.5px;
  color: #94a3b8;
}

.status-ok-icon {
  color: #10b981;
  flex-shrink: 0;
}

.status-busy-icon {
  color: #ff4b3a;
  flex-shrink: 0;
}

.spin-icon {
  animation: spinAnim 1.1s linear infinite;
}

@keyframes spinAnim {
  from {
    transform: rotate(0deg);
  }
  to {
    transform: rotate(360deg);
  }
}

.fallback-radar {
  position: absolute;
  inset: 0;
  z-index: 4;
  display: flex;
  align-items: center;
  justify-content: center;
}

.fallback-ring {
  width: 68%;
  aspect-ratio: 1;
  border-radius: 50%;
  border: 3px solid rgba(56, 189, 248, 0.85);
  background: radial-gradient(circle, rgba(14, 165, 233, 0.16), transparent 72%);
  transform: rotateX(48deg);
}

.fallback-pin {
  position: absolute;
  padding: 4px 10px;
  border-radius: 8px;
  background: #fff7ed;
  border: 2px solid #f59e0b;
  color: #9a3412;
  font-weight: 700;
  font-size: 13px;
}

.bubble-pop-enter-active,
.bubble-pop-leave-active {
  transition: opacity 0.18s ease, transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}

.bubble-pop-enter-from,
.bubble-pop-leave-to {
  opacity: 0;
}
</style>
