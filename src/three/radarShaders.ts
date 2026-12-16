import * as THREE from 'three'

export type RadarThemeKey = 'sky-coral' | 'red-gold'

export interface RadarPalette {
  radarDeep: THREE.Color
  radarBright: THREE.Color
  radarCore: THREE.Color
  fenceBase: THREE.Color
  fenceBright: THREE.Color
  fenceCrest: THREE.Color
  ribbonColor: THREE.Color
  pillarStart: THREE.Color
  pillarEnd: THREE.Color
}

export const RADAR_THEMES: Record<RadarThemeKey, RadarPalette> = {
  // 清透冰青（零突兀红光！纯冰蓝与珍珠白扫楼描边，红色留给吉祥物与直接竞品）
  'sky-coral': {
    radarDeep: new THREE.Color('#0ea5e9'),
    radarBright: new THREE.Color('#38bdf8'),
    radarCore: new THREE.Color('#f0f9ff'),
    fenceBase: new THREE.Color('#0284c7'),
    fenceBright: new THREE.Color('#38bdf8'),
    fenceCrest: new THREE.Color('#bae6fd'),
    ribbonColor: new THREE.Color('#7dd3fc'),
    pillarStart: new THREE.Color('#ff5a3d'),
    pillarEnd: new THREE.Color('#fde68a'),
  },
  // 暖金沙盘（克制香槟金与暖白描边 + 轻柔珊瑚底环，高级不刺眼）
  'red-gold': {
    radarDeep: new THREE.Color('#f59e0b'),
    radarBright: new THREE.Color('#fbbf24'),
    radarCore: new THREE.Color('#fffbeb'),
    fenceBase: new THREE.Color('#ff6b4a'),
    fenceBright: new THREE.Color('#fbbf24'),
    fenceCrest: new THREE.Color('#fef3c7'),
    ribbonColor: new THREE.Color('#fde68a'),
    pillarStart: new THREE.Color('#ff4b3a'),
    pillarEnd: new THREE.Color('#fef08a'),
  },
}

const QUAD_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export function applyRadarTheme(
  theme: RadarThemeKey,
  mats: {
    radarMat?: THREE.ShaderMaterial | null
    fenceMat?: THREE.ShaderMaterial | null
    waveRibbonMat?: THREE.ShaderMaterial | null
    pillarMat?: THREE.ShaderMaterial | null
    buildingEdgeMat?: THREE.ShaderMaterial | null
  },
) {
  const p = RADAR_THEMES[theme]
  if (mats.radarMat) {
    mats.radarMat.uniforms.uColorDeep.value.copy(p.radarDeep)
    mats.radarMat.uniforms.uColorBright.value.copy(p.radarBright)
    mats.radarMat.uniforms.uColorCore.value.copy(p.radarCore)
  }
  if (mats.fenceMat) {
    mats.fenceMat.uniforms.uColorBase.value.copy(p.fenceBase)
    mats.fenceMat.uniforms.uColorBright.value.copy(p.fenceBright)
    mats.fenceMat.uniforms.uColorCrest.value.copy(p.fenceCrest)
  }
  if (mats.waveRibbonMat) {
    mats.waveRibbonMat.uniforms.uColor.value.copy(p.ribbonColor)
  }
  if (mats.pillarMat) {
    mats.pillarMat.uniforms.uColorStart.value.copy(p.pillarStart)
    mats.pillarMat.uniforms.uColorEnd.value.copy(p.pillarEnd)
  }
  if (mats.buildingEdgeMat) {
    mats.buildingEdgeMat.uniforms.uEdgeColor.value.copy(p.fenceBright)
    mats.buildingEdgeMat.uniforms.uPulseColor.value.copy(p.fenceCrest)
  }
}

/**
 * 1:1 复刻参考图外光圈 · 丝滑全息双轨光环 + 极淡隐约表盘细刻度 + 与指针 120° 正三角固定同步滚动的 3 段高光流光
 */
export function createCyanRadarMaterial(theme: RadarThemeKey = 'sky-coral'): THREE.ShaderMaterial {
  const p = RADAR_THEMES[theme]
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uSweepAngle: { value: 0 },
      uReveal: { value: 1 },
      uColorDeep: { value: p.radarDeep.clone() },
      uColorBright: { value: p.radarBright.clone() },
      uColorCore: { value: p.radarCore.clone() },
    },
    vertexShader: QUAD_VERTEX,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSweepAngle;
      uniform float uReveal;
      uniform vec3 uColorDeep;
      uniform vec3 uColorBright;
      uniform vec3 uColorCore;
      varying vec2 vUv;

      const float TAU = 6.28318530718;
      const float THIRD_TAU = 2.09439510239; // 120 deg
      const float SIXTH_TAU = 1.04719755120; // 60 deg

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float angle = atan(p.y, p.x);
        float normAngle = mod(angle + TAU, TAU) / TAU;
        // diff = 0 right AT the rotating sweep needle; diff > 0 trails behind the needle
        float diff = mod(uSweepAngle - angle + TAU * 2.0, TAU);

        // 1. Airy holographic cyan rim sheen just inside the outer ring (keeps 3D buildings razor-sharp!)
        float rimAtmosphere = smoothstep(0.72, 0.96, r) * smoothstep(0.992, 0.955, r) * 0.13;

        // 2. Clean, smooth continuous double outer cyan rings (exact reference proportion!)
        float outerMain = exp(-pow((r - 0.984) / 0.0046, 2.0)) * 0.95;
        float innerCompanion = exp(-pow((r - 0.950) / 0.0036, 2.0)) * 0.80;
        float rimBloom = exp(-pow((r - 0.970) / 0.024, 2.0)) * 0.30;

        // 3. Rigid 120° EQUILATERAL TRIANGLE fixed-sync marquee light bars locked 1:1 to the sweep needle!
        // Vertices sit at diff = 0° (needle tip), 120°, and 240° — rotating smoothly as a fixed triangle!
        float triDist = abs(mod(diff + SIXTH_TAU, THIRD_TAU) - SIXTH_TAU);
        float triArc = exp(-pow(triDist / 0.155, 2.0));
        float triHotspot = exp(-pow(triDist / 0.042, 2.0));
        float triHalo = exp(-pow(triDist / 0.24, 2.0)) * 0.55;

        float triRail = exp(-pow((r - 0.984) / 0.0072, 2.0))
          + exp(-pow((r - 0.950) / 0.0062, 2.0)) * 0.65;
        float marqueeCore = triArc * triRail * 1.12;
        float marqueeStar = triHotspot * exp(-pow((r - 0.976) / 0.022, 2.0)) * 1.28;
        float marqueeBloom = triHalo * exp(-pow((r - 0.972) / 0.032, 2.0)) * 0.72;

        // Subtle understated watch-dial ticks (barely-there whisper ticks, gently illuminated near the 3 triangle glints)
        float tickHighlight = 0.22 + 0.36 * triHalo;
        float fineAngDist = abs(fract(normAngle * 96.0 + 0.5) - 0.5);
        float fineTick = smoothstep(0.09, 0.018, fineAngDist)
          * smoothstep(0.922, 0.928, r) * smoothstep(0.952, 0.946, r) * (0.20 * tickHighlight * 1.8);

        float majorAngDist = abs(fract(normAngle * 16.0 + 0.5) - 0.5);
        float majorTick = smoothstep(0.028, 0.005, majorAngDist)
          * smoothstep(0.902, 0.910, r) * smoothstep(0.982, 0.976, r) * (0.28 + 0.34 * triHalo);

        // 4. Clean single delicate continuous hairline inner ring at half-radius (r = 0.56)
        float midRing = exp(-pow((r - 0.56) / 0.0042, 2.0)) * 0.76;
        float midHalo = exp(-pow((r - 0.56) / 0.016, 2.0)) * 0.15;

        // 5. Sleek reference-proportioned milky-cyan sweep fan (~50 deg) + razor-sharp cyan-white needle
        float wedgeAngular = pow(smoothstep(0.92, 0.0, diff), 1.70);
        float wedgeRadial = smoothstep(0.14, 0.945, r) * smoothstep(0.962, 0.942, r);
        float sweepWedge = wedgeAngular * wedgeRadial;
        float sweepNeedle = exp(-pow(diff / 0.0088, 2.0)) * smoothstep(0.07, 0.14, r) * smoothstep(0.986, 0.972, r);
        float sweepNeedleHalo = exp(-pow(diff / 0.030, 2.0)) * smoothstep(0.07, 0.18, r) * smoothstep(0.984, 0.960, r) * 0.30;

        // 6. Calm subtle outward sonar ring (~6.2s cycle)
        float rawCycle = fract(uTime * 0.16);
        float pulseR = min(0.95, rawCycle * 1.16);
        float inActive = step(rawCycle, 0.82);
        float pulseFade = smoothstep(0.95, 0.68, pulseR) * smoothstep(0.0, 0.08, pulseR) * inActive;
        float pulseCore = exp(-pow((r - pulseR) / 0.0075, 2.0)) * pulseFade * 0.48;
        float pulseTrail = smoothstep(pulseR - 0.10, pulseR, r) * smoothstep(pulseR + 0.010, pulseR, r) * pulseFade * 0.14;

        float revealMask = smoothstep(0.0, 0.08, uReveal - r * 0.92);

        // Reference holographic optical palette (pure luminous aqua -> electric ice cyan -> sparkling white)
        vec3 aqua = mix(uColorDeep, vec3(0.04, 0.78, 1.0), 0.62);
        vec3 iceCyan = mix(uColorBright, vec3(0.36, 0.96, 1.0), 0.62);
        vec3 pureWhite = vec3(0.97, 0.998, 1.0);

        vec3 color = aqua * (rimAtmosphere + rimBloom + midHalo + sweepWedge * 0.40 + sweepNeedleHalo + pulseTrail + marqueeBloom * 0.85);
        color += iceCyan * (outerMain * 0.94 + innerCompanion * 0.90 + fineTick + majorTick + midRing + sweepWedge * 0.32 + pulseCore * 0.65 + marqueeCore * 0.65);
        color += pureWhite * (outerMain * 0.34 + innerCompanion * 0.24 + sweepNeedle * 1.32 + sweepWedge * 0.14 + pulseCore * 0.52 + marqueeCore * 1.05 + marqueeStar * 1.25);

        float alpha = rimAtmosphere
          + rimBloom * 0.62
          + outerMain * 0.90
          + innerCompanion * 0.82
          + fineTick
          + majorTick
          + marqueeCore * 0.95
          + marqueeStar * 0.96
          + marqueeBloom * 0.72
          + midRing * 0.76
          + midHalo
          + sweepWedge * 0.34
          + sweepNeedle * 0.96
          + sweepNeedleHalo
          + pulseCore * 0.65
          + pulseTrail;

        gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.96) * revealMask);
      }
    `,
  })
}

/**
 * 数字孪生 3D 起伏全息电子围栏（支持天青暖金 / 品牌珊瑚红金双主题实时切换）
 */
export function createDigitalTwinFence(
  upAxis: 'y' | 'z',
  theme: RadarThemeKey = 'sky-coral',
): {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
  dispose: () => void
} {
  const geo = new THREE.CylinderGeometry(0.955, 0.955, 1.0, 144, 14, true)
  geo.translate(0, 0.5, 0)

  const posAttr = geo.getAttribute('position')
  const angles = new Float32Array(posAttr.count)
  const heights = new Float32Array(posAttr.count)
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i)
    const y = posAttr.getY(i)
    const z = posAttr.getZ(i)
    angles[i] = Math.atan2(-z, x)
    heights[i] = Math.max(0, Math.min(1, y))
  }
  geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1))
  geo.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1))

  if (upAxis === 'z') {
    geo.rotateX(Math.PI / 2)
  }

  const p = RADAR_THEMES[theme]
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uSweepAngle: { value: 0 },
      uReveal: { value: 1 },
      uIsZUp: { value: upAxis === 'z' ? 1.0 : 0.0 },
      uColorBase: { value: p.fenceBase.clone() },
      uColorBright: { value: p.fenceBright.clone() },
      uColorCrest: { value: p.fenceCrest.clone() },
    },
    vertexShader: /* glsl */ `
      attribute float aAngle;
      attribute float aHeight;

      uniform float uTime;
      uniform float uSweepAngle;
      uniform float uReveal;
      uniform float uIsZUp;

      varying float vAngle;
      varying float vHeight;
      varying float vCrestBoost;

      const float TAU = 6.28318530718;

      void main() {
        vAngle = aAngle;
        vHeight = aHeight;

        float w1 = sin(aAngle * 5.0 - uTime * 2.0) * 0.28;
        float w2 = sin(aAngle * 9.0 + uTime * 1.4) * 0.17;
        float w3 = cos(aAngle * 14.0 - uTime * 2.9) * 0.07;

        float diff = mod(uSweepAngle - aAngle + TAU * 2.0, TAU);
        float sweepCrest = exp(-pow(diff / 0.44, 2.0)) * 0.56;
        vCrestBoost = sweepCrest;

        float waveMultiplier = max(0.32, (0.72 + w1 + w2 + w3 + sweepCrest)) * uReveal;
        float radialRipple = 1.0 + sin(aAngle * 8.0 + uTime * 2.2) * 0.012 * aHeight;

        vec3 displaced = position;
        if (uIsZUp > 0.5) {
          displaced.x *= radialRipple;
          displaced.y *= radialRipple;
          displaced.z = aHeight * waveMultiplier;
        } else {
          displaced.x *= radialRipple;
          displaced.z *= radialRipple;
          displaced.y = aHeight * waveMultiplier;
        }

        gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorBase;
      uniform vec3 uColorBright;
      uniform vec3 uColorCrest;

      varying float vAngle;
      varying float vHeight;
      varying float vCrestBoost;

      const float TAU = 6.28318530718;

      void main() {
        float h = vHeight;
        float normA = mod(vAngle + TAU, TAU);

        float bodyGrad = pow(1.0 - h, 1.55) * 0.52 + 0.11;
        float topRidge = exp(-pow((h - 0.965) / 0.044, 2.0));
        float topSubLine = exp(-pow((h - 0.84) / 0.018, 2.0)) * 0.42;
        float baseRim = exp(-pow(h / 0.075, 2.0)) * 0.86;

        float colWave = smoothstep(0.84, 0.985, abs(sin(normA * 48.0)));
        float majorPillar = smoothstep(0.965, 0.996, abs(sin(normA * 12.0)));
        float verticalBars = (colWave * 0.30 + majorPillar * 0.58) * (0.35 + 0.65 * (1.0 - h));

        float scanLine = exp(-pow(fract(h * 3.0 - uTime * 0.7) - 0.5, 2.0) * 32.0) * 0.38;
        float fineGrid = smoothstep(0.86, 0.98, abs(sin(h * 22.0 - uTime * 1.4))) * 0.14;

        // Crest blends smoothly toward warm brand coral-gold when radar sweep passes
        vec3 ridgeTint = mix(vec3(1.0, 0.99, 0.97), uColorCrest, clamp(vCrestBoost * 1.15, 0.0, 0.85));

        vec3 color = uColorBase * (bodyGrad + fineGrid);
        color += uColorBright * (baseRim * 0.8 + verticalBars + scanLine + topSubLine);
        color += uColorCrest * (vCrestBoost * (0.5 + 0.85 * h));
        color += ridgeTint * (topRidge * 1.12 + majorPillar * 0.2);

        float alpha = bodyGrad * 0.46
          + topRidge * 0.94
          + topSubLine * 0.5
          + baseRim * 0.72
          + verticalBars * 0.52
          + scanLine * 0.46
          + vCrestBoost * 0.44;

        gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.92));
      }
    `,
  })

  const mesh = new THREE.Mesh(geo, material)
  mesh.renderOrder = 6

  return {
    mesh,
    material,
    dispose: () => {
      geo.dispose()
      material.dispose()
    },
  }
}

/**
 * 悬浮在电子围栏外侧的 3D 错落起伏数据波纹环
 */
export function createDigitalTwinWaveRibbon(
  upAxis: 'y' | 'z',
  theme: RadarThemeKey = 'sky-coral',
): {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
  dispose: () => void
} {
  const geo = new THREE.CylinderGeometry(1.005, 1.005, 0.1, 144, 2, true)
  const posAttr = geo.getAttribute('position')
  const angles = new Float32Array(posAttr.count)
  const bandV = new Float32Array(posAttr.count)
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i)
    const y = posAttr.getY(i)
    const z = posAttr.getZ(i)
    angles[i] = Math.atan2(-z, x)
    bandV[i] = (y + 0.05) / 0.1
  }
  geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1))
  geo.setAttribute('aBandV', new THREE.BufferAttribute(bandV, 1))

  if (upAxis === 'z') {
    geo.rotateX(Math.PI / 2)
  }

  const p = RADAR_THEMES[theme]
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uIsZUp: { value: upAxis === 'z' ? 1.0 : 0.0 },
      uColor: { value: p.ribbonColor.clone() },
    },
    vertexShader: /* glsl */ `
      attribute float aAngle;
      attribute float aBandV;
      uniform float uTime;
      uniform float uIsZUp;
      varying float vAngle;
      varying float vBandV;

      void main() {
        vAngle = aAngle;
        vBandV = aBandV;

        float floatHeight = 0.72
          + sin(aAngle * 4.0 + uTime * 1.8) * 0.22
          + cos(aAngle * 7.0 - uTime * 2.4) * 0.13;

        vec3 pos = position;
        if (uIsZUp > 0.5) {
          pos.z += floatHeight;
        } else {
          pos.y += floatHeight;
        }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      varying float vAngle;
      varying float vBandV;

      void main() {
        float centerLine = exp(-pow((vBandV - 0.5) / 0.22, 2.0));
        float dash = smoothstep(-0.15, 0.35, sin(vAngle * 18.0 - uTime * 2.6));
        float pulse = 0.65 + 0.35 * sin(vAngle * 3.0 + uTime * 2.8);

        vec3 col = mix(uColor, vec3(1.0, 0.99, 0.96), centerLine * 0.65);
        float alpha = centerLine * (0.28 + 0.72 * dash) * pulse * 0.85;
        gl_FragColor = vec4(col, alpha);
      }
    `,
  })

  const mesh = new THREE.Mesh(geo, material)
  mesh.renderOrder = 7

  return {
    mesh,
    material,
    dispose: () => {
      geo.dispose()
      material.dispose()
    },
  }
}

/**
 * 目标门店中心全息暖红金光柱（呼应红白餐饮品牌色）
 */
export function createTargetLightPillar(
  upAxis: 'y' | 'z',
  theme: RadarThemeKey = 'sky-coral',
): {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
  dispose: () => void
} {
  const geo = new THREE.CylinderGeometry(0.16, 0.32, 1.0, 32, 1, true)
  geo.translate(0, 0.5, 0)
  if (upAxis === 'z') {
    geo.rotateX(Math.PI / 2)
  }

  const p = RADAR_THEMES[theme]
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColorStart: { value: p.pillarStart.clone() },
      uColorEnd: { value: p.pillarEnd.clone() },
    },
    vertexShader: QUAD_VERTEX,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorStart;
      uniform vec3 uColorEnd;
      varying vec2 vUv;

      void main() {
        float h = vUv.y;
        float coreFade = pow(1.0 - h, 1.65) * 0.62;
        float ring1 = exp(-pow(fract(h * 2.0 - uTime * 0.8) - 0.5, 2.0) * 42.0) * (1.0 - h) * 0.74;
        float shimmer = 0.75 + 0.25 * sin(vUv.x * 25.13 + uTime * 2.2);

        vec3 col = mix(uColorStart, uColorEnd, clamp(ring1 + h * 0.45, 0.0, 1.0));
        float alpha = (coreFade + ring1) * shimmer * 0.7;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.85));
      }
    `,
  })

  const mesh = new THREE.Mesh(geo, material)
  mesh.renderOrder = 8

  return {
    mesh,
    material,
    dispose: () => {
      geo.dispose()
      material.dispose()
    },
  }
}

/**
 * 1:1 参考图中心底座 · 三层暖金橙科技刻度环 + 纯白高亮中心星核 + 轻呼吸扩散
 */
export function createGoldReticleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
    },
    vertexShader: QUAD_VERTEX,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float a = atan(p.y, p.x);
        float breathe = 0.92 + 0.08 * sin(uTime * 2.2);

        // Reference sunlit white-gold brilliant core right under marker tip
        float coreHot = exp(-r * r * 12.0);
        float coreHalo = exp(-r * r * 3.8) * 0.56;

        // Ring 1: razor-crisp inner segmented golden HUD arcs (clockwise)
        float r1 = exp(-pow((r - 0.42) / 0.015, 2.0));
        float seg1 = 0.42 + 0.58 * smoothstep(-0.12, 0.22, sin(a * 6.0 + uTime * 0.75));

        // Ring 2: delicate mid golden ring with fine radial tech dashes (counter-clockwise)
        float r2 = exp(-pow((r - 0.66) / 0.014, 2.0));
        float tick2 = 0.45 + 0.55 * smoothstep(0.02, 0.52, sin(a * 32.0 - uTime * 0.55));

        // Ring 3: crisp outer tech bracket arcs + fine radial ticks between r2 and r3
        float r3 = exp(-pow((r - 0.88) / 0.015, 2.0));
        float seg3 = 0.38 + 0.62 * smoothstep(-0.18, 0.28, sin(a * 8.0 + uTime * 0.40));
        float radialTicks = smoothstep(0.92, 0.99, abs(sin(a * 24.0)))
          * smoothstep(0.68, 0.71, r) * smoothstep(0.86, 0.83, r) * 0.55;

        // Single calm expanding warm-gold halo wave
        float waveR = fract(uTime * 0.24);
        float wave = exp(-pow((r - waveR) / 0.028, 2.0)) * smoothstep(1.0, 0.46, waveR) * 0.76;

        float ringSum = clamp(r1 * seg1 + r2 * tick2 * 0.94 + r3 * seg3 * 0.90 + radialTicks, 0.0, 1.0);
        float alpha = clamp((coreHot * 0.96 + coreHalo + ringSum * 0.92 + wave * 0.75) * breathe, 0.0, 0.96);

        vec3 richAmber = vec3(0.98, 0.56, 0.06);
        vec3 vividGold = vec3(1.0, 0.82, 0.22);
        vec3 warmWhite = vec3(1.0, 0.98, 0.88);

        // Rich saturated amber-gold on daytime roofs, transitioning cleanly to sunlit white at center core
        vec3 col = mix(richAmber, vividGold, clamp(ringSum * 0.75 + wave * 0.5, 0.0, 1.0));
        col = mix(col, warmWhite, clamp(coreHot * 0.92 + r1 * seg1 * 0.28 + wave * 0.25, 0.0, 1.0));

        gl_FragColor = vec4(col, alpha);
      }
    `,
  })
}

/**
 * 1:1 参考图竞品底部发光双环（平时精致饱和红/蓝/紫白心双环，旋转扫线触碰时瞬间高亮炸开水波纹！）
 */
export function createCompetitorRippleMaterial(hexColor: string): THREE.ShaderMaterial {
  const c = new THREE.Color(hexColor)
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: c },
      uBoost: { value: 0 },
      uHitProgress: { value: 1 },
      uPhase: { value: 0 },
    },
    vertexShader: QUAD_VERTEX,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uBoost;
      uniform float uHitProgress;
      uniform float uPhase;
      varying vec2 vUv;

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;

        float hitActive = clamp(uBoost, 0.0, 1.25);

        // Compact, razor-sharp jewel-like POI ground base (same width as icon badge, zero blurry overlapping puddles!)
        float centerCore = exp(-r * r * 68.0);
        float coloredDisc = exp(-r * r * 22.0) * (0.42 + hitActive * 0.32);
        float innerRing = exp(-pow((r - 0.23) / 0.022, 2.0)) * (0.96 + hitActive * 0.14);
        float outerRing = exp(-pow((r - 0.39) / 0.019, 2.0)) * (0.86 + hitActive * 0.18);

        // Swept-only vivid double expanding water-ripple burst when rotating sweep line touches this POI
        float burstR1 = mix(0.24, 0.96, clamp(uHitProgress, 0.0, 1.0));
        float burstR2 = mix(0.24, 0.96, clamp(uHitProgress - 0.22, 0.0, 1.0));

        float fade1 = smoothstep(0.96, 0.42, burstR1);
        float fade2 = smoothstep(0.96, 0.42, burstR2) * step(0.03, uHitProgress - 0.22);

        float burst1 = exp(-pow((r - burstR1) / 0.034, 2.0)) * fade1 * hitActive * 1.28;
        float burst2 = exp(-pow((r - burstR2) / 0.028, 2.0)) * fade2 * hitActive * 0.96;

        // Keep category color super vivid & luminous; brighten cleanly toward white on core & swept burst crest
        vec3 vividCol = clamp(uColor * 1.15, 0.0, 1.0);
        vec3 brightTint = mix(vividCol, vec3(1.0, 0.99, 0.98), 0.58);
        vec3 pureWhite = vec3(1.0, 1.0, 1.0);

        vec3 col = vividCol;
        col = mix(col, brightTint, clamp(innerRing * 0.24 + (burst1 + burst2) * 0.48, 0.0, 0.78));
        col = mix(col, pureWhite, clamp(centerCore * 0.96, 0.0, 1.0));

        float alpha = centerCore * 0.96
          + coloredDisc
          + innerRing * 0.92
          + outerRing * 0.80
          + burst1 * 0.96
          + burst2 * 0.82;

        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.98));
      }
    `,
  })
}

/**
 * 选中竞品时连向目标门店的 3D 发光流光弧线 Shader（暖珊瑚红 → 琥珀金）
 */
export function createFlowArcMaterial(hexColor = '#ff5a3d'): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0 },
      uColorStart: { value: new THREE.Color(hexColor) },
      uColorEnd: { value: new THREE.Color('#ffb703') },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColorStart;
      uniform vec3 uColorEnd;
      varying vec2 vUv;

      void main() {
        float t = vUv.x;
        vec3 baseColor = mix(uColorStart, uColorEnd, t);

        float p1 = exp(-pow(fract(t - uTime * 0.75) - 0.5, 2.0) * 55.0);
        float p2 = exp(-pow(fract(t - uTime * 0.75 + 0.5) - 0.5, 2.0) * 65.0);
        float glow = p1 + p2 * 0.8;

        float ends = smoothstep(0.0, 0.05, t) * smoothstep(1.0, 0.95, t);
        vec3 finalColor = mix(baseColor, vec3(1.0, 0.98, 0.92), clamp(glow, 0.0, 1.0));
        float alpha = (0.55 + glow * 0.45) * ends;

        gl_FragColor = vec4(finalColor, alpha);
      }
    `,
  })
}

/**
 * 数字孪生 · 实景建筑物常驻「纯直线 · 蓝色包裹纯白」高抗锯齿霓虹描边 Shader（1 DrawCall）
 * - 采样预烘焙的各向同性三通道连续距离场贴图（R=纯白细芯, G=亮蓝包裹实线, B=柔和霓虹外晕）+ 16x 各向异性三线性 Mipmap；
 * - 彻底消除斜向采样丢点造成的虚线/串珠锯齿感，呈现与参考图 2 一致的顺滑纤细纯直线“蓝包白”霓虹光效！
 */
export function createBuildingEdgeOutlineOverlay(_theme: RadarThemeKey = 'sky-coral'): {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
  dispose: () => void
} {
  const geo = new THREE.PlaneGeometry(2, 2)

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uEdgeMaskTex: { value: null as THREE.Texture | null },
      uHasEdgeMask: { value: 0 },
      uBaseTex: { value: null as THREE.Texture | null },
      uHasBaseTex: { value: 0 },
      uBaseTexSize: { value: new THREE.Vector2(1448, 1086) },
      uUvScale: { value: new THREE.Vector2(1, 1) },
      uUvOffset: { value: new THREE.Vector2(0, 0) },
      uTime: { value: 0 },
      uSweepAngle: { value: 0 },
      uOpacity: { value: 0 },
      uEdgeColor: { value: new THREE.Color('#00a6ff') },
      uPulseColor: { value: new THREE.Color('#ffffff') },
    },
    vertexShader: /* glsl */ `
      varying vec2 vScreenUv;
      void main() {
        vScreenUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uEdgeMaskTex;
      uniform float uHasEdgeMask;
      uniform sampler2D uBaseTex;
      uniform float uHasBaseTex;
      uniform vec2 uBaseTexSize;
      uniform vec2 uUvScale;
      uniform vec2 uUvOffset;
      uniform float uTime;
      uniform float uSweepAngle;
      uniform float uOpacity;
      uniform vec3 uEdgeColor;
      uniform vec3 uPulseColor;

      varying vec2 vScreenUv;

      float getLuma(vec3 c) {
        return dot(c, vec3(0.299, 0.587, 0.114));
      }

      float isFlatAsphalt(vec3 c) {
        float l = getLuma(c);
        float rgDiff = abs(c.r - c.g);
        float greenEx = max(0.0, c.g - max(c.r, c.b));
        return smoothstep(0.44, 0.30, l) * smoothstep(0.075, 0.025, rgDiff) * step(greenEx, 0.028);
      }

      void main() {
        if (uHasEdgeMask < 0.5 || uOpacity <= 0.01) discard;

        vec2 uv = vScreenUv * uUvScale + uUvOffset;

        // Pre-baked isotropic continuous RGB coaxial field sampled with 16x Anisotropic Trilinear Mipmaps:
        // R = razor-thin continuous white core, G = crisp solid blue wrapper, B = soft neon-blue outer aura
        vec3 field = texture2D(uEdgeMaskTex, uv).rgb;

        float whiteCore = smoothstep(0.40, 0.74, field.r);
        float blueSheath = smoothstep(0.20, 0.45, field.g);
        float neonGlow = smoothstep(0.04, 0.38, field.b);

        if (blueSheath < 0.015 && neonGlow < 0.03) discard;

        // Suppress any stray lines inside wide flat dark-gray asphalt roadbeds only (never break building edges!)
        float roadMask = 1.0;
        if (uHasBaseTex > 0.5) {
          vec2 rPx = 4.0 / max(uBaseTexSize, vec2(512.0));
          float aScore = (
            isFlatAsphalt(texture2D(uBaseTex, uv).rgb) +
            isFlatAsphalt(texture2D(uBaseTex, uv + vec2( rPx.x, 0.0)).rgb) +
            isFlatAsphalt(texture2D(uBaseTex, uv + vec2(-rPx.x, 0.0)).rgb) +
            isFlatAsphalt(texture2D(uBaseTex, uv + vec2(0.0,  rPx.y)).rgb) +
            isFlatAsphalt(texture2D(uBaseTex, uv + vec2(0.0, -rPx.y)).rgb)
          ) / 5.0;
          roadMask = smoothstep(0.84, 0.55, aScore);
        }
        if (roadMask < 0.05) discard;

        // Coaxial Straight-Line Neon Profile (Reference Image 2):
        // Sleek ~2.2px solid electric cyan-blue line cleanly wrapping a fine ~0.85px pure-white center line
        vec3 outerHaloBlue = vec3(0.00, 0.45, 0.95);
        vec3 solidWrapBlue = mix(vec3(0.00, 0.58, 0.98), vec3(0.10, 0.80, 1.00), blueSheath);
        vec3 pureWhite = vec3(1.0, 1.0, 1.0);

        vec3 col = mix(outerHaloBlue, solidWrapBlue, blueSheath);
        col = mix(col, pureWhite, whiteCore * 0.96);

        float alpha = max(neonGlow * 0.36, max(blueSheath * 0.92, whiteCore * 0.98)) * roadMask * uOpacity;

        if (alpha < 0.025) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
      }
    `,
  })

  const mesh = new THREE.Mesh(geo, material)
  mesh.frustumCulled = false
  mesh.renderOrder = 1

  return {
    mesh,
    material,
    dispose: () => {
      geo.dispose()
      material.dispose()
    },
  }
}

/**
 * 全屏高德 3D 地图 · 核心商圈数字孪生建筑线框描边光环（Z-up）
 */
export function createAmapBuildingWireframeGroup(
  radiusUnits: number,
  theme: RadarThemeKey = 'sky-coral',
): {
  group: THREE.Group
  updateTheme: (next: RadarThemeKey) => void
  update: (elapsed: number) => void
  dispose: () => void
} {
  const group = new THREE.Group()
  const p = RADAR_THEMES[theme]

  const edgeMat = new THREE.LineBasicMaterial({
    color: p.fenceBright.clone(),
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  })
  const roofMat = new THREE.MeshBasicMaterial({
    color: p.fenceBase.clone(),
    transparent: true,
    opacity: 0.08,
    depthWrite: false,
    side: THREE.DoubleSide,
  })

  // Representative commercial landmark prisms framing the core block in Z-up space
  const blocks: Array<{ x: number; y: number; w: number; d: number; h: number; rot: number }> = [
    { x: -0.26, y: 0.22, w: 0.18, d: 0.13, h: 0.15, rot: 0.22 },
    { x: 0.28, y: 0.19, w: 0.21, d: 0.14, h: 0.19, rot: -0.18 },
    { x: -0.34, y: -0.18, w: 0.17, d: 0.15, h: 0.16, rot: 0.14 },
    { x: 0.31, y: -0.24, w: 0.19, d: 0.14, h: 0.22, rot: -0.12 },
    { x: 0.04, y: 0.38, w: 0.22, d: 0.12, h: 0.14, rot: 0.08 },
    { x: -0.08, y: -0.36, w: 0.20, d: 0.12, h: 0.17, rot: -0.06 },
  ]

  const geoms: THREE.BufferGeometry[] = []

  for (const b of blocks) {
    const bw = b.w * radiusUnits
    const bd = b.d * radiusUnits
    const bh = b.h * radiusUnits
    const box = new THREE.BoxGeometry(bw, bd, bh)
    const edges = new THREE.EdgesGeometry(box)
    geoms.push(box, edges)

    const wire = new THREE.LineSegments(edges, edgeMat)
    wire.position.set(b.x * radiusUnits, b.y * radiusUnits, bh * 0.5 + 2.5)
    wire.rotation.z = b.rot
    wire.renderOrder = 10
    group.add(wire)

    const shell = new THREE.Mesh(box, roofMat)
    shell.position.copy(wire.position)
    shell.rotation.z = b.rot
    shell.renderOrder = 9
    group.add(shell)
  }

  return {
    group,
    updateTheme(next: RadarThemeKey) {
      const np = RADAR_THEMES[next]
      edgeMat.color.copy(np.fenceBright)
      roofMat.color.copy(np.fenceBase)
    },
    update(elapsed: number) {
      edgeMat.opacity = 0.45 + 0.25 * (0.5 + 0.5 * Math.sin(elapsed * 2.4))
    },
    dispose() {
      geoms.forEach((g) => g.dispose())
      edgeMat.dispose()
      roofMat.dispose()
    },
  }
}
