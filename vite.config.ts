// Vite dev server + Plan B single-image real-scene cover middleware
import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { createSceneCoverMiddleware } from './server/sceneCoverMiddleware'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const securityJsCode = (env.AMAP_SECURITY_JS_CODE || '').trim()
  const grsaiApiKey = (env.GRSAI_API_KEY || '').trim()
  const grsaiBaseUrl = (env.GRSAI_BASE_URL || 'https://grsai.dakka.com.cn').trim()

  const rewriteAmapPath = (rawPath: string) => {
    const stripped = rawPath.replace(/^\/_AMapService/, '') || '/'
    if (!securityJsCode) return stripped
    const sep = stripped.includes('?') ? '&' : '?'
    return `${stripped}${sep}jscode=${encodeURIComponent(securityJsCode)}`
  }

  return {
    plugins: [
      vue(),
      {
        name: 'plan-b-scene-cover-api',
        configureServer(server) {
          server.middlewares.use(
            createSceneCoverMiddleware({
              projectRoot: process.cwd(),
              apiKey: grsaiApiKey,
              baseUrl: grsaiBaseUrl,
            }),
          )
        },
      },
    ],
    server: {
      host: '0.0.0.0',
      port: 5178,
      proxy: {
        '/_AMapService/v4/map/styles': {
          target: 'https://vdata.amap.com',
          changeOrigin: true,
          rewrite: rewriteAmapPath,
        },
        '/_AMapService': {
          target: 'https://restapi.amap.com',
          changeOrigin: true,
          rewrite: rewriteAmapPath,
        },
      },
    },
  }
})
