import AMapLoader from '@amap/amap-jsapi-loader'

export type WeatherSceneMode = 'sunny' | 'rain' | 'cloudy' | 'snow'

export interface LiveWeatherInfo {
  mode: WeatherSceneMode
  weatherText: string
  temperature: number
  humidity: string
  windDirection: string
  windPower: string
  city: string
  isRealAmap: boolean
  /** 顶部白色经营卡片里的餐饮备货提示 */
  businessTip: string
  /** 地图右上/左上角的差异化简短标签 */
  mapTag: string
  /** 地图底图色调滤镜（与天气实时联动，完全无需重新生成 AI 底图） */
  mapFilter: string
  /** 精绘图已有明暗层次，独立调色以保留玻璃暗部和屋顶高光 */
  coverFilter: string
  /** 地图空气感遮罩样式类 */
  overlayClass: string
  /** 餐饮客流影响预测 */
  trafficImpact: string
}

export const WEATHER_PRESETS: Record<WeatherSceneMode, Omit<LiveWeatherInfo, 'city' | 'isRealAmap'>> = {
  sunny: {
    mode: 'sunny',
    weatherText: '晴',
    temperature: 26,
    humidity: '42',
    windDirection: '东南',
    windPower: '≤3',
    businessTip: '今日天气晴好，午晚堂食客流预计 +18%，建议备足鲜切牛肉与冰饮哟',
    mapTag: '晴朗暖阳 · 堂食旺',
    mapFilter: 'saturate(1.06) brightness(1.06) contrast(1.02)',
    coverFilter: 'brightness(0.98) contrast(1.12)',
    overlayClass: 'weather-overlay-sunny',
    trafficImpact: '晴天出行意愿强，临街自然进店预计提升 18%',
  },
  rain: {
    mode: 'rain',
    weatherText: '小雨',
    temperature: 19,
    humidity: '84',
    windDirection: '北',
    windPower: '3',
    businessTip: '今天天气小雨，堂食进店偏缓，您可以少备一点堂食货，主推热锅外卖哟',
    mapTag: '细雨微凉 · 外卖增',
    mapFilter: 'saturate(0.84) brightness(0.98) contrast(1.03) hue-rotate(6deg)',
    coverFilter: 'brightness(0.91) contrast(1.14) saturate(0.9)',
    overlayClass: 'weather-overlay-rain',
    trafficImpact: '雨天步行客流放缓，1km 内热锅外卖单量预计提升 26%',
  },
  cloudy: {
    mode: 'cloudy',
    weatherText: '多云',
    temperature: 22,
    humidity: '60',
    windDirection: '东',
    windPower: '≤3',
    businessTip: '今日多云微风、体感舒适，晚市聚餐转化率稳健，按标准量备货即可',
    mapTag: '多云轻雾 · 客流稳',
    mapFilter: 'saturate(0.95) brightness(1.03) contrast(0.99)',
    coverFilter: 'brightness(0.94) contrast(1.16) saturate(0.96)',
    overlayClass: 'weather-overlay-cloudy',
    trafficImpact: '舒适多云天气，午晚双峰堂食与外卖比例均衡',
  },
  snow: {
    mode: 'snow',
    weatherText: '小雪',
    temperature: 2,
    humidity: '78',
    windDirection: '西北',
    windPower: '4',
    businessTip: '寒潮降温飘雪，火锅热食刚需爆发预计 +32%，建议加备锅底与热饮！',
    mapTag: '降温飘雪 · 火锅爆',
    mapFilter: 'saturate(0.76) brightness(1.08) contrast(1.0) hue-rotate(12deg)',
    coverFilter: 'brightness(0.98) contrast(1.1) saturate(0.82)',
    overlayClass: 'weather-overlay-snow',
    trafficImpact: '低温雨雪显著拉动热锅消费，晚高峰等位时长预计拉长',
  },
}

export function classifyWeatherText(raw: string): WeatherSceneMode {
  if (!raw) return 'cloudy'
  if (raw.includes('雪') || raw.includes('冰雹') || raw.includes('冻')) return 'snow'
  if (raw.includes('雨') || raw.includes('雷')) return 'rain'
  if (raw.includes('晴')) return 'sunny'
  return 'cloudy'
}

export function buildWeatherInfo(
  mode: WeatherSceneMode,
  city: string,
  overrides?: Partial<LiveWeatherInfo>,
): LiveWeatherInfo {
  const base = WEATHER_PRESETS[mode]
  return {
    ...base,
    city,
    isRealAmap: false,
    ...overrides,
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
let weatherPluginInstance: any = null

/**
 * Fetches REAL live weather for the selected city from AMap JS API 2.0 (`AMap.Weather`).
 * Falls back gracefully to realistic preset if network/quota is unavailable.
 */
export async function fetchAmapLiveWeather(cityName: string): Promise<LiveWeatherInfo> {
  const cleanCity = cityName.trim() || '成都市'
  const apiKey = (import.meta.env.VITE_AMAP_JS_KEY || '').trim()

  if (!apiKey) {
    return buildWeatherInfo('rain', cleanCity)
  }

  try {
    if (!weatherPluginInstance) {
      window._AMapSecurityConfig = {
        serviceHost: `${window.location.origin}/_AMapService`,
      }
      const AMap = await AMapLoader.load({
        key: apiKey,
        version: '2.0',
        plugins: ['AMap.Weather'],
      })
      weatherPluginInstance = new AMap.Weather()
    }

    return await new Promise<LiveWeatherInfo>((resolve) => {
      const timeout = window.setTimeout(() => {
        resolve(buildWeatherInfo('rain', cleanCity))
      }, 3500)

      weatherPluginInstance.getLive(cleanCity, (err: any, data: any) => {
        window.clearTimeout(timeout)
        if (err || !data || !data.weather) {
          resolve(buildWeatherInfo('rain', cleanCity))
          return
        }
        const weatherText = String(data.weather)
        const mode = classifyWeatherText(weatherText)
        const parsedTemp = Number(data.temperature)
        const temp = Number.isFinite(parsedTemp) ? parsedTemp : WEATHER_PRESETS[mode].temperature

        // Tailor business advice with exact real weather text & temperature
        const base = WEATHER_PRESETS[mode]
        let dynamicTip = base.businessTip
        if (mode === 'rain') {
          dynamicTip = `高德实时${weatherText} ${temp}°C，堂食偏缓可少备一点货，建议主推热锅外卖哟`
        } else if (mode === 'sunny') {
          dynamicTip = `高德实时${weatherText} ${temp}°C，出门意愿高，午晚堂食预计 +18%，建议备足食材`
        } else if (mode === 'snow') {
          dynamicTip = `高德实时${weatherText} ${temp}°C，降温触发火锅刚需爆发，强烈建议加备锅底热饮`
        } else {
          dynamicTip = `高德实时${weatherText} ${temp}°C，体感舒适客流平稳，按标准堂食+外卖比例备货`
        }

        resolve(
          buildWeatherInfo(mode, cleanCity, {
            weatherText,
            temperature: temp,
            humidity: String(data.humidity ?? base.humidity),
            windDirection: String(data.windDirection ?? base.windDirection),
            windPower: String(data.windPower ?? base.windPower),
            businessTip: dynamicTip,
            isRealAmap: true,
          }),
        )
      })
    })
  } catch {
    return buildWeatherInfo('rain', cleanCity)
  }
}
