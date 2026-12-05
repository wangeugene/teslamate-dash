import { lazy, Suspense, forwardRef, useImperativeHandle, useRef, type ReactNode } from 'react'
import { kmToUnit } from '../format'
import { loc } from '../localization'
import type { CanvasProps, MapHandle, MapProvider } from '../maps/types'
const MapLibreCanvas = lazy(() => import('../maps/MapLibreCanvas'))
const BaiduCanvas = lazy(() => import('../maps/BaiduCanvas'))

export type { MapHandle } from '../maps/types'
type Props = CanvasProps & {
  sidebarCollapsed: boolean
  onToggleSidebar: () => void
  provider: MapProvider
  loading: boolean
  showBadge: boolean
  selSummary: string
  units: 'km' | 'mi'
  children?: ReactNode
}

const MapView = forwardRef<MapHandle, Props>(function MapView(props, ref) {
  const { sidebarCollapsed, onToggleSidebar, provider, loading, showBadge, selSummary, units, children, ...canvasProps } = props
  const engineRef = useRef<MapHandle>(null)
  const Canvas = provider === 'baidu' ? BaiduCanvas : MapLibreCanvas
  useImperativeHandle(ref, () => ({
    focusVisible: () => engineRef.current?.focusVisible(),
    fitVisible: () => engineRef.current?.fitVisible(),
    zoomIn: () => engineRef.current?.zoomIn(),
    zoomOut: () => engineRef.current?.zoomOut(),
  }))

  const glass: React.CSSProperties = {
    background: 'var(--glass)',
    border: '1px solid var(--glass-border)',
    backdropFilter: 'blur(8px)',
    boxShadow: '0 6px 22px rgba(0,0,0,0.28)',
  }

  return (
    <div style={{ flex: 1, position: 'relative', minWidth: 0, background: '#dfe3ea' }}>
      <Suspense fallback={<div role="status" style={{ padding: 20 }}>{loc('loading')}</div>}>
        <Canvas key={provider} ref={engineRef} {...canvasProps} />
      </Suspense>

      <button
        type="button"
        aria-label={loc(sidebarCollapsed ? 'showSidebar' : 'hideSidebar')}
        title={loc(sidebarCollapsed ? 'showSidebar' : 'hideSidebar')}
        aria-expanded={!sidebarCollapsed}
        aria-controls="activity-sidebar"
        onClick={onToggleSidebar}
        style={{ ...glass, position: 'absolute', top: 16, left: canvasProps.panelOpen ? 406 : 12, zIndex: 5, width: 36, height: 36, borderRadius: 9, cursor: 'pointer', color: 'var(--text)', display: 'grid', placeItems: 'center' }}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none">
          <rect x="2" y="3" width="16" height="14" rx="2" stroke="currentColor" strokeWidth="1.5" />
          <path d="M7 3v14" stroke="currentColor" strokeWidth="1.5" />
          <path d={sidebarCollapsed ? 'm10 7 3 3-3 3' : 'm14 7-3 3 3 3'} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {loading && (
        <div style={{ ...glass, position: 'absolute', top: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 3, display: 'flex', alignItems: 'center', gap: 9, borderRadius: 11, padding: '8px 14px' }}>
          <svg className="spin" width="14" height="14" viewBox="0 0 16 16">
            <circle cx="8" cy="8" r="6" stroke="var(--muted)" strokeWidth="2.2" fill="none" opacity="0.35" />
            <path d="M8 2 a6 6 0 0 1 6 6" stroke="#e0223a" strokeWidth="2.2" fill="none" strokeLinecap="round" />
          </svg>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>{loc('loadingHistory')}</span>
        </div>
      )}

      {showBadge && (
        <div style={{ position: 'absolute', top: 16, left: 60, zIndex: 2, display: 'flex', alignItems: 'center', gap: 9, background: 'rgba(224,34,58,0.94)', borderRadius: 11, padding: '8px 14px', boxShadow: '0 6px 22px rgba(0,0,0,0.28)' }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#fff', boxShadow: '0 0 0 3px rgba(255,255,255,0.35)' }} />
          <span style={{ fontSize: 12.5, fontWeight: 600, color: '#fff' }}>{loc('presentationView')} · {selSummary}</span>
        </div>
      )}

      {children}

      <div style={{ position: 'absolute', top: 16, right: 16, display: 'flex', flexDirection: 'column', gap: 8, zIndex: 2 }}>
        <div style={{ ...glass, display: 'flex', flexDirection: 'column', borderRadius: 12, overflow: 'hidden' }}>
          <button
            onClick={() => engineRef.current?.zoomIn()}
            style={{ width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 'none', borderBottom: '1px solid var(--glass-divider)', cursor: 'pointer', color: 'var(--text)' }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
          </button>
          <button
            onClick={() => engineRef.current?.zoomOut()}
            style={{ width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text)' }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16"><path d="M3 8h10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg>
          </button>
        </div>
        <button
          onClick={() => engineRef.current?.fitVisible()}
          title={loc('fitRoute')}
          style={{ ...glass, width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 12, cursor: 'pointer', color: 'var(--text)' }}
        >
          <svg width="16" height="16" viewBox="0 0 16 16">
            <path d="M2 5V2h3M14 5V2h-3M2 11v3h3M14 11v3h-3" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      <div style={{ ...glass, position: 'absolute', bottom: provider === 'baidu' ? 42 : 16, right: 16, zIndex: 2, borderRadius: 14, padding: '14px 16px', minWidth: 186 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span style={{ width: 16, height: 3, borderRadius: 2, background: '#4f6bc0' }} />
            <span style={{ fontSize: 11.5, color: 'var(--legend)' }}>{loc('drives')}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span style={{ width: 9, height: 9, borderRadius: '50%', background: '#3ecf8e', boxShadow: '0 0 0 3px rgba(62,207,142,0.22)' }} />
            <span style={{ fontSize: 11.5, color: 'var(--legend)' }}>{loc('charging')}</span>
          </div>
        </div>
        <div style={{ fontSize: 9.5, fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 6 }}>{loc('topSpeed')}</div>
        <div style={{ height: 7, borderRadius: 4, background: 'linear-gradient(90deg,#a9c0dd,#4f6bc0,#1b2b74)' }} />
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 5, fontFamily: "'JetBrains Mono',monospace", fontSize: 9.5, color: 'var(--muted)' }}>
          <span>{Math.round(kmToUnit(30, units))}</span>
          <span>{Math.round(kmToUnit(150, units))} {units === 'mi' ? 'mph' : 'km/h'}</span>
        </div>
      </div>

      {provider === 'openfreemap' && <div style={{ position: 'absolute', bottom: 12, left: 12, zIndex: 2, fontSize: 10, color: '#5a6070', fontFamily: "'JetBrains Mono',monospace", background: 'rgba(255,255,255,0.7)', padding: '3px 8px', borderRadius: 6 }}>
        MapLibre · OpenFreeMap © OpenStreetMap
      </div>}
    </div>
  )
})

export default MapView
