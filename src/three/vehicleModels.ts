import * as THREE from 'three'

// Relative frequency in city traffic. Only the Paint slot varies per instance.
const street = ['#ffffff', '#f1f5f9', '#dbe4ee', '#aab9ca', '#788699', '#35455c', '#233854', '#272e38', '#ac4943']
const commercial = ['#fcfdff', '#cad5e0', '#62778c']
const sport = ['#ed4b4d', '#2476c9', '#f9b935', '#f4f6f9']
const fleet = [
  { id: 'sedan', weight: 34, paints: street },
  { id: 'hatchback', weight: 12, paints: street },
  { id: 'suv', weight: 22, paints: street },
  { id: 'taxi', weight: 8, paints: ['#ffbd30', '#23b9ac'] },
  { id: 'van', weight: 6, paints: commercial },
  { id: 'pickup', weight: 4, paints: street },
  { id: 'bus', weight: 4, paints: ['#29abc4', '#408be2', '#50bb9b'] },
  { id: 'box_truck', weight: 4, paints: commercial },
  { id: 'sports_car', weight: 4, paints: sport },
  { id: 'police_car', weight: 1, paints: ['#edf4ff'] },
  { id: 'race_car', weight: 1, paints: sport },
]

export interface VehicleModel {
  id: string
  weight: number
  paints: string[]
  geometry: THREE.BufferGeometry
  length: number
  width: number
  height: number
}

// Bake the separate wheels and material groups into one mesh per model.
// These untextured GLBs only need a paint mask, fixed part colours and lamp brightness.
function flattenVehicle(root: THREE.Object3D) {
  const positions: number[] = []
  const normals: number[] = []
  const indices: number[] = []
  const paint: number[] = []
  const colors: number[] = []
  const lights: number[] = []
  root.updateMatrixWorld(true)
  root.traverse((mesh) => {
    if (!(mesh instanceof THREE.Mesh)) return
    const material = mesh.material as THREE.MeshStandardMaterial
    const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld)
    const pos = geo.getAttribute('position')
    const normal = geo.getAttribute('normal')
    const base = positions.length / 3
    const isPaint = material.name === 'Paint'
    const color = material.name === 'Glass' ? new THREE.Color('#426885') : material.color
    const glow = material.name === 'Headlight' ? 1.4 : material.name === 'Taillight' ? 1.1 : 0
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i))
      normals.push(normal.getX(i), normal.getY(i), normal.getZ(i))
      paint.push(isPaint ? 1 : 0)
      colors.push(color.r, color.g, color.b)
      lights.push(glow)
    }
    const count = geo.index?.count ?? pos.count
    for (let i = 0; i < count; i++) indices.push(base + (geo.index?.getX(i) ?? i))
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('aPaintMask', new THREE.Float32BufferAttribute(paint, 1))
  geometry.setAttribute('aPartColor', new THREE.Float32BufferAttribute(colors, 3))
  geometry.setAttribute('aEmissive', new THREE.Float32BufferAttribute(lights, 1))
  geometry.setIndex(indices)
  geometry.computeBoundingBox()
  const bounds = geometry.boundingBox!
  const size = bounds.getSize(new THREE.Vector3())
  const center = bounds.getCenter(new THREE.Vector3())
  geometry.translate(-center.x, -bounds.min.y, -center.z)
  return { geometry, length: size.z, width: size.x, height: size.y }
}

// Share CPU-side templates between the card, resizes and the full-screen map.
let templates: Promise<VehicleModel[]> | undefined

export function loadVehicleModels(): Promise<VehicleModel[]> {
  if (!templates) {
    templates = loadFleet().catch((error) => {
      templates = undefined
      throw error
    })
  }
  return templates
}

async function loadFleet() {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
  const loader = new GLTFLoader()
  const models = await Promise.allSettled(fleet.map(async (type) => {
    const { scene } = await loader.loadAsync(`/vehicles/${type.id}.glb`)
    return { ...type, ...flattenVehicle(scene) }
  }))
  const available: VehicleModel[] = []
  for (const model of models) {
    if (model.status === 'fulfilled') available.push(model.value)
    else console.warn('Vehicle unavailable', model.reason)
  }
  if (!available.length) throw new Error('No vehicle models loaded')
  return available
}
