# 方案 B · 后端自动化实景底图生成管线（Plan B Pipeline Spec）

本文档说明如何将前端 [realScenePipeline.ts](../src/services/realScenePipeline.ts) 中的演示适配层无缝替换为真实生产服务，实现**「任意新选址 0.5 秒出高德真实底图 → 后台 Geohash 缓存 AI 精绘 → 前端 0.7 秒无感交叉淡入」**。

## 本地开发与预生成

在 `.env.local` 配置 `VITE_AMAP_JS_KEY`、`AMAP_SECURITY_JS_CODE` 和 `GRSAI_API_KEY`，然后运行 `npm run dev`。卡片默认展示高德 3D 楼块。点击「生成建筑精绘」才会向 `/api/scene-cover` 提交 3D 截图。没有高德 Key 时，仅可离线预览已缓存的图片。

高德 3D 截图决定楼块、路网和已有的细交通线。建筑按 `public/style-boss-neon.png` 的游戏沙盘风格绘制，高楼呈现分组玻璃窗格，低楼和商场有入口与连续窗带。大屋顶按面积搭配天窗、设备间或露台。立面与屋顶细节靠材质和阴影区分。描边位置参考[上海静安寺样图](../public/style-building-silhouette.png)，每栋楼只沿可见的最外剪影描一圈，白色细芯外配一条彩色细线。高德冷色块用蓝白，暖色块用红白，中性色块按高楼蓝白、低楼红白处理。楼体内部细节、道路和地块均不描边。

精绘图使用独立的天气调色，已有图片也会生效。新图使用 `amap3d-detail-v6` 缓存。已有 `amap3d-silhouette-v5` 缓存的点位继续显示原图，批量预生成也会跳过。手动点击「精绘升级（耗积分）」才会用高德 3D 截图重新生成，成功后更新清单并保留旧图片文件。

批量预生成可运行 `node scripts/pregenerate-scenes.mjs`。脚本使用本机 Google Chrome 截取相同的高德 3D 底图，每个未缓存的预设点位会单独调用一次付费生图服务。

## 1. 整体数据流（生产方案）

```mermaid
flowchart LR
  U[用户选任意门店坐标 lng,lat] --> F[H5 局部卡片 MapHookCard]
  F -->|0.5s 立即渲染| S1[阶段 1: 锁定手势的高德 3D 楼块底图 + Three.js 雷达/车流]
  F -->|GET /api/v1/scene-cover| API[后端网关 + Redis Geohash 7位缓存]
  API -->|HTTP 200 CDN_HIT| CDN[返回已缓存 OSS WebP + 车道 UV 折线]
  API -->|HTTP 202 QUEUED| Q[异步渲染队列]
  Q --> PW[Playwright 无头截 45° 高德 3D 白模/路网图 + 导出投影矩阵]
  PW --> CN[ControlNet Depth+Canny/Tile 日光写实重绘]
  CN --> OSS[压缩 WebP 上传 OSS + 写回 Redis Geohash]
  OSS -->|SSE / 轮询通知| F
  F -->|0.7s opacity 淡入| S2[阶段 2: CG 级写实底图无缝接管]
```

## 2. Geohash 缓存键设计（降本核心）

- 使用 **7 位 Geohash**（约 `153m × 153m` 网格）作为缓存主键：
  `scene:v1:{geohash7}:z17:p46:r-8`
- **为什么用 7 位 Geohash？** 同一个商圈/商业街内不同用户先后测选址，会直接命中同一张 CDN 缓存图，无需重复生图；热点商圈命中率通常超过 **85%**。
- 使用 Redis `SET NX EX 60` 分布式锁，避免同一新网格并发请求重复触发 AI 渲染。

## 3. 前后端接口契约（直接对接 `realScenePipeline.ts`）

### `GET /api/v1/scene-cover?lng=121.445324&lat=31.223698&geohash=wtw3sjq`

**情况 1：命中缓存（HTTP `200 OK`）**

```json
{
  "status": "READY",
  "cacheStatus": "CDN_HIT",
  "geohash": "wtw3sjq",
  "imageUrl": "https://cdn.example.com/scene/v1/wtw3sjq.webp",
  "roadLanesUV": [
    {
      "id": "road-1",
      "name": "南京西路",
      "congestion": "slow",
      "points": [[0.0, 0.49], [0.51, 0.31], [1.0, 0.15]],
      "carCount": 16,
      "speed": 0.075,
      "laneOffset": 0.011
    }
  ],
  "generatedAt": "2026-12-15"
}
```

**情况 2：首次生成（HTTP `202 Accepted`）**

```json
{
  "status": "GENERATING",
  "taskId": "task_wtw3sjq_1765785000",
  "phase": "ai-capturing",
  "percent": 35,
  "pollAfterMs": 1200
}
```

## 4. 后端自动对齐「真实马路」与「模拟车流 UV」的秘诀

要让阶段 2 重绘完成后的 `roadLanesUV` 和画面里的马路 **100% 像素级重合**，关键在于第 1 步无头截图时顺手把坐标投影一起算出来：

1. **后端先调高德 Web 服务「路径规划 API」**：以门店为中心向东西南北取 4 条主干道真实经纬度折线；
2. **Playwright 打开极简高德 3D 渲染页**（固定尺寸 `720×540`、`zoom: 17`、`pitch: 46`、`rotation: -8`，关闭所有文字/POI 图标，仅留道路+3D 建筑体块+绿地），截图得到 `base_structure.png`；
3. **在同一页面调用 `map.lngLatToContainer(lngLat)`**，把那 4 条真实高德道路折线直接换算成 `[x / 720, y / 540]` 归一化 `roadLanesUV` 数组；
4. **ControlNet 强结构约束重绘**：以 `base_structure.png` 作为 `Canny (weight 0.85) + Depth/Tile (weight 0.65)` 控制图，提示词锁死统一白天阳光 45° 航拍建筑画风，生成图像不会偏移马路像素位置；
5. 压缩为 **WebP（质量 82，约 180~280KB）** 传至 OSS，并与 `roadLanesUV` 一起落盘。
