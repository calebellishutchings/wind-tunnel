import { expect, it } from 'vitest'
import { PersistentWindProfileStore } from '../src/infrastructure/wind-profile-store'
import {
  fitWindCurve,
  parseWindProfile,
  windContext,
  windProfileCompatible,
} from '../src/domain/wind-speed'
import type { WindPoint, WindProfile } from '../src/shared/wind-speed'
import { windPassComplete } from '../src/shared/wind-speed'
import { percentForMph } from '../src/domain/wind-speed'
import published from '../src/config/wind-speed.json'

function profile(at = '2026-12-03T20:00:00.000Z'): WindProfile {
  const point = (percent: number, targetMph: number | null): WindPoint => ({
    percent,
    targetMph,
    meanMph: percent * 1.3,
    samples: 67,
    durationSeconds: 8,
    standardDeviationMph: 0.1,
    driftMph: 0.1,
    at,
  })
  const coarse = Array.from({ length: 6 }, (_, i) => point((i * 59) / 5, null))
  const points = Array.from({ length: 36 }, (_, i) => point((i * 2) / 1.3, i * 2))
  return {
    schemaVersion: 1,
    channelId: 'press1',
    maxPercent: 59,
    averagingSeconds: 8,
    context: windContext({ calibrations: {}, roomTemperatureC: 22 }, 'press1'),
    coarse,
    passes: [{ at, points, maximumErrorMph: 0 }],
    curve: fitWindCurve([...coarse, ...points], true),
  }
}
function storage() {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
  }
}
it('loads published measured knots in a fresh profile and after local site data is cleared', async () => {
  const data = storage(),
    published = profile()
  const store = new PersistentWindProfileStore('wind', published, data)
  expect((await store.load())?.curve?.knots).toEqual(published.curve?.knots)
  data.values.clear()
  expect(
    (await new PersistentWindProfileStore('wind', published, data).load())?.passes[0]?.points,
  ).toHaveLength(36)
})
it('keeps the published calibration over stale, incomplete or corrupt local runs', async () => {
  const data = storage(),
    published = profile(),
    store = new PersistentWindProfileStore('wind', published, data)
  await store.save(profile('2026-11-21T12:00:00.000Z'))
  expect((await store.load())?.passes[0]?.at).toBe(published.passes[0]?.at)
  const incomplete = profile('2026-12-04T12:00:00.000Z')
  incomplete.passes = []
  incomplete.curve = fitWindCurve(incomplete.coarse, false)
  await store.save(incomplete)
  expect((await store.load())?.curve?.knots.length).toBeGreaterThan(30)
  data.values.set('wind', 'corrupt')
  expect((await store.load())?.passes[0]?.at).toBe(published.passes[0]?.at)
})
it('allows a newer explicitly measured complete calibration without automatic recalibration', async () => {
  const data = storage(),
    store = new PersistentWindProfileStore('wind', profile(), data)
  const newer = profile('2026-12-04T12:00:00.000Z')
  await store.save(newer)
  expect((await store.load())?.passes[0]?.at).toBe(newer.passes[0]?.at)
})
it('still loads the website calibration when local storage is unavailable', async () => {
  const store = new PersistentWindProfileStore('wind', profile(), {
    getItem() {
      throw Error('Storage blocked')
    },
    setItem() {},
  })
  expect((await store.load())?.curve?.maxMph).toBe(70)
})
it('retains a fixed map through ordinary temperature changes but detects changed pressure calibration', () => {
  const measured = profile()
  expect(windProfileCompatible(measured, { calibrations: {}, roomTemperatureC: 28 })).toBe(true)
  expect(
    windProfileCompatible(measured, {
      calibrations: {
        press1: { channelId: 'press1', scale: 2, offset: 0, unit: 'Pa', version: 1 },
      },
      roomTemperatureC: 22,
    }),
  ).toBe(false)
})

it('verification preserves the fixed fit and additional measured bends remain part of it', () => {
  const original = profile()
  const fixed = parseWindProfile({
    ...original,
    fitPass: 0,
    passes: [
      ...original.passes,
      {
        ...original.passes[0],
        points: original.passes[0]!.points.map((p) => ({ ...p, meanMph: p.meanMph * 0.9 })),
      },
    ],
  })
  expect(fixed.curve).toEqual(original.curve)
  const extra = { ...original.coarse[1]!, percent: 5, meanMph: 6.8 }
  const corrected = parseWindProfile({ ...fixed, extra: [extra] })
  expect(corrected.curve?.knots.find((point) => point.percent === 5)?.mph).toBeCloseTo(6.8)
  expect(() => parseWindProfile({ ...original, fitPass: 3 })).toThrow(/complete measured pass/)
})

it('ships the real fixed measurements, blocks uncommissioned low targets and accepts supported verification grids', () => {
  const measured = parseWindProfile(published)
  expect(measured.minMph).toBe(4)
  expect(measured.coarse).toHaveLength(6)
  expect(measured.passes.filter(windPassComplete)).toHaveLength(2)
  expect(measured.curve).toEqual(published.curve)
  expect(percentForMph(measured, 0)).toBe(0)
  for (const mph of [1, 2, 3.9])
    expect(() => percentForMph(measured, mph)).toThrow(/Lowest commissioned/)
  expect(percentForMph(measured, 4)).toBeGreaterThan(0)
  expect(percentForMph(measured, 70)).toBeLessThanOrEqual(59)
  const supported = {
    ...measured.passes[1]!,
    points: measured.passes[1]!.points.filter((p) => p.targetMph !== 2),
  }
  const saved = parseWindProfile({ ...measured, passes: [supported], fitPass: 0 })
  expect(windPassComplete(saved.passes[0]!)).toBe(true)
  expect(saved.passes[0]?.points).toHaveLength(35)
})
