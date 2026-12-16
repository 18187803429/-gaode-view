import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { runnerImport } from 'vite'

const { module: { generateSceneCover, getCachedItem } } =
  await runnerImport('./server/sceneCoverMiddleware.ts', { configFile: false })

test('only a fresh 3D capture can replace a legacy cover, then reuse the new cache', async t => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'amap-cover-'))
  t.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }))
  const dir = path.join(projectRoot, 'public', 'generated')
  fs.mkdirSync(dir, { recursive: true })
  const geohash = 'wm6n2km'
  const old = { imageUrl: '/generated/wm6n2km_amap3d-building-v3.png', hasClassifiedOutline: true, roadLanesUV: [{ id: 'old' }] }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ [geohash]: old }))
  fs.writeFileSync(path.join(dir, 'wm6n2km_base.png'), 'legacy base')
  fs.writeFileSync(path.join(dir, 'wm6n2km_amap3d-building-v3.png'), 'legacy cover')
  const style = Buffer.from('building style')
  const silhouette = Buffer.from('silhouette placement')
  fs.writeFileSync(path.join(projectRoot, 'public', 'style-boss-neon.png'), style)
  fs.writeFileSync(path.join(projectRoot, 'public', 'style-building-silhouette.png'), silhouette)
  const options = { projectRoot, apiKey: 'test', baseUrl: 'https://test.invalid' }
  const request = { geohash, lng: 104, lat: 30, roadLanesUV: [{ id: 'new' }] }
  const capture = 'data:image/png;base64,' + fs.readFileSync('public/center.png').toString('base64')
  const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url === 'https://test.invalid/result.png') return new Response(style)
    assert.equal(url, 'https://test.invalid/v1/api/generate')
    const { images, prompt } = JSON.parse(init.body)
    assert.deepEqual(images, [
      capture,
      'data:image/png;base64,' + style.toString('base64'),
      'data:image/png;base64,' + silhouette.toString('base64'),
    ])
    assert.match(prompt, /AMap 3D/)
    assert.match(prompt, /Image 2 is the primary art direction/)
    assert.match(prompt, /Image 3 is the reference for stroke placement ONLY/)
    assert.match(prompt, /A rooftop must never form a closed luminous loop/)
    assert.match(prompt, /Every rim .*WHITE .*#FFFFFF/)
    assert.match(prompt, /Cool blue .*BLUE .*#00BFFF.*WHITE/)
    assert.match(prompt, /Warm tan .*RED .*#FF4057.*WHITE/)
    assert.match(prompt, /Avoid photographic realism/)
    assert.match(prompt, /no fog, white veil/)
    assert.match(prompt, /recessed ribbon windows/)
    assert.match(prompt, /recessed skylights/)
    assert.match(prompt, /contact shadows only, without edge strokes or glow/)
    assert.match(prompt, /ONLY to the outer silhouette of each whole building/)
    assert.match(prompt, /Never draw a line with the same building on both sides/)
    assert.match(prompt, /No outlining of roof-to-wall seams/)
    assert.match(prompt, /No outlines or glow on roads/)
    assert.match(prompt, /existing narrow AMap traffic lines/)
    return Response.json({ results: [{ url: 'https://test.invalid/result.png' }] })
  })

  assert.equal(getCachedItem(projectRoot, geohash), null)
  assert.equal(getCachedItem(projectRoot, geohash, 'offline').hasClassifiedOutline, false)
  await assert.rejects(generateSceneCover(options, { ...request, satelliteBase64: capture }), /缺少高德 3D/)
  assert.equal(fetch.mock.callCount(), 0)

  const item = await generateSceneCover(options, { ...request, amap3DBase64: capture })
  assert.match(item.imageUrl, /amap3d-detail-v6/)
  assert.deepEqual(item.roadLanesUV, request.roadLanesUV)
  assert.equal(fs.readFileSync(path.join(dir, 'wm6n2km_amap3d-building-v3.png'), 'utf8'), 'legacy cover')
  const cached = await generateSceneCover(options, request)
  assert.equal(cached.imageUrl.split('?')[0], item.imageUrl)
  assert.equal(cached.canUpgrade, false)
  assert.equal(fetch.mock.callCount(), 2) // one generation and one download
})

test('v5 stays visible with its original lanes until a detail upgrade succeeds', async t => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'amap-upgrade-'))
  t.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }))
  const dir = path.join(projectRoot, 'public', 'generated')
  fs.mkdirSync(dir, { recursive: true })
  const geohash = 'wtw3es1'
  const file = geohash + '_amap3d-silhouette-v5.png'
  const old = { imageUrl: '/generated/' + file, roadLanesUV: [{ id: 'v5' }] }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ [geohash]: old }))
  fs.writeFileSync(path.join(dir, file), 'previous')

  const visible = getCachedItem(projectRoot, geohash)
  assert.equal(visible.canUpgrade, true)
  assert.equal(visible.hasClassifiedOutline, true)
  assert.deepEqual(visible.roadLanesUV, old.roadLanesUV)
  assert.equal(getCachedItem(projectRoot, geohash, 'offline').canUpgrade, false)
  assert.equal(getCachedItem(projectRoot, geohash, 'latest'), null)
  await assert.rejects(generateSceneCover({ projectRoot, apiKey: 'test' }, { geohash }), /缺少高德 3D/)
  assert.deepEqual(getCachedItem(projectRoot, geohash), visible)
})
