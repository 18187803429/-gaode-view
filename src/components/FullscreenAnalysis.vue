<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowLeft,
  Crosshair,
  Layers,
  MapPin,
  TrendingUp,
  AlertTriangle,
  Lightbulb,
  Car,
  X,
  Star,
  Sun,
  CloudRain,
  Cloud,
  Snowflake,
} from 'lucide-vue-next'
import CompassDial from './CompassDial.vue'
import {
  CATEGORY_META,
  buildAnalysisConclusion,
  getCompetitorsWithinRadius,
  type CompetitorCategory,
  type CompetitorStore,
  type RadiusOption,
  type TargetStore,
} from '../data/storeAnalysis'
import {
  mountAmapThreeStage,
  type AmapStageController,
  type MapStyleMode,
} from '../three/amapThreeLayer'
import type { RadarThemeKey } from '../three/radarShaders'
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

const activeWeather = computed<LiveWeatherInfo>(
  () => props.weather ?? buildWeatherInfo('rain', props.store.city),
)

const emit = defineEmits<{
  close: []
}>()

const mapContainerRef = ref<HTMLDivElement | null>(null)
const radius = ref<RadiusOption>(500)
const styleMode = ref<MapStyleMode>('3d-street')
const mapRotation = ref(-12)
const selectedStore = ref<CompetitorStore | null>(null)
const activeFilter = ref<'all' | 'direct' | CompetitorCategory>('all')
const mapEngineStatus = ref<{
  ready: boolean
  engine: 'loading' | 'amap-webgl2' | 'amap-native' | 'fallback'
  message?: string
}>({
  ready: false,
  engine: 'loading',
})

const radiusOptions: RadiusOption[] = [300, 500, 1000]

const competitorsInRadius = computed(() => getCompetitorsWithinRadius(props.store, radius.value))
const conclusion = computed(() => buildAnalysisConclusion(props.store, radius.value))

const filteredCompetitors = computed(() => {
  if (activeFilter.value === 'all') return competitorsInRadius.value
  if (activeFilter.value === 'direct') {
    return competitorsInRadius.value.filter((c) => c.relation === 'direct')
  }
  return competitorsInRadius.value.filter((c) => c.category === activeFilter.value)
})

const maxPriceBandCount = computed(() =>
  Math.max(1, ...conclusion.value.priceBands.map((b) => b.count)),
)

let controller: AmapStageController | null = null

function handleSelectStore(store: CompetitorStore | null) {
  selectedStore.value = store
  controller?.selectCompetitor(store)
}

function toggleMapStyle() {
  styleMode.value = styleMode.value === '3d-street' ? 'satellite' : '3d-street'
  controller?.setMapStyleMode(styleMode.value)
}

function handleRadiusChange(next: RadiusOption) {
  if (radius.value === next) return
  radius.value = next
}

watch(radius, (next) => {
  controller?.setRadius(next, getCompetitorsWithinRadius(props.store, next))
})

watch(
  () => props.radarTheme,
  (nextTheme) => {
    controller?.setRadarTheme(nextTheme)
  },
)

onMounted(async () => {
  if (!mapContainerRef.value) return
  controller = await mountAmapThreeStage(
    mapContainerRef.value,
    props.store,
    radius.value,
    competitorsInRadius.value,
    {
      onSelectCompetitor: (store) => {
        selectedStore.value = store
      },
      onRotationChange: (deg) => {
        mapRotation.value = deg
      },
      onStatusChange: (status) => {
        mapEngineStatus.value = status
      },
    },
    props.radarTheme,
  )
})

onBeforeUnmount(() => {
  controller?.destroy()
  controller = null
})
</script>

<template>
  <div class="fullscreen-shell">
    <!-- Top Half: Interactive AMap 3D + Three.js GLCustomLayer -->
    <div class="map-viewport">
      <div
        ref="mapContainerRef"
        class="amap-canvas"
        :style="{ filter: activeWeather.mapFilter }"
      ></div>

      <!-- Synchronized On-Map Weather Atmospheric Overlay -->
      <div class="fs-weather-layer" :class="`is-${activeWeather.mode}`"></div>

      <!-- Offline Fallback Visual Backdrop if AMap cannot load -->
      <div v-if="mapEngineStatus.engine === 'fallback'" class="offline-fallback">
        <img src="/city.png" alt="离线街景底图" class="offline-bg" />
        <div class="offline-badge">
          {{ mapEngineStatus.message }}
        </div>
      </div>

      <!-- Top Floating Navigation Bar -->
      <header class="map-top-bar">
        <button type="button" class="icon-pill-btn" aria-label="返回" @click="emit('close')">
          <ArrowLeft :size="18" />
        </button>

        <div class="store-header-pill">
          <span class="store-header-title">{{ store.primaryCategory }}</span>
          <span class="store-header-sub">{{ store.city }} · {{ store.district }}</span>
        </div>

        <button
          type="button"
          class="layer-toggle-btn"
          :class="{ 'is-sat': styleMode === 'satellite' }"
          @click="toggleMapStyle"
        >
          <Layers :size="14" />
          <span>{{ styleMode === 'satellite' ? '卫星实景' : '3D 街区' }}</span>
        </button>
      </header>

      <!-- Radius Switcher Pills (300m / 500m / 1000m) -->
      <div class="radius-bar">
        <button
          v-for="r in radiusOptions"
          :key="r"
          type="button"
          class="radius-pill"
          :class="{ active: radius === r }"
          @click="handleRadiusChange(r)"
        >
          {{ r >= 1000 ? '1 公里' : `${r} 米` }}
        </button>
      </div>

      <!-- Right Floating Map Controls: Compass + Target Refocus -->
      <div class="map-right-controls">
        <CompassDial
          :rotation="mapRotation"
          :size="42"
          interactive
          @reset="controller?.resetNorth()"
        />
        <button
          type="button"
          class="recenter-btn"
          title="回到目标门店"
          aria-label="回到目标门店"
          @click="controller?.focusTarget()"
        >
          <Crosshair :size="18" />
        </button>
      </div>

      <!-- Map Engine Live Indicator + Real-Time Weather Badge -->
      <div class="engine-chip">
        <Sun v-if="activeWeather.mode === 'sunny'" :size="12" color="#d97706" />
        <CloudRain v-else-if="activeWeather.mode === 'rain'" :size="12" color="#2563eb" />
        <Snowflake v-else-if="activeWeather.mode === 'snow'" :size="12" color="#0284c7" />
        <Cloud v-else :size="12" color="#64748b" />
        <span>{{ activeWeather.weatherText }} {{ activeWeather.temperature }}°C · {{ activeWeather.mapTag }}</span>
        <span class="chip-sep">|</span>
        <Car :size="11" />
        <span>
          {{
            mapEngineStatus.engine === 'amap-webgl2'
              ? '3D雷达车流'
              : mapEngineStatus.engine === 'loading'
                ? '加载中...'
                : '高德分析'
          }}
        </span>
      </div>

      <!-- Selected Competitor Floating Callout -->
      <transition name="pop-up">
        <div v-if="selectedStore" class="selected-store-toast">
          <div class="selected-left">
            <span
              class="cat-badge"
              :style="{ backgroundColor: CATEGORY_META[selectedStore.category].color }"
            >
              {{ CATEGORY_META[selectedStore.category].shortLabel }}
            </span>
            <div class="selected-info">
              <div class="selected-name">{{ selectedStore.name }}</div>
              <div class="selected-meta">
                直线 <strong>{{ selectedStore.distanceMeters }}m</strong> ·
                {{ selectedStore.relation === 'direct' ? '直接竞品' : '替代品类' }} · 人均
                {{ selectedStore.avgPrice ? `¥${selectedStore.avgPrice}` : '待核实' }}
              </div>
            </div>
          </div>
          <button
            type="button"
            class="toast-close"
            aria-label="取消选中"
            @click="handleSelectStore(null)"
          >
            <X :size="15" />
          </button>
        </div>
      </transition>
    </div>

    <!-- Bottom Half: Scrollable Executive Summary & Actionable Conclusions -->
    <div class="report-sheet">
      <div class="sheet-handle"></div>

      <!-- 1. Executive Verdict Hero Card -->
      <section class="verdict-card">
        <div class="verdict-top">
          <div class="score-ring">
            <span class="score-num">{{ conclusion.score }}</span>
            <span class="score-grade">{{ conclusion.grade }} 级</span>
          </div>
          <div class="verdict-copy">
            <div class="verdict-badges">
              <span class="badge-recommend">{{ conclusion.verdictBadge }}</span>
              <span class="badge-traffic">{{ activeWeather.mapTag }}</span>
            </div>
            <h2 class="verdict-title">{{ conclusion.verdictTitle }}</h2>
            <p class="verdict-sub">{{ activeWeather.trafficImpact }}</p>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-box">
            <span class="kpi-label">样本内餐饮</span>
            <strong class="kpi-val">{{ conclusion.totalCount }}<small>家</small></strong>
          </div>
          <div class="kpi-box is-direct">
            <span class="kpi-label">直接竞品</span>
            <strong class="kpi-val">{{ conclusion.directCount }}<small>家</small></strong>
          </div>
          <div class="kpi-box">
            <span class="kpi-label">最近同类距离</span>
            <strong class="kpi-val">
              {{ conclusion.nearestDirect ? conclusion.nearestDirect.distanceMeters : '--'
              }}<small>m</small>
            </strong>
          </div>
          <div class="kpi-box">
            <span class="kpi-label">同类均价</span>
            <strong class="kpi-val">
              {{ conclusion.avgDirectPrice ? `¥${conclusion.avgDirectPrice}` : '--' }}
            </strong>
          </div>
        </div>
      </section>

      <!-- 2. Category Structure & Price Band Opportunity -->
      <section class="panel-card">
        <h3 class="panel-title">品类格局与价格带空档</h3>

        <!-- Stacked Category Share Bar -->
        <div class="cat-stack-bar">
          <div
            v-for="item in conclusion.categoryStats"
            :key="item.meta.key"
            class="cat-stack-seg"
            :style="{
              width: `${Math.max(item.ratio, item.count > 0 ? 6 : 0)}%`,
              backgroundColor: item.meta.color,
            }"
          ></div>
        </div>

        <div class="cat-legend-grid">
          <div v-for="item in conclusion.categoryStats" :key="item.meta.key" class="cat-stat-pill">
            <span class="cat-dot" :style="{ backgroundColor: item.meta.color }"></span>
            <span class="cat-name">{{ item.meta.label }}</span>
            <strong>{{ item.count }}家 ({{ item.ratio }}%)</strong>
          </div>
        </div>

        <!-- Price Band Distribution -->
        <div class="price-band-section">
          <div class="sub-heading">
            <span>周边人均价格分布</span>
            <span class="opp-tag">推荐切入：¥86-110</span>
          </div>
          <div class="price-bars">
            <div
              v-for="band in conclusion.priceBands"
              :key="band.label"
              class="price-col"
              :class="{ 'is-opp': band.isOpportunity }"
            >
              <span class="bar-count">{{ band.count }}</span>
              <div class="bar-track">
                <div
                  class="bar-fill"
                  :style="{ height: `${Math.max(12, (band.count / maxPriceBandCount) * 100)}%` }"
                ></div>
              </div>
              <span class="bar-label">{{ band.label }}</span>
            </div>
          </div>
        </div>
      </section>

      <!-- 3. Structured Site-Selection Conclusions -->
      <section class="panel-card">
        <h3 class="panel-title">核心研判结论与开店建议</h3>
        <div class="insight-list">
          <article
            v-for="(item, idx) in conclusion.insights"
            :key="idx"
            class="insight-item"
            :class="`is-${item.type}`"
          >
            <div class="insight-icon">
              <TrendingUp v-if="item.type === 'opportunity'" :size="16" />
              <AlertTriangle v-else-if="item.type === 'risk'" :size="16" />
              <Lightbulb v-else :size="16" />
            </div>
            <div class="insight-body">
              <h4>{{ item.title }}</h4>
              <p>{{ item.detail }}</p>
            </div>
          </article>
        </div>
      </section>

      <!-- 4. Interactive Competitor List synced with Top AMap 3D Map -->
      <section class="panel-card">
        <div class="list-header">
          <h3 class="panel-title">周边门店明细（点击地图拉起 3D 弧线）</h3>
        </div>

        <div class="filter-row">
          <button
            type="button"
            class="filter-chip"
            :class="{ active: activeFilter === 'all' }"
            @click="activeFilter = 'all'"
          >
            全部 ({{ competitorsInRadius.length }})
          </button>
          <button
            type="button"
            class="filter-chip"
            :class="{ active: activeFilter === 'direct' }"
            @click="activeFilter = 'direct'"
          >
            直接竞品 ({{ conclusion.directCount }})
          </button>
          <button
            type="button"
            class="filter-chip"
            :class="{ active: activeFilter === 'noodle' }"
            @click="activeFilter = 'noodle'"
          >
            粉面简餐
          </button>
          <button
            type="button"
            class="filter-chip"
            :class="{ active: activeFilter === 'bbq' }"
            @click="activeFilter = 'bbq'"
          >
            烧烤夜宵
          </button>
        </div>

        <div v-if="filteredCompetitors.length === 0" class="empty-state">
          范围内暂无匹配样本
        </div>

        <ul v-else class="competitor-list">
          <li
            v-for="store in filteredCompetitors"
            :key="store.id"
            class="competitor-row"
            :class="{ selected: selectedStore?.id === store.id }"
            @click="handleSelectStore(store)"
          >
            <span
              class="row-dot"
              :style="{ backgroundColor: CATEGORY_META[store.category].color }"
            ></span>
            <div class="row-main">
              <div class="row-top">
                <span class="row-name">{{ store.name }}</span>
                <span class="row-tag">{{ store.tag }}</span>
              </div>
              <div class="row-bottom">
                <span>{{ CATEGORY_META[store.category].label }}</span>
                <span>·</span>
                <span class="rating-inline"><Star :size="11" /> {{ store.rating }}</span>
                <span>·</span>
                <span>{{ store.avgPrice ? `人均 ¥${store.avgPrice}` : '人均待核实' }}</span>
              </div>
            </div>
            <div class="row-distance">
              <strong>{{ store.distanceMeters }}m</strong>
              <span><MapPin :size="11" /> 连线</span>
            </div>
          </li>
        </ul>
      </section>

      <footer class="compliance-footer">
        注：当前为基于高德 GCJ-02 真实坐标结构的样本分析演示，统计口径为“样本内竞品数”与直线距离（不代表步行路程）；商业落地前请确保高德底图与 POI 数据已获相应商用许可。
      </footer>
    </div>
  </div>
</template>

<style scoped>
.fullscreen-shell {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  flex-direction: column;
  max-width: 480px;
  margin: 0 auto;
  height: 100dvh;
  background: #f1f5f9;
  box-shadow: 0 0 60px rgba(15, 23, 42, 0.35);
}

.map-viewport {
  position: relative;
  height: 46dvh;
  min-height: 290px;
  flex-shrink: 0;
  background: #0f172a;
  overflow: hidden;
}

.amap-canvas {
  width: 100%;
  height: 100%;
  transition: filter 0.55s ease;
}

.fs-weather-layer {
  position: absolute;
  inset: 0;
  z-index: 16;
  pointer-events: none;
}

.fs-weather-layer.is-sunny {
  background: radial-gradient(circle at 86% 12%, rgba(255, 224, 130, 0.34) 0%, transparent 56%);
}

.fs-weather-layer.is-rain {
  background:
    repeating-linear-gradient(
      104deg,
      transparent 0px,
      transparent 16px,
      rgba(219, 234, 254, 0.24) 17px,
      transparent 18px
    ),
    linear-gradient(180deg, rgba(148, 179, 206, 0.22) 0%, rgba(100, 132, 165, 0.14) 100%);
  animation: fsRainFall 0.45s linear infinite;
}

@keyframes fsRainFall {
  from {
    background-position: 0 0, 0 0;
  }
  to {
    background-position: -14px 42px, 0 0;
  }
}

.fs-weather-layer.is-cloudy {
  background: radial-gradient(ellipse at 30% 20%, rgba(255, 255, 255, 0.32) 0%, transparent 60%);
}

.fs-weather-layer.is-snow {
  background:
    radial-gradient(circle at 20% 25%, rgba(255, 255, 255, 0.85) 1.5px, transparent 2.5px),
    radial-gradient(circle at 65% 40%, rgba(255, 255, 255, 0.85) 2px, transparent 3px),
    radial-gradient(circle at 82% 70%, rgba(255, 255, 255, 0.8) 1.5px, transparent 2.5px),
    linear-gradient(180deg, rgba(224, 242, 254, 0.26) 0%, transparent 70%);
  background-size: 90px 90px, 120px 120px, 100px 100px, 100% 100%;
  animation: fsSnowDrift 4s linear infinite;
}

@keyframes fsSnowDrift {
  from {
    background-position: 0 0, 0 0, 0 0, 0 0;
  }
  to {
    background-position: 28px 90px, -24px 120px, 20px 100px, 0 0;
  }
}

.chip-sep {
  opacity: 0.35;
}

.offline-fallback {
  position: absolute;
  inset: 0;
  z-index: 5;
}

.offline-bg {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.offline-badge {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  padding: 8px 14px;
  border-radius: 10px;
  background: rgba(15, 23, 42, 0.78);
  color: #f8fafc;
  font-size: 12px;
  white-space: nowrap;
}

.map-top-bar {
  position: absolute;
  top: max(12px, env(safe-area-inset-top));
  left: 12px;
  right: 12px;
  z-index: 20;
  display: flex;
  align-items: center;
  gap: 8px;
}

.icon-pill-btn {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.75);
  background: rgba(255, 255, 255, 0.9);
  backdrop-filter: blur(10px);
  color: #0f172a;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.16);
}

.store-header-pill {
  flex: 1;
  min-width: 0;
  padding: 5px 12px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.9);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.8);
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.14);
  display: flex;
  flex-direction: column;
}

.store-header-title {
  font-size: 12.5px;
  font-weight: 700;
  color: #0f172a;
  line-height: 1.25;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.store-header-sub {
  font-size: 10.5px;
  color: #64748b;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.layer-toggle-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 7px 10px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.9);
  background: rgba(255, 255, 255, 0.94);
  color: #dc2626;
  font-size: 11.5px;
  font-weight: 700;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
}

.layer-toggle-btn.is-sat {
  background: linear-gradient(135deg, #ff2e3b, #ff5f40);
  color: #ffffff;
  border-color: rgba(255, 255, 255, 0.45);
}

.radius-bar {
  position: absolute;
  top: calc(max(12px, env(safe-area-inset-top)) + 48px);
  left: 12px;
  z-index: 20;
  display: inline-flex;
  padding: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.9);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.95);
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
}

.radius-pill {
  padding: 4px 11px;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: #475569;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s ease;
}

.radius-pill.active {
  background: linear-gradient(135deg, #ff2e3b, #ff6440);
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(255, 59, 48, 0.35);
}

.map-right-controls {
  position: absolute;
  top: calc(max(12px, env(safe-area-inset-top)) + 48px);
  right: 12px;
  z-index: 20;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.recenter-btn {
  width: 38px;
  height: 38px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.92);
  background: rgba(255, 255, 255, 0.94);
  color: #ff3b30;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.14);
}

.engine-chip {
  position: absolute;
  left: 12px;
  bottom: 26px;
  z-index: 18;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  color: #334155;
  background: rgba(255, 255, 255, 0.9);
  backdrop-filter: blur(8px);
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.1);
}

.selected-store-toast {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 24px;
  z-index: 25;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(12px);
  color: #0f172a;
  border: 1.5px solid rgba(255, 75, 58, 0.45);
  box-shadow: 0 8px 22px rgba(225, 29, 72, 0.18);
}

.selected-left {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}

.cat-badge {
  padding: 3px 7px;
  border-radius: 7px;
  font-size: 11px;
  font-weight: 700;
  color: #ffffff;
  flex-shrink: 0;
}

.selected-info {
  min-width: 0;
}

.selected-name {
  font-size: 13px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.selected-meta {
  font-size: 11px;
  color: #64748b;
}

.selected-meta strong {
  color: #ff3b30;
}

.toast-close {
  border: none;
  background: #f1f5f9;
  color: #475569;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

/* Bottom Report Sheet */
.report-sheet {
  flex: 1;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  padding: 12px 14px calc(24px + env(safe-area-inset-bottom));
  position: relative;
  z-index: 30;
  background: #f8f7f7;
  border-top: 1px solid rgba(254, 226, 226, 0.9);
  box-shadow: 0 -6px 20px rgba(225, 29, 72, 0.06);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.sheet-handle {
  width: 38px;
  height: 4px;
  border-radius: 999px;
  background: #cbd5e1;
  margin: 0 auto 2px;
}

.verdict-card,
.panel-card {
  background: #ffffff;
  border-radius: 16px;
  padding: 14px;
  box-shadow: 0 2px 10px rgba(15, 23, 42, 0.05);
}

.verdict-top {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.score-ring {
  width: 66px;
  height: 66px;
  border-radius: 50%;
  flex-shrink: 0;
  background: conic-gradient(#ff3b30 0deg 250deg, #ffb703 250deg 318deg, #f3e8e8 318deg 360deg);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  position: relative;
}

.score-ring::before {
  content: '';
  position: absolute;
  inset: 5px;
  border-radius: 50%;
  background: #ffffff;
}

.score-num,
.score-grade {
  position: relative;
  z-index: 1;
}

.score-num {
  font-size: 20px;
  font-weight: 800;
  color: #0f172a;
  line-height: 1;
}

.score-grade {
  font-size: 10px;
  font-weight: 700;
  color: #ff3b30;
  margin-top: 2px;
}

.verdict-copy {
  min-width: 0;
  flex: 1;
}

.verdict-badges {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-bottom: 5px;
}

.badge-recommend {
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 10.5px;
  font-weight: 700;
  color: #dc2626;
  background: #fff1f2;
}

.badge-traffic {
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 10.5px;
  font-weight: 600;
  color: #9a3412;
  background: #ffedd5;
}

.verdict-title {
  margin: 0 0 3px;
  font-size: 14.5px;
  font-weight: 800;
  color: #0f172a;
  line-height: 1.35;
}

.verdict-sub {
  margin: 0;
  font-size: 11.5px;
  color: #64748b;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 7px;
}

.kpi-box {
  padding: 9px 6px;
  border-radius: 12px;
  background: #f8fafc;
  text-align: center;
  border: 1px solid #e2e8f0;
}

.kpi-box.is-direct {
  background: #fef2f2;
  border-color: #fecaca;
}

.kpi-label {
  display: block;
  font-size: 10.5px;
  color: #64748b;
  margin-bottom: 3px;
}

.kpi-val {
  font-size: 16px;
  font-weight: 800;
  color: #0f172a;
}

.kpi-box.is-direct .kpi-val {
  color: #dc2626;
}

.kpi-val small {
  font-size: 10.5px;
  font-weight: 600;
  margin-left: 1px;
}

.panel-title {
  margin: 0 0 10px;
  font-size: 13.5px;
  font-weight: 800;
  color: #0f172a;
}

.cat-stack-bar {
  display: flex;
  height: 10px;
  border-radius: 999px;
  overflow: hidden;
  gap: 2px;
  margin-bottom: 10px;
}

.cat-stack-seg {
  height: 100%;
  transition: width 0.35s ease;
}

.cat-legend-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 6px;
  margin-bottom: 14px;
}

.cat-stat-pill {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 9px;
  border-radius: 10px;
  background: #f8fafc;
  font-size: 11.5px;
  color: #334155;
}

.cat-stat-pill strong {
  margin-left: auto;
  color: #0f172a;
  font-size: 11.5px;
}

.cat-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}

.price-band-section {
  padding-top: 10px;
  border-top: 1px dashed #e2e8f0;
}

.sub-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  font-weight: 700;
  color: #334155;
  margin-bottom: 10px;
}

.opp-tag {
  font-size: 11px;
  color: #b45309;
  background: #fef3c7;
  padding: 2px 8px;
  border-radius: 999px;
}

.price-bars {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  align-items: end;
}

.price-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.bar-count {
  font-size: 11px;
  font-weight: 700;
  color: #475569;
}

.bar-track {
  width: 100%;
  height: 54px;
  border-radius: 8px;
  background: #f1f5f9;
  display: flex;
  align-items: flex-end;
  padding: 3px;
}

.bar-fill {
  width: 100%;
  border-radius: 6px;
  background: linear-gradient(to top, #0284c7, #38bdf8);
  transition: height 0.35s ease;
}

.price-col.is-opp .bar-fill {
  background: linear-gradient(to top, #ea580c, #fbbf24);
}

.price-col.is-opp .bar-label,
.price-col.is-opp .bar-count {
  color: #c2410c;
  font-weight: 700;
}

.bar-label {
  font-size: 10.5px;
  color: #64748b;
}

.insight-list {
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.insight-item {
  display: flex;
  gap: 10px;
  padding: 10px 11px;
  border-radius: 12px;
  border: 1px solid transparent;
}

.insight-item.is-opportunity {
  background: #f0f9ff;
  border-color: #bae6fd;
}

.insight-item.is-risk {
  background: #fef2f2;
  border-color: #fecaca;
}

.insight-item.is-action {
  background: #fffbeb;
  border-color: #fde68a;
}

.insight-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.is-opportunity .insight-icon {
  background: #0ea5e9;
  color: #ffffff;
}
.is-risk .insight-icon {
  background: #ef4444;
  color: #ffffff;
}
.is-action .insight-icon {
  background: #f59e0b;
  color: #ffffff;
}

.insight-body h4 {
  margin: 0 0 3px;
  font-size: 12.5px;
  font-weight: 700;
  color: #0f172a;
}

.insight-body p {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: #475569;
}

.filter-row {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 8px;
}

.filter-chip {
  flex-shrink: 0;
  padding: 5px 11px;
  border-radius: 999px;
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  color: #475569;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.filter-chip.active {
  background: linear-gradient(135deg, #ff2e3b, #ff5f40);
  color: #ffffff;
  border-color: transparent;
}

.competitor-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.competitor-row {
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 10px;
  border-radius: 12px;
  background: #faf9f9;
  border: 1.5px solid transparent;
  cursor: pointer;
  transition: all 0.2s ease;
}

.competitor-row.selected {
  background: #fff5f5;
  border-color: #ff4d4f;
  box-shadow: 0 4px 12px rgba(255, 59, 48, 0.12);
}

.row-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.row-main {
  flex: 1;
  min-width: 0;
}

.row-top {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 3px;
}

.row-name {
  font-size: 13px;
  font-weight: 700;
  color: #0f172a;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-tag {
  font-size: 10px;
  color: #0369a1;
  background: #e0f2fe;
  padding: 1px 6px;
  border-radius: 5px;
  white-space: nowrap;
}

.row-bottom {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: #64748b;
}

.rating-inline {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: #d97706;
  font-weight: 600;
}

.row-distance {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex-shrink: 0;
}

.row-distance strong {
  font-size: 13px;
  color: #0284c7;
}

.row-distance span {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 10px;
  color: #64748b;
}

.empty-state {
  text-align: center;
  padding: 20px 0;
  font-size: 12.5px;
  color: #94a3b8;
}

.compliance-footer {
  font-size: 10.5px;
  line-height: 1.5;
  color: #94a3b8;
  padding: 0 4px 10px;
}

.pop-up-enter-active,
.pop-up-leave-active {
  transition: all 0.22s ease;
}

.pop-up-enter-from,
.pop-up-leave-to {
  opacity: 0;
  transform: translateY(10px);
}
</style>
