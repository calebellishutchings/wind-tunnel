import type { Calibration } from '../shared/model'
import type { CalibrationStore } from '../shared/storage'
import { calibrationSchema } from '../shared/calibration'

/** Validated calibration scoped to this website and browser profile. */
export class SettingsStore implements CalibrationStore {
  loadWarning = ''
  constructor(
    private readonly key = 'ens-wind-tunnel:hardware-calibrations',
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
  ) {}
  async load(): Promise<Record<string, Calibration>> {
    this.loadWarning = ''
    let failure: unknown
    for (const key of [this.key, `${this.key}:last-good`]) {
      try {
        const text = this.storage.getItem(key)
        if (!text) continue
        const saved = calibrationSchema.parse(JSON.parse(text))
        try {
          this.storage.setItem(key === this.key ? `${this.key}:last-good` : this.key, text)
        } catch {
          /* The validated in-memory calibration remains available. */
        }
        if (key !== this.key)
          this.loadWarning = 'Restored the exact saved hardware calibration from its local backup.'
        return saved
      } catch (error) {
        failure = error
      }
    }
    if (failure) throw failure
    return {}
  }
  async save(calibrations: Record<string, Calibration>): Promise<void> {
    const text = JSON.stringify(calibrationSchema.parse(calibrations))
    this.storage.setItem(this.key, text)
    try {
      this.storage.setItem(`${this.key}:last-good`, text)
    } catch {
      /* Primary save succeeded. */
    }
  }
}
