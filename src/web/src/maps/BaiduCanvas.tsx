import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Activity } from '../api'
import { loc } from '../localization'
import { loadBaiduSdk, type BaiduMap, type BaiduPoint, type BaiduSdk } from './baiduSdk'
import { wgs84ToBd09 } from './coordinates'
import type { CanvasProps, MapHandle } from './types'

function speedColor(speed: number): string {
  const anchors = [[169, 192, 221], [79, 107, 192], [27, 43, 116]]
  const low = speed < 85 ? 30 : 85, high = speed < 85 ? 85 : 150
  const from = anchors[speed < 85 ? 0 : 1], to = anchors[speed < 85 ? 1 : 2]
  const t = Math.max(0, Math.min(1, (speed - low) / (high - low)))
  return `rgb(${from.map((v, i) => Math.round(v + (to[i] - v) * t)).join(',')})`
}

const BaiduCanvas = forwardRef<MapHandle, CanvasProps>(function BaiduCanvas(props, ref) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<BaiduMap | null>(null)
  const sdkRef = useRef<BaiduSdk | null>(null)
  const propsRef = useRef(props)
  propsRef.current = props
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const guard = (action: () => void) => {
    try { action() } catch { setError(loc('baiduLoadError')); setLoading(false) }
  }
  const didFit = useRef(false)
  const pendingFit = useRef(true)
  // Reuse converted points while history streams; never change API coordinates.
  const points = useRef(new Map<string, BaiduPoint>())
  const point = (lng: number, lat: number) => {
    const key = `${lng},${lat}`
    let value = points.current.get(key)
    if (!value) {
      const converted = wgs84ToBd09([lng, lat])
      value = new sdkRef.current!.Point(...converted)
      // Bounded, session-only cache; no location history in localStorage.
      if (points.current.size >= 100000) points.current.clear()
      points.current.set(key, value)
    }
    return value
  }
  const fit = (acts: Activity[], base: number, animate: boolean, maxZoom = 21) => {
    const map = mapRef.current
    if (!map) return false
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    const add = (p: number[]) => {
      const converted = point(p[0], p[1])
      minX = Math.min(minX, converted.lng); maxX = Math.max(maxX, converted.lng)
      minY = Math.min(minY, converted.lat); maxY = Math.max(maxY, converted.lat)
    }
    for (const a of acts) {
      if (a.kind === 'drive') a.coords?.forEach(add)
      else if (a.pt) add(a.pt)
    }
    if (!Number.isFinite(minX)) return false
    const sdk = sdkRef.current!
    const available = container.current?.clientWidth ?? 800
    const left = propsRef.current.panelOpen ? Math.min(410, available * 0.6) : base
    const viewport = map.getViewport([new sdk.Point(minX, minY), new sdk.Point(maxX, maxY)], {
      margins: [base, base, base, left],
    })
    map.setViewport({ ...viewport, zoom: Math.min(viewport.zoom, maxZoom) }, { enableAnimation: animate })
    return true
  }
  const autoFit = () => {
    const p = propsRef.current
    if (didFit.current && p.hasSelection) return
    pendingFit.current = !fit(p.hasSelection ? p.visible : p.allActivities, 60, didFit.current)
    if (!pendingFit.current) didFit.current = true
  }
  const render = () => {
    const map = mapRef.current, sdk = sdkRef.current
    if (!map || !sdk) return
    const p = propsRef.current
    map.clearOverlays()
    const open = (id: string) => propsRef.current.onOpenDetail(id)
    let routeCount = 0, markerCount = 0
    const addMarker = (coordinate: number[], color: string, title: string, id?: string, active = false) => {
      const diameter = id ? 30 : 18
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${diameter}" height="${diameter}" viewBox="0 0 32 32"><circle cx="16" cy="16" r="14" fill="${color}" stroke="${active ? '#e0223a' : '#fff'}" stroke-width="${active ? 5 : 3}"/>${id ? '<path d="M18 5 9 18h6l-1 9 10-15h-7Z" fill="white"/>' : ''}</svg>`
      const icon = new sdk.Icon(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
        new sdk.Size(diameter, diameter), { anchor: new sdk.Size(diameter / 2, diameter / 2) })
      const marker = new sdk.Marker(point(coordinate[0], coordinate[1]), { icon, title })
      if (id) marker.addEventListener('click', () => open(id))
      map.addOverlay(marker)
      markerCount++
    }
    for (const a of p.visible) {
      if (a.kind === 'drive' && a.coords && a.coords.length > 1) {
        // Merge neighbouring segments in 10 km/h buckets to limit SDK overlays.
        let bucket = -1, path: BaiduPoint[] = []
        const flush = () => {
          if (path.length < 2) return
          const casing = new sdk.Polyline(path, { strokeColor: '#fff', strokeWeight: 7, strokeOpacity: 0.9 })
          const line = new sdk.Polyline(path, { strokeColor: speedColor(bucket * 10 + 5), strokeWeight: 4, strokeOpacity: 1 })
          casing.addEventListener('click', () => open(a.id))
          line.addEventListener('click', () => open(a.id))
          map.addOverlay(casing); map.addOverlay(line)
          routeCount++
        }
        for (let i = 0; i < a.coords.length - 1; i++) {
          const from = a.coords[i], to = a.coords[i + 1]
          const next = Math.floor(Math.max(from[2] ?? 0, to[2] ?? 0) / 10)
          if (next !== bucket) {
            flush()
            bucket = next
            path = [point(from[0], from[1])]
          }
          path.push(point(to[0], to[1]))
        }
        flush()
      } else if (a.kind === 'charge' && a.pt) {
        addMarker(a.pt, a.category === 'home' || a.category === 'destination' ? '#7d9bf0' : '#2fbf82', a.title, a.id, a.id === p.detailId)
      }
    }
    if (!p.hasSelection) {
      const drives = p.visible.filter((a) => a.kind === 'drive' && a.coords && a.coords.length > 1)
      const oldest = drives[drives.length - 1], newest = drives[0]
      if (oldest?.coords) addMarker(oldest.coords[0], '#e0223a', loc('departure'))
      if (newest?.coords) addMarker(newest.coords[newest.coords.length - 1], '#111318', loc('arrival'))
    }
    ;(window as unknown as Record<string, unknown>).__dash = {
      provider: 'baidu', routeFeatures: routeCount, markers: markerCount,
      visible: p.visible.length, hasSelection: p.hasSelection, detailId: p.detailId,
      ids: p.visible.map((a) => a.id),
    }
  }

  useEffect(() => {
    let cancelled = false
    let observer: ResizeObserver | undefined
    let readyTimeout: ReturnType<typeof setTimeout> | undefined
    setLoading(true)
    setError('')
    didFit.current = false
    pendingFit.current = true
    loadBaiduSdk(props.baiduKey).then((sdk) => {
      if (cancelled || !container.current) return
      sdkRef.current = sdk
      const map = new sdk.Map(container.current)
      mapRef.current = map
      // A downloaded SDK does not mean the key is enabled or tiles can load.
      map.addEventListener('tilesloaded', () => {
        if (cancelled) return
        clearTimeout(readyTimeout)
        setLoading(false)
        setError('')
      })
      readyTimeout = setTimeout(() => {
        if (!cancelled) { setError(loc('baiduLoadError')); setLoading(false) }
      }, 20000)
      map.centerAndZoom(new sdk.Point(116.404, 39.915), 5)
      map.enableScrollWheelZoom(true)
      observer = new ResizeObserver(() => guard(() => map.checkResize?.()))
      observer.observe(container.current)
      render()
      autoFit()
    }).catch(() => {
      if (!cancelled) { setError(loc('baiduLoadError')); setLoading(false) }
    })
    return () => {
      cancelled = true
      observer?.disconnect()
      clearTimeout(readyTimeout)
      // An SDK rejected by Baidu authentication can throw during destruction.
      // Keep switching back to the other provider usable in that case.
      try { mapRef.current?.destroy() } catch { /* failed SDK cleanup */ }
      mapRef.current = null
      sdkRef.current = null
      points.current.clear()
    }
    // Dataset and callbacks are read through refs to keep one SDK map instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.baiduKey, attempt])

  useEffect(() => {
    guard(() => {
      render()
      if (pendingFit.current) autoFit()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.visible, props.hasSelection, props.detailId])
  useEffect(() => {
    guard(autoFit)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.fitVersion])
  useImperativeHandle(ref, () => ({
    focusVisible: () => guard(() => { fit(propsRef.current.visible, 90, true, 9) }),
    fitVisible: () => guard(() => { fit(propsRef.current.visible, 60, true) }),
    zoomIn: () => guard(() => { const map = mapRef.current; if (map) map.setZoom(map.getZoom() + 1) }),
    zoomOut: () => guard(() => { const map = mapRef.current; if (map) map.setZoom(map.getZoom() - 1) }),
  }))

  return <>
    <div ref={container} style={{ position: 'absolute', inset: 0 }} />
    {(loading || error) && <div role={error ? 'alert' : 'status'} style={{ position: 'absolute', top: '40%', left: '15%', right: '15%', zIndex: 4, padding: 20, background: 'var(--panel)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 12, textAlign: 'center' }}>
      {error || loc('loadingBaidu')}
      {error && <button onClick={() => setAttempt((v) => v + 1)} style={{ marginLeft: 12, padding: '6px 12px', cursor: 'pointer' }}>{loc('retryMap')}</button>}
    </div>}
  </>
})

export default BaiduCanvas
