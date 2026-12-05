import test from 'node:test'
import assert from 'node:assert/strict'
import { wgs84ToBd09 } from '../src/maps/coordinates.ts'

test('WGS84 Beijing fixture converts through GCJ02 into BD09', () => {
  const source = Object.freeze([116.404, 39.915])
  const result = wgs84ToBd09(source)
  assert.ok(Math.abs(result[0] - 116.41662724378733) < 1e-8)
  assert.ok(Math.abs(result[1] - 39.922699552216216) < 1e-8)
  assert.deepEqual(source, [116.404, 39.915])
})

test('overseas coordinates are not offset and return a separate array', () => {
  for (const source of [[-0.1276, 51.5072], [13.405, 52.52], [-122.4194, 37.7749]]) {
    const result = wgs84ToBd09(source)
    assert.deepEqual(result, source)
    assert.notEqual(result, source)
  }
})

async function browserFixture(t) {
  const oldWindow = globalThis.window, oldDocument = globalThis.document
  const scripts = []
  globalThis.window = {}
  globalThis.document = {
    createElement: () => ({ remove() { this.removed = true } }),
    head: { appendChild: (script) => scripts.push(script) },
  }
  t.after(() => {
    globalThis.window = oldWindow
    globalThis.document = oldDocument
  })
  const sdk = await import(`../src/maps/baiduSdk.ts?fixture=${Math.random()}`)
  return { ...sdk, scripts }
}

test('SDK loads on demand over HTTPS and deduplicates simultaneous requests', async (t) => {
  const { loadBaiduSdk, scripts } = await browserFixture(t)
  assert.equal(scripts.length, 0)
  const first = loadBaiduSdk('SyntheticBrowserAK')
  const second = loadBaiduSdk('SyntheticBrowserAK')
  assert.equal(first, second)
  assert.equal(scripts.length, 1)
  assert.match(scripts[0].src, /^https:\/\/api\.map\.baidu\.com\/api\?v=4\.0&/)
  window.BMap = { Map: class {} }
  window.__teslamateBaiduReady()
  assert.equal(await first, window.BMap)
  assert.equal(window.__teslamateBaiduReady, undefined)
})

test('SDK failures can be retried and GL-compatible namespace is accepted', async (t) => {
  const { loadBaiduSdk, scripts } = await browserFixture(t)
  const first = loadBaiduSdk('SyntheticBrowserAK')
  scripts[0].onerror()
  await assert.rejects(first, /could not load/)
  assert.equal(scripts[0].removed, true)
  const retry = loadBaiduSdk('SyntheticBrowserAK')
  window.BMap = {}
  window.BMapGL = { Map: class {} }
  window.__teslamateBaiduReady()
  assert.equal(await retry, window.BMapGL)
})

test('invalid browser keys do not issue SDK requests', async (t) => {
  const { loadBaiduSdk, scripts } = await browserFixture(t)
  await assert.rejects(loadBaiduSdk(''), /not configured/)
  await assert.rejects(loadBaiduSdk('invalid\nkey'), /not configured/)
  assert.equal(scripts.length, 0)
})
