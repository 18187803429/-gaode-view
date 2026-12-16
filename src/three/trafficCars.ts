import * as THREE from 'three'

export interface TrafficTrackInput {
  points: THREE.Vector3[]
  carCount: number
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
  private readonly totalLen: number

  constructor(points: THREE.Vector3[]) {
    this.pts = points.map((p) => p.clone())
    this.cumLen = [0]
    let total = 0
    for (let i = 1; i < this.pts.length; i++) {
      total += this.pts[i].distanceTo(this.pts[i - 1])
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
    const curDir = new THREE.Vector3().subVectors(this.pts[idx + 1], this.pts[idx]).normalize()

    const blendZone = 0.12
    if (localT < blendZone && idx > 0) {
      const prevDir = new THREE.Vector3().subVectors(this.pts[idx], this.pts[idx - 1]).normalize()
      const w = 0.5 + (localT / blendZone) * 0.5
      return target.lerpVectors(prevDir, curDir, w).normalize()
    }
    if (localT > 1 - blendZone && idx + 2 < this.pts.length) {
      const nextDir = new THREE.Vector3()
        .subVectors(this.pts[idx + 2], this.pts[idx + 1])
        .normalize()
      const w = ((localT - (1 - blendZone)) / blendZone) * 0.5
      return target.lerpVectors(curDir, nextDir, w).normalize()
    }
    return target.copy(curDir)
  }
}

interface CarAgent {
  path: PolylinePath
  t: number
  speed: number
  direction: 1 | -1
  laneOffset: number
  scale: number
  lengthStretch: number
  visibility: number
  baseColor: THREE.Color
}

export interface TrafficSystemHandle {
  group: THREE.Group
  update: (dt: number) => void
  dispose: () => void
  carCount: number
}

// Realistic modern Chinese urban automotive paint distribution (pearl white, glacier silver, obsidian black, gunmetal, titanium, executive navy, subtle taxi)
const REALISTIC_CAR_PAINTS = [
  '#f4f6f9', // Pearl White
  '#eef2f6', // Alpine White
  '#cbd5e1', // Glacier Metallic Silver
  '#1e293b', // Obsidian Black
  '#94a3b8', // Titanium Gray
  '#0f172a', // Jet Black
  '#475569', // Gunmetal Slate
  '#e2dfd7', // Champagne Quartz
  '#1e3a5f', // Executive Midnight Blue
  '#f8fafc', // Ceramic White
  '#334155', // Graphite Metallic
  '#d97706', // Urban Metallic Amber/Taxi (subtle 1-in-12)
]

interface MeshBuilder {
  positions: number[]
  normals: number[]
  paintMasks: number[]
  partColors: number[]
  emissives: number[]
  indices: number[]
}

function addQuad(
  b: MeshBuilder,
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  paintMask: number,
  rgb: [number, number, number],
  emissive = 0,
) {
  const ux = p1[0] - p0[0]
  const uy = p1[1] - p0[1]
  const uz = p1[2] - p0[2]
  const vx = p3[0] - p0[0]
  const vy = p3[1] - p0[1]
  const vz = p3[2] - p0[2]
  let nx = uy * vz - uz * vy
  let ny = uz * vx - ux * vz
  let nz = ux * vy - uy * vx
  const len = Math.hypot(nx, ny, nz) || 1
  nx /= len
  ny /= len
  nz /= len

  const base = b.positions.length / 3
  const verts = [p0, p1, p2, p3]
  for (const v of verts) {
    b.positions.push(v[0], v[1], v[2])
    b.normals.push(nx, ny, nz)
    b.paintMasks.push(paintMask)
    b.partColors.push(rgb[0], rgb[1], rgb[2])
    b.emissives.push(emissive)
  }
  b.indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

function appendPartGeometry(
  b: MeshBuilder,
  geo: THREE.BufferGeometry,
  paintMask: number,
  hexColor: string,
  emissive = 0,
) {
  const c = new THREE.Color(hexColor)
  const pos = geo.getAttribute('position')
  const norm = geo.getAttribute('normal')
  const idx = geo.getIndex()
  const base = b.positions.length / 3

  for (let i = 0; i < pos.count; i++) {
    b.positions.push(pos.getX(i), pos.getY(i), pos.getZ(i))
    b.normals.push(norm ? norm.getX(i) : 0, norm ? norm.getY(i) : 1, norm ? norm.getZ(i) : 0)
    b.paintMasks.push(paintMask)
    b.partColors.push(c.r, c.g, c.b)
    b.emissives.push(emissive)
  }
  if (idx) {
    for (let i = 0; i < idx.count; i++) {
      b.indices.push(idx.getX(i) + base)
    }
  } else {
    for (let i = 0; i < pos.count; i += 3) {
      b.indices.push(base + i, base + i + 1, base + i + 2)
    }
  }
  geo.dispose()
}

/**
 * Builds a sculpted, realistic modern fastback sedan/crossover 3D mesh (+Z = front nose, +Y = up):
 * - 9-station lofted aerodynamic body shell with inward cabin tumblehome & sloped hood
 * - Dark smoked panoramic glass windshield, roof, rear fastback glass & side windows
 * - 4 cylindrical matte-black tires + brushed silver alloy wheel rims
 * - Front sport grille, LED headlights & full-width ruby-red LED taillight bar
 */
function createRealisticVehicleGeometry(): THREE.BufferGeometry {
  const b: MeshBuilder = {
    positions: [],
    normals: [],
    paintMasks: [],
    partColors: [],
    emissives: [],
    indices: [],
  }

  // [z, yBottom, yBelt, yTop, halfWLower, halfWBelt, halfWTop]
  const stations: Array<[number, number, number, number, number, number, number]> = [
    [-0.53, 0.062, 0.145, 0.178, 0.176, 0.192, 0.172], // 0: sculpted rear bumper fascia
    [-0.46, 0.056, 0.155, 0.206, 0.196, 0.208, 0.184], // 1: trunk spoiler deck
    [-0.34, 0.050, 0.168, 0.218, 0.204, 0.214, 0.186], // 2: C-pillar base
    [-0.17, 0.048, 0.174, 0.284, 0.204, 0.214, 0.154], // 3: rear roof arch (inward tumblehome!)
    [0.05, 0.048, 0.174, 0.286, 0.204, 0.214, 0.152],  // 4: front roof header
    [0.22, 0.048, 0.166, 0.198, 0.204, 0.212, 0.186],  // 5: raked windshield cowl
    [0.41, 0.052, 0.144, 0.166, 0.196, 0.204, 0.178],  // 6: sloped aerodynamic hood
    [0.51, 0.056, 0.118, 0.138, 0.180, 0.188, 0.162],  // 7: front nose brow
    [0.535, 0.058, 0.096, 0.112, 0.166, 0.172, 0.148], // 8: front lower aero lip
  ]

  const bodyWhite: [number, number, number] = [1, 1, 1]

  for (let i = 0; i < stations.length - 1; i++) {
    const [z0, yb0, ym0, yt0, wb0, wm0, wt0] = stations[i]
    const [z1, yb1, ym1, yt1, wb1, wm1, wt1] = stations[i + 1]

    // Top deck / hood / roof / trunk
    addQuad(b, [-wt0, yt0, z0], [wt0, yt0, z0], [wt1, yt1, z1], [-wt1, yt1, z1], 1, bodyWhite)

    // Right upper tumblehome / pillar slope & lower sculpted door panel
    addQuad(b, [wt0, yt0, z0], [wm0, ym0, z0], [wm1, ym1, z1], [wt1, yt1, z1], 1, bodyWhite)
    addQuad(b, [wm0, ym0, z0], [wb0, yb0, z0], [wb1, yb1, z1], [wm1, ym1, z1], 1, bodyWhite)

    // Left upper tumblehome / pillar slope & lower sculpted door panel
    addQuad(b, [-wm0, ym0, z0], [-wt0, yt0, z0], [-wt1, yt1, z1], [-wm1, ym1, z1], 1, bodyWhite)
    addQuad(b, [-wb0, yb0, z0], [-wm0, ym0, z0], [-wm1, ym1, z1], [-wb1, yb1, z1], 1, bodyWhite)

    // Underbody chassis floor
    addQuad(b, [wb0, yb0, z0], [-wb0, yb0, z0], [-wb1, yb1, z1], [wb1, yb1, z1], 0, [0.06, 0.07, 0.09])
  }

  // Rear fascia cap (station 0)
  {
    const [z, yb, ym, yt, wb, wm, wt] = stations[0]
    addQuad(b, [wt, yt, z], [-wt, yt, z], [-wm, ym, z], [wm, ym, z], 1, bodyWhite)
    addQuad(b, [wm, ym, z], [-wm, ym, z], [-wb, yb, z], [wb, yb, z], 0, [0.08, 0.09, 0.12])
  }
  // Front nose cap (station 8)
  {
    const [z, yb, ym, yt, wb, wm, wt] = stations[stations.length - 1]
    addQuad(b, [-wt, yt, z], [wt, yt, z], [wm, ym, z], [-wm, ym, z], 1, bodyWhite)
    addQuad(b, [-wm, ym, z], [wm, ym, z], [wb, yb, z], [-wb, yb, z], 0, [0.06, 0.08, 0.11])
  }

  // Smoked panoramic glass greenhouse (untinted deep obsidian automotive glass)
  const glassRgb: [number, number, number] = [0.07, 0.11, 0.18]
  // Raked front windshield
  addQuad(
    b,
    [-0.136, 0.287, 0.052],
    [0.136, 0.287, 0.052],
    [0.166, 0.201, 0.214],
    [-0.166, 0.201, 0.214],
    0,
    glassRgb,
  )
  // Flush panoramic glass roof
  addQuad(
    b,
    [-0.136, 0.288, -0.165],
    [0.136, 0.288, -0.165],
    [0.134, 0.289, 0.048],
    [-0.134, 0.289, 0.048],
    0,
    [0.05, 0.08, 0.13],
  )
  // Fastback raked rear window
  addQuad(
    b,
    [-0.162, 0.221, -0.332],
    [0.162, 0.221, -0.332],
    [0.136, 0.286, -0.172],
    [-0.136, 0.286, -0.172],
    0,
    glassRgb,
  )
  // Left & Right side window DLO panels
  addQuad(
    b,
    [0.159, 0.274, -0.16],
    [0.194, 0.196, -0.27],
    [0.196, 0.194, 0.17],
    [0.157, 0.276, 0.04],
    0,
    glassRgb,
  )
  addQuad(
    b,
    [-0.157, 0.276, 0.04],
    [-0.196, 0.194, 0.17],
    [-0.194, 0.196, -0.27],
    [-0.159, 0.274, -0.16],
    0,
    glassRgb,
  )

  // Aerodynamic painted side-view mirrors
  for (const side of [-1, 1]) {
    const mirror = new THREE.BoxGeometry(0.045, 0.026, 0.055)
    mirror.translate(side * 0.222, 0.202, 0.145)
    appendPartGeometry(b, mirror, 1, '#ffffff', 0)
  }

  // 4 Cylindrical matte-black rubber tires + brushed silver alloy wheel hubs
  const wheelPositions: Array<[number, number]> = [
    [-0.192, 0.31],
    [0.192, 0.31],
    [-0.192, -0.31],
    [0.192, -0.31],
  ]
  for (const [wx, wz] of wheelPositions) {
    const tire = new THREE.CylinderGeometry(0.072, 0.072, 0.052, 14)
    tire.rotateZ(Math.PI / 2)
    tire.translate(wx, 0.072, wz)
    appendPartGeometry(b, tire, 0, '#111318', 0)

    const rim = new THREE.CylinderGeometry(0.045, 0.045, 0.056, 10)
    rim.rotateZ(Math.PI / 2)
    rim.translate(wx + (wx > 0 ? 0.002 : -0.002), 0.072, wz)
    appendPartGeometry(b, rim, 0, '#cbd5e1', 0.12)
  }

  // Dual warm-white LED matrix headlights
  for (const side of [-1, 1]) {
    const hl = new THREE.BoxGeometry(0.068, 0.022, 0.028)
    hl.rotateY(side * -0.22)
    hl.translate(side * 0.138, 0.126, 0.514)
    appendPartGeometry(b, hl, 0, '#fef9c3', 0.95)
  }

  // Full-width ruby-red LED taillight bar across rear fascia
  const tl = new THREE.BoxGeometry(0.32, 0.020, 0.022)
  tl.translate(0, 0.168, -0.528)
  appendPartGeometry(b, tl, 0, '#f43f5e', 0.88)

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(b.positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.normals, 3))
  geo.setAttribute('aPaintMask', new THREE.Float32BufferAttribute(b.paintMasks, 1))
  geo.setAttribute('aPartColor', new THREE.Float32BufferAttribute(b.partColors, 3))
  geo.setAttribute('aEmissive', new THREE.Float32BufferAttribute(b.emissives, 1))
  geo.setIndex(b.indices)
  return geo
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
    roughness: 0.24,
    metalness: 0.34,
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
        totalEmissiveRadiance += vPartColor * vPartEmissive * 0.85;`,
      )
  }

  return mat
}

/**
 * Creates a 1-DrawCall InstancedMesh bidirectional 3D realistic urban traffic system locked strictly
 * to piecewise-linear road polylines with pixel-level tree/building occlusion protection.
 */
export function createInstancedTrafficSystem(options: {
  tracks: TrafficTrackInput[]
  carScale: number
  upAxis: 'y' | 'z'
  groundElevation?: number
  /** Optional pixel-level tree/building guard: returns 0 when occluded by tree/building, 1 on open asphalt */
  visibilityTest?: (worldPos: THREE.Vector3) => number
}): TrafficSystemHandle {
  const { tracks, carScale, upAxis, groundElevation = 0, visibilityTest } = options
  const agents: CarAgent[] = []

  for (const track of tracks) {
    if (track.points.length < 2) continue
    const path = new PolylinePath(track.points)
    for (let i = 0; i < track.carCount; i++) {
      const direction: 1 | -1 = i % 2 === 0 ? 1 : -1
      const jitter = ((i * 37) % 100) / 100
      // Subtle realistic mix between sleek sedans (1.0) and executive crossovers/MPVs (1.08)
      const isCrossover = i % 4 === 0
      agents.push({
        path,
        t: (i / track.carCount + jitter * 0.08) % 1,
        speed: track.speed * (0.84 + ((i * 19) % 32) / 100),
        direction,
        laneOffset: track.laneOffset,
        scale: carScale * (0.92 + ((i * 13) % 16) / 100),
        lengthStretch: isCrossover ? 1.08 : 1.0,
        visibility: 1,
        baseColor: new THREE.Color(REALISTIC_CAR_PAINTS[i % REALISTIC_CAR_PAINTS.length]),
      })
    }
  }

  const total = Math.max(1, agents.length)
  const carGeo = createRealisticVehicleGeometry()
  if (upAxis === 'z') {
    carGeo.rotateX(Math.PI / 2)
    carGeo.rotateZ(Math.PI)
  }

  const carMat = createAutomotiveMaterial()

  const shadowTex = createSoftCarShadowTexture()
  const shadowGeo = new THREE.PlaneGeometry(0.68, 1.52)
  if (upAxis === 'y') {
    shadowGeo.rotateX(-Math.PI / 2)
    // Flip so +Z (front of car) aligns with top of shadow canvas (headlight sheen)
    shadowGeo.rotateY(Math.PI)
  }
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  })

  const carMesh = new THREE.InstancedMesh(carGeo, carMat, total)
  const shadowMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, total)
  carMesh.frustumCulled = false
  shadowMesh.frustumCulled = false

  agents.forEach((agent, idx) => {
    carMesh.setColorAt(idx, agent.baseColor)
  })
  if (carMesh.instanceColor) {
    carMesh.instanceColor.needsUpdate = true
  }

  const group = new THREE.Group()
  group.add(shadowMesh)
  group.add(carMesh)

  const dummy = new THREE.Object3D()
  const shadowDummy = new THREE.Object3D()
  const pos = new THREE.Vector3()
  const tangent = new THREE.Vector3()
  const upVec = upAxis === 'y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1)
  const rightVec = new THREE.Vector3()

  const update = (dt: number) => {
    const safeDt = Math.min(dt, 0.05)

    for (let i = 0; i < agents.length; i++) {
      const a = agents[i]
      a.t += a.direction * a.speed * safeDt
      if (a.t >= 1) a.t -= 1
      if (a.t < 0) a.t += 1

      a.path.getPointAt(a.t, pos)
      a.path.getTangentAt(a.t, tangent)
      if (a.direction === -1) {
        tangent.negate()
      }

      // Tight right-hand driving lane offset perpendicular to exact road heading
      rightVec.crossVectors(tangent, upVec).normalize()
      pos.addScaledVector(rightVec, a.laneOffset)

      // Smooth fade at road entry/exit ends + pixel-level tree/building canopy occlusion guard!
      const edgeFade = Math.min(a.t / 0.06, (1 - a.t) / 0.06, 1)
      const targetVis = visibilityTest ? visibilityTest(pos) : 1
      a.visibility += (targetVis - a.visibility) * Math.min(1, safeDt * 18)
      const visFactor = a.visibility < 0.15 ? 0 : a.visibility
      const s = a.scale * Math.max(0, edgeFade) * visFactor

      if (upAxis === 'y') {
        const yaw = Math.atan2(tangent.x, tangent.z)
        dummy.position.set(pos.x, groundElevation, pos.z)
        dummy.rotation.set(0, yaw, 0)
        dummy.scale.set(s, s * (a.lengthStretch > 1.02 ? 1.08 : 1.0), s * a.lengthStretch)
        dummy.updateMatrix()
        carMesh.setMatrixAt(i, dummy.matrix)

        shadowDummy.position.set(pos.x, groundElevation + 0.005, pos.z)
        shadowDummy.rotation.set(0, yaw, 0)
        shadowDummy.scale.set(s, s, s * a.lengthStretch)
        shadowDummy.updateMatrix()
        shadowMesh.setMatrixAt(i, shadowDummy.matrix)
      } else {
        const yaw = Math.atan2(-tangent.x, tangent.y)
        dummy.position.set(pos.x, pos.y, groundElevation)
        dummy.rotation.set(0, 0, yaw)
        dummy.scale.set(s, s * a.lengthStretch, s * (a.lengthStretch > 1.02 ? 1.08 : 1.0))
        dummy.updateMatrix()
        carMesh.setMatrixAt(i, dummy.matrix)

        shadowDummy.position.set(pos.x, pos.y, groundElevation + 0.25)
        shadowDummy.rotation.set(0, 0, yaw)
        shadowDummy.scale.set(s, s * a.lengthStretch, s)
        shadowDummy.updateMatrix()
        shadowMesh.setMatrixAt(i, shadowDummy.matrix)
      }
    }

    carMesh.instanceMatrix.needsUpdate = true
    shadowMesh.instanceMatrix.needsUpdate = true
  }

  update(0.016)

  const dispose = () => {
    carGeo.dispose()
    carMat.dispose()
    shadowGeo.dispose()
    shadowMat.dispose()
    shadowTex.dispose()
  }

  return {
    group,
    update,
    dispose,
    carCount: agents.length,
  }
}
