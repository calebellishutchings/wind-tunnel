import { channelLabel } from '../shared/model'

type Sample = { at: number; deviceMs: number; value: number | null; calibrationVersion: number }
export const PRESSURE_TARE_WINDOW_MS = 3000
const MAX_SPAN_PA = 15
const MAX_DRIFT_PA = 8
const EDGE_WINDOW_MS = 1000
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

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
    else if (previous?.deviceMs === sample.deviceMs) return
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
      const last = values.at(-1)
      if (
        values.length < 3 ||
        !last ||
        now - last.at > maxGapMs ||
        values[0]!.at - cutoff > maxGapMs ||
        last.deviceMs - rows[0]!.deviceMs < PRESSURE_TARE_WINDOW_MS - maxGapMs ||
        rows.some(
          (s, i) =>
            i > 0 && s.at >= cutoff && s.at <= now && s.deviceMs - rows[i - 1]!.deviceMs > maxGapMs,
        )
      )
        throw Error(
          `${channelLabel(id)}: pressure data is stale or interrupted. Acquire 3 continuous seconds, then retry tare.`,
        )
      if (values.some((s) => s.value === null || !Number.isFinite(s.value)))
        throw Error(
          `${channelLabel(id)}: invalid pressure in the last 3 seconds. Tare was not applied.`,
        )
      const pressures = values.map((sample) => sample.value!)
      const firstSecond = values.filter((sample) => sample.at < cutoff + EDGE_WINDOW_MS)
      const lastSecond = values.filter((sample) => sample.at >= now - EDGE_WINDOW_MS)
      if (!firstSecond.length || !lastSecond.length)
        throw Error(
          `${channelLabel(id)}: use a faster acquisition rate to establish a steady 3-second window.`,
        )
      const drift = Math.abs(
        mean(lastSecond.map((sample) => sample.value!)) -
          mean(firstSecond.map((sample) => sample.value!)),
      )
      if (Math.max(...pressures) - Math.min(...pressures) > MAX_SPAN_PA || drift > MAX_DRIFT_PA)
        throw Error(
          `${channelLabel(id)}: pressure is not steady. Let airflow settle and retry tare.`,
        )
      offsets[id] = mean(pressures)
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
