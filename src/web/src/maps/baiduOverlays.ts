import type { Activity } from '../api'
import type { BaiduMap, BaiduPoint, BaiduSdk, Overlay } from './baiduSdk'

// Preserve every point; average speed colours into at most 24 contiguous runs.
export function speedRuns(coords: number[][], maxRuns = 24) {
  const runs: { from: number; to: number; bucket: number }[] = []
  const stride = Math.max(1, Math.ceil((coords.length - 1) / maxRuns))
  for (let from = 0; from < coords.length - 1; from += stride) {
    const to = Math.min(coords.length - 1, from + stride)
    let total = 0
    for (let i = from; i < to; i++) total += Math.max(coords[i][2] ?? 0, coords[i + 1][2] ?? 0)
    const bucket = Math.floor(total / (to - from) / 10)
    const previous = runs[runs.length - 1]
    if (previous?.bucket === bucket) previous.to = to
    else runs.push({ from, to, bucket })
  }
  return runs
}
function speedColor(speed: number): string {
  const anchors = [[169, 192, 221], [79, 107, 192], [27, 43, 116]]
  const low = speed < 85 ? 30 : 85, high = speed < 85 ? 85 : 150
  const from = anchors[speed < 85 ? 0 : 1], to = anchors[speed < 85 ? 1 : 2]
  const t = Math.max(0, Math.min(1, (speed - low) / (high - low)))
  return `rgb(${from.map((v, i) => Math.round(v + (to[i] - v) * t)).join(',')})`
}
type Entry = { activity: Activity; active: boolean; overlays: Overlay[]; iterator: Generator<Overlay>; complete: boolean }
type Scheduler = { request: (callback: () => void) => number; cancel: (id: number) => void; now: () => number }
const browserScheduler: Scheduler = {
  request: (callback) => requestAnimationFrame(callback), cancel: (id) => cancelAnimationFrame(id), now: () => performance.now(),
}

// Retain unchanged routes across pages and panel changes; spread SDK work over frames.
export class BaiduOverlays {
  private entries = new Map<string, Entry>()
  private removals: Overlay[] = []
  private queue: Entry[] = []
  private nextEntry = 0
  private renderedCount = 0
  private frame: number | null = null
  private disposed = false
  private map: BaiduMap
  private sdk: BaiduSdk
  private point: (lng: number, lat: number) => BaiduPoint
  private open: (id: string) => void
  private scheduler: Scheduler
  private progress: (count: number) => void
  private fail: () => void

  constructor(map: BaiduMap, sdk: BaiduSdk, point: (lng: number, lat: number) => BaiduPoint,
    open: (id: string) => void, progress: (count: number) => void = () => {}, fail: () => void = () => {}, scheduler = browserScheduler) {
    this.map = map; this.sdk = sdk; this.point = point; this.open = open
    this.progress = progress; this.fail = fail; this.scheduler = scheduler
  }
  sync(activities: Activity[], hasSelection: boolean, detailId: string | null) {
    if (this.disposed) return
    if (this.frame !== null) this.scheduler.cancel(this.frame)
    const wanted = new Set<string>()
    const keep = (key: string, activity: Activity, endpoint?: string) => {
      wanted.add(key)
      const active = activity.kind === 'charge' && activity.id === detailId
      const old = this.entries.get(key)
      if (old?.activity === activity && old.active === active) return
      if (old) this.removals.push(...old.overlays)
      this.entries.set(key, { activity, active, overlays: [], complete: false,
        iterator: endpoint ? this.endpoint(activity, endpoint) : this.activity(activity, active) })
    }
    for (const activity of activities) keep(activity.id, activity)
    if (!hasSelection) {
      const drives = activities.filter((a) => a.kind === 'drive' && (a.coords?.length ?? 0) > 1)
      if (drives.length) {
        keep(`start:${drives[drives.length - 1].id}`, drives[drives.length - 1], 'start')
        keep(`end:${drives[0].id}`, drives[0], 'end')
      }
    }
    for (const [key, entry] of this.entries) {
      if (wanted.has(key)) continue
      this.removals.push(...entry.overlays)
      this.entries.delete(key)
    }
    this.queue = [...this.entries.values()].filter((entry) => !entry.complete)
    this.nextEntry = 0
    this.frame = this.scheduler.request(() => this.tick())
  }
  private tick() {
    this.frame = null
    if (this.disposed) return
    const start = this.scheduler.now()
    try {
      while (this.scheduler.now() - start < 8) {
        if (this.removals.length) { this.map.removeOverlay(this.removals.pop()!); this.renderedCount--; continue }
        const entry = this.queue[this.nextEntry]
        if (!entry) break
        const result = entry.iterator.next()
        if (result.done) { entry.complete = true; this.nextEntry++; continue }
        this.map.addOverlay(result.value)
        entry.overlays.push(result.value)
        this.renderedCount++
      }
      this.progress(this.renderedCount)
      if (this.nextEntry < this.queue.length || this.removals.length) this.frame = this.scheduler.request(() => this.tick())
    } catch { this.dispose(); this.fail() }
  }
  dispose() {
    this.disposed = true
    if (this.frame !== null) this.scheduler.cancel(this.frame)
    this.entries.clear(); this.queue = []; this.removals = []
    // Map.destroy removes overlays on unmount without thousands of SDK calls here.
  }
  private *activity(activity: Activity, active: boolean): Generator<Overlay> {
    if (activity.kind === 'drive' && (activity.coords?.length ?? 0) > 1) {
      const coords = activity.coords!
      const path = coords.map((p) => this.point(p[0], p[1]))
      const line = (points: BaiduPoint[], color: string, weight: number) => {
        const overlay = new this.sdk.Polyline(points, { strokeColor: color, strokeWeight: weight, strokeOpacity: 1 })
        overlay.addEventListener('click', () => this.open(activity.id))
        return overlay
      }
      yield line(path, '#fff', 7)
      for (const run of speedRuns(coords)) yield line(path.slice(run.from, run.to + 1), speedColor(run.bucket * 10 + 5), 4)
    } else if (activity.kind === 'charge' && activity.pt) {
      yield this.marker(activity.pt, activity.category === 'home' || activity.category === 'destination' ? '#7d9bf0' : '#2fbf82', activity.title, activity.id, active)
    }
  }
  private *endpoint(activity: Activity, which: string): Generator<Overlay> {
    const coords = activity.coords!
    yield this.marker(which === 'start' ? coords[0] : coords[coords.length - 1], which === 'start' ? '#e0223a' : '#111318', '')
  }
  private marker(coordinate: number[], color: string, title: string, id?: string, active = false): Overlay {
    const diameter = id ? 30 : 18
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${diameter}" height="${diameter}" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="${color}" stroke="${active ? '#e0223a' : '#fff'}" stroke-width="${active ? 5 : 3}"/>${id ? '<path d="M18 5 9 18h6l-1 9 10-15h-7Z" fill="white"/>' : ''}</svg>`
    const icon = new this.sdk.Icon(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, new this.sdk.Size(diameter, diameter), { anchor: new this.sdk.Size(diameter / 2, diameter / 2) })
    const marker = new this.sdk.Marker(this.point(coordinate[0], coordinate[1]), { icon, title })
    if (id) marker.addEventListener('click', () => this.open(id))
    return marker
  }
}
