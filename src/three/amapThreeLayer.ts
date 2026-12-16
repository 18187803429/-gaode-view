import AMapLoader from '@amap/amap-jsapi-loader'
import * as THREE from 'three'
import {
  CATEGORY_META,
  type CompetitorStore,
  type RadiusOption,
  type RoadFlowTrack,
  type TargetStore,
} from '../data/storeAnalysis'
import { fetchRealAmapRoadPolylines } from '../services/amapRoadNetwork'
import type { TrafficSample } from './vehicleVisibility'
import { isAsphalt } from '../utils/roadDetector'
import { offsetLngLat } from '../utils/geo'
import { getCategoryIconSvg } from '../utils/markerIcons'
import {
  applyRadarTheme,
  createAmapBuildingWireframeGroup,
  createCyanRadarMaterial,
  createDigitalTwinFence,
  createDigitalTwinWaveRibbon,
  createFlowArcMaterial,
  createGoldReticleMaterial,
  createTargetLightPillar,
  type RadarThemeKey,
} from './radarShaders'
import {
  createInstancedTrafficSystem,
  type TrafficSystemHandle,
  type TrafficTrackInput,
} from './trafficCars'

export type MapStyleMode = '3d-street' | 'satellite'

export interface AmapStageCallbacks {
  onSelectCompetitor: (store: CompetitorStore | null) => void
  onRotationChange: (deg: number) => void
  onStatusChange: (status: {
    ready: boolean
    engine: 'amap-webgl2' | 'amap-native' | 'fallback'
    message?: string
  }) => void
}

export interface AmapStageController {
  setRadius: (radius: RadiusOption, competitors: CompetitorStore[]) => void
  selectCompetitor: (store: CompetitorStore | null) => void
  setMapStyleMode: (mode: MapStyleMode) => void
  setRadarTheme: (theme: RadarThemeKey) => void
  resetNorth: () => void
  focusTarget: () => void
  destroy: () => void
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export async function mountAmapThreeStage(
  container: HTMLElement,
  targetStore: TargetStore,
  initialRadius: RadiusOption,
  initialCompetitors: CompetitorStore[],
  callbacks: AmapStageCallbacks,
  initialTheme: RadarThemeKey = 'sky-coral',
): Promise<AmapStageController> {
  const apiKey = (import.meta.env.VITE_AMAP_JS_KEY || '').trim()
  if (!apiKey) {
    callbacks.onStatusChange({
      ready: false,
      engine: 'fallback',
      message: '未检测到 VITE_AMAP_JS_KEY，已切换离线演示视图',
    })
    return createNoopController()
  }

  window._AMapSecurityConfig = {
    serviceHost: `${window.location.origin}/_AMapService`,
  }

  let AMap: any
  try {
    AMap = await AMapLoader.load({
      key: apiKey,
      version: '2.0',
      plugins: ['AMap.Buildings'],
    })
  } catch (err) {
    console.warn('AMap load failed, falling back:', err)
    callbacks.onStatusChange({
      ready: false,
      engine: 'fallback',
      message: '高德底图加载受限，已自动启用离线 3D 雷达视图',
    })
    return createNoopController()
  }

  const map = new AMap.Map(container, {
    viewMode: '3D',
    pitch: 50,
    rotation: -12,
    zoom: zoomForRadius(initialRadius),
    center: targetStore.lngLat,
    mapStyle: 'amap://styles/fresh',
    showBuildingBlock: true,
    buildingAnimation: false,
    WebGLParams: { preserveDrawingBuffer: true },
    pitchEnable: true,
    rotateEnable: true,
    animateEnable: true,
  })

  const satelliteLayer = new AMap.TileLayer.Satellite({ visible: false, zIndex: 2 })
  const roadNetLayer = new AMap.TileLayer.RoadNet({ visible: false, zIndex: 3 })
  map.add([satelliteLayer, roadNetLayer])

  const customCoords = map.customCoords
  customCoords.setCenter(targetStore.lngLat)

  let renderer: THREE.WebGLRenderer | null = null
  let overlayCanvas: HTMLCanvasElement | null = null
  let overlayResizeObserver: ResizeObserver | null = null
  let scene: THREE.Scene | null = null
  let camera: THREE.PerspectiveCamera | null = null
  let radarMesh: THREE.Mesh | null = null
  let radarMat: THREE.ShaderMaterial | null = null
  let fenceMesh: THREE.Mesh | null = null
  let fenceMat: THREE.ShaderMaterial | null = null
  let waveRibbonMesh: THREE.Mesh | null = null
  let waveRibbonMat: THREE.ShaderMaterial | null = null
  let targetPillarMat: THREE.ShaderMaterial | null = null
  let reticleMat: THREE.ShaderMaterial | null = null
  let buildingWireframes: ReturnType<typeof createAmapBuildingWireframeGroup> | null = null
  let trafficSystem: TrafficSystemHandle | null = null
  let arcMesh: THREE.Mesh | null = null
  let arcMat: THREE.ShaderMaterial | null = null
  let threeMode: 'none' | 'shared-gl' | 'synced-overlay' = 'none'
  const extraDisposables: Array<() => void> = []

  let nativeOuterCircle: any = null
  let nativeInnerCircle: any = null
  let nativeArcLine: any = null

  let currentRadius: RadiusOption = initialRadius
  let targetRadarUnits = measureRadiusUnits(customCoords, initialRadius)
  let currentRadarUnits = targetRadarUnits * 0.25
  let selectedId: string | null = null
  let activeCompetitors: CompetitorStore[] = initialCompetitors

  let rafId = 0
  let destroyed = false
  let introCancelled = false
  const startTime = performance.now()
  let lastFrameTime = startTime

  const cancelIntro = () => {
    introCancelled = true
  }
  map.on('dragstart', cancelIntro)
  map.on('zoomstart', cancelIntro)
  map.on('touchstart', cancelIntro)
  map.on('rotatechange', () => {
    callbacks.onRotationChange(map.getRotation() || 0)
  })

  function measureRadiusUnits(coords: any, meters: number): number {
    const eastPoint = offsetLngLat(targetStore.lngLat, meters, 0)
    const converted = coords.lngLatToCoord(eastPoint) as [number, number]
    return Math.max(10, Math.hypot(converted[0], converted[1]))
  }

  // Read the basemap before Three draws. Reuse the mask until the camera
  // moves, instead of reading WebGL pixels for every vehicle on every frame.
  let mapCanvas: HTMLCanvasElement | null = null
  let satellite = false
  let roadMask: Uint8Array | null = null
  const maskCanvas = document.createElement('canvas')
  const maskContext = maskCanvas.getContext('2d', { willReadFrequently: true })
  const projected = new THREE.Vector3()
  const lastView = new THREE.Matrix4()
  let lastFov = 0
  let lastAspect = 0
  let sampleAfter = 0

  function updateRoadMask() {
    if (!camera || !mapCanvas || !maskContext) return
    const now = performance.now()
    if (!lastView.equals(camera.matrixWorld) || lastFov !== camera.fov || lastAspect !== camera.aspect) {
      lastView.copy(camera.matrixWorld)
      lastFov = camera.fov
      lastAspect = camera.aspect
      roadMask = null
      sampleAfter = now + 200
    }
    // Tiles and building meshes may arrive after the camera stops.
    if (now < sampleAfter) return
    sampleAfter = now + 1500
    maskCanvas.width = container.clientWidth
    maskCanvas.height = container.clientHeight
    const { width, height } = maskCanvas
    if (!width || !height) return
    try {
      maskContext.drawImage(mapCanvas, 0, 0, width, height)
      const { data } = maskContext.getImageData(0, 0, width, height)
      const mask = new Uint8Array(width * height)
      for (let i = 0; i < mask.length; i++) {
        const r = data[i * 4]
        const g = data[i * 4 + 1]
        const b = data[i * 4 + 2]
        // RoadNet paints light gray over imagery. The 'fresh' vector
        // style uses pale yellow-green. Neither includes the 3D walls.
        const road = satellite
          ? isAsphalt(r, g, b) || (r >= 150 && r < 222 && Math.max(r, g, b) - Math.min(r, g, b) < 24)
          : r > 175 && g > 180 && Math.abs(r - g) < 22 && Math.min(r, g) - b > 34
        if (road && data[i * 4 + 3] > 220) mask[i] = 1
      }
      roadMask = mask.includes(1) ? mask : null
    } catch {
      // An unreadable layer must not leave cars floating over the map.
      roadMask = null
    }
  }

  function visibleStreet(point: THREE.Vector3): TrafficSample {
    if (!camera || !roadMask) return 'blocked'
    projected.copy(point).project(camera)
    const x = Math.floor((projected.x + 1) * maskCanvas.width / 2)
    const y = Math.floor((1 - projected.y) * maskCanvas.height / 2)
    const { width, height } = maskCanvas
    if (x < 1 || x >= width - 1 || y < 1 || y >= height - 1) return 'blocked'
    const i = y * width + x
    if (roadMask[i]) return 'road'
    // A one-pixel gap between road pixels is typically a lane divider.
    if ((roadMask[i - 1] && roadMask[i + 1]) || (roadMask[i - width] && roadMask[i + width])) {
      return 'uncertain'
    }
    return 'blocked'
  }

  function mountTrafficTracks(roadFlows: RoadFlowTrack[]) {
    if (!scene) return
    if (trafficSystem) {
      scene.remove(trafficSystem.group)
      trafficSystem.dispose()
      trafficSystem = null
    }
    const tracks: TrafficTrackInput[] = roadFlows.map((road) => {
      const pts = road.path.map((ll) => {
        const [x, y] = customCoords.lngLatToCoord(ll) as [number, number]
        return new THREE.Vector3(x, y, 2.4)
      })
      return {
        points: pts,
        carCount: road.carCount,
        congestion: road.congestion,
        speed: 0.056 * road.speedMultiplier,
        laneOffset: 3.8,
      }
    })
    trafficSystem = createInstancedTrafficSystem({
      tracks,
      carScale: 8.0,
      upAxis: 'z',
      groundElevation: 2.2,
      visibilityTest: visibleStreet,
    })
    scene.add(trafficSystem.group)
  }

  function populateThreeScene() {
    scene = new THREE.Scene()
    camera = new THREE.PerspectiveCamera(
      60,
      container.clientWidth / Math.max(1, container.clientHeight),
      100,
      1 << 30,
    )

    const ambient = new THREE.AmbientLight(0xffffff, 1.45)
    const sun = new THREE.DirectionalLight(0xfff7e0, 1.65)
    sun.position.set(220, -180, 460)
    scene.add(ambient, sun)

    const radarGeo = new THREE.PlaneGeometry(2, 2)
    radarMat = createCyanRadarMaterial(initialTheme)
    radarMesh = new THREE.Mesh(radarGeo, radarMat)
    radarMesh.position.set(0, 0, 1.8)
    radarMesh.scale.set(currentRadarUnits, currentRadarUnits, 1)
    radarMesh.renderOrder = 4
    scene.add(radarMesh)

    // 3D Undulating Digital-Twin Holographic Fence (Z-up)
    const fence = createDigitalTwinFence('z', initialTheme)
    fenceMesh = fence.mesh
    fenceMat = fence.material
    fenceMesh.position.set(0, 0, 2.0)
    fenceMesh.scale.set(currentRadarUnits, currentRadarUnits, currentRadarUnits * 0.22)
    scene.add(fenceMesh)
    extraDisposables.push(fence.dispose)

    // Floating 3D Counter-Phase Wave Data Ribbon
    const waveRibbon = createDigitalTwinWaveRibbon('z', initialTheme)
    waveRibbonMesh = waveRibbon.mesh
    waveRibbonMat = waveRibbon.material
    waveRibbonMesh.position.set(0, 0, 2.2)
    waveRibbonMesh.scale.set(currentRadarUnits, currentRadarUnits, currentRadarUnits * 0.22)
    scene.add(waveRibbonMesh)
    extraDisposables.push(waveRibbon.dispose)

    const reticleUnits = measureRadiusUnits(customCoords, 64)
    const reticleGeo = new THREE.PlaneGeometry(reticleUnits * 2, reticleUnits * 2)
    reticleMat = createGoldReticleMaterial()
    const reticleMesh = new THREE.Mesh(reticleGeo, reticleMat)
    reticleMesh.position.set(0, 0, 2.8)
    reticleMesh.renderOrder = 6
    scene.add(reticleMesh)

    // Coral-gold vertical holographic pillar at Target Store
    const pillar = createTargetLightPillar('z', initialTheme)
    targetPillarMat = pillar.material
    pillar.mesh.position.set(0, 0, 3.0)
    pillar.mesh.scale.set(reticleUnits * 0.55, reticleUnits * 0.55, reticleUnits * 2.4)
    scene.add(pillar.mesh)
    extraDisposables.push(pillar.dispose)

    // Digital-Twin 3D building wireframe outlines framing the core commercial block
    buildingWireframes = createAmapBuildingWireframeGroup(
      measureRadiusUnits(customCoords, 420),
      initialTheme,
    )
    scene.add(buildingWireframes.group)
    extraDisposables.push(() => buildingWireframes?.dispose())

    fetchRealAmapRoadPolylines(targetStore).then((realTracks) => {
      if (!destroyed && scene && realTracks.length > 0) {
        mountTrafficTracks(realTracks)
      }
    })
  }

  function syncCameraAndRender() {
    if (!renderer || !scene || !camera) return
    const params = customCoords.getCameraParams()
    if (!params) return

    const { near, far, fov, up, lookAt, position } = params
    camera.near = near
    camera.far = far
    camera.fov = fov
    camera.aspect = container.clientWidth / Math.max(1, container.clientHeight)
    camera.position.set(position[0], position[1], position[2])
    camera.up.set(up[0], up[1], up[2])
    camera.lookAt(lookAt[0], lookAt[1], lookAt[2])
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    if (trafficSystem) {
      updateRoadMask()
      trafficSystem.group.visible = !!roadMask
    }

    if (threeMode === 'shared-gl') {
      renderer.resetState()
      renderer.render(scene, camera)
      renderer.resetState()
    } else if (threeMode === 'synced-overlay') {
      renderer.clear()
      renderer.render(scene, camera)
    }
  }

  function initSyncedWebGL2Overlay(): boolean {
    try {
      overlayCanvas = document.createElement('canvas')
      overlayCanvas.style.position = 'absolute'
      overlayCanvas.style.inset = '0'
      overlayCanvas.style.width = '100%'
      overlayCanvas.style.height = '100%'
      overlayCanvas.style.pointerEvents = 'none'
      overlayCanvas.style.zIndex = '15'

      const amapMapsRoot = container.querySelector('.amap-maps') as HTMLElement | null
      ;(amapMapsRoot ?? container).appendChild(overlayCanvas)

      renderer = new THREE.WebGLRenderer({
        canvas: overlayCanvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
      renderer.setSize(container.clientWidth, container.clientHeight, false)
      renderer.outputColorSpace = THREE.SRGBColorSpace
      renderer.setClearColor(0x000000, 0)

      populateThreeScene()
      threeMode = 'synced-overlay'

      overlayResizeObserver = new ResizeObserver(() => {
        if (!renderer || !container) return
        renderer.setSize(container.clientWidth, container.clientHeight, false)
      })
      overlayResizeObserver.observe(container)

      callbacks.onStatusChange({
        ready: true,
        engine: 'amap-webgl2',
      })
      return true
    } catch (err) {
      console.warn('Synced WebGL2 overlay init failed:', err)
      overlayCanvas?.remove()
      overlayCanvas = null
      return false
    }
  }

  function clearArc() {
    if (arcMesh && scene) {
      scene.remove(arcMesh)
      arcMesh.geometry.dispose()
      arcMat?.dispose()
      arcMesh = null
      arcMat = null
    }
    if (nativeArcLine) {
      map.remove(nativeArcLine)
      nativeArcLine = null
    }
  }

  function buildCompetitorArc(store: CompetitorStore | null) {
    clearArc()
    if (!store) return

    if (threeMode !== 'none' && scene) {
      const [tx, ty] = customCoords.lngLatToCoord(store.lngLat) as [number, number]
      const distUnits = Math.hypot(tx, ty)
      const peakZ = Math.max(48, Math.min(200, distUnits * 0.4))
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(tx, ty, 4),
        new THREE.Vector3(tx * 0.5, ty * 0.5, peakZ),
        new THREE.Vector3(0, 0, 14),
      )
      const tubeGeo = new THREE.TubeGeometry(curve, 48, Math.max(2.6, distUnits * 0.013), 8, false)
      const meta = CATEGORY_META[store.category]
      arcMat = createFlowArcMaterial(meta.glowColor)
      arcMesh = new THREE.Mesh(tubeGeo, arcMat)
      arcMesh.renderOrder = 25
      scene.add(arcMesh)
    } else {
      nativeArcLine = new AMap.Polyline({
        path: [store.lngLat, targetStore.lngLat],
        strokeColor: CATEGORY_META[store.category].color,
        strokeWeight: 4,
        strokeStyle: 'dashed',
        zIndex: 80,
      })
      map.add(nativeArcLine)
    }
  }

  function setupNativeFallbackRings() {
    nativeOuterCircle = new AMap.Circle({
      center: targetStore.lngLat,
      radius: currentRadius,
      strokeColor: '#06b6d4',
      strokeWeight: 3,
      strokeOpacity: 0.9,
      fillColor: '#0ea5e9',
      fillOpacity: 0.1,
      zIndex: 10,
    })
    nativeInnerCircle = new AMap.Circle({
      center: targetStore.lngLat,
      radius: currentRadius * 0.5,
      strokeColor: '#38bdf8',
      strokeWeight: 1.5,
      strokeStyle: 'dashed',
      fillOpacity: 0,
      zIndex: 10,
    })
    map.add([nativeOuterCircle, nativeInnerCircle])
  }

  const glLayer = new AMap.GLCustomLayer({
    zIndex: 12,
    init: (gl: WebGLRenderingContext | WebGL2RenderingContext) => {
      mapCanvas = gl.canvas as HTMLCanvasElement
      const isWebGL2 =
        typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext

      if (isWebGL2) {
        try {
          renderer = new THREE.WebGLRenderer({
            context: gl,
            alpha: true,
          })
          renderer.autoClear = false
          renderer.outputColorSpace = THREE.SRGBColorSpace
          populateThreeScene()
          threeMode = 'shared-gl'
          callbacks.onStatusChange({
            ready: true,
            engine: 'amap-webgl2',
          })
          return
        } catch (err) {
          console.warn('Shared GLCustomLayer Three init failed, trying synced WebGL2 overlay:', err)
        }
      }

      if (!initSyncedWebGL2Overlay()) {
        threeMode = 'none'
        setupNativeFallbackRings()
        callbacks.onStatusChange({
          ready: true,
          engine: 'amap-native',
          message: '当前设备仅支持 WebGL1，已切换高德原生图层',
        })
      }
    },
    render: () => {
      if (threeMode === 'shared-gl' || threeMode === 'synced-overlay') {
        syncCameraAndRender()
      }
    },
  })
  map.add(glLayer)

  const targetMarkerEl = document.createElement('div')
  targetMarkerEl.className = 'amap-target-pin-wrap'
  targetMarkerEl.innerHTML = `
    <div class="amap-target-badge">${targetStore.name}</div>
    <div class="amap-target-pin-icon">
      <img src="/center.png" alt="${targetStore.name}" class="amap-target-center-img" />
    </div>
  `
  const targetMarker = new AMap.Marker({
    position: targetStore.lngLat,
    content: targetMarkerEl,
    offset: new AMap.Pixel(-46, -92),
    zIndex: 180,
  })
  targetMarker.on('click', () => {
    selectedId = null
    buildCompetitorArc(null)
    refreshMarkerActiveState()
    callbacks.onSelectCompetitor(null)
  })
  map.add(targetMarker)

  const competitorMarkers = new Map<
    string,
    { marker: any; el: HTMLDivElement; store: CompetitorStore }
  >()

  function renderCompetitorMarkers(list: CompetitorStore[]) {
    competitorMarkers.forEach(({ marker }) => map.remove(marker))
    competitorMarkers.clear()

    list.forEach((store) => {
      const meta = CATEGORY_META[store.category]
      const el = document.createElement('div')
      el.className = `amap-comp-pin ${store.relation === 'direct' ? 'is-direct' : 'is-sub'}`
      el.style.setProperty('--pin-color', meta.color)
      el.innerHTML = `
        <span class="amap-comp-ripple"></span>
        <span class="amap-comp-icon">${getCategoryIconSvg(store.category, store.relation === 'direct' ? 32 : 28)}</span>
      `
      const marker = new AMap.Marker({
        position: store.lngLat,
        content: el,
        offset: new AMap.Pixel(-18, -32),
        zIndex: store.relation === 'direct' ? 140 : 120,
      })
      marker.on('click', () => {
        selectedId = store.id
        buildCompetitorArc(store)
        refreshMarkerActiveState()
        callbacks.onSelectCompetitor(store)
      })
      map.add(marker)
      competitorMarkers.set(store.id, { marker, el, store })
    })

    refreshMarkerActiveState()
  }

  function refreshMarkerActiveState() {
    competitorMarkers.forEach(({ el, marker }, id) => {
      const active = id === selectedId
      el.classList.toggle('is-selected', active)
      marker.setzIndex(active ? 195 : el.classList.contains('is-direct') ? 140 : 120)
    })
  }

  renderCompetitorMarkers(activeCompetitors)

  const tick = (now: number) => {
    if (destroyed) return
    rafId = requestAnimationFrame(tick)
    if (document.hidden) {
      lastFrameTime = now
      return
    }

    const elapsed = (now - startTime) / 1000
    const dt = (now - lastFrameTime) / 1000
    lastFrameTime = now

    if (threeMode !== 'none') {
      currentRadarUnits += (targetRadarUnits - currentRadarUnits) * Math.min(1, dt * 6)
      const wallHeightUnits = currentRadarUnits * 0.22
      const sweepAngle = (elapsed * 1.15) % (Math.PI * 2)
      const revealVal = Math.min(1, elapsed / 0.85)

      if (radarMesh) {
        radarMesh.scale.set(currentRadarUnits, currentRadarUnits, 1)
      }
      if (fenceMesh) {
        fenceMesh.scale.set(currentRadarUnits, currentRadarUnits, wallHeightUnits)
      }
      if (waveRibbonMesh) {
        waveRibbonMesh.scale.set(currentRadarUnits, currentRadarUnits, wallHeightUnits)
      }
      if (radarMat) {
        radarMat.uniforms.uTime.value = elapsed
        radarMat.uniforms.uSweepAngle.value = sweepAngle
        radarMat.uniforms.uReveal.value = revealVal
      }
      if (fenceMat) {
        fenceMat.uniforms.uTime.value = elapsed
        fenceMat.uniforms.uSweepAngle.value = sweepAngle
        fenceMat.uniforms.uReveal.value = revealVal
      }
      if (waveRibbonMat) {
        waveRibbonMat.uniforms.uTime.value = elapsed
      }
      if (targetPillarMat) {
        targetPillarMat.uniforms.uTime.value = elapsed
      }
      if (reticleMat) {
        reticleMat.uniforms.uTime.value = elapsed
      }
      if (arcMat) {
        arcMat.uniforms.uTime.value = elapsed
      }
      buildingWireframes?.update(elapsed)
      trafficSystem?.update(dt)

      if (!introCancelled && elapsed < 2.4) {
        const rot = -12 + Math.sin((elapsed / 2.4) * Math.PI * 0.5) * 14
        map.setRotation(rot, true)
      }

      if (threeMode === 'shared-gl') {
        map.render()
      } else {
        syncCameraAndRender()
      }
    }
  }
  rafId = requestAnimationFrame(tick)

  return {
    setRadius(radius, competitors) {
      currentRadius = radius
      activeCompetitors = competitors
      targetRadarUnits = measureRadiusUnits(customCoords, radius)
      renderCompetitorMarkers(competitors)

      if (nativeOuterCircle && nativeInnerCircle) {
        nativeOuterCircle.setRadius(radius)
        nativeInnerCircle.setRadius(radius * 0.5)
      }

      if (selectedId && !competitors.some((c) => c.id === selectedId)) {
        selectedId = null
        buildCompetitorArc(null)
        callbacks.onSelectCompetitor(null)
      }

      introCancelled = true
      map.setZoomAndCenter(zoomForRadius(radius), targetStore.lngLat, false, 450)
    },
    selectCompetitor(store) {
      introCancelled = true
      selectedId = store?.id ?? null
      buildCompetitorArc(store)
      refreshMarkerActiveState()
      if (store) {
        const midLng = (targetStore.lngLat[0] + store.lngLat[0]) / 2
        const midLat = (targetStore.lngLat[1] + store.lngLat[1]) / 2
        map.panTo([midLng, midLat], 380)
      }
    },
    setMapStyleMode(mode) {
      satellite = mode === 'satellite'
      roadMask = null
      sampleAfter = performance.now() + 600
      if (satellite) {
        satelliteLayer.show()
        roadNetLayer.show()
      } else {
        satelliteLayer.hide()
        roadNetLayer.hide()
      }
      map.setMapStyle(satellite ? 'amap://styles/normal' : 'amap://styles/fresh')
    },
    setRadarTheme(theme) {
      applyRadarTheme(theme, {
        radarMat,
        fenceMat,
        waveRibbonMat,
        pillarMat: targetPillarMat,
      })
      buildingWireframes?.updateTheme(theme)
    },
    resetNorth() {
      introCancelled = true
      map.setRotation(0, false, 320)
    },
    focusTarget() {
      introCancelled = true
      map.setZoomAndCenter(zoomForRadius(currentRadius), targetStore.lngLat, false, 400)
      map.setPitch(50, false, 400)
    },
    destroy() {
      destroyed = true
      cancelAnimationFrame(rafId)
      overlayResizeObserver?.disconnect()
      clearArc()
      trafficSystem?.dispose()
      extraDisposables.forEach((fn) => fn())
      extraDisposables.length = 0
      radarMat?.dispose()
      reticleMat?.dispose()
      renderer?.dispose()
      overlayCanvas?.remove()
      map.destroy()
    },
  }
}

function zoomForRadius(radius: RadiusOption): number {
  if (radius === 300) return 17.1
  if (radius === 500) return 16.3
  return 15.25
}

function createNoopController(): AmapStageController {
  return {
    setRadius: () => {},
    selectCompetitor: () => {},
    setMapStyleMode: () => {},
    setRadarTheme: () => {},
    resetNorth: () => {},
    focusTarget: () => {},
    destroy: () => {},
  }
}
