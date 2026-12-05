import type { Activity, LatestDay, Summary, Window, api } from './api'

type Source = Pick<typeof api, 'latestDrive' | 'latestDay' | 'summary' | 'activities'>
export function summaryForDrive(drive: Activity | null): Summary {
  return {
    distance_km: drive?.km ?? 0, drives: drive ? 1 : 0,
    energy_kwh: drive?.kWh ?? 0, efficiency_wh_km: drive?.effWhKm ?? 0,
    sessions: 0, deltas: null,
    sparklines: { distance: [], drives: [], energy: [], efficiency: [] },
  }
}

// Latest mode never starts an all-history query, even in the background.
// Other ranges retain full history, with first-page rendering independent of KPIs.
export async function loadDashboard(
  source: Source, carId: number | null, win: Window, mode: 'latest' | 'day' | 'history',
  signal: AbortSignal, onPage: (activities: Activity[], fit: boolean) => void,
  onSummary: (summary: Summary) => void, onDay?: (day: LatestDay | null) => void,
): Promise<void> {
  if (mode === 'latest') {
    const drive = await source.latestDrive(carId, signal)
    if (signal.aborted) return
    onPage(drive ? [drive] : [], true)
    onSummary(summaryForDrive(drive))
    return
  }
  if (mode === 'day') {
    const day = await source.latestDay(carId, signal)
    if (signal.aborted) return
    onDay?.(day)
    if (!day) {
      onPage([], true)
      onSummary(summaryForDrive(null))
      return
    }
    win = { from: day.from, to: day.to }
  }
  await Promise.all([
    source.summary(carId, win, signal).then((summary) => { if (!signal.aborted) onSummary(summary) }),
    (async () => {
      let page = await source.activities(carId, win, undefined, signal)
      if (signal.aborted) return
      let all = page
      onPage(all, true)
      while (page.length === 200 && !signal.aborted) {
        const more = await source.activities(carId, win, page[page.length - 1].date, signal)
        if (signal.aborted) return
        const seen = new Set(all.map((activity) => activity.id))
        const fresh = more.filter((activity) => !seen.has(activity.id))
        if (!fresh.length) break
        all = [...all, ...fresh]
        onPage(all, false)
        page = more
      }
      if (!signal.aborted) onPage(all, true)
    })(),
  ])
}
