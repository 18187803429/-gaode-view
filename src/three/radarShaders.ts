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
}

/** Ground radar shared by the map card and the full-screen map. */
export function createCyanRadarMaterial(theme: RadarThemeKey = 'sky-coral'): THREE.ShaderMaterial {
  const p = RADAR_THEMES[theme]
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uSweepAngle: { value: 0 },
      uReveal: { value: 1 },
      uColorDeep: { value: p.radarDeep.clone() },
      uColorBright: { value: p.radarBright.clone() },
      uColorCore: { value: p.radarCore.clone() },
    },
    // Extend the quad and UVs together so the halo can fade outside the
    // dial, including at the four axes, without moving the dial or ticks.
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        const float padding = 1.26;
        vUv = (uv - 0.5) * padding + 0.5;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position * padding, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uSweepAngle;
      uniform float uReveal;
      uniform vec3 uColorDeep;
      uniform vec3 uColorBright;
      uniform vec3 uColorCore;
      varying vec2 vUv;

      const float TAU = 6.28318530718;
      const vec3 BLUE = vec3(0.015, 0.58, 1.0);
      const vec3 CYAN = vec3(0.10, 0.88, 1.0);
      const vec3 ICE = vec3(0.92, 0.99, 1.0);

      float bell(float d, float width) {
        float x = d / width;
        return exp(-x * x);
      }

      // Accumulate covered colour, not additive brightness. Highlights stay blue
      // even where the rail, tick, pointer and moving light overlap on white roofs.
      void layer(inout vec4 dst, vec3 color, float alpha) {
        dst = mix(dst, vec4(color, 1.0), clamp(alpha, 0.0, 1.0));
      }

      float tick(float angle, float count, float pixel, float width) {
        float distanceToTick = abs(fract(angle * count / TAU + 0.5) - 0.5) * TAU / count;
        return 1.0 - smoothstep(width - 0.48, width + 0.48, distanceToTick / pixel);
      }

      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        vec2 dir = p / max(r, 0.0001);
        vec2 tangent = vec2(-dir.y, dir.x);
        // Local pixel sizes along the projected ellipse keep the far rim legible.
        float radialPx = max(0.001, length(vec2(dFdx(r), dFdy(r))));
        float angularPx = max(0.001, length(vec2(dot(dFdx(p), tangent), dot(dFdy(p), tangent))));
        if (r > 1.26) discard;

        float angle = atan(p.y, p.x);
        float behind = mod(uSweepAngle - angle + TAU, TAU);
        float needleArc = min(behind, TAU - behind);
        float needleDistance = needleArc * r;
        const float rim = 0.978;
        float reveal = smoothstep(0.0, 0.08, uReveal - min(r, rim) * 0.92);
        vec4 ink = vec4(0.0);
        vec3 rail = mix(uColorBright, CYAN, 0.76);
        vec3 pale = mix(uColorCore, ICE, 0.52);

        // A barely visible hairline just beyond the store's gold reticle.
        vec3 frost = mix(CYAN, ICE, 0.73);
        layer(ink, frost, 0.24 * bell(r - 0.29, max(0.0026, radialPx * 0.60)));

        // Fixed half-radius ring and a narrow fan behind the moving hand.
        float mid = r - 0.54;
        layer(ink, rail, 0.18 * bell(mid, 0.016));
        layer(ink, pale, 0.76 * bell(mid, max(0.0032, radialPx * 0.61)));
        float sweepMask = smoothstep(0.06, 0.17, r) * (1.0 - smoothstep(0.96, 0.98, r));
        float fan = 1.0 - smoothstep(0.0, 0.65, behind);
        layer(ink, CYAN, 0.34 * fan * fan * sweepMask * r);
        layer(ink, CYAN, 0.34 * bell(needleDistance, 0.024) * sweepMask);
        layer(ink, ICE, 0.95 * bell(needleDistance, max(0.004, angularPx * 0.72)) * sweepMask);

        // A white-blue crest rolls outwards, leaving a translucent blue wake inside.
        float phase = fract(uTime / 4.8);
        float wave = r - mix(0.035, 0.965, phase);
        float fade = smoothstep(0.0, 0.12, phase) * (1.0 - smoothstep(0.71, 1.0, phase));
        float wake = bell(wave, wave < 0.0 ? 0.065 : 0.014);
        float crest = bell(wave, max(0.0055, radialPx * 0.85));
        layer(ink, mix(BLUE, CYAN, wake), 0.32 * wake * fade);
        layer(ink, mix(CYAN, ICE, crest), 0.83 * crest * fade);

        // The moving lights follow the blue centreline. The much finer rails
        // straddle it, separated by a few pixels even on the foreshortened side.
        float inset = rim - r;
        float offset = max(0.013, radialPx * 1.65);
        float railWidth = max(0.0033, radialPx * 0.68);
        float innerRail = bell(inset - offset, railWidth);
        float outerRail = bell(inset + offset, railWidth);
        float rimLine = bell(inset, max(0.0031, radialPx * 0.57));
        layer(ink, mix(uColorDeep, CYAN, 0.60), bell(inset, 0.026) * 0.27);
        layer(ink, BLUE, rimLine * 0.51);

        // Keep the scale entirely inside the innermost rail.
        float tickDepth = inset - offset;
        float minor = tick(angle, 120.0, angularPx, 0.49) * (1.0 - smoothstep(0.009, 0.029, tickDepth));
        float medium = tick(angle, 24.0, angularPx, 0.58) * (1.0 - smoothstep(0.018, 0.044, tickDepth));
        float major = tick(angle, 12.0, angularPx, 0.72) * (1.0 - smoothstep(0.034, 0.067, tickDepth));
        float marks = max(max(0.69 * minor, 0.84 * medium), 0.96 * major);
        layer(ink, frost, marks * smoothstep(0.0, radialPx, tickDepth));

        // Blue companions at +/-120 degrees from the moving sweep.
        float arc = abs(needleArc - TAU / 3.0);
        // A broad pool of light straddles the rim. Stretch the luminous core
        // along the tangent, independently of the thin dial stroke.
        float aspect = sqrt(clamp(radialPx / angularPx, 0.65, 1.85));
        vec2 local = vec2(arc * aspect, inset / aspect);
        const float hazeScale = 1.15;
        float hazeDist = length(local * vec2(0.78, 1.0)) / hazeScale;
        // The white centre and blue mist share a continuous falloff.
        float mist = bell(hazeDist, 0.158);
        float bloom = bell(hazeDist, 0.093);
        float focus = bell(hazeDist, 0.038);
        float haloFade = 1.0 - smoothstep(1.17, 1.26, r);
        float opacity = (0.26 * mist + 0.46 * bloom + 0.12 * focus) * haloFade;
        vec3 haze = mix(vec3(0.02, 0.53, 0.94), vec3(0.02, 0.86, 0.98), bloom);
        layer(ink, mix(haze, ICE, 0.22 * bloom + 0.52 * focus), opacity);

        // Catch the light on both sides without cutting through the soft centre.
        float reflected = bell(arc, 0.19);
        layer(ink, frost, (innerRail + outerRail) * (0.83 + 0.16 * reflected));

        // The bright white tip straddles the outer dial. Use the same angular
        // distance as the needle so it stays attached through the 0/2π seam.
        float tip = length(vec2(needleArc * aspect * 0.78, inset / aspect));
        float whiteGlow = 0.27 * bell(tip, 0.156) + 0.46 * bell(tip, 0.077) + 0.27 * bell(tip, 0.029);
        layer(ink, vec3(1.0), whiteGlow * haloFade);

        gl_FragColor = vec4(ink.rgb / max(ink.a, 0.0001), ink.a * reveal);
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
 * 1:1 参考图中心底座 · 暖金刻度底座与呼吸光芯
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

        // The moving wave is drawn once by the main radar, across its entire radius.
        float ringSum = clamp(r1 * seg1 + r2 * tick2 * 0.94 + r3 * seg3 * 0.90 + radialTicks, 0.0, 1.0);
        float alpha = clamp((coreHot * 0.96 + coreHalo + ringSum * 0.92) * breathe, 0.0, 0.96);

        vec3 richAmber = vec3(0.98, 0.56, 0.06);
        vec3 vividGold = vec3(1.0, 0.82, 0.22);
        vec3 warmWhite = vec3(1.0, 0.98, 0.88);

        // Rich saturated amber-gold on daytime roofs, transitioning cleanly to sunlit white at center core
        vec3 col = mix(richAmber, vividGold, clamp(ringSum * 0.75, 0.0, 1.0));
        col = mix(col, warmWhite, clamp(coreHot * 0.92 + r1 * seg1 * 0.28, 0.0, 1.0));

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
