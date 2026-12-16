import * as THREE from 'three'
import type { WeatherSceneMode } from '../services/amapWeather'

export interface Weather3DHandle {
  group: THREE.Group
  setMode: (mode: WeatherSceneMode) => void
  update: (dt: number, elapsed: number) => void
  dispose: () => void
}

/**
 * Lightweight 3D Weather Particle Layer overlaid in Three.js (Y-up for Hook Card):
 * - rain: 170 slanted translucent 3D rain streaks falling swiftly across the scene
 * - snow: 150 soft glowing snowflakes drifting with gentle sinusoidal breeze
 * - sunny: 45 warm golden sunlit dust motes rising gently
 * - cloudy: subtle translucent misty veil drifting overhead
 *
 * Zero extra AI image generation needed — weather is 100% decoupled from the cached base map!
 */
export function createWeather3DSystem(initialMode: WeatherSceneMode = 'rain'): Weather3DHandle {
  const group = new THREE.Group()
  let activeMode: WeatherSceneMode = initialMode

  const boundsX = 12.5
  const boundsZ = 10.5
  const topY = 8.5

  // 1. Rain Streaks (LineSegments = 1 DrawCall)
  const rainCount = 170
  const rainPositions = new Float32Array(rainCount * 2 * 3)
  const rainMeta: Array<{ x: number; y: number; z: number; speed: number; len: number }> = []
  for (let i = 0; i < rainCount; i++) {
    const x = (Math.random() - 0.5) * boundsX * 2
    const y = Math.random() * topY
    const z = (Math.random() - 0.5) * boundsZ * 2
    const speed = 11.5 + Math.random() * 5.5
    const len = 0.65 + Math.random() * 0.45
    rainMeta.push({ x, y, z, speed, len })
  }
  const rainGeo = new THREE.BufferGeometry()
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3))
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
  })
  const rainLines = new THREE.LineSegments(rainGeo, rainMat)
  rainLines.renderOrder = 20
  group.add(rainLines)

  // 2. Snow Flakes (Points with soft radial circle shader = 1 DrawCall)
  const snowCount = 150
  const snowPositions = new Float32Array(snowCount * 3)
  const snowMeta: Array<{ x: number; y: number; z: number; speed: number; phase: number }> = []
  for (let i = 0; i < snowCount; i++) {
    const x = (Math.random() - 0.5) * boundsX * 2
    const y = Math.random() * topY
    const z = (Math.random() - 0.5) * boundsZ * 2
    snowMeta.push({ x, y, z, speed: 1.4 + Math.random() * 1.1, phase: Math.random() * Math.PI * 2 })
    snowPositions[i * 3] = x
    snowPositions[i * 3 + 1] = y
    snowPositions[i * 3 + 2] = z
  }
  const snowGeo = new THREE.BufferGeometry()
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3))
  const snowMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uColor: { value: new THREE.Color('#ffffff') },
      uSize: { value: 11.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uSize;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(uSize * (16.0 / max(1.0, -mv.z)), 3.0, 14.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float alpha = smoothstep(1.0, 0.15, d) * 0.88;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  })
  const snowPoints = new THREE.Points(snowGeo, snowMat)
  snowPoints.renderOrder = 20
  group.add(snowPoints)

  // 3. Sunny Floating Warm Gold Motes (1 DrawCall)
  const moteCount = 46
  const motePositions = new Float32Array(moteCount * 3)
  const moteMeta: Array<{ x: number; y: number; z: number; speed: number; phase: number }> = []
  for (let i = 0; i < moteCount; i++) {
    const x = (Math.random() - 0.5) * 10
    const y = 0.6 + Math.random() * 5.2
    const z = (Math.random() - 0.5) * 8.5
    moteMeta.push({ x, y, z, speed: 0.28 + Math.random() * 0.25, phase: Math.random() * Math.PI * 2 })
    motePositions[i * 3] = x
    motePositions[i * 3 + 1] = y
    motePositions[i * 3 + 2] = z
  }
  const moteGeo = new THREE.BufferGeometry()
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3))
  const moteMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color('#ffe082') },
      uSize: { value: 12.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uSize;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(uSize * (15.0 / max(1.0, -mv.z)), 3.0, 16.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float alpha = exp(-d * d * 3.8) * 0.72;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  })
  const sunMotes = new THREE.Points(moteGeo, moteMat)
  sunMotes.renderOrder = 20
  group.add(sunMotes)

  function syncVisibility() {
    rainLines.visible = activeMode === 'rain'
    snowPoints.visible = activeMode === 'snow'
    sunMotes.visible = activeMode === 'sunny'
  }
  syncVisibility()

  const update = (dt: number, elapsed: number) => {
    const safeDt = Math.min(dt, 0.05)

    if (activeMode === 'rain') {
      const windX = -2.2
      const posAttr = rainGeo.getAttribute('position') as THREE.BufferAttribute
      const arr = posAttr.array as Float32Array
      for (let i = 0; i < rainCount; i++) {
        const m = rainMeta[i]
        m.y -= m.speed * safeDt
        m.x += windX * safeDt
        if (m.y < 0) {
          m.y = topY + Math.random() * 1.5
          m.x = (Math.random() - 0.5) * boundsX * 2
          m.z = (Math.random() - 0.5) * boundsZ * 2
        }
        const idx = i * 6
        arr[idx] = m.x
        arr[idx + 1] = m.y
        arr[idx + 2] = m.z
        arr[idx + 3] = m.x - windX * 0.055 * m.len
        arr[idx + 4] = m.y + m.len
        arr[idx + 5] = m.z
      }
      posAttr.needsUpdate = true
    } else if (activeMode === 'snow') {
      const posAttr = snowGeo.getAttribute('position') as THREE.BufferAttribute
      const arr = posAttr.array as Float32Array
      for (let i = 0; i < snowCount; i++) {
        const m = snowMeta[i]
        m.y -= m.speed * safeDt
        m.x += Math.sin(elapsed * 1.4 + m.phase) * 0.65 * safeDt
        if (m.y < 0.05) {
          m.y = topY
          m.x = (Math.random() - 0.5) * boundsX * 2
          m.z = (Math.random() - 0.5) * boundsZ * 2
        }
        arr[i * 3] = m.x
        arr[i * 3 + 1] = m.y
        arr[i * 3 + 2] = m.z
      }
      posAttr.needsUpdate = true
    } else if (activeMode === 'sunny') {
      const posAttr = moteGeo.getAttribute('position') as THREE.BufferAttribute
      const arr = posAttr.array as Float32Array
      for (let i = 0; i < moteCount; i++) {
        const m = moteMeta[i]
        m.y += m.speed * safeDt
        m.x += Math.cos(elapsed * 0.7 + m.phase) * 0.2 * safeDt
        if (m.y > 5.8) {
          m.y = 0.5
        }
        arr[i * 3] = m.x
        arr[i * 3 + 1] = m.y
        arr[i * 3 + 2] = m.z
      }
      posAttr.needsUpdate = true
    }
  }

  return {
    group,
    setMode(mode: WeatherSceneMode) {
      activeMode = mode
      syncVisibility()
    },
    update,
    dispose() {
      rainGeo.dispose()
      rainMat.dispose()
      snowGeo.dispose()
      snowMat.dispose()
      moteGeo.dispose()
      moteMat.dispose()
    },
  }
}
