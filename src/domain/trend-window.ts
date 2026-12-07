export const SENSOR_TREND_WINDOW_MS = 20000

/** Wall-clock retention avoids stretching a short history across a long inactive-tab gap. */
export function recentTrendPoints<T extends { at: number }>(points: T[], now = Date.now()): T[] {
  const first = now - SENSOR_TREND_WINDOW_MS
  return points.filter((point) => point.at >= first && point.at <= now)
}
