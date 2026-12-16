<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import {
  ChevronLeft,
  ChevronRight,
  Star,
  Sun,
  CloudRain,
  Cloud,
  Snowflake,
  Compass,
  Hexagon,
  Store,
  MessageSquare,
  User,
} from 'lucide-vue-next'
import LocationPickerBar from './components/LocationPickerBar.vue'
import MapHookCard from './components/MapHookCard.vue'
import FullscreenAnalysis from './components/FullscreenAnalysis.vue'
import { PRESET_LOCATIONS, type TargetStore } from './data/storeAnalysis'
import type { RadarThemeKey } from './three/radarShaders'
import {
  buildWeatherInfo,
  fetchAmapLiveWeather,
  type LiveWeatherInfo,
  type WeatherSceneMode,
} from './services/amapWeather'

const currentStore = ref<TargetStore>(PRESET_LOCATIONS[0])
const radarTheme = ref<RadarThemeKey>('sky-coral')
const showFullscreen = ref(false)

// Live weather from AMap (`AMap.Weather`) + optional manual override to preview all 4 weather visuals
const liveAmapWeather = ref<LiveWeatherInfo>(buildWeatherInfo('rain', PRESET_LOCATIONS[0].city))
const weatherOverride = ref<'live' | WeatherSceneMode>('live')

const activeWeather = computed<LiveWeatherInfo>(() => {
  if (weatherOverride.value === 'live') {
    return liveAmapWeather.value
  }
  return buildWeatherInfo(weatherOverride.value, currentStore.value.city)
})

async function refreshAmapWeather(city: string) {
  const data = await fetchAmapLiveWeather(city)
  liveAmapWeather.value = data
}

function handleSelectStore(store: TargetStore) {
  currentStore.value = store
  weatherOverride.value = 'live'
}

function openAnalysis() {
  showFullscreen.value = true
}

function closeAnalysis() {
  showFullscreen.value = false
}

watch(
  () => currentStore.value.city,
  (nextCity) => {
    refreshAmapWeather(nextCity)
  },
)

onMounted(() => {
  refreshAmapWeather(currentStore.value.city)
})
</script>

<template>
  <div class="app-viewport">
    <!-- Red-White Brand App Shell matching Design Mockup -->
    <main class="mobile-shell" :class="{ 'is-blurred': showFullscreen }">
      <!-- Coral-Red Brand Hero Header -->
      <header class="brand-hero">
        <div class="hero-nav-row">
          <button type="button" class="hero-back-btn" aria-label="返回">
            <ChevronLeft :size="22" />
          </button>
          <div class="hero-store-title">
            <h1>云味小馆 · {{ currentStore.district.split('·')[1]?.trim().slice(0, 4) || '中心店' }}</h1>
            <p>{{ currentStore.city }} · {{ currentStore.district.split('·')[0]?.trim() }}</p>
          </div>
          <span class="hero-spacer"></span>
        </div>

        <!-- Store Rating Strip -->
        <div class="rating-strip">
          <span class="rating-label">门店星级</span>
          <span class="stars-group">
            <Star :size="13" fill="#ffd43b" color="#ffd43b" />
            <Star :size="13" fill="#ffd43b" color="#ffd43b" />
            <Star :size="13" fill="rgba(255,255,255,0.45)" color="rgba(255,255,255,0.45)" />
            <Star :size="13" fill="rgba(255,255,255,0.45)" color="rgba(255,255,255,0.45)" />
            <Star :size="13" fill="rgba(255,255,255,0.45)" color="rgba(255,255,255,0.45)" />
          </span>
          <span class="rating-more">查看详情 <ChevronRight :size="12" /></span>
        </div>

        <!-- Dynamic AMap-Weather-Driven Floating White Tip Card + Official CAN-LING Mascot -->
        <div class="weather-tip-card">
          <div class="weather-left">
            <Sun v-if="activeWeather.mode === 'sunny'" :size="24" color="#f59e0b" />
            <CloudRain v-else-if="activeWeather.mode === 'rain'" :size="24" color="#38bdf8" />
            <Snowflake v-else-if="activeWeather.mode === 'snow'" :size="24" color="#0ea5e9" />
            <Cloud v-else :size="24" color="#64748b" />
            <span class="weather-temp">{{ activeWeather.temperature }}°C {{ activeWeather.weatherText }}</span>
          </div>
          <div class="weather-divider"></div>
          <p class="weather-copy">{{ activeWeather.businessTip }}</p>
          <div class="mascot-badge" aria-hidden="true">
            <img src="/center.png" alt="餐灵吉祥物" class="mascot-img" />
          </div>
        </div>
      </header>

      <!-- Main Clean White Canvas -->
      <div class="content-body">
        <!-- Real AMap Address Picker + Preset Switcher -->
        <LocationPickerBar :current-store="currentStore" @select-store="handleSelectStore" />

        <!-- Weather Scene Bar (Real AMap Live Weather + 1-Tap Preview of Sunny/Rain/Cloudy/Snow on Map!) -->
        <div class="weather-scene-bar">
          <button
            type="button"
            class="w-chip"
            :class="{ active: weatherOverride === 'live' }"
            @click="weatherOverride = 'live'"
          >
            {{ liveAmapWeather.isRealAmap ? '高德实时' : '默认天气' }}
          </button>
          <button
            type="button"
            class="w-chip"
            :class="{ active: weatherOverride === 'sunny' }"
            @click="weatherOverride = 'sunny'"
          >
            <Sun :size="11" /> 晴天
          </button>
          <button
            type="button"
            class="w-chip"
            :class="{ active: weatherOverride === 'rain' }"
            @click="weatherOverride = 'rain'"
          >
            <CloudRain :size="11" /> 小雨
          </button>
          <button
            type="button"
            class="w-chip"
            :class="{ active: weatherOverride === 'cloudy' }"
            @click="weatherOverride = 'cloudy'"
          >
            <Cloud :size="11" /> 多云
          </button>
          <button
            type="button"
            class="w-chip"
            :class="{ active: weatherOverride === 'snow' }"
            @click="weatherOverride = 'snow'"
          >
            <Snowflake :size="11" /> 降雪
          </button>
        </div>

        <!-- Harmonized Red-White 3D Undulating Radar + Weather-Aware Map Hook Card -->
        <MapHookCard
          :store="currentStore"
          :weather="activeWeather"
          v-model:radar-theme="radarTheme"
          @open-fullscreen="openAnalysis"
        />
      </div>

      <!-- Authentic White Bottom 5-Tab Navigation Bar -->
      <nav class="bottom-tabbar" aria-label="底部导航">
        <span class="tab-item">
          <Compass :size="19" />
          <em>社区</em>
        </span>
        <span class="tab-item is-active">
          <Hexagon :size="19" fill="#ff3b30" color="#ff3b30" />
          <em>供应链</em>
        </span>
        <span class="tab-item is-center">
          <span class="center-store-fab">
            <Store :size="22" />
          </span>
          <em>我的门店</em>
        </span>
        <span class="tab-item">
          <MessageSquare :size="19" />
          <em>消息</em>
        </span>
        <span class="tab-item">
          <User :size="19" />
          <em>我的</em>
        </span>
      </nav>
    </main>

    <!-- Fullscreen Analysis & Conclusion Modal (ONLY opens via "看结论" button) -->
    <transition name="expand-modal">
      <FullscreenAnalysis
        v-if="showFullscreen"
        :store="currentStore"
        :radar-theme="radarTheme"
        :weather="activeWeather"
        @close="closeAnalysis"
      />
    </transition>
  </div>
</template>

<style scoped>
.app-viewport {
  min-height: 100dvh;
  background: linear-gradient(180deg, #1f191b 0%, #141114 100%);
  display: flex;
  justify-content: center;
}

.mobile-shell {
  width: 100%;
  max-width: 440px;
  min-height: 100dvh;
  background: #fafafa;
  display: flex;
  flex-direction: column;
  position: relative;
  padding-bottom: calc(74px + env(safe-area-inset-bottom));
  transition: transform 0.28s ease, filter 0.28s ease;
}

.mobile-shell.is-blurred {
  transform: scale(0.97);
  filter: blur(2px);
}

.brand-hero {
  position: relative;
  padding: max(14px, env(safe-area-inset-top)) 14px 44px;
  background: linear-gradient(155deg, #ff2738 0%, #ff543c 55%, #ff7c5c 100%);
  border-radius: 0 0 26px 26px;
  color: #ffffff;
}

.hero-nav-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.hero-back-btn {
  width: 32px;
  height: 32px;
  border: none;
  background: transparent;
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.hero-spacer {
  width: 32px;
}

.hero-store-title {
  text-align: center;
}

.hero-store-title h1 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 800;
  letter-spacing: 0.3px;
}

.hero-store-title p {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: rgba(255, 255, 255, 0.88);
}

.rating-strip {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 12px 12px 0 0;
  background: rgba(255, 255, 255, 0.2);
  backdrop-filter: blur(8px);
  font-size: 12px;
}

.rating-label {
  font-weight: 700;
}

.stars-group {
  display: inline-flex;
  gap: 2px;
}

.rating-more {
  display: inline-flex;
  align-items: center;
  font-size: 11px;
  color: rgba(255, 255, 255, 0.92);
  margin-left: 6px;
}

.weather-tip-card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 64px 11px 14px;
  border-radius: 0 16px 16px 16px;
  background: #ffffff;
  color: #1f2937;
  box-shadow: 0 10px 24px rgba(225, 29, 72, 0.14);
  margin-bottom: -66px;
  z-index: 5;
}

.weather-left {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  min-width: 56px;
}

.weather-temp {
  font-size: 10.5px;
  color: #64748b;
  font-weight: 700;
  white-space: nowrap;
}

.weather-divider {
  width: 1px;
  height: 30px;
  background: #f1e6e6;
  flex-shrink: 0;
}

.weather-copy {
  margin: 0;
  font-size: 12px;
  line-height: 1.42;
  color: #334155;
  font-weight: 500;
}

.mascot-badge {
  position: absolute;
  right: 6px;
  top: -22px;
  filter: drop-shadow(0 6px 12px rgba(225, 29, 72, 0.25));
}

.mascot-img {
  width: 60px;
  height: 64px;
  object-fit: contain;
  display: block;
}

.content-body {
  padding: 36px 14px 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.weather-scene-bar {
  display: grid;
  grid-template-columns: 1.25fr repeat(4, 1fr);
  gap: 5px;
}

.w-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 5px 4px;
  border-radius: 10px;
  border: 1px solid #f2e6e6;
  background: #ffffff;
  color: #64748b;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.16s ease;
}

.w-chip.active {
  background: #fff1f2;
  border-color: #ff4b3a;
  color: #dc2626;
  box-shadow: 0 2px 6px rgba(255, 59, 48, 0.14);
}

.bottom-tabbar {
  position: fixed;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  max-width: 440px;
  height: calc(60px + env(safe-area-inset-bottom));
  padding-bottom: env(safe-area-inset-bottom);
  background: rgba(255, 255, 255, 0.96);
  backdrop-filter: blur(12px);
  border-top: 1px solid #f1ecec;
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  align-items: center;
  z-index: 40;
}

.tab-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 3px;
  color: #9ca3af;
  font-size: 10px;
  cursor: pointer;
}

.tab-item em {
  font-style: normal;
  font-weight: 600;
}

.tab-item.is-active {
  color: #ff3b30;
}

.tab-item.is-center {
  position: relative;
  color: #6b7280;
}

.center-store-fab {
  width: 46px;
  height: 46px;
  margin-top: -22px;
  border-radius: 50%;
  background: linear-gradient(145deg, #ff3b30, #ff6b4a);
  color: #ffffff;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-shadow:
    0 6px 16px rgba(255, 59, 48, 0.36),
    0 0 0 4px #ffffff;
}

.expand-modal-enter-active,
.expand-modal-leave-active {
  transition: opacity 0.26s ease, transform 0.3s cubic-bezier(0.22, 1, 0.36, 1);
}

.expand-modal-enter-from,
.expand-modal-leave-to {
  opacity: 0;
  transform: translateY(28px) scale(0.97);
}
</style>
