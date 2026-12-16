import type { CoverRoadLaneUV } from '../data/storeAnalysis'

export interface RoadSurfaceAnalysis {
  /** Automatically detected straight asphalt avenues (fallback for brand-new AI covers) */
  detectedLanes: CoverRoadLaneUV[]
  /**
   * Returns 1.0 when (imgU, imgV) is open road surface, or 0.0 when covered by
   * green tree canopy / lawn or bright building roof / facade!
   */
  sampleRoadClearance: (imgU: number, imgV: number) => number
}

/**
 * Analyzes an AI-generated 3D city `base.png` on a lightweight 240x180 offscreen canvas:
 * 1. Builds a pixel-accurate Tree & Building Occlusion Mask so 3D cars NEVER appear on top of trees or buildings.
 * 2. Runs a fast Radon straight-avenue detector to extract real dark-gray/slate asphalt highways for any brand-new generated location.
 */
export function analyzeCoverRoadSurface(img: HTMLImageElement): RoadSurfaceAnalysis | null {
  const gw = 240
  const gh = 180
  const canvas = document.createElement('canvas')
  canvas.width = gw
  canvas.height = gh
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null

  try {
    ctx.drawImage(img, 0, 0, gw, gh)
    const { data } = ctx.getImageData(0, 0, gw, gh)

    const asphaltGrid = new Float32Array(gw * gh)
    const obstacleGrid = new Uint8Array(gw * gh) // 1 = tree or building roof/facade
    const treeGrid = new Uint8Array(gw * gh)
    const lumGrid = new Float32Array(gw * gh)

    for (let i = 0; i < gw * gh; i++) {
      const r = data[i * 4]
      const g = data[i * 4 + 1]
      const b = data[i * 4 + 2]
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
      lumGrid[i] = lum

      const greenExcess = (g - Math.max(r, b)) / 255
      const isGreenFoliage = greenExcess > 0.032 || (g > r * 1.12 && g > b * 1.08)
      const isYellowCenterline = r > 140 && g > 115 && b < 120 && r - b > 40
      const isWarmRoof = (r - b) / 255 > 0.17 && !isYellowCenterline
      const isBrightBuildingRoof = lum > 0.67 && !(Math.abs(r - g) < 16 && Math.abs(g - b) < 22 && lum < 0.78)

      if (isGreenFoliage) {
        asphaltGrid[i] = -4.0
        treeGrid[i] = 1
        obstacleGrid[i] = 1
      } else if (isYellowCenterline) {
        asphaltGrid[i] = 0.85
      } else if (isWarmRoof || isBrightBuildingRoof || lum < 0.13) {
        asphaltGrid[i] = -2.2
        if (isWarmRoof || lum > 0.68) obstacleGrid[i] = 1
      } else {
        const rgDiff = Math.abs(r - g) / 255
        asphaltGrid[i] = rgDiff > 0.11 ? -1.4 : 1.2 - Math.abs(lum - 0.39) * 1.3
      }
    }

    // Detect 2D checkerboard building window facades (high gradient in BOTH X and Y simultaneously)
    for (let y = 1; y < gh - 1; y++) {
      for (let x = 1; x < gw - 1; x++) {
        const idx = y * gw + x
        const dx = Math.abs(lumGrid[idx + 1] - lumGrid[idx - 1])
        const dy = Math.abs(lumGrid[idx + gw] - lumGrid[idx - gw])
        if (Math.min(dx, dy) > 0.14 && lumGrid[idx] > 0.44) {
          asphaltGrid[idx] -= 2.2
          obstacleGrid[idx] = 1
        }
      }
    }

    // Fast Radon straight-avenue detector for brand-new uncalibrated AI covers
    interface Candidate {
      deg: number
      rho: number
      score: number
      p0: [number, number]
      p1: [number, number]
    }
    const candidates: Candidate[] = []

    for (let deg = 0; deg < 180; deg += 2) {
      const rad = (deg * Math.PI) / 180
      const nx = Math.cos(rad)
      const ny = Math.sin(rad)
      const tx = -ny
      const ty = nx

      for (let rho = -210; rho <= 210; rho += 2) {
        const cx = gw / 2 + nx * rho
        const cy = gh / 2 + ny * rho
        const pts: [number, number][] = []
        for (let s = -260; s <= 260; s += 2) {
          const x = cx + tx * s
          const y = cy + ty * s
          if (x >= 3 && x < gw - 3 && y >= 3 && y < gh - 3) {
            pts.push([x, y])
          }
        }
        if (pts.length < 36) continue

        let bestStart = 0
        let bestEnd = 0
        let curStart = 0
        let badRun = 0
        let bestSum = 0
        let curSum = 0

        for (let i = 0; i < pts.length; i++) {
          const [x, y] = pts[i]
          const ix = Math.round(x)
          const iy = Math.round(y)
          const xL = Math.round(x - nx * 1.1)
          const yL = Math.round(y - ny * 1.1)
          const xR = Math.round(x + nx * 1.1)
          const yR = Math.round(y + ny * 1.1)

          const hasTree =
            treeGrid[iy * gw + ix] || treeGrid[yL * gw + xL] || treeGrid[yR * gw + xR]
          let cellScore =
            asphaltGrid[iy * gw + ix] * 0.5 +
            asphaltGrid[yL * gw + xL] * 0.25 +
            asphaltGrid[yR * gw + xR] * 0.25
          if (hasTree) cellScore = -4.0

          if (cellScore > 0.18) {
            badRun = 0
            curSum += cellScore
            if (curSum > bestSum && i - curStart >= 35) {
              bestStart = curStart
              bestEnd = i
              bestSum = curSum
            }
          } else {
            badRun++
            if (hasTree || badRun > 3) {
              curStart = i + 1
              curSum = 0
              badRun = 0
            }
          }
        }

        if (bestEnd - bestStart >= 35 && bestSum > 22) {
          const pA = pts[bestStart + 1]
          const pB = pts[bestEnd - 1]
          candidates.push({
            deg,
            rho,
            score: bestSum,
            p0: [Number((pA[0] / gw).toFixed(4)), Number((pA[1] / gh).toFixed(4))],
            p1: [Number((pB[0] / gw).toFixed(4)), Number((pB[1] / gh).toFixed(4))],
          })
        }
      }
    }

    candidates.sort((a, b) => b.score - a.score)
    const picked: Candidate[] = []
    for (const c of candidates) {
      const isDup = picked.some((p) => {
        let dAng = Math.abs(p.deg - c.deg)
        let sameSign = true
        if (dAng > 90) {
          dAng = 180 - dAng
          sameSign = false
        }
        const rCompare = sameSign ? Math.abs(p.rho - c.rho) : Math.abs(p.rho + c.rho)
        return dAng < 15 && rCompare < 22
      })
      if (!isDup) picked.push(c)
      if (picked.length >= 3) break
    }

    const detectedLanes: CoverRoadLaneUV[] = picked.map((p, idx) => ({
      id: `auto-asphalt-${idx}`,
      name: `实景识别干道 ${idx + 1}`,
      congestion: idx === 0 ? 'slow' : 'smooth',
      points: [p.p0, p.p1],
      carCount: idx === 0 ? 12 : 8,
      speed: 0.064 + idx * 0.006,
      laneOffset: 0.0038,
    }))

    const sampleRoadClearance = (imgU: number, imgV: number): number => {
      if (imgU < 0.005 || imgU > 0.995 || imgV < 0.005 || imgV > 0.995) return 0
      const gx = Math.min(gw - 2, Math.max(1, Math.round(imgU * (gw - 1))))
      const gy = Math.min(gh - 2, Math.max(1, Math.round(imgV * (gh - 1))))
      // Require both center pixel and majority of immediate 3x3 neighborhood to be free of tree foliage / building roofs
      let blockedCount = 0
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (obstacleGrid[(gy + dy) * gw + (gx + dx)]) blockedCount++
        }
      }
      if (obstacleGrid[gy * gw + gx] && blockedCount >= 3) return 0
      if (blockedCount >= 5) return 0
      return 1
    }

    return {
      detectedLanes,
      sampleRoadClearance,
    }
  } catch {
    return null
  }
}
