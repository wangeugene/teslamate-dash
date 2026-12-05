import test from 'node:test'
import assert from 'node:assert/strict'
import { chinaPoint, formatBaiduLocation, ReverseGeocoder } from '../src/maps/reverseGeocoding.ts'

const point = { lng: 116.4, lat: 39.9 }
const poi = (title, dx, tags = ['房地产']) => ({ title, tags, point: { lng: point.lng + dx, lat: point.lat } })
const signal = () => new AbortController().signal
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

test('Chinese geocoding skips missing, invalid and overseas GPS', () => {
  for (const p of [undefined, [], [0, 0], [NaN, 39], [116, Infinity], [-0.1, 51.5]]) assert.equal(chinaPoint(p), null)
  assert.deepEqual(chinaPoint([116.4, 39.9, 100]), [116.4, 39.9])
})

test('formats street and nearest suitable building, excluding transport infrastructure', () => {
  const result = {
    address: '北京市某区某街道123号',
    addressComponents: { street: '测试路', city: '北京市', streetNumber: '123号' },
    surroundingPois: [poi('较远大厦', .001), poi('最近公交站', .00001, ['交通设施']),
      poi('外金水桥', .00002, ['旅游景点']), poi('普通商店', .00003, ['购物']), poi('服装店(某购物中心店)', .00001, ['购物']), poi('购物中心-首饰店', .00001, ['购物']), poi('最近大厦-停车场', .00002), poi('最近大厦', .0001), poi('更近地铁站', .00003, ['交通设施'])],
  }
  assert.equal(formatBaiduLocation(result, point), '测试路, 最近大厦')
  assert.equal(result.surroundingPois[0].title, '较远大厦')
})

test('omits unavailable components, rejects distant/invalid POIs, and never emits a full address', () => {
  assert.equal(formatBaiduLocation({ addressComponents: { street: '测试路' }, surroundingPois: [poi('远处大楼', .1)] }, point), '测试路')
  assert.equal(formatBaiduLocation({ surroundingPois: [poi('附近酒店', .0002, ['酒店'])] }, point), '附近酒店')
  assert.equal(formatBaiduLocation({ addressComponents: { street: '测试路' }, surroundingPois: [poi('测试路', 0)] }, point), '测试路')
  assert.equal(formatBaiduLocation({ surroundingPois: [{ title: '大楼', point: { lng: NaN, lat: 39.9 } }] }, point), null)
  assert.equal(formatBaiduLocation({ address: '完整的省市区地址' }, point), null)
  assert.equal(formatBaiduLocation(null, point), null)
})

test('deduplicates endpoints and caches successful labels without local storage', async () => {
  let calls = 0
  const service = new ReverseGeocoder(async () => { calls++; await pause(5); return '路, 楼' }, { interval: 0 })
  const results = await Promise.all([service.resolve([116, 39], signal()), service.resolve([116.000001, 39], signal())])
  assert.deepEqual(results, ['路, 楼', '路, 楼'])
  assert.equal(await service.resolve([116, 39], signal()), '路, 楼')
  assert.equal(calls, 1)
})

test('at most two lookups run concurrently and requests are paced', async () => {
  let active = 0, max = 0
  const starts = []
  const service = new ReverseGeocoder(async () => {
    starts.push(Date.now()); max = Math.max(max, ++active)
    await pause(20); active--; return '路, 楼'
  }, { interval: 5 })
  await Promise.all(Array.from({ length: 7 }, (_, i) => service.resolve([116 + i * .01, 39], signal())))
  assert.equal(max, 2)
  assert.ok(starts.slice(1).every((time, i) => time - starts[i] >= 4))
})

test('scrolling away cancels queued requests while other subscribers still receive shared results', async () => {
  let calls = 0
  const service = new ReverseGeocoder(async () => { calls++; await pause(10); return '路, 楼' }, { interval: 0 })
  const cancelled = new AbortController()
  const first = service.resolve([116, 39], cancelled.signal)
  const shared = service.resolve([116, 39], signal())
  const skipped = service.resolve([117, 39], cancelled.signal)
  cancelled.abort()
  assert.equal(await first, null)
  assert.equal(await skipped, null)
  assert.equal(await shared, '路, 楼')
  await pause(10)
  assert.equal(calls, 1)
})

test('timeouts, rejection and permission failures settle safely and stop request storms', async () => {
  let calls = 0
  const service = new ReverseGeocoder(async ([lng]) => {
    calls++
    if (lng === 116) return new Promise(() => {})
    throw new Error('Synthetic denied request')
  }, { interval: 0, timeout: 10 })
  assert.equal(await service.resolve([116, 39], signal()), null)
  assert.equal(await service.resolve([116, 39], signal()), null) // negative cache
  assert.equal(await service.resolve([117, 39], signal()), null)
  assert.equal(await service.resolve([118, 39], signal()), null)
  assert.equal(await service.resolve([119, 39], signal()), null) // circuit breaker
  assert.equal(calls, 3)
})

test('Baidu lookup converts WGS84 once and supplies reverse-geocoder POI options', async t => {
  const oldWindow = globalThis.window
  t.after(() => { globalThis.window = oldWindow })
  let actualPoint
  globalThis.window = { BMap: {
    Map: class {},
    Point: class { constructor(lng, lat) { this.lng = lng; this.lat = lat } },
    Geocoder: class { getLocation(p, callback, options) {
      actualPoint = p
      assert.deepEqual(options, { poiRadius: 200, numPois: 20 })
      callback({ addressComponents: { street: '中华路' }, surroundingPois: [{ title: '测试大厦', point: p }] })
    } },
  } }
  const { baiduReverseGeocoder } = await import('../src/maps/reverseGeocoding.ts')
  assert.equal(await baiduReverseGeocoder('SyntheticBrowserAK').resolve([116.404, 39.915], signal()), '中华路, 测试大厦')
  assert.ok(Math.abs(actualPoint.lng - 116.41662724378733) < 1e-8)
  assert.ok(Math.abs(actualPoint.lat - 39.922699552216216) < 1e-8)
})
