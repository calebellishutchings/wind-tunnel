import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WindCalibration } from '../src/main/wind-calibration'
import { initialPitot } from '../src/shared/pitot'
import type { Snapshot } from '../src/shared/model'
import type { WindProfile } from '../src/shared/wind-speed'
import { parseWindProfile, percentForMph } from '../src/domain/wind-speed'

function fixture() {
  let percent = 0,
    invalid = false,
    frozen = false,
    temperature = 22,
    storageFailure = false,
    wobble = false
  let zeroFailure = false,
    tickMs = 100
  const writes: number[] = [],
    saved: WindProfile[] = []
  function snapshot(): Snapshot {
    const at = Date.now(),
      sequence = frozen ? 1 : Math.floor(at / tickMs)
    const mph =
      Math.max(0, percent * 1.3 - 3) +
      Math.sin((percent / 59) * Math.PI) * 0.6 +
      (wobble ? (Math.floor(at / 500) % 2) * 10 : 0)
    const density = 101325 / (287.05 * (temperature + 273.15))
    const pressure = {
      channelId: 'press1',
      quality: 'good' as const,
      value: ((mph / 2.2369362920544) ** 2 * density) / 2,
      unit: 'Pa',
      raw: 0,
      deviceMicros: 0,
      elapsedMicros: 0,
      calibrationVersion: 0,
      receivedAt: at - (at % tickMs),
      sequence,
    }
    return {
      at,
      daq: {
        state: 'connected',
        path: 'USB-1',
        baudRate: 115200,
        requestedFormat: 'binary',
        format: 'binary',
        receivedBytes: 1,
        sentBytes: 1,
        lastReceivedAt: at,
        error: null,
        wireLog: [],
      },
      acquisition: 'running',
      samplePeriodMs: tickMs === 100 ? 100 : 200,
      fan: {
        status: 'confirmed',
        requestedMillivolts: Math.round(percent * 30),
        confirmedMillivolts: Math.round(percent * 30),
        error: null,
      },
      measurements: { press1: pressure },
      airspeedAtmosphere: invalid
        ? null
        : { ...pressure, channelId: 'abs_pressure', unit: 'kPa', value: 101.325 },
      mode: 'hardware',
      sourceVersion: 0,
      diagnostics: [],
      frameCount: 1,
      recording: { active: false, path: null, rows: 0, error: null },
      pressureSettlingUntil: null,
      calibrations: {},
      roomTemperatureC: temperature,
      emergencyStopped: false,
      disconnecting: false,
      pitot: initialPitot(),
    }
  }
  const controller = new WindCalibration({
    snapshot,
    apply: async (value) => {
      if (zeroFailure && value === 0) throw Error('DAC zero not acknowledged')
      percent = Math.round(value * 30) / 30
      writes.push(value)
    },
    store: {
      load: async () => saved.at(-1) ?? null,
      save: async (value) => {
        if (storageFailure) throw Error('Storage full')
        saved.push(structuredClone(value))
      },
    },
    log: () => {},
    now: () => Date.now(),
  })
  return {
    controller,
    writes,
    saved,
    setInvalid: () => {
      invalid = true
    },
    freeze: () => {
      frozen = true
    },
    changeTemperature: () => {
      temperature = 23
    },
    failStorage: () => {
      storageFailure = true
    },
    wobble: () => {
      wobble = true
    },
    failZero: () => {
      zeroFailure = true
    },
    slowSamples: () => {
      tickMs = 220
    },
  }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-11-21T18:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})
const coarse = { phase: 'rough', channelId: 'press1', averagingSeconds: 8 } as const

it('measures six held outputs, then all 36 fixed 2 mph targets, refines and persists the curve', async () => {
  const f = fixture()
  await f.controller.start(coarse)
  await vi.advanceTimersByTimeAsync(79000)
  expect(f.controller.snapshot()).toMatchObject({ active: false, stage: 'complete' })
  const rough = structuredClone(f.controller.snapshot().profile!)
  expect(rough.coarse).toHaveLength(6)
  expect(rough.coarse.map((p) => p.percent)).toEqual([0, 11.8, 23.6, 35.4, 47.2, 59])
  expect(rough.coarse.every((p) => p.durationSeconds === 8 && p.samples === 80)).toBe(true)
  expect(f.writes).toHaveLength(7)
  expect(f.writes.at(-1)).toBe(0)
  await f.controller.start({ ...coarse, phase: 'verify' })
  await vi.advanceTimersByTimeAsync(469000)
  const final = f.controller.snapshot()
  expect(final).toMatchObject({ active: false, stage: 'complete' })
  expect(final.profile!.passes[0]!.points.map((p) => p.targetMph)).toEqual(
    Array.from({ length: 36 }, (_, i) => i * 2),
  )
  expect(final.profile!.curve!.knots.length).toBeGreaterThan(30)
  expect(f.writes).toHaveLength(44)
  expect(f.writes.every((p) => p >= 0 && p <= 59)).toBe(true)
  expect(f.saved.at(-1)!.passes[0]!.points).toHaveLength(36)
  const actual = (pct: number) => Math.max(0, pct * 1.3 - 3) + Math.sin((pct / 59) * Math.PI) * 0.6
  const error = (p: WindProfile) =>
    Array.from({ length: 35 }, (_, i) =>
      Math.abs(actual(percentForMph(p, (i + 1) * 2)) - (i + 1) * 2),
    ).reduce((a, b) => a + b, 0)
  expect(error(final.profile!)).toBeLessThan(error(rough))
  await f.controller.start({ ...coarse, phase: 'verify' })
  await vi.advanceTimersByTimeAsync(469000)
  expect(f.controller.snapshot().profile?.curve).toEqual(final.profile?.curve)
  expect(f.controller.snapshot().message).toContain('mapping is unchanged')
  for (let i = 0; i < 4; i++) {
    await f.controller.start({ ...coarse, phase: 'verify' })
    await f.controller.cancel()
    await vi.advanceTimersByTimeAsync(200)
  }
  expect(parseWindProfile(f.saved.at(-1)).curve!.knots.length).toBeGreaterThan(30)
})
it('cancels synchronously and never advances or resumes after the zero request', async () => {
  const f = fixture()
  await f.controller.start(coarse)
  await vi.advanceTimersByTimeAsync(5500)
  await f.controller.cancel()
  const count = f.writes.length
  await vi.advanceTimersByTimeAsync(120000)
  expect(f.writes).toHaveLength(count)
  expect(f.writes.at(-1)).toBe(0)
  expect(f.controller.snapshot().profile!.coarse).toHaveLength(0)
  expect(f.controller.snapshot().active).toBe(false)
})
it.each(['pressure loss', 'repeated sample', 'calibration change'] as const)(
  'rejects a window on %s and requests zero',
  async (reason) => {
    const f = fixture()
    await f.controller.start(coarse)
    await vi.advanceTimersByTimeAsync(14000)
    if (reason === 'pressure loss') f.setInvalid()
    else if (reason === 'repeated sample') f.freeze()
    else f.changeTemperature()
    await vi.advanceTimersByTimeAsync(15000)
    expect(f.controller.snapshot()).toMatchObject({ stage: 'error', active: false })
    expect(f.controller.snapshot().profile!.coarse).toHaveLength(1)
    expect(f.writes.at(-1)).toBe(0)
    const count = f.writes.length
    await vi.advanceTimersByTimeAsync(120000)
    expect(f.writes.length).toBe(count)
  },
)
it('does not accept a noisy window and fails at zero after bounded retries', async () => {
  const f = fixture()
  await f.controller.start(coarse)
  f.wobble()
  await vi.advanceTimersByTimeAsync(40000)
  expect(f.controller.snapshot()).toMatchObject({ stage: 'error', active: false })
  expect(f.controller.snapshot().profile!.coarse).toHaveLength(0)
  expect(f.writes).toEqual([0, 0])
})
it('refuses to start without valid atmospheric pressure or durable storage', async () => {
  const invalid = fixture()
  invalid.setInvalid()
  await expect(invalid.controller.start(coarse)).rejects.toThrow(/atmospheric/)
  expect(invalid.writes).toHaveLength(0)
  const full = fixture()
  full.failStorage()
  await expect(full.controller.start(coarse)).rejects.toThrow(/Storage full/)
  expect(full.writes).toHaveLength(0)
})

it('keeps the last durable points and never activates a fit when the final write fails', async () => {
  const f = fixture()
  await f.controller.start(coarse)
  await vi.advanceTimersByTimeAsync(66000)
  f.failStorage()
  await vi.advanceTimersByTimeAsync(14000)
  expect(f.controller.snapshot()).toMatchObject({ stage: 'error', active: false })
  expect(f.controller.snapshot().profile!.coarse).toHaveLength(5)
  expect(f.controller.snapshot().profile!.curve).toBeNull()
  expect(f.saved.at(-1)!.coarse).toHaveLength(5)
  expect(f.writes.at(-1)).toBe(0)
})

it('reports an unacknowledged zero instead of claiming cancellation stopped the fan', async () => {
  const f = fixture()
  await f.controller.start(coarse)
  await vi.advanceTimersByTimeAsync(14000)
  f.failZero()
  await f.controller.cancel()
  await vi.advanceTimersByTimeAsync(120000)
  expect(f.controller.snapshot()).toMatchObject({ stage: 'error', active: false })
  expect(f.controller.snapshot().message).toContain('Zero output is unverified')
})

it('accepts full-duration windows at the slower 200 ms setting plus sensor overhead', async () => {
  const f = fixture()
  f.slowSamples()
  await f.controller.start(coarse)
  await vi.advanceTimersByTimeAsync(79000)
  expect(f.controller.snapshot()).toMatchObject({ stage: 'complete', active: false })
  expect(
    f.controller.snapshot().profile!.coarse.every((p) => p.samples >= 24 && p.samples < 45),
  ).toBe(true)
  await f.controller.initialize()
  expect(f.controller.snapshot().message).toContain('Saved wind-speed mapping loaded')
  expect(f.controller.snapshot().active).toBe(false)
})
