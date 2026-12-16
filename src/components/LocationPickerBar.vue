<script setup lang="ts">
import { ref } from 'vue'
import AMapLoader from '@amap/amap-jsapi-loader'
import { MapPin, Search, X, Sparkles } from 'lucide-vue-next'
import {
  PRESET_LOCATIONS,
  createCustomTargetStore,
  type TargetStore,
} from '../data/storeAnalysis'

const props = defineProps<{
  currentStore: TargetStore
}>()

const emit = defineEmits<{
  selectStore: [store: TargetStore]
}>()

interface SearchTipItem {
  id: string
  name: string
  district: string
  address: string
  lng: number
  lat: number
}

const query = ref('')
const searching = ref(false)
const showDropdown = ref(false)
const suggestions = ref<SearchTipItem[]>([])
const searchHint = ref('')

/* eslint-disable @typescript-eslint/no-explicit-any */
let autoCompleteInstance: any = null
let debounceTimer = 0

async function ensureAutoComplete() {
  if (autoCompleteInstance) return autoCompleteInstance
  const apiKey = (import.meta.env.VITE_AMAP_JS_KEY || '').trim()
  if (!apiKey) return null

  window._AMapSecurityConfig = {
    serviceHost: `${window.location.origin}/_AMapService`,
  }

  const AMap = await AMapLoader.load({
    key: apiKey,
    version: '2.0',
    plugins: ['AMap.AutoComplete'],
  })
  autoCompleteInstance = new AMap.AutoComplete({ city: '全国' })
  return autoCompleteInstance
}

function onInput() {
  window.clearTimeout(debounceTimer)
  const kw = query.value.trim()
  if (!kw) {
    suggestions.value = []
    showDropdown.value = false
    searchHint.value = ''
    return
  }

  debounceTimer = window.setTimeout(async () => {
    searching.value = true
    showDropdown.value = true
    searchHint.value = ''
    try {
      const ac = await ensureAutoComplete()
      if (!ac) {
        searchHint.value = '未配置高德 Key，可直接切换上方预置商圈'
        searching.value = false
        return
      }
      ac.search(kw, (status: string, result: any) => {
        searching.value = false
        if (status === 'complete' && Array.isArray(result?.tips)) {
          const valid = result.tips
            .filter((t: any) => t.location && typeof t.location.lng === 'number')
            .slice(0, 5)
            .map((t: any, idx: number) => ({
              id: `${t.id || idx}-${t.location.lng}`,
              name: String(t.name || ''),
              district: String(t.district || ''),
              address: typeof t.address === 'string' ? t.address : '',
              lng: Number(t.location.lng),
              lat: Number(t.location.lat),
            }))
          suggestions.value = valid
          searchHint.value = valid.length === 0 ? '未找到带坐标的地点，请换个关键词' : ''
        } else {
          suggestions.value = []
          searchHint.value = '未匹配到地点，请尝试输入商场或地标名'
        }
      })
    } catch {
      searching.value = false
      searchHint.value = '高德搜索暂时不可用，可使用上方商圈快捷切换'
    }
  }, 280)
}

function chooseSuggestion(tip: SearchTipItem) {
  const cityMatch = tip.district.match(/(?:省|自治区)?([^省自治区]+?市)/)
  const city = cityMatch ? cityMatch[1] : tip.district.slice(0, 4) || '成都市'
  const custom = createCustomTargetStore({
    title: tip.name,
    city,
    district: `${tip.name}`,
    address: `${tip.district} ${tip.address}`.trim(),
    lngLat: [tip.lng, tip.lat],
  })
  emit('selectStore', custom)
  query.value = ''
  suggestions.value = []
  showDropdown.value = false
}

function clearSearch() {
  query.value = ''
  suggestions.value = []
  showDropdown.value = false
  searchHint.value = ''
}
</script>

<template>
  <section class="picker-panel">
    <!-- Real AMap Address Search Input -->
    <div class="search-box">
      <Search :size="15" class="search-icon" />
      <input
        v-model="query"
        type="text"
        class="search-input"
        placeholder="输入任意意向开店地址（高德实时选点）..."
        @input="onInput"
        @focus="query.trim() && (showDropdown = true)"
      />
      <button v-if="query" type="button" class="clear-btn" aria-label="清空" @click="clearSearch">
        <X :size="14" />
      </button>

      <!-- Live AMap Suggestions Dropdown -->
      <div v-if="showDropdown" class="suggestions-dropdown">
        <div v-if="searching" class="dropdown-msg">正在检索高德坐标...</div>
        <div v-else-if="searchHint" class="dropdown-msg">{{ searchHint }}</div>
        <ul v-else class="tip-list">
          <li
            v-for="tip in suggestions"
            :key="tip.id"
            class="tip-row"
            @click="chooseSuggestion(tip)"
          >
            <MapPin :size="14" class="tip-pin" />
            <div class="tip-copy">
              <div class="tip-name">{{ tip.name }}</div>
              <div class="tip-sub">{{ tip.district }} {{ tip.address }}</div>
            </div>
          </li>
        </ul>
      </div>
    </div>

    <!-- One-tap Demo Locations showcasing Geohash CDN HIT vs MISS Progressive Upgrade -->
    <div class="preset-row">
      <button
        v-for="loc in PRESET_LOCATIONS"
        :key="loc.id"
        type="button"
        class="preset-chip"
        :class="{ active: props.currentStore.id === loc.id }"
        @click="emit('selectStore', loc)"
      >
        <Sparkles v-if="loc.preCachedCover" :size="11" class="hit-icon" />
        <MapPin v-else :size="11" />
        <span>{{ loc.city.replace('市', '') }}·{{ loc.district.split('·')[1]?.trim().slice(0, 3) }}</span>
        <em class="cache-pill">已缓存</em>
      </button>
    </div>
  </section>
</template>

<style scoped>
.picker-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.search-box {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 999px;
  background: #ffffff;
  border: 1.2px solid #f1e4e4;
  box-shadow: 0 2px 8px rgba(225, 29, 72, 0.04);
  transition: border-color 0.2s ease;
}

.search-box:focus-within {
  border-color: #ff4d4f;
}

.search-icon {
  color: #64748b;
  flex-shrink: 0;
}

.search-input {
  flex: 1;
  min-width: 0;
  border: none;
  outline: none;
  background: transparent;
  font-size: 12.5px;
  color: #0f172a;
}

.search-input::placeholder {
  color: #94a3b8;
}

.clear-btn {
  border: none;
  background: #f1f5f9;
  color: #64748b;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.suggestions-dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  z-index: 40;
  border-radius: 14px;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  box-shadow: 0 12px 30px rgba(15, 23, 42, 0.16);
  overflow: hidden;
}

.dropdown-msg {
  padding: 12px;
  font-size: 12px;
  color: #64748b;
  text-align: center;
}

.tip-list {
  list-style: none;
  margin: 0;
  padding: 4px;
}

.tip-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 10px;
  cursor: pointer;
}

.tip-row:hover {
  background: #f0f9ff;
}

.tip-pin {
  color: #0284c7;
  flex-shrink: 0;
}

.tip-copy {
  min-width: 0;
}

.tip-name {
  font-size: 12.5px;
  font-weight: 700;
  color: #0f172a;
}

.tip-sub {
  font-size: 11px;
  color: #64748b;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.preset-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.preset-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 6px 4px;
  border-radius: 999px;
  border: 1px solid #f2e4e4;
  background: #ffffff;
  color: #475569;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  transition: all 0.18s ease;
}

.preset-chip.active {
  background: linear-gradient(135deg, #ff2e3b, #ff5f40);
  color: #ffffff;
  border-color: transparent;
  box-shadow: 0 4px 12px rgba(255, 59, 48, 0.26);
}

.hit-icon {
  color: #f59e0b;
}

.preset-chip.active .hit-icon {
  color: #fef08a;
}

.cache-pill {
  font-style: normal;
  font-size: 9.5px;
  padding: 1px 5px;
  border-radius: 999px;
  background: #fff1f2;
  color: #e11d48;
}

.preset-chip.active .cache-pill {
  background: rgba(255, 255, 255, 0.22);
  color: #ffffff;
}
</style>
