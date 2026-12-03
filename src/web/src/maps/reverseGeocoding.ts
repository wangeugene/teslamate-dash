import { loadBaiduSdk } from './baiduSdk.ts'
import type { BaiduPoint, GeocoderResult } from './baiduSdk.ts'
import { wgs84ToBd09 } from './coordinates.ts'
import type { Coordinate } from './coordinates.ts'

export function chinaPoint(point?: number[]): Coordinate | null {
  if (!point || point.length < 2) return null
  const [lng, lat] = point
  return Number.isFinite(lng) && Number.isFinite(lat) &&
    lng >= 72.004 && lng <= 137.8347 && lat >= 0.8293 && lat <= 55.8271 ? [lng, lat] : null
}

function distanceSquared(a: BaiduPoint, b: BaiduPoint) {
  const dx = (a.lng - b.lng) * Math.cos(b.lat * Math.PI / 180)
  return dx * dx + (a.lat - b.lat) ** 2
}

// A nearby road, bus stop, entrance or parking space is not a building name.
const infrastructure = /公交|地铁|交通设施|道路|停车|出入口|充电站/
const infrastructureName = /公交站|地铁站|停车场|停车位|出入口|入口|出口|售货车|路口|交叉口|桥|观礼台|雕塑|华表|石狮子|打卡点/
const buildingName = /(?:大厦|大楼|写字楼|商务楼|中心|公寓|小区|花园|家园|新村|酒店|宾馆|学校|小学|中学|高中|幼儿园|大学|学院|医院|商场|广场|场馆|博物馆|图书馆|产业园|科技园|园区|宫|殿|寺|庙|塔|门|[栋幢楼])$/
const buildingCategory = /房地产|教育培训|医疗|酒店|政府机构|文化传媒/

export function formatBaiduLocation(result: GeocoderResult | null | undefined, point: BaiduPoint): string | null {
  if (!result) return null
  const street = result.addressComponents?.street?.trim() || ''
  const candidates = (result.surroundingPois ?? []).filter(p => {
    const title = p.title?.trim(), tags = (p.tags ?? []).join(' ')
    if (!title || !p.point || !Number.isFinite(p.point.lng) || !Number.isFinite(p.point.lat)) return false
    if (distanceSquared(p.point, point) * 111320 ** 2 > 200 ** 2) return false
    if (infrastructure.test(tags) || infrastructureName.test(title) || title === street) return false
    // A shop's parenthesized mall address does not make that shop a building.
    const name = title.replace(/[（(][^()（）]*[）)]/g, '').trim()
    return buildingName.test(name) || buildingCategory.test(tags)
  }).sort((a, b) => distanceSquared(a.point!, point) - distanceSquared(b.point!, point))
  const building = candidates[0]?.title?.trim() || ''
  // Do not substitute the full province/city address or invent a missing building.
  return [street, building === street ? '' : building].filter(Boolean).join(', ') || null
}

type Lookup = (point: Coordinate) => Promise<string | null>
type Job = { key: string; point: Coordinate; listeners: Set<(value: string | null) => void> }

/** Session-only bounded cache and queue. Scrolling away cancels queued work. */
export class ReverseGeocoder {
  private cache = new Map<string, { label: string | null; expires: number }>()
  private pending = new Map<string, Job>()
  private queue: Job[] = []
  private active = 0
  private nextStart = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private failures = 0
  private blockedUntil = 0
  private lookup: Lookup
  private interval: number
  private timeout: number

  constructor(lookup: Lookup, options: { interval?: number; timeout?: number } = {}) {
    this.lookup = lookup
    this.interval = options.interval ?? 250
    this.timeout = options.timeout ?? 25000
  }

  resolve(point: Coordinate, signal: AbortSignal): Promise<string | null> {
    if (signal.aborted) return Promise.resolve(null)
    // ~1 m precision: repeated endpoints share a request without merging buildings.
    const key = point.map(v => v.toFixed(5)).join(',')
    const cached = this.cache.get(key)
    if (cached && cached.expires > Date.now()) return Promise.resolve(cached.label)
    if (Date.now() < this.blockedUntil) return Promise.resolve(null)
    let job = this.pending.get(key)
    if (!job) {
      if (this.queue.length >= 64) return Promise.resolve(null)
      job = { key, point, listeners: new Set() }
      this.pending.set(key, job)
      this.queue.push(job)
    }
    const request = job
    return new Promise(resolve => {
      const done = (label: string | null) => {
        signal.removeEventListener('abort', abort)
        request.listeners.delete(done)
        resolve(label)
      }
      const abort = () => done(null)
      request.listeners.add(done)
      signal.addEventListener('abort', abort, { once: true })
      this.pump()
    })
  }

  private pump() {
    if (this.timer || this.active >= 2 || !this.queue.length) return
    const delay = Math.max(0, this.nextStart - Date.now())
    this.timer = setTimeout(() => {
      this.timer = undefined
      const job = this.queue.shift()!
      if (!job.listeners.size || Date.now() < this.blockedUntil) {
        this.finish(job, null, false)
        this.pump()
        return
      }
      this.active++
      this.nextStart = Date.now() + this.interval
      let timeout: ReturnType<typeof setTimeout>
      const deadline = new Promise<null>(resolve => { timeout = setTimeout(() => resolve(null), this.timeout) })
      Promise.race([Promise.resolve().then(() => this.lookup(job.point)), deadline])
        .catch(() => null)
        .then(label => {
          clearTimeout(timeout)
          this.active--
          if (label) this.failures = 0
          else if (++this.failures >= 3) this.blockedUntil = Date.now() + 60000
          this.finish(job, label, true)
          this.pump()
        })
      this.pump()
    }, delay)
  }

  private finish(job: Job, label: string | null, cache: boolean) {
    if (cache) {
      this.cache.delete(job.key)
      this.cache.set(job.key, { label, expires: label ? Infinity : Date.now() + 60000 })
      if (this.cache.size > 512) this.cache.delete(this.cache.keys().next().value!)
    }
    this.pending.delete(job.key)
    for (const done of [...job.listeners]) done(label)
  }
}

let current: { key: string; geocoder: ReverseGeocoder } | undefined
export function baiduReverseGeocoder(key: string): ReverseGeocoder {
  if (current?.key === key) return current.geocoder
  const geocoder = new ReverseGeocoder(async wgs84 => {
    const sdk = await loadBaiduSdk(key)
    const [lng, lat] = wgs84ToBd09(wgs84)
    const point = new sdk.Point(lng, lat)
    return new Promise(resolve => new sdk.Geocoder().getLocation(point,
      result => resolve(formatBaiduLocation(result, point)), { poiRadius: 200, numPois: 20 }))
  })
  current = { key, geocoder }
  return geocoder
}
