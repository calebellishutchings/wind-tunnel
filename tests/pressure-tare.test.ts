import { expect, it } from 'vitest'
import { PressureTare } from '../src/domain/pressure-tare'
import { TunnelService } from '../src/main/tunnel-service'
import { encodeFrame } from '../src/domain/protocol'
import type { Calibration } from '../src/shared/model'
import { FakeTransport, connect } from './helpers'

it('captures the baseline at the press rather than after a queued command completes', async () => {
  const transport = new FakeTransport()
  let release: (() => void) | undefined
  let saving!: () => void
  const started = new Promise<void>((resolve) => {
    saving = resolve
  })
  const service = new TunnelService(
    {
      load: async () => ({}),
      save: async () => {
        saving()
        await new Promise<void>((resolve) => {
          release = resolve
        })
      },
    },
    { transportFactory: () => transport, commandSpacingMs: 0 },
  )
  await service.initialize()
  await service.act(connect)
  try {
    const now = Date.now()
    for (let i = 0; i <= 31; i++)
      service.ingest(encodeFrame(5, [10, 20, 30, 40], i * 100000), now - 3100 + i * 100)
    const queued = service.act({
      type: 'calibrate',
      channelId: 'strain1',
      unit: 'N',
      points: [
        { raw: 0, reference: 0 },
        { raw: 1, reference: 1 },
      ],
    })
    await started
    const taring = service.act({ type: 'pressure-tare', scope: 'sources' })
    await new Promise((resolve) => setTimeout(resolve, 10))
    service.ingest(encodeFrame(5, [999, 777, 30, 40], 3200000))
    release!()
    await queued
    await taring
    expect(service.snapshot().measurements.press1).toMatchObject({
      raw: 999,
      value: 989,
      pressureTareOffset: 10,
    })
    expect(service.snapshot().measurements.press2).toMatchObject({
      raw: 777,
      value: 757,
      pressureTareOffset: 20,
    })
  } finally {
    release?.()
    await service.dispose()
  }
})

it('averages the preceding three seconds and replaces, rather than accumulates, the constant', () => {
  const tare = new PressureTare()
  for (let at = 0; at <= 4000; at += 100)
    tare.record('press1', { at, deviceMs: at, value: at / 1000, calibrationVersion: 0 })
  expect(tare.tare(['press1'], 4000, 1000)).toEqual({ press1: 2.5 })
  expect(tare.offset('press1')).toBe(2.5)
  for (let at = 4100; at <= 7100; at += 100)
    tare.record('press1', { at, deviceMs: at, value: 80, calibrationVersion: 0 })
  expect(tare.tare(['press1'], 7100, 1000)).toEqual({ press1: 80 })
  expect(tare.version('press1')).toBe(2)
})

it('rejects insufficient, stale, interrupted, invalid and newly calibrated windows without partial changes', () => {
  const tare = new PressureTare()
  for (let at = 0; at <= 3000; at += 100) {
    tare.record('array1', { at, deviceMs: at, value: 12, calibrationVersion: 0 })
    tare.record('array2', {
      at,
      deviceMs: at,
      value: at === 1500 ? null : 20,
      calibrationVersion: 0,
    })
  }
  expect(() => tare.tare(['array1', 'array2'], 3000, 1000)).toThrow('invalid pressure')
  expect(tare.offset('array1')).toBe(0)
  expect(() => tare.tare(['array1'], 4200, 1000)).toThrow('stale or interrupted')
  tare.record('array1', { at: 4300, deviceMs: 4300, value: 20, calibrationVersion: 0 })
  expect(() => tare.tare(['array1'], 4300, 1000)).toThrow('stale or interrupted')
  tare.record('array1', { at: 4400, deviceMs: 4400, value: 20, calibrationVersion: 1 })
  expect(() => tare.tare(['array1'], 4400, 1000)).toThrow('3 seconds')
  tare.record('array3', { at: 0, deviceMs: 0, value: 2, calibrationVersion: 0 })
  tare.record('array3', { at: 10000, deviceMs: 10000, value: 3, calibrationVersion: 0 })
  expect(() => tare.tare(['array3'], 10000, 30000)).toThrow('stale or interrupted')
  tare.clearHistory()
  expect(() => tare.tare(['array1'], 4500, 1000)).toThrow('3 seconds')
})

it('integrates separate pressure constants without serial commands, changed slopes, or zeroing atmospheric pressure', async () => {
  const transport = new FakeTransport()
  const calibrations: Record<string, Calibration> = {
    press1: { channelId: 'press1', scale: 2, offset: 5, version: 7, unit: 'Pa' },
  }
  const service = new TunnelService(
    {
      load: async () => calibrations,
      save: async () => {
        throw Error('Tare must not rewrite calibration')
      },
    },
    { transportFactory: () => transport, commandSpacingMs: 0 },
  )
  await service.initialize()
  await service.act(connect)
  try {
    const now = Date.now()
    for (let i = 0; i <= 31; i++) {
      const at = now - 3100 + i * 100
      service.ingest(encodeFrame(4, [101.325], i * 100000), at)
      service.ingest(encodeFrame(5, [10, 20, 30, 40], i * 100000), at)
      service.ingest(
        encodeFrame(
          6,
          Array.from({ length: 24 }, (_, n) => n + 10),
          i * 100000,
        ),
        at,
      )
    }
    const before = transport.writes.length
    await service.act({ type: 'pressure-tare', scope: 'sources' })
    let s = service.snapshot()
    expect(s.measurements.press1).toMatchObject({
      raw: 10,
      value: 0,
      pressureTareOffset: 25,
      calibrationVersion: 7,
    })
    expect(s.measurements.press2).toMatchObject({ raw: 20, value: 0 })
    expect(s.measurements.press3?.value).toBe(30)
    expect(s.measurements.abs_pressure?.value).toBeCloseTo(101.325, 3)
    expect(s.measurements.array1?.value).toBe(10)
    await service.act({ type: 'pressure-tare', scope: 'array' })
    s = service.snapshot()
    for (let i = 1; i <= 24; i++) expect(s.measurements[`array${i}`]?.value).toBe(0)
    expect(s.calibrations).toEqual(calibrations)
    expect(transport.writes).toHaveLength(before)
  } finally {
    await service.dispose()
  }
})

it('rejects pressure drift, pressure spikes and repeated timestamps without replacing the prior offsets', () => {
  const tare = new PressureTare()
  tare.apply({ array1: 2, array2: 5 })
  for (let at = 0; at <= 3000; at += 100) {
    tare.record('array1', { at, deviceMs: at, value: 3, calibrationVersion: 0 })
    tare.record('array2', { at, deviceMs: at, value: at < 1500 ? 0 : 12, calibrationVersion: 0 })
    tare.record('array3', { at, deviceMs: at, value: at === 1500 ? 20 : 0, calibrationVersion: 0 })
    tare.record('array4', { at, deviceMs: 1000, value: 0, calibrationVersion: 0 })
  }
  expect(() => tare.tare(['array1', 'array2'], 3000, 225)).toThrow('array2: pressure is not steady')
  expect(() => tare.tare(['array3'], 3000, 225)).toThrow('array3: pressure is not steady')
  expect(() => tare.tare(['array4'], 3000, 225)).toThrow('stale or interrupted')
  expect(tare.offset('array1')).toBe(2)
  expect(tare.offset('array2')).toBe(5)
})

it('requires newly acquired zero-output samples for both pressure tare paths', async () => {
  const transport = new FakeTransport()
  const service = new TunnelService(
    { load: async () => ({}), save: async () => {} },
    {
      transportFactory: () => transport,
      commandSpacingMs: 0,
    },
  )
  await service.initialize()
  await service.act(connect)
  try {
    let deviceMicros = 0
    const recordWindow = () => {
      const now = Date.now()
      for (let i = 0; i <= 31; i++) {
        deviceMicros += 100000
        service.ingest(encodeFrame(5, [10, 20, 30, 40], deviceMicros), now - 3100 + i * 100)
      }
    }
    const pressureTare = { type: 'pressure-tare', scope: 'sources' }
    const channelTare = { type: 'tare', channelId: 'press1' }
    recordWindow()
    expect(service.snapshot().pressureTare?.sources.ready).toBe(true)
    await service.act(pressureTare)
    await service.act({ type: 'fan-output', percent: 10 })
    recordWindow()
    expect(service.snapshot().pressureTare?.sources).toEqual({
      ready: false,
      reason: 'Stop tunnel to tare pressure.',
    })
    await expect(service.act(pressureTare)).rejects.toThrow('acknowledge zero fan output')
    await expect(service.act(channelTare)).rejects.toThrow('acknowledge zero fan output')
    await service.act({ type: 'fan-output', percent: 0 })
    expect(service.snapshot().pressureTare?.sources.ready).toBe(false)
    await expect(service.act(pressureTare)).rejects.toThrow('3 seconds')
    await expect(service.act(channelTare)).rejects.toThrow('3 seconds')
    recordWindow()
    expect(service.snapshot().pressureTare?.sources.ready).toBe(true)
    const before = transport.writes.length
    await service.act(channelTare)
    expect(service.snapshot().measurements.press1).toMatchObject({
      raw: 10,
      value: 0,
      pressureTareOffset: 10,
      pressureTareVersion: 2,
    })
    expect(service.snapshot().measurements.press2?.pressureTareVersion).toBe(1)
    await expect(service.act({ type: 'tare', channelId: 'abs_pressure' })).rejects.toThrow(
      'cannot be tared',
    )
    expect(transport.writes).toHaveLength(before)
  } finally {
    await service.dispose()
  }
})
