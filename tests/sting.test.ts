import { expect, it } from 'vitest'
import {
  forceIn,
  measuredForce,
  STING_PRESET,
  stingCalibration,
  stingCsv,
} from '../src/domain/sting'
import { TunnelService } from '../src/main/tunnel-service'
import type { Measurement } from '../src/shared/model'

it('inverts the saved LabVIEW raw-per-kg fits exactly once into Newtons', () => {
  for (const id of ['strain2', 'strain3'] as const) {
    const fit = STING_PRESET[id],
      c = stingCalibration(id, 3)
    expect(fit.intercept * c.scale + c.offset).toBeCloseTo(0, 10)
    expect((fit.intercept + fit.slope * 0.2) * c.scale + c.offset).toBeCloseTo(1.962, 10)
    expect(c).toMatchObject({ channelId: id, unit: 'N', version: 3 })
  }
  expect(forceIn(4.4482216152605, 'lbf')).toBeCloseTo(1)
  expect(forceIn(9.80665, 'kgf')).toBeCloseTo(1)
})
it('never labels raw counts, invalid or stale values as calibrated force', () => {
  const m = { quality: 'good', unit: 'N', value: 0 } as Measurement
  expect(measuredForce(m)).toBe(0)
  for (const bad of [
    { ...m, unit: 'raw' },
    { ...m, quality: 'stale' as const },
    { ...m, value: NaN },
  ])
    expect(measuredForce(bad)).toBeNull()
  expect(measuredForce(undefined)).toBeNull()
})
it('saves both preset curves together without modifying other calibrations or sending serial commands', async () => {
  let saved: unknown
  const atmosphere = {
    channelId: 'abs_pressure',
    scale: 1,
    offset: 0,
    unit: 'kPa' as const,
    version: 2,
  }
  const service = new TunnelService({
    load: async () => ({ abs_pressure: atmosphere }),
    save: async (value) => {
      saved = value
    },
  })
  await service.initialize()
  await service.act({ type: 'sting-preset' })
  expect(Object.keys(service.snapshot().calibrations)).toEqual([
    'abs_pressure',
    'strain2',
    'strain3',
  ])
  expect(service.snapshot().calibrations.abs_pressure).toEqual(atmosphere)
  expect(service.snapshot().calibrations.strain2).toEqual(stingCalibration('strain2', 1))
  expect(saved).toEqual(service.snapshot().calibrations)
  expect(service.snapshot().daq.sentBytes).toBe(0)
  await service.dispose()
  const failing = new TunnelService({
    load: async () => ({}),
    save: async () => {
      throw Error('Storage unavailable')
    },
  })
  await failing.initialize()
  await expect(failing.act({ type: 'sting-preset' })).rejects.toThrow('Storage unavailable')
  expect(failing.snapshot().calibrations).toEqual({})
  await failing.dispose()
})
it('exports canonical force, source channels, raw values and calibration versions, retaining missing forces as empty', () => {
  const csv = stingCsv([
    {
      at: 0,
      normalChannel: 'strain2',
      axialChannel: 'strain3',
      normalN: 0,
      axialN: null,
      normalRaw: -412744,
      axialRaw: 284116,
      normalVersion: 1,
      axialVersion: 2,
    },
  ])
  expect(csv).toContain('"normalN","axialN"')
  expect(csv).toContain('"strain2","strain3","0","","-412744","284116","1","2"')
})
