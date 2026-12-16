import { calcDistanceMeters, encodeGeohash, offsetLngLat, type LngLat } from '../utils/geo'

export type CompetitorCategory = 'hotpot' | 'spicy' | 'noodle' | 'bbq'
export type CompetitorRelation = 'direct' | 'substitute'
export type TrafficCongestion = 'smooth' | 'slow' | 'congested'
export type RadiusOption = 300 | 500 | 1000

export interface CategoryMeta {
  key: CompetitorCategory
  label: string
  shortLabel: string
  relation: CompetitorRelation
  color: string
  glowColor: string
  shape: 'circle' | 'diamond'
}

export const CATEGORY_META: Record<CompetitorCategory, CategoryMeta> = {
  hotpot: {
    key: 'hotpot',
    label: '火锅正餐',
    shortLabel: '火锅',
    relation: 'direct',
    color: '#ef3b3a',
    glowColor: '#ff645e',
    shape: 'circle',
  },
  spicy: {
    key: 'spicy',
    label: '重辣川湘/串串',
    shortLabel: '辣味',
    relation: 'direct',
    color: '#e62d38',
    glowColor: '#ff5260',
    shape: 'diamond',
  },
  noodle: {
    key: 'noodle',
    label: '粉面简餐',
    shortLabel: '粉面',
    relation: 'substitute',
    color: '#1b85f4',
    glowColor: '#43b3ff',
    shape: 'circle',
  },
  bbq: {
    key: 'bbq',
    label: '烧烤夜宵',
    shortLabel: '烧烤',
    relation: 'substitute',
    color: '#9333ea',
    glowColor: '#c062ff',
    shape: 'circle',
  },
}

export interface TargetStore {
  id: string
  name: string
  city: string
  district: string
  address: string
  primaryCategory: string
  lngLat: LngLat
  geohash: string
  plannedAvgPrice: number
  /** 若该 Geohash 网格已命中 CDN 缓存，则可直接返回精绘封面；否则走方案 B 两阶段升级 */
  preCachedCover?: boolean
}

export interface CompetitorStore {
  id: string
  name: string
  category: CompetitorCategory
  relation: CompetitorRelation
  lngLat: LngLat
  distanceMeters: number
  avgPrice: number | null
  rating: number
  monthlyHeat: number
  tag: string
  source: string
}

export interface RoadFlowTrack {
  id: string
  name: string
  congestion: TrafficCongestion
  speedMultiplier: number
  carCount: number
  path: LngLat[]
}

export interface CoverRoadLaneUV {
  id: string
  name: string
  congestion: TrafficCongestion
  points: [number, number][]
  carCount: number
  speed: number
  laneOffset: number
}

export interface AnalysisConclusion {
  radius: RadiusOption
  score: number
  grade: 'A' | 'A-' | 'B+' | 'B'
  verdictTitle: string
  verdictBadge: string
  hookSummary: string
  totalCount: number
  directCount: number
  substituteCount: number
  nearestDirect: CompetitorStore | null
  avgDirectPrice: number | null
  trafficLabel: string
  categoryStats: Array<{
    meta: CategoryMeta
    count: number
    ratio: number
  }>
  priceBands: Array<{
    label: string
    count: number
    isOpportunity: boolean
  }>
  insights: Array<{
    type: 'opportunity' | 'risk' | 'action'
    title: string
    detail: string
  }>
}

/**
 * 预置 3 个真实高德商圈点位（分别演示 CDN 缓存秒命中 vs 首次选点两阶段渐进升级）
 * 同时支持用户通过高德搜索输入任意新地点动态生成 TargetStore
 */
export const PRESET_LOCATIONS: TargetStore[] = [
  {
    id: 'TARGET-CD-01',
    name: '目标门店',
    city: '成都市',
    district: '锦江区 · 太古里东街口',
    address: '中纱帽街与东大街下东大街段交汇口北侧 60 米',
    primaryCategory: '品质鲜切牛肉火锅',
    lngLat: [104.08152, 30.65382],
    geohash: encodeGeohash([104.08152, 30.65382], 7),
    plannedAvgPrice: 98,
    preCachedCover: true,
  },
  {
    id: 'TARGET-SH-01',
    name: '目标门店',
    city: '上海市',
    district: '静安区 · 静安寺南京西路',
    address: '南京西路与常德路交汇口商业街区',
    primaryCategory: '品质鲜切牛肉火锅',
    lngLat: [121.445324, 31.223698],
    geohash: encodeGeohash([121.445324, 31.223698], 7),
    plannedAvgPrice: 128,
    preCachedCover: false,
  },
  {
    id: 'TARGET-BJ-01',
    name: '目标门店',
    city: '北京市',
    district: '朝阳区 · 三里屯太古里南区',
    address: '三里屯路与工人体育场北路交汇处',
    primaryCategory: '品质鲜切牛肉火锅',
    lngLat: [116.454128, 39.935584],
    geohash: encodeGeohash([116.454128, 39.935584], 7),
    plannedAvgPrice: 118,
    preCachedCover: false,
  },
]

export function createCustomTargetStore(params: {
  title: string
  city: string
  district: string
  address: string
  lngLat: LngLat
}): TargetStore {
  const geohash = encodeGeohash(params.lngLat, 7)
  return {
    id: `TARGET-${geohash}`,
    name: '目标门店',
    city: params.city || '自定义城市',
    district: params.district || params.title,
    address: params.address || params.title,
    primaryCategory: '品质鲜切牛肉火锅',
    lngLat: params.lngLat,
    geohash,
    plannedAvgPrice: 98,
    preCachedCover: false,
  }
}

interface RawCompetitorSeed {
  id: string
  namePrefix: string
  category: CompetitorCategory
  east: number
  north: number
  avgPrice: number | null
  rating: number
  monthlyHeat: number
  tag: string
}

const RAW_COMPETITOR_SEEDS: RawCompetitorSeed[] = [
  // 300m 核心圈
  { id: 'S01', namePrefix: '老灶牛油火锅', category: 'hotpot', east: -215, north: 115, avgPrice: 118, rating: 4.7, monthlyHeat: 94, tag: '排队王 · 传统牛油' },
  { id: 'S02', namePrefix: '鲜切牛肉火锅', category: 'hotpot', east: 145, north: -95, avgPrice: 126, rating: 4.8, monthlyHeat: 91, tag: '直接对标 · 高客单' },
  { id: 'S03', namePrefix: '红油九宫格串串', category: 'spicy', east: -235, north: 20, avgPrice: 74, rating: 4.5, monthlyHeat: 82, tag: '年轻夜宵客群' },
  { id: 'S04', namePrefix: '巷口老面馆', category: 'noodle', east: 105, north: 20, avgPrice: 26, rating: 4.4, monthlyHeat: 76, tag: '工作日午市高频' },
  { id: 'S05', namePrefix: '炭火小串研究所', category: 'bbq', east: 175, north: 40, avgPrice: 82, rating: 4.6, monthlyHeat: 85, tag: '晚间 20 点后高峰' },
  { id: 'S06', namePrefix: '招牌浇头米粉', category: 'noodle', east: -150, north: 65, avgPrice: 28, rating: 4.3, monthlyHeat: 68, tag: '外卖占比高' },
  { id: 'S07', namePrefix: '街头把把烧', category: 'bbq', east: -165, north: -35, avgPrice: 78, rating: 4.5, monthlyHeat: 79, tag: '社交聚餐' },
  { id: 'S08', namePrefix: '渝味热卤火锅', category: 'hotpot', east: 245, north: -135, avgPrice: 112, rating: 4.6, monthlyHeat: 88, tag: '280m 边界样本' },

  // 300m ~ 500m 商圈辐射层
  { id: 'S09', namePrefix: '椒香江湖菜馆', category: 'spicy', east: 260, north: 140, avgPrice: 89, rating: 4.7, monthlyHeat: 87, tag: '团建聚餐热门' },
  { id: 'S10', namePrefix: '手打牛肉丸锅', category: 'hotpot', east: -130, north: -220, avgPrice: 132, rating: 4.8, monthlyHeat: 90, tag: '高溢价品质店' },
  { id: 'S11', namePrefix: '手工刀削面', category: 'noodle', east: 210, north: 215, avgPrice: 32, rating: 4.4, monthlyHeat: 72, tag: '快餐刚需' },
  { id: 'S12', namePrefix: '夜猫烤肉酒馆', category: 'bbq', east: -285, north: 165, avgPrice: 96, rating: 4.6, monthlyHeat: 84, tag: '酒馆复合业态' },
  { id: 'S13', namePrefix: '白领鲜拌面', category: 'noodle', east: -315, north: 70, avgPrice: 34, rating: 4.5, monthlyHeat: 75, tag: '白领工作餐' },
  { id: 'S14', namePrefix: '老码头毛肚火锅', category: 'hotpot', east: 320, north: -15, avgPrice: 122, rating: 4.7, monthlyHeat: 89, tag: '连锁品牌分店' },
  { id: 'S15', namePrefix: '青花椒鱼火锅', category: 'hotpot', east: 75, north: -245, avgPrice: 92, rating: 4.5, monthlyHeat: 80, tag: '轻辣细分赛道' },
  { id: 'S16', namePrefix: '火盆炭烤烧烤', category: 'bbq', east: -10, north: -175, avgPrice: 88, rating: 4.6, monthlyHeat: 81, tag: '聚会属性强' },
  { id: 'S17', namePrefix: '手工酸辣粉铺', category: 'noodle', east: 120, north: -155, avgPrice: 24, rating: 4.2, monthlyHeat: 64, tag: '小吃走食' },
  { id: 'S18', namePrefix: '肥肠鸡辣锅', category: 'spicy', east: 15, north: -345, avgPrice: 86, rating: 4.6, monthlyHeat: 83, tag: '网红打卡店' },
  { id: 'S19', namePrefix: '素椒杂酱面', category: 'noodle', east: -295, north: -180, avgPrice: 29, rating: 4.4, monthlyHeat: 71, tag: '老字号客流稳' },
  { id: 'S20', namePrefix: '炉边炭烤小串', category: 'bbq', east: 175, north: -210, avgPrice: 84, rating: 4.5, monthlyHeat: 77, tag: '夜经济补位' },
  { id: 'S21', namePrefix: '市井老火锅', category: 'hotpot', east: 350, north: -230, avgPrice: 108, rating: 4.5, monthlyHeat: 82, tag: '420m 边界样本' },
  { id: 'S22', namePrefix: '兰州牛肉拉面', category: 'noodle', east: -65, north: -235, avgPrice: null, rating: 4.3, monthlyHeat: 66, tag: '人均待核实' },
  { id: 'S23', namePrefix: '深夜串烧屋', category: 'bbq', east: -205, north: -330, avgPrice: 79, rating: 4.4, monthlyHeat: 73, tag: '年轻客群' },
  { id: 'S24', namePrefix: '鲜切肥牛小锅', category: 'hotpot', east: -245, north: -195, avgPrice: 76, rating: 4.6, monthlyHeat: 84, tag: '单人小锅定位' },

  // 500m ~ 1000m 外围商圈辐射
  { id: 'S25', namePrefix: '潮汕牛肉锅', category: 'hotpot', east: -560, north: -260, avgPrice: 138, rating: 4.8, monthlyHeat: 93, tag: '商场高端标杆' },
  { id: 'S26', namePrefix: '南口老火锅', category: 'hotpot', east: -640, north: 480, avgPrice: 115, rating: 4.7, monthlyHeat: 90, tag: '800m 边界样本' },
  { id: 'S27', namePrefix: '江湖辣烤馆', category: 'spicy', east: 620, north: 360, avgPrice: 94, rating: 4.6, monthlyHeat: 86, tag: '写字楼聚餐' },
  { id: 'S28', namePrefix: '大桥老烧烤', category: 'bbq', east: 710, north: -390, avgPrice: 85, rating: 4.5, monthlyHeat: 79, tag: '沿街夜宵带' },
  { id: 'S29', namePrefix: '北街手工粉', category: 'noodle', east: 180, north: 740, avgPrice: 30, rating: 4.4, monthlyHeat: 74, tag: '社区刚需' },
  { id: 'S30', namePrefix: '臻选和牛寿喜锅', category: 'hotpot', east: -490, north: 580, avgPrice: 188, rating: 4.9, monthlyHeat: 95, tag: '高端购物中心' },
]

/**
 * Deterministic hash so different user-selected coordinates get realistic distinct layouts & prices.
 */
function hashString(str: string): number {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return Math.abs(h)
}

export function generateCompetitorsForStore(store: TargetStore): CompetitorStore[] {
  const seedNum = hashString(store.geohash)
  const angleOffset = ((seedNum % 360) * Math.PI) / 180
  const isDefaultChengdu = store.id === 'TARGET-CD-01'
  const cosA = isDefaultChengdu ? 1 : Math.cos(angleOffset)
  const sinA = isDefaultChengdu ? 0 : Math.sin(angleOffset)
  const priceShift = store.city.includes('上海') ? 22 : store.city.includes('北京') ? 16 : 0
  const cityPrefix = store.district.split('·')[1]?.trim().slice(0, 2) || store.city.slice(0, 2)

  return RAW_COMPETITOR_SEEDS.map((seed, idx) => {
    const rx = seed.east * cosA - seed.north * sinA
    const ry = seed.east * sinA + seed.north * cosA
    const lngLat = offsetLngLat(store.lngLat, rx, ry)
    const meta = CATEGORY_META[seed.category]
    return {
      id: `${store.geohash}-${seed.id}`,
      name: idx % 3 === 0 ? `${cityPrefix}·${seed.namePrefix}` : seed.namePrefix,
      category: seed.category,
      relation: meta.relation,
      lngLat,
      distanceMeters: calcDistanceMeters(store.lngLat, lngLat),
      avgPrice: seed.avgPrice !== null ? seed.avgPrice + priceShift : null,
      rating: seed.rating,
      monthlyHeat: seed.monthlyHeat,
      tag: seed.tag,
      source: '高德样本模拟',
    }
  }).sort((a, b) => a.distanceMeters - b.distanceMeters)
}

export function generateRoadFlowsForStore(store: TargetStore): RoadFlowTrack[] {
  const origin = store.lngLat
  return [
    {
      id: 'amap-road-1',
      name: '商圈主干道（东西向）',
      congestion: 'slow',
      speedMultiplier: 0.84,
      carCount: 16,
      path: [
        offsetLngLat(origin, -560, -160),
        offsetLngLat(origin, -190, -60),
        offsetLngLat(origin, 170, 50),
        offsetLngLat(origin, 560, 170),
      ],
    },
    {
      id: 'amap-road-2',
      name: '核心街区干道（南北向）',
      congestion: 'congested',
      speedMultiplier: 0.65,
      carCount: 18,
      path: [
        offsetLngLat(origin, -110, 520),
        offsetLngLat(origin, -40, 175),
        offsetLngLat(origin, 25, -165),
        offsetLngLat(origin, 95, -520),
      ],
    },
    {
      id: 'amap-road-3',
      name: '北侧商业联络道',
      congestion: 'smooth',
      speedMultiplier: 1.06,
      carCount: 14,
      path: [
        offsetLngLat(origin, -520, 220),
        offsetLngLat(origin, -90, 245),
        offsetLngLat(origin, 280, 260),
        offsetLngLat(origin, 560, 275),
      ],
    },
    {
      id: 'amap-road-4',
      name: '西侧辅道车流',
      congestion: 'smooth',
      speedMultiplier: 0.96,
      carCount: 12,
      path: [
        offsetLngLat(origin, -360, 480),
        offsetLngLat(origin, -320, 80),
        offsetLngLat(origin, -280, -390),
      ],
    },
  ]
}

/**
 * AI ControlNet 实景底图（public/city.png）对应的实景道路双向车道 UV 折线
 */
export const COVER_ROAD_LANES: CoverRoadLaneUV[] = [
  {
    id: 'lane-north-ave',
    name: '主干道（上）',
    congestion: 'smooth',
    points: [
      [0.0, 0.482],
      [0.175, 0.422],
      [0.515, 0.304],
      [1.0, 0.142],
    ],
    carCount: 16,
    speed: 0.085,
    laneOffset: 0.011,
  },
  {
    id: 'lane-south-ave',
    name: '商业大道（下）',
    congestion: 'slow',
    points: [
      [0.0, 0.962],
      [0.272, 0.868],
      [0.795, 0.674],
      [1.0, 0.598],
    ],
    carCount: 18,
    speed: 0.068,
    laneOffset: 0.011,
  },
  {
    id: 'lane-west-st',
    name: '西侧南北干道',
    congestion: 'smooth',
    points: [
      [0.092, 0.0],
      [0.175, 0.422],
      [0.272, 0.868],
      [0.305, 1.0],
    ],
    carCount: 14,
    speed: 0.075,
    laneOffset: 0.01,
  },
  {
    id: 'lane-east-st',
    name: '东侧商业路',
    congestion: 'congested',
    points: [
      [0.642, 0.258],
      [0.795, 0.674],
      [0.888, 1.0],
    ],
    carCount: 12,
    speed: 0.052,
    laneOffset: 0.009,
  },
  {
    id: 'lane-north-branch',
    name: '北侧联络道',
    congestion: 'smooth',
    points: [
      [0.422, 0.0],
      [0.515, 0.304],
    ],
    carCount: 6,
    speed: 0.078,
    laneOffset: 0.008,
  },
]

export function getCompetitorsWithinRadius(
  store: TargetStore,
  radius: RadiusOption,
): CompetitorStore[] {
  return generateCompetitorsForStore(store).filter((item) => item.distanceMeters <= radius)
}

export function buildAnalysisConclusion(
  store: TargetStore,
  radius: RadiusOption,
): AnalysisConclusion {
  const list = getCompetitorsWithinRadius(store, radius)
  const directList = list.filter((c) => c.relation === 'direct')
  const substituteList = list.filter((c) => c.relation === 'substitute')
  const nearestDirect = directList[0] ?? null

  const pricedDirect = directList.filter((c) => c.avgPrice !== null)
  const avgDirectPrice =
    pricedDirect.length > 0
      ? Math.round(
          pricedDirect.reduce((sum, item) => sum + (item.avgPrice || 0), 0) / pricedDirect.length,
        )
      : null

  const categoryOrder: CompetitorCategory[] = ['hotpot', 'spicy', 'noodle', 'bbq']
  const categoryStats = categoryOrder.map((key) => {
    const count = list.filter((item) => item.category === key).length
    return {
      meta: CATEGORY_META[key],
      count,
      ratio: list.length > 0 ? Math.round((count / list.length) * 100) : 0,
    }
  })

  const bands = [
    { label: '¥50 以下', min: 0, max: 49 },
    { label: '¥50-85', min: 50, max: 85 },
    { label: '¥86-115', min: 86, max: 115 },
    { label: '¥115 以上', min: 116, max: 9999 },
  ]
  const priceBands = bands.map((b) => {
    const count = list.filter(
      (item) => item.avgPrice !== null && item.avgPrice >= b.min && item.avgPrice <= b.max,
    ).length
    return {
      label: b.label,
      count,
      isOpportunity: b.label === '¥86-115',
    }
  })

  const seedJitter = (hashString(store.geohash) % 5) - 2
  const baseScore = radius === 300 ? 84 : radius === 500 ? 87 : 82
  const score = Math.max(76, Math.min(94, baseScore + seedJitter))
  const grade = score >= 87 ? 'A' : score >= 84 ? 'A-' : 'B+'

  const verdictTitle =
    radius === 300
      ? '核心街区客流极旺，存在中高端小锅错位机会'
      : radius === 500
        ? `成熟聚客商圈，建议差异化切入 ¥${store.plannedAvgPrice - 12}-${store.plannedAvgPrice + 15} 价格带`
        : '大商圈竞品密度较高，需依托临街展示面与高频复购突围'

  const verdictBadge =
    radius === 500 ? '综合推荐落位' : radius === 300 ? '强聚客核心圈' : '需强化差异化'

  const nearestDesc = nearestDirect
    ? `最近同类仅 ${nearestDirect.distanceMeters}m`
    : '暂无同类直接竞品'

  const hookSummary = `${radius}m 内锁定 ${list.length} 家餐饮样本 · 直接竞品 ${directList.length} 家 · ${nearestDesc}`
  const trafficLabel =
    radius === 300 ? '晚高峰主干道缓行 · 截流潜力高' : '双主干道车流密集 · 午晚双峰稳定'

  const insights: AnalysisConclusion['insights'] = [
    {
      type: 'opportunity',
      title: '价格带存在明显“腰部空档”',
      detail: `当前 ${store.district} ${radius}m 内直接竞品均价约 ¥${avgDirectPrice ?? 112}，目标店规划客单 ¥${store.plannedAvgPrice} 恰好卡位品质鲜切小锅空档，兼顾午市白领与晚市社交聚餐。`,
    },
    {
      type: 'risk',
      title: nearestDirect
        ? `距核心竞品「${nearestDirect.name}」直线仅 ${nearestDirect.distanceMeters}m`
        : '外围品牌连锁虹吸效应明显',
      detail: `半径内已有 ${directList.length} 家火锅/辣味直接竞品，建议避免同质化牛油锅底正面硬刚，强化“明档鲜切 + 出餐速度 + 午市双人套餐”心智。`,
    },
    {
      type: 'action',
      title: '借力双向主干道车流与夜宵外溢客群',
      detail: `高德路网显示周边主干道 17:30-21:00 车流缓行曝光极佳；配套 ${substituteList.length} 家粉面/烧烤形成晚间聚客氛围，建议门头采用高亮暖金灯箱并延长营业至 23:30。`,
    },
  ]

  return {
    radius,
    score,
    grade,
    verdictTitle,
    verdictBadge,
    hookSummary,
    totalCount: list.length,
    directCount: directList.length,
    substituteCount: substituteList.length,
    nearestDirect,
    avgDirectPrice,
    trafficLabel,
    categoryStats,
    priceBands,
    insights,
  }
}
