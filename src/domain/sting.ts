import type { Calibration, Measurement } from '../shared/model'
import { z } from 'zod'

/** Saved installation-VI raw = intercept + slope * kg fits; host parser multiplies kg by 9.81. */
export const STING_PRESET = {
  strain2: { intercept: -412697.89567430026, slope: 253617.55725190838 },
  strain3: { intercept: 284822.3364131303, slope: 91540.49568411769 },
} as const
export function stingCalibration(
  channelId: keyof typeof STING_PRESET,
  version: number,
): Calibration {
  const fit = STING_PRESET[channelId]
  return {
    channelId,
    scale: 9.81 / fit.slope,
    offset: (-fit.intercept * 9.81) / fit.slope,
    unit: 'N',
    version,
  }
}
export type ForceUnit = 'N' | 'lbf' | 'kgf'
export const forceIn = (newtons: number, unit: ForceUnit): number =>
  unit === 'lbf' ? newtons / 4.4482216152605 : unit === 'kgf' ? newtons / 9.80665 : newtons
export const measuredForce = (m: Measurement | undefined): number | null =>
  m?.quality === 'good' && m.unit === 'N' && m.value !== null && Number.isFinite(m.value)
    ? m.value
    : null
export interface StingSample {
  at: number
  normalChannel: string
  axialChannel: string
  normalN: number | null
  axialN: number | null
  normalRaw: number | null
  axialRaw: number | null
  normalVersion: number
  axialVersion: number
}
const bridge = z.enum(['strain1', 'strain2', 'strain3', 'strain4'])
export const stingSamplesSchema = z
  .array(
    z
      .object({
        at: z.number().finite().min(0).max(8.64e15),
        normalChannel: bridge,
        axialChannel: bridge,
        normalN: z.number().finite().nullable(),
        axialN: z.number().finite().nullable(),
        normalRaw: z.number().finite().nullable(),
        axialRaw: z.number().finite().nullable(),
        normalVersion: z.number().int().nonnegative(),
        axialVersion: z.number().int().nonnegative(),
      })
      .strict(),
  )
  .min(1)
  .max(1000)
export function stingCsv(rows: StingSample[]): string {
  const fields = [
    'timestamp',
    'normalChannel',
    'axialChannel',
    'normalN',
    'axialN',
    'normalRaw',
    'axialRaw',
    'normalCalibrationVersion',
    'axialCalibrationVersion',
  ]
  const cell = (value: unknown) => '"' + String(value ?? '').replaceAll('"', '""') + '"'
  return (
    [
      fields,
      ...rows.map((r) => [
        new Date(r.at).toISOString(),
        r.normalChannel,
        r.axialChannel,
        r.normalN,
        r.axialN,
        r.normalRaw,
        r.axialRaw,
        r.normalVersion,
        r.axialVersion,
      ]),
    ]
      .map((r) => r.map(cell).join(','))
      .join('\r\n') + '\r\n'
  )
}
