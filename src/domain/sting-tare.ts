type Sample = { at: number; deviceMs: number; raw: number | null; version: number }
export const STING_TARE_WINDOW_MS = 3000

/** Actual bridge frames only; never repeated UI snapshots or a single last value. */
export class StingTare {
  generation = 0
  private history = new Map<string, Sample[]>()
  clear() {
    this.generation++
    this.history.clear()
  }
  record(id: string, sample: Sample) {
    let rows = this.history.get(id) ?? []
    const previous = rows.at(-1)
    if (
      previous &&
      (sample.at < previous.at ||
        sample.deviceMs < previous.deviceMs ||
        sample.version !== previous.version)
    )
      rows = []
    else if (previous?.deviceMs === sample.deviceMs) return
    rows.push(sample)
    const cutoff = sample.at - STING_TARE_WINDOW_MS
    while (rows.length > 1 && rows[1]!.at <= cutoff) rows.shift()
    this.history.set(id, rows.slice(-4096))
  }
  average(ids: string[], now: number, maxGap: number): Record<string, number> {
    return Object.fromEntries(
      ids.map((id) => {
        const rows = this.history.get(id) ?? [],
          cutoff = now - STING_TARE_WINDOW_MS
        if (!rows.length || rows[0]!.at > cutoff)
          throw Error('Collect 3 seconds of continuous sting readings before tare.')
        const window = rows.filter((s) => s.at >= cutoff && s.at <= now),
          last = window.at(-1)
        if (
          window.length < 3 ||
          !last ||
          now - last.at > maxGap ||
          window[0]!.at - cutoff > maxGap ||
          last.deviceMs - rows[0]!.deviceMs < STING_TARE_WINDOW_MS - maxGap ||
          rows.some(
            (s, i) =>
              i > 0 && s.at >= cutoff && s.at <= now && s.deviceMs - rows[i - 1]!.deviceMs > maxGap,
          )
        )
          throw Error(
            'Sting readings are stale or interrupted. Collect 3 continuous seconds before tare.',
          )
        if (window.some((s) => s.raw === null || !Number.isFinite(s.raw)))
          throw Error(
            `${id}: invalid sting reading in the previous 3 seconds. Tare was not applied.`,
          )
        const average = window.reduce((total, s) => total + s.raw!, 0) / window.length
        if (!Number.isFinite(average))
          throw Error('Sting average is not finite. Tare was not applied.')
        return [id, average]
      }),
    )
  }
}
