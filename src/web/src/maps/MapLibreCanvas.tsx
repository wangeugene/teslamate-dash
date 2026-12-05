import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react'
import maplibregl from 'maplibre-gl'
import type { Activity } from '../api'
import type { CanvasProps, MapHandle } from './types'

type Bounds = [[number, number], [number, number]]

function boundsOf(acts: Activity[]): Bounds | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const add = (x: number, y: number) => {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x)
    minY = Math.min(minY, y); maxY = Math.max(maxY, y)
  }
  for (const a of acts) {
    if (a.kind === 'drive') a.coords?.forEach((c) => add(c[0], c[1]))
    else if (a.pt) add(a.pt[0], a.pt[1])
  }
  if (!isFinite(minX)) return null
  return [[minX, minY], [maxX, maxY]]
}

// Route segments carry their activity id so a map click can open the panel.
function routeFeatures(acts: Activity[]): GeoJSON.Feature[] {
  const out: GeoJSON.Feature[] = []
  for (const a of acts) {
    if (a.kind !== 'drive' || !a.coords || a.coords.length < 2) continue
    for (let i = 0; i < a.coords.length - 1; i++) {
      const p = a.coords[i]
      const q = a.coords[i + 1]
      out.push({
        type: 'Feature',
        properties: { speed: Math.max(p[2] ?? 0, q[2] ?? 0), aid: a.id },
        geometry: { type: 'LineString', coordinates: [[p[0], p[1]], [q[0], q[1]]] },
      })
    }
  }
  return out
}

function chargeMarkerEl(a: Activity, active: boolean): HTMLDivElement {
  const homeDest = a.category === 'home' || a.category === 'destination'
  const color = homeDest ? '#7d9bf0' : '#2fbf82'
  const halo = active ? 'rgba(224,34,58,0.5)' : homeDest ? 'rgba(125,155,240,0.18)' : 'rgba(47,191,130,0.18)'
  const size = active ? 30 : 26
  const el = document.createElement('div')
  el.className = 'cluster'
  el.title = a.title
  el.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:${color};display:flex;align-items:center;justify-content:center;border:${active ? 3 : 2.5}px solid #fff;box-shadow:0 3px 10px rgba(20,80,120,0.4),0 0 0 ${active ? 6 : 5}px ${halo};cursor:pointer`
  el.innerHTML = '<svg width="12" height="14" viewBox="0 0 12 14"><polygon points="7,0 0,8 5,8 4,14 12,5 6,5" fill="#fff"/></svg>'
  return el
}

function endpointEl(color: string): HTMLDivElement {
  const el = document.createElement('div')
  el.style.cssText = `width:15px;height:15px;border-radius:50%;background:${color};border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.35)`
  return el
}

const MapLibreCanvas = forwardRef<MapHandle, CanvasProps>(function MapLibreCanvas(
  { styleUrl, allActivities, fitVersion, visible, hasSelection, detailId, panelOpen, onOpenDetail },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const loadedRef = useRef(false)
  const markersRef = useRef<maplibregl.Marker[]>([])
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  const allRef = useRef(allActivities)
  allRef.current = allActivities
  const hasSelectionRef = useRef(hasSelection)
  hasSelectionRef.current = hasSelection
  const detailIdRef = useRef(detailId)
  detailIdRef.current = detailId
  const panelOpenRef = useRef(panelOpen)
  panelOpenRef.current = panelOpen
  const onOpenDetailRef = useRef(onOpenDetail)
  onOpenDetailRef.current = onOpenDetail

  // Panels overlay the left ~380px of the map; pad fits so routes stay visible.
  const fitPadding = (base: number) => ({
    top: base, bottom: base, right: base,
    left: panelOpenRef.current ? 410 : base,
  })

  // Single fit path for every trigger, so map-load vs data-arrival ordering
  // doesn't matter: whichever side is ready last completes the pending fit.
  // The first fit is instant and frames whatever the map is showing — a
  // shared/featured selection included; later fits animate to the full
  // dataset and never override a selection the user is presenting.
  const didFitRef = useRef(false)
  const pendingFitRef = useRef(false)
  const fitNow = () => {
    const map = mapRef.current
    if (!map || !loadedRef.current) {
      pendingFitRef.current = true
      return
    }
    if (didFitRef.current && hasSelectionRef.current) return
    const b = boundsOf(hasSelectionRef.current ? visibleRef.current : allRef.current)
    if (!b) {
      pendingFitRef.current = true
      return
    }
    pendingFitRef.current = false
    const first = !didFitRef.current
    didFitRef.current = true
    map.fitBounds(b, { padding: fitPadding(60), duration: first ? 0 : 700 })
  }

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: styleUrl,
      center: [10, 50],
      zoom: 3.5,
      attributionControl: false,
      dragRotate: false,
    })
    mapRef.current = map
    map.touchZoomRotate.disableRotation()
    const ro = new ResizeObserver(() => map.resize())
    ro.observe(containerRef.current)
    map.on('load', () => {
      map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
      map.addLayer({
        id: 'route-casing',
        type: 'line',
        source: 'route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.9 },
      })
      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-width': 3.6,
          'line-color': ['interpolate', ['linear'], ['get', 'speed'], 30, '#a9c0dd', 85, '#4f6bc0', 150, '#1b2b74'],
        },
      })
      map.on('click', 'route-line', (e) => {
        const aid = e.features?.[0]?.properties?.aid as string | undefined
        if (aid) onOpenDetailRef.current(aid)
      })
      map.on('mouseenter', 'route-line', () => { map.getCanvas().style.cursor = 'pointer' })
      map.on('mouseleave', 'route-line', () => { map.getCanvas().style.cursor = '' })
      // Test/debug hook (see __dash below).
      ;(window as unknown as Record<string, unknown>).__dashMap = map
      loadedRef.current = true
      render(visibleRef.current, hasSelectionRef.current, detailIdRef.current)
      fitNow()
    })
    return () => {
      ro.disconnect()
      map.remove()
      mapRef.current = null
      loadedRef.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function render(acts: Activity[], sel: boolean, activeId: string | null) {
    const map = mapRef.current
    if (!map || !loadedRef.current) return
    const src = map.getSource('route') as maplibregl.GeoJSONSource | undefined
    src?.setData({ type: 'FeatureCollection', features: routeFeatures(acts) })

    markersRef.current.forEach((m) => m.remove())
    markersRef.current = []
    for (const a of acts) {
      if (a.kind === 'charge' && a.pt) {
        const el = chargeMarkerEl(a, a.id === activeId)
        el.addEventListener('click', (ev) => {
          ev.stopPropagation()
          onOpenDetailRef.current(a.id)
        })
        markersRef.current.push(
          new maplibregl.Marker({ element: el }).setLngLat([a.pt[0], a.pt[1]]).addTo(map),
        )
      }
    }
    if (!sel) {
      // Feed is newest first: journey start is the oldest drive, latest
      // position is the newest drive's end.
      const drives = acts.filter((a) => a.kind === 'drive' && a.coords && a.coords.length >= 2)
      const oldest = drives[drives.length - 1]
      const newest = drives[0]
      if (oldest?.coords) {
        const c = oldest.coords[0]
        markersRef.current.push(new maplibregl.Marker({ element: endpointEl('#e0223a') }).setLngLat([c[0], c[1]]).addTo(mapRef.current!))
      }
      if (newest?.coords) {
        const c = newest.coords[newest.coords.length - 1]
        markersRef.current.push(new maplibregl.Marker({ element: endpointEl('#111318') }).setLngLat([c[0], c[1]]).addTo(mapRef.current!))
      }
    }
    // Test/debug hook: lets headless checks read what the map shows without
    // racing the WebGL worker.
    ;(window as unknown as Record<string, unknown>).__dash = {
      routeFeatures: routeFeatures(acts).length,
      markers: markersRef.current.length,
      visible: acts.length,
      hasSelection: sel,
      detailId: activeId,
      ids: acts.map((a) => a.id),
    }
  }

  useEffect(() => {
    render(visible, hasSelection, detailId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, hasSelection, detailId])

  // Re-fit when App asks for it (new range's first page, or history finished
  // streaming) — not on every appended page.
  useEffect(() => {
    fitNow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitVersion])

  useImperativeHandle(ref, () => ({
    zoomIn() { mapRef.current?.zoomIn({ duration: 300 }) },
    zoomOut() { mapRef.current?.zoomOut({ duration: 300 }) },
    fitVisible() {
      const b = boundsOf(visibleRef.current)
      if (b && mapRef.current) mapRef.current.fitBounds(b, { padding: fitPadding(60), duration: 700 })
    },
    focusVisible() {
      const b = boundsOf(visibleRef.current)
      if (b && mapRef.current) mapRef.current.fitBounds(b, { padding: fitPadding(90), duration: 700, maxZoom: 9 })
    },
  }))

  return <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
})

export default MapLibreCanvas
