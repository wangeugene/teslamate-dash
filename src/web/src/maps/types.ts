import type { Activity } from '../api'

export type MapProvider = 'openfreemap' | 'baidu'
export type MapHandle = {
  focusVisible: () => void
  fitVisible: () => void
  zoomIn: () => void
  zoomOut: () => void
}
export type CanvasProps = {
  styleUrl: string
  baiduKey: string
  allActivities: Activity[]
  fitVersion: number
  visible: Activity[]
  hasSelection: boolean
  detailId: string | null
  panelOpen: boolean
  onOpenDetail: (id: string) => void
}
