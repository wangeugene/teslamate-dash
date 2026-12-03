import test from 'node:test'
import assert from 'node:assert/strict'
import { loadDashboard } from '../src/history.ts'
import { BaiduOverlays, speedRuns } from '../src/maps/baiduOverlays.ts'

const drive = (id = 'd1') => ({ id, kind: 'drive', date: '2026-12-01T12:00:00Z', km: 12, kWh: 2, effWhKm: 167,
  coords: Array.from({length:150}, (_,i) => [116+i/10000,39+i/10000,i%2 ? 150 : 20]) })

test('latest mode requests just one drive, without history or summary queries', async () => {
  let calls = 0
  const d = drive(), pages = [], summaries = []
  await loadDashboard({ latestDrive: async (carId) => { assert.equal(carId, 7); calls++; return d },
    summary: () => assert.fail('all-time summary requested'), activities: () => assert.fail('history requested') },
    7, {}, 'latest', new AbortController().signal, (page) => pages.push(page), (summary) => summaries.push(summary))
  assert.equal(calls, 1); assert.deepEqual(pages, [[d]])
  assert.equal(summaries[0].drives, 1); assert.equal(summaries[0].distance_km, 12)
})

test('empty and cancelled latest requests never fall back to all history', async () => {
  const controller = new AbortController(), pages = []
  const source = { latestDrive: async () => null, summary: () => assert.fail(), activities: () => assert.fail() }
  await loadDashboard(source, 1, {}, 'latest', controller.signal, (p) => pages.push(p), () => {})
  assert.deepEqual(pages, [[]])
  source.latestDrive = async () => { controller.abort(); return drive() }
  await loadDashboard(source, 1, {}, 'latest', controller.signal, () => assert.fail('stale page'), () => assert.fail('stale summary'))
})

test('history displays first page before a slow summary, and stops pagination on cancellation', async () => {
  let releaseSummary
  const summary = new Promise((resolve) => { releaseSummary = resolve })
  const controller = new AbortController()
  const first = Array.from({length:200}, (_, i) => ({...drive(`d${i}`), date:`cursor-${i}`}))
  let calls = 0
  const pending = loadDashboard({latestDrive: () => assert.fail(), summary: () => summary,
    activities: async (_, __, before, signal) => { calls++; assert.equal(before, undefined); assert.equal(signal, controller.signal); return first }},
    1, {}, 'history', controller.signal, (page) => { assert.equal(page, first); controller.abort() }, () => assert.fail('stale summary'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls, 1)
  releaseSummary({}); await pending
})

function renderer() {
  const jobs = new Map(), live = new Set(), opened = []
  let seq = 0, now = 0, adds = 0, removes = 0
  class Overlay { addEventListener(_, callback) { this.click = callback } }
  class Line extends Overlay { constructor(path) { super(); this.path = path; this.isLine = true } }
  class Marker extends Overlay {}
  const map = {addOverlay: (overlay) => { live.add(overlay); adds++ }, removeOverlay: (overlay) => { live.delete(overlay); removes++ }}
  const sdk = {Polyline: Line, Marker, Icon: class {}, Size: class {}}
  const schedule = { request: (f) => {jobs.set(++seq, f); return seq}, cancel: (id) => jobs.delete(id), now: () => ++now }
  const manager = new BaiduOverlays(map, sdk, (lng, lat) => ({lng,lat}), (id) => opened.push(id), undefined, () => assert.fail('render error'), schedule)
  const drain = () => { let frames = 0; while(jobs.size) { assert.ok(++frames < 10000); const [id, callback] = jobs.entries().next().value; jobs.delete(id); callback() } return frames }
  return { manager, drain, live, jobs, opened, stats: () => ({adds,removes}) }
}

test('speed runs cap overlays while preserving every geometry segment', () => {
  const coords = drive().coords, runs = speedRuns(coords)
  assert.ok(runs.length <= 24)
  assert.equal(runs[0].from, 0); assert.equal(runs.at(-1).to, coords.length - 1)
  for(let i=1;i<runs.length;i++) assert.equal(runs[i-1].to, runs[i].from)
})

test('Baidu appending history and opening details retain existing route overlays', () => {
  const r = renderer(), d = drive()
  r.manager.sync([d], true, null)
  assert.equal(r.live.size, 0, 'work must yield before touching the SDK')
  r.drain()
  assert.ok(r.live.size <= 25)
  const originals = [...r.live], initial = r.stats()
  r.manager.sync([d], true, d.id); r.drain()
  assert.deepEqual(r.stats(), initial)
  r.manager.sync([d, drive('d2')], true, null); r.drain()
  assert.equal(r.stats().removes, 0)
  assert.ok(originals.every((overlay) => r.live.has(overlay)))
  originals[0].click(); assert.deepEqual(r.opened, ['d1'])
})

test('Baidu updates just active charge markers and cancels queued work on disposal', () => {
  const r = renderer(), d = drive(), charge = {id:'c1',kind:'charge',pt:[116,39],title:'Charge'}
  r.manager.sync([d,charge], true, null); r.drain()
  const originalLines = [...r.live].filter((overlay) => overlay.isLine)
  r.manager.sync([d,charge], true, charge.id); r.drain()
  assert.equal(r.stats().removes, 1)
  assert.ok(originalLines.every((overlay) => r.live.has(overlay)))
  r.manager.sync([drive('d3')], false, null)
  const before = r.stats(); r.manager.dispose(); r.drain()
  assert.deepEqual(r.stats(), before); assert.equal(r.jobs.size, 0)
})

test('Baidu batches larger history across frames and removes deselected overlays', () => {
  const r = renderer(), activities = Array.from({length:200}, (_,i) => drive(`d${i}`))
  r.manager.sync(activities, true, null)
  const frames = r.drain()
  assert.ok(frames > 1)
  r.manager.sync([activities[0]], true, null); r.drain()
  assert.ok(r.live.size <= 25)
  assert.ok(r.stats().removes > 0)
})

test('1D loads all drives and charges only inside the latest recorded day', async () => {
  const day = {date:'2026-12-02',from:'2026-12-01T16:00:00Z',to:'2026-12-02T16:00:00Z',timezone:'Asia/Shanghai'}
  const first = Array.from({length:200},(_,i)=>({...drive(`d${i}`),date:`cursor-${i}`}))
  const charge = {id:'c99',kind:'charge',date:'2026-12-01T20:00:00Z'}
  const pages = [], days = []; let requests=0
  const source = {
    latestDrive:()=>assert.fail('must include charging, not just the latest drive'),
    latestDay:async(carId)=>{assert.equal(carId,7);return day},
    summary:async(_,win)=>{assert.deepEqual(win,{from:day.from,to:day.to});return {drives:200,sessions:1}},
    activities:async(_,win,before)=>{
      assert.deepEqual(win,{from:day.from,to:day.to}); requests++
      if(!before) return first
      assert.equal(before,first.at(-1).date);return [charge]
    },
  }
  await loadDashboard(source,7,{},'day',new AbortController().signal,(page)=>pages.push(page),()=>{},(value)=>days.push(value))
  assert.equal(requests,2);assert.deepEqual(days,[day])
  assert.equal(pages.at(-1).length,201);assert.equal(pages.at(-1).at(-1).kind,'charge')
})

test('1D with no data or a cancelled date lookup never loads all history', async()=>{
  const controller=new AbortController(), pages=[]
  const source={latestDay:async()=>null,latestDrive:()=>assert.fail(),summary:()=>assert.fail(),activities:()=>assert.fail()}
  await loadDashboard(source,7,{},'day',controller.signal,(page)=>pages.push(page),()=>{})
  assert.deepEqual(pages,[[]])
  source.latestDay=async()=>{controller.abort();return {date:'2026-12-02'}}
  await loadDashboard(source,7,{},'day',controller.signal,()=>assert.fail(),()=>assert.fail(),()=>assert.fail('stale date'))
})
