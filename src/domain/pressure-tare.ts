import { channelLabel } from '../shared/model'

type Sample = { at: number; value: number | null; calibrationVersion: number }
export const PRESSURE_TARE_WINDOW_MS = 3000

/** Baselines use actual acquired samples, never repeated UI snapshots or a single latest value. */
export class PressureTare {
  generation = 0
  private history = new Map<string, Sample[]>()
  private offsets = new Map<string, number>()
  private versions = new Map<string, number>()
  record(id: string, sample: Sample) {
    let rows = this.history.get(id) ?? []
    const previous = rows.at(-1)
    if (
      previous &&
      (sample.at < previous.at || sample.calibrationVersion !== previous.calibrationVersion)
    )
      rows = []
    rows.push(sample)
    const cutoff = sample.at - PRESSURE_TARE_WINDOW_MS
    let first = 0
    // Keep one sample at/before the boundary to establish a full three seconds of coverage.
    while (first + 1 < rows.length && rows[first + 1]!.at <= cutoff) first++
    this.history.set(id, rows.slice(first).slice(-4096))
  }
  offset(id: string) {
    return this.offsets.get(id) ?? 0
  }
  version(id: string) {
    return this.versions.get(id) ?? 0
  }
  clearHistory() {
    this.generation++
    this.history.clear()
  }
  resetChannel(id: string) {
    this.history.delete(id)
    this.offsets.delete(id)
    this.versions.set(id, this.version(id) + 1)
  }
  average(ids: string[], now: number, maxGapMs: number): Record<string, number> {
    const offsets: Record<string, number> = {}
    const cutoff = now - PRESSURE_TARE_WINDOW_MS
    for (const id of ids) {
      const rows = this.history.get(id) ?? []
      if (!rows.length || rows[0]!.at > cutoff)
        throw Error(
          `${channelLabel(id)}: need 3 seconds of continuous pressure acquisition before tare.`,
        )
      const values = rows.filter((s) => s.at >= cutoff && s.at <= now)
      if (
        values.length < 2 ||
        now - values.at(-1)!.at > maxGapMs ||
        rows.some((s, i) => i > 0 && s.at >= cutoff && s.at - rows[i - 1]!.at > maxGapMs)
      )
        throw Error(
          `${channelLabel(id)}: pressure data is stale or interrupted. Acquire 3 continuous seconds, then retry tare.`,
        )
      if (values.some((s) => s.value === null || !Number.isFinite(s.value)))
        throw Error(
          `${channelLabel(id)}: invalid pressure in the last 3 seconds. Tare was not applied.`,
        )
      offsets[id] = values.reduce((sum, s) => sum + s.value!, 0) / values.length
      if (!Number.isFinite(offsets[id]))
        throw Error(`${channelLabel(id)}: pressure average is not finite. Tare was not applied.`)
    }
    return offsets
  }
  apply(offsets: Record<string, number>) {
    // Validate every requested input first; a bad tap cannot partially tare the backpack.
    for (const id of Object.keys(offsets)) {
      this.offsets.set(id, offsets[id]!)
      this.versions.set(id, this.version(id) + 1)
    }
  }
  tare(ids: string[], now: number, maxGapMs: number): Record<string, number> {
    const offsets = this.average(ids, now, maxGapMs)
    this.apply(offsets)
    return offsets
  }
}
