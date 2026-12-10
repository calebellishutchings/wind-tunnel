export const SENSOR_TREND_WINDOW_MS = 20000

/** Wall-clock retention avoids stretching a short history across a long inactive-tab gap. */
export function recentTrendPoints<T extends { at: number }>(points: T[], now = Date.now()): T[] {
  const first = now - SENSOR_TREND_WINDOW_MS
  return points.filter((point) => point.at >= first && point.at <= now)
}

/** Keep the last point before the boundary so its crossing segment is not lost. */
export function retainTrendPoints<T extends { at: number }>(
  points: T[],
  now = Date.now(),
  windowMs = SENSOR_TREND_WINDOW_MS,
): T[] {
  const cutoff = now - windowMs
  let start = 0
  while (start + 1 < points.length && points[start + 1]!.at <= cutoff) start++
  return points.slice(start)
}

/** Render-only boundary intersection. Acquired values and CSV data are unchanged. */
export function visibleTrendPoints<T extends { at: number; value: number | null }>(
  points: T[],
  now = Date.now(),
  windowMs = SENSOR_TREND_WINDOW_MS,
  maxGapMs = 2000,
): T[] {
  const cutoff = now - windowMs
  const retained = retainTrendPoints(points, now, windowMs).filter((p) => p.at <= now)
  const before = retained[0],
    after = retained[1]
  if (!before || before.at >= cutoff) return retained
  const visible = retained.slice(1)
  if (
    after &&
    after.at > cutoff &&
    after.at - before.at <= maxGapMs &&
    before.value !== null &&
    after.value !== null &&
    Number.isFinite(before.value) &&
    Number.isFinite(after.value)
  ) {
    const fraction = (cutoff - before.at) / (after.at - before.at)
    visible.unshift({
      ...before,
      at: cutoff,
      value: before.value + fraction * (after.value - before.value),
    })
  }
  return visible
}
