import * as THREE from 'three'
import type { TrafficCongestion } from '../data/storeAnalysis'
import { updateVehicleVisibility, type TrafficSample, type VehicleVisibility } from './vehicleVisibility'
import { loadVehicleModels, type VehicleModel } from './vehicleModels'

export interface TrafficTrackInput {
  points: THREE.Vector3[]
  carCount: number
  congestion: TrafficCongestion
  speed: number // curve progress per second (0..1)
  laneOffset: number
}

/**
 * Arc-length parameterized piecewise-linear road path.
 * Keeps every vehicle 100% locked onto exact road segments & AMap Driving polylines!
 */
class PolylinePath {
  private readonly pts: THREE.Vector3[]
  private readonly cumLen: number[]
  readonly totalLen: number
  private readonly directions: THREE.Vector3[] = []

  constructor(points: THREE.Vector3[]) {
    this.pts = points.map((p) => p.clone())
    this.cumLen = [0]
    let total = 0
    for (let i = 1; i < this.pts.length; i++) {
      const delta = new THREE.Vector3().subVectors(this.pts[i], this.pts[i - 1])
      total += delta.length()
      this.directions.push(delta.normalize())
      this.cumLen.push(total)
    }
    this.totalLen = Math.max(1e-5, total)
  }

  private findSegment(u: number): { idx: number; localT: number } {
    const targetDist = Math.max(0, Math.min(1, u)) * this.totalLen
    let idx = 0
    for (let i = 1; i < this.cumLen.length; i++) {
      if (this.cumLen[i] >= targetDist) {
        idx = i - 1
        break
      }
      idx = i - 1
    }
    const segStart = this.cumLen[idx]
    const segLen = Math.max(1e-5, this.cumLen[idx + 1] - segStart)
    const localT = Math.max(0, Math.min(1, (targetDist - segStart) / segLen))
    return { idx, localT }
  }

  getPointAt(u: number, target: THREE.Vector3): THREE.Vector3 {
    const { idx, localT } = this.findSegment(u)
    return target.lerpVectors(this.pts[idx], this.pts[idx + 1], localT)
  }

  getTangentAt(u: number, target: THREE.Vector3): THREE.Vector3 {
    const { idx, localT } = this.findSegment(u)
    const curDir = this.directions[idx]

    const blendZone = 0.12
    if (localT < blendZone && idx > 0) {
      const prevDir = this.directions[idx - 1]
      const w = 0.5 + (localT / blendZone) * 0.5
      return target.lerpVectors(prevDir, curDir, w).normalize()
    }
    if (localT > 1 - blendZone && idx + 2 < this.pts.length) {
      const nextDir = this.directions[idx + 1]
      const w = ((localT - (1 - blendZone)) / blendZone) * 0.5
      return target.lerpVectors(curDir, nextDir, w).normalize()
    }
    return target.copy(curDir)
  }
}

interface VehicleBatch {
  model: VehicleModel
  mesh: THREE.InstancedMesh
}

interface TrafficLane {
  path: PolylinePath
  count: number
  direction: 1 | -1
  offset: number
  speed: number
  progress: number
}

interface CarAgent extends VehicleVisibility {
  lane: TrafficLane
  slot: number
  phase: number
  progress: number
  batch: VehicleBatch
  color: THREE.Color
}

export interface TrafficSystemHandle {
  group: THREE.Group
  update: (dt: number) => void
  dispose: () => void
  carCount: number
}

function buildLanes(tracks: TrafficTrackInput[], carScale: number) {
  const lanes: TrafficLane[] = []
  for (const track of tracks) {
    if (track.points.length < 2 || track.carCount <= 0) continue
    const path = new PolylinePath(track.points)
    const lengths = path.totalLen / carScale
    if (lengths < 3) continue
    const density = track.congestion === 'congested' ? 1.7 : track.congestion === 'slow' ? 1.3 : 1
    const target = Math.round(track.carCount * density)
    // At most one slot per four sedan lengths. Even at maximum jitter a pair of buses fits.
    const capacity = Math.max(1, Math.floor(lengths / 4))
    const speed = Math.min(track.speed, 3.4 / lengths) / density
    for (const direction of [1, -1] as const) {
      const count = Math.min(capacity, direction === 1 ? Math.ceil(target / 2) : Math.floor(target / 2))
      if (!count) continue
      lanes.push({
        path, count, direction,
        offset: Math.max(track.laneOffset, carScale * 0.31),
        speed: speed * (0.92 + Math.random() * 0.16),
        progress: Math.random(),
      })
    }
  }
  return lanes
}

/**
 * Generates a soft feathered elliptical ground-contact AO shadow + subtle front headlight graze
 * (replaces the old boxy rectangular shadow plate!).
 */
function createSoftCarShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 64
  canvas.height = 128
  const ctx = canvas.getContext('2d')!

  ctx.clearRect(0, 0, 64, 128)

  // Soft elliptical ambient-occlusion contact shadow under the vehicle chassis
  ctx.save()
  ctx.translate(32, 70)
  ctx.scale(1.0, 1.95)
  const aoGrad = ctx.createRadialGradient(0, 0, 3, 0, 0, 24)
  aoGrad.addColorStop(0.0, 'rgba(15, 23, 42, 0.58)')
  aoGrad.addColorStop(0.55, 'rgba(15, 23, 42, 0.32)')
  aoGrad.addColorStop(1.0, 'rgba(15, 23, 42, 0.0)')
  ctx.fillStyle = aoGrad
  ctx.beginPath()
  ctx.arc(0, 0, 24, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // Subtle warm headlight road-surface reflection ahead of front bumper (top of texture = +Z forward)
  ctx.save()
  ctx.translate(32, 16)
  ctx.scale(1.0, 1.2)
  const beamGrad = ctx.createRadialGradient(0, 4, 1, 0, 0, 16)
  beamGrad.addColorStop(0.0, 'rgba(254, 249, 195, 0.28)')
  beamGrad.addColorStop(1.0, 'rgba(254, 249, 195, 0.0)')
  ctx.fillStyle = beamGrad
  ctx.beginPath()
  ctx.arc(0, 0, 16, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function createAutomotiveMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.32,
    metalness: 0.14,
  })

  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aPaintMask;
        attribute vec3 aPartColor;
        attribute float aEmissive;
        varying float vPaintMask;
        varying vec3 vPartColor;
        varying float vPartEmissive;`,
      )
      .replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        vPaintMask = aPaintMask;
        vPartColor = aPartColor;
        vPartEmissive = aEmissive;`,
      )

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vPaintMask;
        varying vec3 vPartColor;
        varying float vPartEmissive;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Body panels use per-instance metallic automotive paint; glass/tires/lights keep realistic fixed colors!
        diffuseColor.rgb = mix(vPartColor, diffuseColor.rgb, step(0.5, vPaintMask));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += vPartColor * vPartEmissive * 0.85;
        // Soft skylight fill keeps the painted panels legible at map scale.
        totalEmissiveRadiance += diffuseColor.rgb * vPaintMask * 0.18;`,
      )
  }

  return mat
}

/** One instanced draw per visible model, plus a shared contact-shadow pass. */
export function createInstancedTrafficSystem(options: {
  tracks: TrafficTrackInput[]
  /** Length of a nominal 4.76 m sedan in scene units. */
  carScale: number
  upAxis: 'y' | 'z'
  groundElevation?: number
  visibilityTest?: (worldPos: THREE.Vector3) => TrafficSample
}): TrafficSystemHandle {
  const { tracks, carScale, upAxis, groundElevation = 0, visibilityTest } = options
  const lanes = buildLanes(tracks, carScale)
  const total = lanes.reduce((sum, lane) => sum + lane.count, 0)
  const group = new THREE.Group()
  const agents: CarAgent[] = []
  const batches: VehicleBatch[] = []
  const metresToScene = carScale / 4.76
  const yUp = upAxis === 'y'
  const carMat = createAutomotiveMaterial()
  const shadowTex = createSoftCarShadowTexture()
  const shadowGeo = new THREE.PlaneGeometry(1, 1)
  if (yUp) shadowGeo.rotateX(-Math.PI / 2).rotateY(Math.PI)
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  })
  const shadows = new THREE.InstancedMesh(shadowGeo, shadowMat, total)
  shadows.count = 0
  shadows.frustumCulled = false
  shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  group.add(shadows)

  let disposed = false
  let weightSum = 0
  const dummy = new THREE.Object3D()
  const pos = new THREE.Vector3()
  const tangent = new THREE.Vector3()
  const up = yUp ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)
  const right = new THREE.Vector3()

  const probe = new THREE.Vector3()

  // Check the actual offset lane and the model's projected bounds. The center
  // can still be on asphalt while the nose, roof or side clips a building.
  function sampleVehicle(model: VehicleModel) {
    if (!visibilityTest) return 9
    probe.copy(pos)
    if (yUp) probe.y = groundElevation
    else probe.z = groundElevation
    const center = visibilityTest(probe)
    if (center === 'blocked') return -1
    let votes = center === 'road' ? 1 : 0
    const halfLength = model.length * metresToScene * 0.5
    const halfWidth = model.width * metresToScene * 0.5
    for (let end = -1; end <= 1; end += 2) {
      for (let side = -1; side <= 1; side += 2) {
        probe.copy(pos).addScaledVector(tangent, end * halfLength).addScaledVector(right, side * halfWidth)
        if (yUp) probe.y = groundElevation
        else probe.z = groundElevation
        const base = visibilityTest(probe)
        if (base === 'blocked') return -1
        if (base === 'road') votes++
        probe.addScaledVector(up, model.height * metresToScene)
        const roof = visibilityTest(probe)
        if (roof === 'blocked') return -1
        if (roof === 'road') votes++
      }
    }
    return votes
  }

  function setPose(lane: TrafficLane, t: number) {
    lane.path.getPointAt(t, pos)
    lane.path.getTangentAt(t, tangent)
    if (lane.direction === -1) tangent.negate()
    right.crossVectors(tangent, up).normalize()
    pos.addScaledVector(right, lane.offset)
  }

  // Avoid popping into a tiny gap between two obstructions. Only look
  // ahead when a hidden car is about to reappear, never to defer hiding.
  function hasOpenStretch(lane: TrafficLane, t: number, model: VehicleModel) {
    for (let i = 1; i <= 4; i++) {
      const ahead = t + lane.direction * lane.speed * i * 0.06
      if (ahead <= 0 || ahead >= 1) return false
      setPose(lane, ahead)
      if (sampleVehicle(model) < 4) return false
    }
    return true
  }

  function chooseVehicle(agent: CarAgent) {
    let value = Math.random() * weightSum
    for (const batch of batches) {
      value -= batch.model.weight
      if (value < 0) {
        agent.batch = batch
        const paints = batch.model.paints
        agent.color.set(paints[Math.floor(Math.random() * paints.length)])
        return
      }
    }
  }

  function update(dt: number) {
    if (disposed || !agents.length) return
    const step = Math.min(dt, 0.05)
    for (const lane of lanes) lane.progress = (lane.progress + step * lane.speed) % 1
    for (const { mesh } of batches) mesh.count = 0
    shadows.count = 0

    for (const a of agents) {
      const lane = a.lane
      // Bounded speed variation keeps vehicles in order without collapsing the headway.
      const drift = 0.065 * Math.sin(lane.progress * Math.PI * 2 + a.phase)
      const progress = (lane.progress + (a.slot + drift) / lane.count) % 1
      if (progress < a.progress - 0.5) {
        chooseVehicle(a)
        a.visible = !visibilityTest
        a.transitionSeconds = 0
      }
      a.progress = progress
      const t = lane.direction === 1 ? progress : 1 - progress
      setPose(lane, t)
      const { mesh, model } = a.batch
      const wasVisible = a.visible
      if (!updateVehicleVisibility(a, sampleVehicle(model), step)) continue
      if (!wasVisible) {
        if (!hasOpenStretch(lane, t, model)) {
          a.visible = false
          continue
        }
        setPose(lane, t)
      }
      const edge = Math.min(0.09, model.length * metresToScene / lane.path.totalLen)
      const fade = THREE.MathUtils.smoothstep(Math.min(t, 1 - t), 0, edge)
      if (fade < 0.01) continue
      const scale = metresToScene * fade

      if (yUp) {
        dummy.position.set(pos.x, groundElevation, pos.z)
        dummy.rotation.set(0, Math.atan2(tangent.x, tangent.z), 0)
      } else {
        dummy.position.set(pos.x, pos.y, groundElevation)
        dummy.rotation.set(0, 0, Math.atan2(-tangent.x, tangent.y))
      }
      dummy.scale.setScalar(scale)
      dummy.updateMatrix()
      mesh.setColorAt(mesh.count, a.color)
      mesh.setMatrixAt(mesh.count++, dummy.matrix)

      dummy.position.addScaledVector(up, carScale * 0.006)
      const w = model.width * scale * 1.65
      const l = model.length * scale * 1.5
      dummy.scale.set(w, yUp ? 1 : l, yUp ? l : 1)
      dummy.updateMatrix()
      shadows.setMatrixAt(shadows.count++, dummy.matrix)
    }

    for (const { mesh } of batches) {
      mesh.visible = mesh.count > 0
      if (!mesh.visible) continue
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
    shadows.instanceMatrix.needsUpdate = true
  }

  if (total) {
    loadVehicleModels().then((models) => {
      if (disposed) return
      for (const model of models) {
        const geometry = model.geometry.clone()
        if (!yUp) geometry.rotateX(Math.PI / 2).rotateZ(Math.PI)
        const mesh = new THREE.InstancedMesh(geometry, carMat, total)
        mesh.name = model.id
        mesh.frustumCulled = false
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
        mesh.count = 0
        batches.push({ model, mesh })
        weightSum += model.weight
        group.add(mesh)
      }
      for (const lane of lanes) {
        for (let i = 0; i < lane.count; i++) {
          const agent: CarAgent = {
            lane,
            slot: i + 0.39 + Math.random() * 0.22,
            phase: Math.random() * Math.PI * 2,
            progress: 0,
            visible: !visibilityTest,
            transitionSeconds: 0,
            batch: batches[0],
            color: new THREE.Color(),
          }
          chooseVehicle(agent)
          agents.push(agent)
        }
      }
      update(0)
    }).catch((error) => console.warn('Traffic layer unavailable', error))
  }

  function dispose() {
    disposed = true
    for (const { mesh } of batches) {
      mesh.dispose()
      mesh.geometry.dispose()
    }
    shadows.dispose()
    shadowGeo.dispose()
    shadowMat.dispose()
    shadowTex.dispose()
    carMat.dispose()
    group.clear()
  }

  return { group, update, dispose, carCount: total }
}
