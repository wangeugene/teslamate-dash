import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { Activity } from '../api'
import { currentLanguage } from '../localization'
import { baiduReverseGeocoder, chinaPoint } from '../maps/reverseGeocoding'

export const GeocodingKey = createContext('')

/** Labels update only this leaf; route objects stay unchanged while lookups finish. */
export default function ActivityTitle({ activity, endpoint, multiline = false }: { activity: Activity; endpoint?: 'start' | 'end'; multiline?: boolean }) {
  const key = useContext(GeocodingKey)
  const ref = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [labels, setLabels] = useState<{ identity: string; start: string | null; end: string | null }>()
  const start = chinaPoint(activity.startPt ?? activity.coords?.[0])
  const end = chinaPoint(activity.endPt ?? activity.coords?.[activity.coords.length - 1])
  const identity = `${activity.id}:${start}:${end}:${key}`
  const enabled = currentLanguage === 'zh' && !!key && activity.kind === 'drive'

  useEffect(() => {
    if (!enabled || !ref.current) return
    const observer = new IntersectionObserver(entries => setVisible(entries.some(e => e.isIntersecting)))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [enabled])

  useEffect(() => {
    if (!enabled || !visible) return
    const controller = new AbortController()
    const geocoder = baiduReverseGeocoder(key)
    const resolve = (point: typeof start) => point ? geocoder.resolve(point, controller.signal) : Promise.resolve(null)
    // Render each end as it arrives instead of waiting for both requests.
    const update = (side: 'start' | 'end', label: string | null) => {
      if (!controller.signal.aborted) setLabels(previous => ({
        ...(previous?.identity === identity ? previous : { identity, start: null, end: null }), [side]: label,
      }))
    }
    void resolve(start).then(label => update('start', label))
    void resolve(end).then(label => update('end', label))
    return () => controller.abort()
    // Scalar identity keeps pending lookups stable across parent renders.
  }, [identity, enabled, visible, key])

  const fallback = currentLanguage === 'zh' ? activity.title.replace(/\bUnknown\b/g, '未知地点') : activity.title
  const [from, to] = fallback.split(' → ')
  const resolved = labels?.identity === identity ? labels : undefined
  const title = activity.kind === 'drive'
    ? endpoint === 'start' ? resolved?.start || from
      : endpoint === 'end' ? resolved?.end || to || from
        : `${resolved?.start || from} → ${resolved?.end || to || from}`
    : fallback
  const lineStyle = { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const
  return <span ref={ref} title={title} style={multiline ? { display: 'block', minWidth: 0 } : undefined}>
    {multiline && activity.kind === 'drive' && currentLanguage === 'zh'
      ? <><span style={lineStyle}>{resolved?.start || from}</span><span style={lineStyle}>→ {resolved?.end || to || from}</span></>
      : title}
  </span>
}
