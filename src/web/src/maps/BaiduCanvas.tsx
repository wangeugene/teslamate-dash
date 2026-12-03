import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Activity } from '../api'
import { loc } from '../localization'
import { loadBaiduSdk, type BaiduMap, type BaiduPoint, type BaiduSdk } from './baiduSdk'
import { BaiduOverlays } from './baiduOverlays'
import { wgs84ToBd09 } from './coordinates'
import type { CanvasProps, MapHandle } from './types'

const BaiduCanvas = forwardRef<MapHandle, CanvasProps>(function BaiduCanvas(props, ref) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<BaiduMap | null>(null)
  const sdkRef = useRef<BaiduSdk | null>(null)
  const overlaysRef = useRef<BaiduOverlays | null>(null)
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
    const p = propsRef.current
    overlaysRef.current?.sync(p.visible, p.hasSelection, p.detailId)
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
      overlaysRef.current = new BaiduOverlays(map, sdk, point, (id) => propsRef.current.onOpenDetail(id), (overlays) => {
        const p = propsRef.current
        ;(window as unknown as Record<string, unknown>).__dash = { provider: 'baidu', overlays, visible: p.visible.length, ids: p.visible.map((a) => a.id) }
      }, () => { setError(loc('baiduLoadError')); setLoading(false) })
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
      overlaysRef.current?.dispose()
      overlaysRef.current = null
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
