import { describe, expect, it } from 'vitest'
import { fitWindCurve, parseWindProfile, percentForMph } from '../src/domain/wind-speed'
import type { WindPoint, WindProfile } from '../src/shared/wind-speed'

function point(percent: number, meanMph = percent * 1.3): WindPoint {
  return {
    percent,
    targetMph: null,
    meanMph,
    standardDeviationMph: 0.1,
    driftMph: 0.1,
    samples: 80,
    durationSeconds: 8,
    at: new Date().toISOString(),
  }
}
export function profileFixture(): WindProfile {
  const coarse = Array.from({ length: 6 }, (_, i) => point((59 * i) / 5))
  return {
    schemaVersion: 1,
    channelId: 'press1',
    context: '',
    maxPercent: 59,
    averagingSeconds: 8,
    coarse,
    passes: [],
    curve: fitWindCurve(coarse, false),
  }
}
describe('measured feed-forward mapping', () => {
  it('inverts the coarse line, caps at the measured range, and always maps zero mph to zero', () => {
    const p = profileFixture()
    expect(percentForMph(p, 26)).toBeCloseTo(20)
    expect(percentForMph(p, 70)).toBeLessThanOrEqual(59)
    expect(percentForMph(null, 0)).toBe(0)
    for (const mph of [NaN, Infinity, -1, 71]) expect(() => percentForMph(p, mph)).toThrow()
    expect(() => percentForMph(null, 2)).toThrow(/calibration/)
    p.coarse = p.coarse.map((p) => ({ ...p, meanMph: p.meanMph / 2 }))
    p.curve = fitWindCurve(p.coarse, false)
    expect(() => percentForMph(p, 50)).toThrow(/extrapolation/)
  })
  it('uses measured local corrections while pooling small reversals to keep the inverse monotone', () => {
    const p = profileFixture()
    const fine = Array.from({ length: 36 }, (_, i) => ({
      ...point((i * 2) / 1.3, i * 2 + Math.sin(i) * 0.2),
      targetMph: i * 2,
    }))
    p.curve = fitWindCurve([...p.coarse, ...fine], true)
    const outputs = Array.from({ length: 701 }, (_, i) => percentForMph(p, i / 10))
    expect(outputs.every((value, i) => i === 0 || value >= outputs[i - 1]!)).toBe(true)
    expect(outputs.every((value) => value <= 59)).toBe(true)
    expect(p.curve.knots.length).toBeGreaterThan(30)
  })
  it('rebuilds coefficients from observations and rejects malformed or out-of-cap imports', () => {
    const p = profileFixture()
    const parsed = parseWindProfile({ ...p, curve: { slope: 100000, maxMph: 1000 } })
    expect(parsed.curve?.slope).toBeCloseTo(1.3)
    expect(parsed.curve?.maxMph).toBe(70)
    expect(() => parseWindProfile({ ...p, maxPercent: 100 })).toThrow()
    expect(() =>
      parseWindProfile({ ...p, coarse: p.coarse.map((p, i) => (i ? p : { ...p, percent: 60 })) }),
    ).toThrow()
    expect(() =>
      fitWindCurve(
        p.coarse.map((p) => ({ ...p, meanMph: 5 })),
        false,
      ),
    ).toThrow()
    expect(() =>
      fitWindCurve(
        p.coarse.map((p, i) => (i ? p : { ...p, meanMph: 3 })),
        false,
      ),
    ).toThrow(/Fan-zero/)
  })
})
