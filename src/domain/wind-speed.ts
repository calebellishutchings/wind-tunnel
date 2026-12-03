import { z } from 'zod'
import type { Snapshot } from '../shared/model'
import { CHANNELS } from '../shared/model'
import {
  WIND_SWEEP_LIMIT_PERCENT,
  WIND_TARGET_MAX_MPH,
  windPassComplete,
  type WindCurve,
  type WindPoint,
  type WindProfile,
} from '../shared/wind-speed'

type WindConditions = Pick<Snapshot, 'calibrations' | 'roomTemperatureC'>
export function windContext(snapshot: WindConditions, channelId: string): string {
  return JSON.stringify({
    channelId,
    pressure: snapshot.calibrations[channelId] ?? null,
    atmosphere: snapshot.calibrations.abs_pressure ?? null,
    temperatureC: snapshot.roomTemperatureC,
  })
}

/** Room temperature is capture metadata; ordinary changes do not invalidate a fixed fan map. */
export function windProfileCompatible(profile: WindProfile, snapshot: WindConditions): boolean {
  try {
    const prior = JSON.parse(profile.context)
    const current = JSON.parse(windContext(snapshot, profile.channelId))
    const stable = (value: typeof prior) =>
      JSON.stringify({
        channelId: value.channelId,
        pressure: value.pressure,
        atmosphere: value.atmosphere,
      })
    return stable(prior) === stable(current)
  } catch {
    return false
  }
}

/** Fit a straight line first; subsequent measured passes add local, monotone linear corrections. */
export function fitWindCurve(points: WindPoint[], refined: boolean): WindCurve {
  if (points.length < 6 || !points.some((p) => p.percent === 0))
    throw Error('Collect the six coarse points first')
  const x = points.reduce((sum, p) => sum + p.percent, 0) / points.length
  const y = points.reduce((sum, p) => sum + p.meanMph, 0) / points.length
  const variance = points.reduce((sum, p) => sum + (p.percent - x) ** 2, 0)
  let slope = points.reduce((sum, p) => sum + (p.percent - x) * (p.meanMph - y), 0) / variance
  let intercept = y - slope * x
  const maxPercent = Math.max(...points.map((p) => p.percent))
  const top = points.filter((p) => p.percent === maxPercent)
  const measuredMax = top.reduce((sum, p) => sum + p.meanMph / top.length, 0)
  if (!refined) {
    // Anchor the initial least-squares line to the measured upper endpoint, within the ceiling.
    slope =
      points.reduce((sum, p) => sum + (p.percent - maxPercent) * (p.meanMph - measuredMax), 0) /
      points.reduce((sum, p) => sum + (p.percent - maxPercent) ** 2, 0)
    intercept = measuredMax - slope * maxPercent
  }
  if (!Number.isFinite(slope) || slope <= 0.1 || !Number.isFinite(intercept))
    throw Error('Measured speed must increase with fan output; check the reference sensor and VFD')
  const rmsErrorMph = Math.sqrt(
    points.reduce((sum, p) => sum + (p.meanMph - slope * p.percent - intercept) ** 2, 0) /
      points.length,
  )
  const ordered = [...points].sort((a, b) => a.percent - b.percent)
  if (ordered.filter((p) => p.percent === 0).some((p) => p.meanMph > 1.5))
    throw Error(
      'Fan-zero reading exceeds 1.5 mph. Check residual airflow and fan-off pressure tare before fitting',
    )
  let knots: WindCurve['knots'] = []
  if (refined) {
    // Pool adjacent reversals caused by measurement noise so inversion cannot command a jump backwards.
    const groups: { percent: number; sum: number; weight: number }[] = []
    for (const p of ordered) {
      const last = groups.at(-1)
      const weight = p.samples
      if (last?.percent === p.percent) {
        last.sum += p.meanMph * weight
        last.weight += weight
      } else groups.push({ percent: p.percent, sum: p.meanMph * weight, weight })
    }
    const blocks: { from: number; to: number; sum: number; weight: number }[] = []
    for (let i = 0; i < groups.length; i++) {
      const g = groups[i]!
      blocks.push({ from: i, to: i, sum: g.percent === 0 ? 0 : g.sum, weight: g.weight })
      while (blocks.length > 1) {
        const a = blocks.at(-2)!,
          b = blocks.at(-1)!
        if (a.sum / a.weight <= b.sum / b.weight) break
        blocks.splice(-2, 2, {
          from: a.from,
          to: b.to,
          sum: a.sum + b.sum,
          weight: a.weight + b.weight,
        })
      }
    }
    for (const block of blocks)
      for (let i = block.from; i <= block.to; i++)
        knots.push({ percent: groups[i]!.percent, mph: block.sum / block.weight })
  }
  const maxMph = Math.max(
    0,
    Math.min(
      WIND_TARGET_MAX_MPH,
      measuredMax,
      refined ? knots.at(-1)!.mph : slope * maxPercent + intercept,
    ),
  )
  return { slope, intercept, rmsErrorMph, knots, maxMph }
}

export function percentForMph(profile: WindProfile | null, mph: number): number {
  if (!Number.isFinite(mph) || mph < 0 || mph > WIND_TARGET_MAX_MPH)
    throw Error('Choose a speed from 0 to 70 mph')
  if (mph === 0) return 0
  if (profile?.minMph && mph < profile.minMph)
    throw Error(`Lowest commissioned running target is ${profile.minMph} mph; choose 0 mph to stop`)
  const curve = profile?.curve
  if (!profile || !curve || profile.coarse.length !== 6)
    throw Error('Run the measured wind-speed calibration before using mph control')
  if (mph > curve.maxMph + 1e-6)
    throw Error(
      `Measured mapping currently covers only 0–${curve.maxMph.toFixed(1)} mph; no extrapolation is allowed`,
    )
  let percent = (mph - curve.intercept) / curve.slope
  if (curve.knots.length) {
    const upper = curve.knots.findIndex((k) => k.mph >= mph)
    if (upper < 1) throw Error('Requested speed is outside the measured curve')
    const a = curve.knots[upper - 1]!,
      b = curve.knots[upper]!
    percent = a.percent + ((b.percent - a.percent) * (mph - a.mph)) / (b.mph - a.mph)
  }
  if (!Number.isFinite(percent) || percent > profile.maxPercent + 1e-6)
    throw Error('Requested speed exceeds the calibrated fan limit')
  return Math.max(0, Math.min(profile.maxPercent, percent))
}

const finite = z.number().finite()
const pointSchema = z
  .object({
    percent: finite.min(0).max(WIND_SWEEP_LIMIT_PERCENT),
    targetMph: finite.min(0).max(70).nullable(),
    meanMph: finite.min(0).max(120),
    standardDeviationMph: finite.min(0),
    driftMph: finite,
    samples: finite.int().min(10).max(10000),
    durationSeconds: finite.min(5).max(10),
    at: z.string().datetime(),
  })
  .strict()
const profileSchema = z
  .object({
    schemaVersion: z.literal(1),
    channelId: z.string().refine((id) => CHANNELS.some((c) => c.id === id && c.unit === 'Pa')),
    context: z.string().max(20000),
    maxPercent: z.literal(WIND_SWEEP_LIMIT_PERCENT),
    minMph: z.union([z.literal(0), z.literal(4)]).optional(),
    averagingSeconds: z.union([z.literal(5), z.literal(8), z.literal(10)]),
    coarse: z.array(pointSchema).max(6),
    passes: z
      .array(
        z
          .object({
            at: z.string().datetime(),
            points: z.array(pointSchema).max(36),
            maximumErrorMph: finite.min(0),
          })
          .strict(),
      )
      .max(4),
    fitPass: finite.int().min(0).max(3).optional(),
    extra: z.array(pointSchema).max(32).optional(),
    curve: z.unknown(),
  })
  .strict()

/** Stored/exported coefficients are never trusted; rebuild them from the averaged observations. */
export function parseWindProfile(input: unknown): WindProfile {
  const parsed = profileSchema.parse(input)
  const coarse = parsed.coarse
  if (
    coarse.some(
      (p, i) =>
        Math.abs(p.percent - (WIND_SWEEP_LIMIT_PERCENT * i) / 5) > 0.001 || p.targetMph !== null,
    )
  )
    throw Error('Coarse points must follow the six configured outputs')
  for (const pass of parsed.passes)
    if (
      pass.points.some(
        (p, i) =>
          p.targetMph !==
          (i > 0 && pass.points[1]?.targetMph === 4 && parsed.minMph === 4 ? (i + 1) * 2 : i * 2),
      )
    )
      throw Error('Verification points must follow the 2 mph grid')
  const completed = parsed.passes.filter(windPassComplete)
  const fitted = parsed.fitPass === undefined ? completed.at(-1) : parsed.passes[parsed.fitPass]
  if (parsed.fitPass !== undefined && (!fitted || !windPassComplete(fitted)))
    throw Error('The fixed mapping must refer to a complete measured pass')
  const curve =
    coarse.length === 6
      ? fitWindCurve(
          [...coarse, ...(fitted?.points ?? []), ...(parsed.extra ?? [])],
          !!fitted || !!parsed.extra?.length,
        )
      : null
  return { ...parsed, curve }
}
