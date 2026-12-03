import { parseWindProfile } from '../domain/wind-speed'
import type { WindProfile, WindProfileStore } from '../shared/wind-speed'
import { windPassComplete } from '../shared/wind-speed'

function verifiedAt(profile: WindProfile): string {
  const completed = profile.passes.filter(windPassComplete).at(-1)?.points.at(-1)?.at
  return completed
    ? [completed, ...(profile.extra ?? []).map((point) => point.at)].sort().at(-1)!
    : ''
}

/** Published measurements survive cleared site data and new browser profiles. */
export class PersistentWindProfileStore implements WindProfileStore {
  private published: WindProfile | null
  constructor(
    private readonly key: string,
    published: unknown,
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage,
  ) {
    this.published = published === null ? null : parseWindProfile(published)
  }
  async load(): Promise<WindProfile | null> {
    let text: string | null
    try {
      text = this.storage.getItem(this.key)
    } catch (error) {
      if (this.published) return structuredClone(this.published)
      throw error
    }
    let local: WindProfile | null = null
    if (text) {
      try {
        local = parseWindProfile(JSON.parse(text))
      } catch (error) {
        if (!this.published) throw error
      }
    }
    if (
      this.published &&
      (!local || !verifiedAt(local) || verifiedAt(local) <= verifiedAt(this.published))
    )
      return structuredClone(this.published)
    return local
  }
  async save(profile: WindProfile): Promise<void> {
    this.storage.setItem(this.key, JSON.stringify(parseWindProfile(profile)))
  }
}
