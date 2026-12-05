// Small typed boundary around Baidu JSAPI; loaded on demand for maps or labels.
export type BaiduPoint = { lng: number; lat: number }
export type GeocoderResult = {
  addressComponents?: { street?: string }
  surroundingPois?: Array<{ title?: string; point?: BaiduPoint; tags?: string[] }>
}
export type Overlay = { addEventListener: (type: string, handler: () => void) => void }
export type BaiduMap = {
  addEventListener: (type: string, handler: () => void) => void
  centerAndZoom: (point: BaiduPoint, zoom: number) => void
  enableScrollWheelZoom: (enabled: boolean) => void
  addOverlay: (overlay: Overlay) => void
  removeOverlay: (overlay: Overlay) => void
  clearOverlays: () => void
  getViewport: (points: BaiduPoint[], options: { margins: number[] }) => { center: BaiduPoint; zoom: number }
  setViewport: (viewport: { center: BaiduPoint; zoom: number }, options: { enableAnimation: boolean }) => void
  getZoom: () => number
  setZoom: (zoom: number) => void
  checkResize?: () => void
  destroy: () => void
}
export type BaiduSdk = {
  Geocoder: new () => {
    getLocation: (point: BaiduPoint, callback: (result?: GeocoderResult | null) => void,
      options: { poiRadius: number; numPois: number }) => void
  }
  Map: new (container: HTMLElement) => BaiduMap
  Point: new (lng: number, lat: number) => BaiduPoint
  Size: new (width: number, height: number) => object
  Icon: new (url: string, size: object, options?: { anchor: object }) => object
  Marker: new (point: BaiduPoint, options?: { icon: object; title: string }) => Overlay
  Polyline: new (points: BaiduPoint[], options: { strokeColor: string; strokeWeight: number; strokeOpacity: number }) => Overlay
}

declare global {
  interface Window {
    BMap?: BaiduSdk
    BMapGL?: BaiduSdk
    __teslamateBaiduReady?: () => void
  }
}

let pending: Promise<BaiduSdk> | null = null

export function loadBaiduSdk(key: string): Promise<BaiduSdk> {
  if (!/^[a-zA-Z0-9]+$/.test(key)) return Promise.reject(new Error('Baidu Maps is not configured.'))
  if (window.BMap?.Map) return Promise.resolve(window.BMap)
  if (window.BMapGL?.Map) return Promise.resolve(window.BMapGL)
  if (pending) return pending
  pending = new Promise<BaiduSdk>((resolve, reject) => {
    const script = document.createElement('script')
    let timeout: ReturnType<typeof setTimeout>
    const fail = () => {
      clearTimeout(timeout)
      delete window.__teslamateBaiduReady
      script.remove()
      pending = null
      reject(new Error('Baidu Maps could not load. Check the browser key, allowed domains, and connection.'))
    }
    window.__teslamateBaiduReady = () => {
      const sdk = window.BMap?.Map ? window.BMap : window.BMapGL
      if (!sdk?.Map) { fail(); return }
      clearTimeout(timeout)
      delete window.__teslamateBaiduReady
      resolve(sdk)
    }
    script.async = true
    script.src = `https://api.map.baidu.com/api?v=4.0&ak=${encodeURIComponent(key)}&callback=__teslamateBaiduReady`
    script.onerror = fail
    timeout = setTimeout(fail, 20000)
    document.head.appendChild(script)
  })
  return pending
}
