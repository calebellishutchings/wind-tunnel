import { snapshotAirspeed, speedIn } from '../domain/measurements'
import {
  fitWindCurve,
  percentForMph,
  windContext,
  windProfileCompatible,
} from '../domain/wind-speed'
import type { Snapshot } from '../shared/model'
import { CHANNELS, channelLabel } from '../shared/model'
import {
  WIND_SWEEP_LIMIT_PERCENT,
  windPassComplete,
  type WindPoint,
  type WindProfile,
  type WindProfileStore,
  type WindSpeedState,
} from '../shared/wind-speed'

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
export const initialWindState = (): WindSpeedState => ({
  profile: null,
  active: false,
  phase: null,
  stage: 'idle',
  pointIndex: 0,
  totalPoints: 0,
  targetMph: null,
  percent: 0,
  secondsRemaining: 0,
  samples: 0,
  meanMph: null,
  message: 'No measured mph mapping yet.',
})

/** Timed, constant-output experiments. Measurement feedback never adjusts a running setpoint. */
export class WindCalibration {
  private state = initialWindState()
  private generation = 0
  private stopping: Promise<void> | null = null
  constructor(
    private readonly io: {
      snapshot(): Snapshot
      apply(percent: number): Promise<void>
      store: WindProfileStore
      log(message: string): void
      now?: () => number
    },
  ) {}
  snapshot(): WindSpeedState {
    return structuredClone(this.state)
  }
  get active(): boolean {
    return this.state.active
  }
  async initialize(): Promise<void> {
    if (this.active) throw Error('Stop the sweep before loading a wind-speed mapping')
    const profile = await this.io.store.load()
    if (this.active) throw Error('Sweep started while loading a wind-speed mapping')
    this.state = {
      ...initialWindState(),
      profile,
      message: profile?.curve
        ? 'Saved wind-speed mapping loaded; no output has been applied.'
        : profile
          ? 'Partial calibration restored. Start a new coarse sweep to complete the mapping.'
          : 'No measured mph mapping yet.',
    }
  }
  private now(): number {
    return this.io.now?.() ?? performance.now()
  }
  private current(token: number): void {
    if (token !== this.generation) throw Error('Sweep canceled')
  }
  private ready(channelId: string, context: string): Snapshot {
    const s = this.io.snapshot()
    if (
      s.disconnecting ||
      s.emergencyStopped ||
      s.daq.state !== 'connected' ||
      s.acquisition !== 'running' ||
      s.fan.status !== 'confirmed'
    )
      throw Error('Calibration requires connected, running acquisition and acknowledged fan output')
    if (s.samplePeriodMs > 200)
      throw Error('Choose a 100 or 200 ms sample period for wind calibration')
    if (windContext(s, channelId) !== context)
      throw Error('Pressure calibration or room temperature changed during the sweep')
    if (['moving', 'homing', 'connecting'].includes(s.pitot.status))
      throw Error('Keep the Pitot stationary during wind-speed calibration')
    if (!snapshotAirspeed(s, channelId))
      throw Error('Fresh differential and atmospheric pressure are required; the sweep was stopped')
    return s
  }
  async start(options: {
    phase: 'rough' | 'verify'
    channelId: string
    averagingSeconds: 5 | 8 | 10
  }): Promise<void> {
    if (this.active) throw Error('Stop the current sweep first')
    if (
      !['rough', 'verify'].includes(options.phase) ||
      ![5, 8, 10].includes(options.averagingSeconds) ||
      !CHANNELS.some((c) => c.id === options.channelId && c.unit === 'Pa')
    )
      throw Error('Invalid wind-speed calibration settings')
    const s = this.io.snapshot(),
      context = windContext(s, options.channelId)
    this.ready(options.channelId, context)
    let profile: WindProfile
    if (options.phase === 'rough') {
      profile = {
        schemaVersion: 1,
        channelId: options.channelId,
        context,
        maxPercent: WIND_SWEEP_LIMIT_PERCENT,
        minMph: this.state.profile?.minMph ?? 0,
        averagingSeconds: options.averagingSeconds,
        coarse: [],
        passes: [],
        curve: null,
      }
    } else {
      const old = this.state.profile
      if (
        !old?.curve ||
        old.coarse.length !== 6 ||
        !windProfileCompatible(old, s) ||
        old.channelId !== options.channelId
      )
        throw Error('Collect the coarse mapping with this reference and calibration first')
      if (old.curve.maxMph < 70)
        throw Error(
          `The 59% sweep reached a usable ${old.curve.maxMph.toFixed(1)} mph. It cannot verify 70 mph without extrapolation`,
        )
      profile = structuredClone(old)
      profile.context = context
      profile.averagingSeconds = options.averagingSeconds
      const fitted =
        profile.fitPass === undefined
          ? profile.curve?.knots.length
            ? profile.passes.filter(windPassComplete).at(-1)
            : undefined
          : profile.passes[profile.fitPass]
      const recent = profile.passes.filter((pass) => windPassComplete(pass) && pass !== fitted)
      profile.passes = fitted ? [fitted, ...recent.slice(-2)] : recent.slice(-3)
      profile.fitPass = fitted ? 0 : undefined
      profile.passes.push({ at: new Date().toISOString(), points: [], maximumErrorMph: 0 })
    }
    const token = ++this.generation
    this.state = {
      ...initialWindState(),
      profile,
      active: true,
      phase: options.phase,
      stage: 'applying',
      totalPoints: options.phase === 'rough' ? 6 : profile.minMph === 4 ? 35 : 36,
      message: 'Starting measured calibration sweep.',
    }
    try {
      await this.io.store.save(structuredClone(profile))
    } catch (error) {
      this.state.active = false
      this.state.stage = 'error'
      throw error
    }
    this.current(token)
    const prior = structuredClone(profile)
    const pitotPosition = JSON.stringify(s.pitot.position)
    this.io.log(
      `Wind calibration ${options.phase} started: ${channelLabel(options.channelId)}, 59% maximum, ${options.averagingSeconds} s averaging.`,
    )
    void this.run(token, prior, pitotPosition).catch((error) => this.io.log(String(error)))
  }
  /** Invalidate the runner before queuing zero; it can never enqueue another nonzero point. */
  cancel(message = 'Sweep stopped by operator.'): Promise<void> {
    if (this.stopping) return this.stopping
    if (!this.active) return this.stopping ?? Promise.resolve()
    ++this.generation
    this.state.stage = 'stopping'
    this.state.message = message
    const token = this.generation
    this.stopping = this.io
      .apply(0)
      .then(() => {
        if (token === this.generation) {
          this.state.active = false
          this.state.stage = 'idle'
          this.state.percent = 0
        }
      })
      .catch((error) => {
        if (token === this.generation) {
          this.state.active = false
          this.state.stage = 'error'
          this.state.message = `${message} Zero output is unverified: ${String(error)}`
        }
        this.io.log(this.state.message)
      })
      .finally(() => {
        this.stopping = null
      })
    return this.stopping
  }
  private async run(token: number, prior: WindProfile, pitotPosition: string): Promise<void> {
    let failure: unknown
    try {
      let profile = this.state.profile!
      for (let i = 0; i < this.state.totalPoints; i++) {
        this.current(token)
        this.ready(profile.channelId, profile.context)
        const targetMph =
          this.state.phase === 'rough' ? null : i > 0 && profile.minMph === 4 ? (i + 1) * 2 : i * 2
        const percent =
          targetMph === null ? (WIND_SWEEP_LIMIT_PERCENT * i) / 5 : percentForMph(prior, targetMph)
        this.state = {
          ...this.state,
          pointIndex: i + 1,
          targetMph,
          percent,
          stage: 'applying',
          samples: 0,
          meanMph: null,
        }
        // No await between the cancellation check and queuing this output.
        await this.io.apply(percent)
        this.current(token)
        this.state.percent = (this.io.snapshot().fan.confirmedMillivolts ?? 0) / 30
        let point: WindPoint | null = null
        for (let attempt = 0; attempt < 3 && !point; attempt++) {
          await this.wait(token, 5000, 'settling', profile, pitotPosition)
          point = await this.average(token, profile, pitotPosition)
          if (!point)
            this.state.message =
              'Airflow is still drifting; repeating the averaging window at the same output.'
        }
        if (!point)
          throw Error('Airflow did not stabilize after three windows; no point was accepted')
        const next = structuredClone(profile)
        if (targetMph === null) next.coarse.push(point)
        else {
          const pass = next.passes.at(-1)!
          pass.points.push(point)
          pass.maximumErrorMph = Math.max(pass.maximumErrorMph, Math.abs(point.meanMph - targetMph))
        }
        if (
          i + 1 === this.state.totalPoints &&
          (targetMph === null || next.fitPass === undefined)
        ) {
          next.curve = fitWindCurve(
            [...next.coarse, ...(targetMph === null ? [] : next.passes.at(-1)!.points)],
            targetMph !== null,
          )
          if (targetMph !== null) next.fitPass = next.passes.length - 1
        }
        await this.io.store.save(structuredClone(next))
        this.current(token)
        profile = next
        this.state.profile = next
        this.io.log(
          `Wind calibration point: ${percent.toFixed(3)}%, ${point.meanMph.toFixed(3)} mph average, n=${point.samples}, SD=${point.standardDeviationMph.toFixed(3)} mph.`,
        )
      }
    } catch (error) {
      failure = error
    }
    if (token !== this.generation) return
    this.state.stage = 'stopping'
    try {
      await this.io.apply(0)
    } catch (error) {
      failure = Error(`${String(failure ?? '')} Fan zero is unverified: ${String(error)}`)
    }
    if (token !== this.generation) return
    this.state.active = false
    this.state.stage = failure ? 'error' : 'complete'
    this.state.percent = 0
    this.state.secondsRemaining = 0
    this.state.message = failure
      ? String(failure)
      : this.state.phase === 'rough'
        ? 'Coarse linear mapping saved. Run the 2 mph verification sweep next.'
        : prior.fitPass === undefined
          ? `All ${this.state.totalPoints} checks saved; measured corrections fitted and fixed. Later verification will leave this mapping unchanged.`
          : `All ${this.state.totalPoints} checks saved; the fixed wind-speed mapping is unchanged.`
    this.io.log(this.state.message)
  }
  private check(token: number, profile: WindProfile, pitotPosition: string): Snapshot {
    this.current(token)
    const s = this.ready(profile.channelId, profile.context)
    if (JSON.stringify(s.pitot.position) !== pitotPosition)
      throw Error('Pitot position changed during calibration')
    if (Math.abs((s.fan.confirmedMillivolts ?? -1) - Math.round(this.state.percent * 30)) > 0)
      throw Error('Fan output changed during calibration')
    if (speedIn(snapshotAirspeed(s, profile.channelId)!.speed, 'mph') > 80)
      throw Error('Measured speed exceeded the calibration guard of 80 mph')
    return s
  }
  private async wait(
    token: number,
    ms: number,
    stage: 'settling',
    profile: WindProfile,
    pitotPosition: string,
  ): Promise<void> {
    this.state.stage = stage
    const end = this.now() + ms
    while (this.now() < end) {
      this.check(token, profile, pitotPosition)
      this.state.secondsRemaining = Math.max(0, Math.ceil((end - this.now()) / 1000))
      await pause(100)
    }
  }
  private async average(
    token: number,
    profile: WindProfile,
    pitotPosition: string,
  ): Promise<WindPoint | null> {
    this.state.stage = 'averaging'
    const start = this.now(),
      end = start + profile.averagingSeconds * 1000
    const values: { at: number; mph: number }[] = []
    let sequence = -1,
      lastAt = start
    this.state.samples = 0
    while (this.now() < end) {
      const s = this.check(token, profile, pitotPosition),
        now = this.now()
      if (now - lastAt > 1000)
        throw Error('Sampling was interrupted for over one second; point discarded')
      const m = s.measurements[profile.channelId]!
      if (m.sequence !== sequence && s.at - m.receivedAt < 400) {
        sequence = m.sequence
        lastAt = now
        values.push({ at: now, mph: speedIn(snapshotAirspeed(s, profile.channelId)!.speed, 'mph') })
        this.state.samples = values.length
        this.state.meanMph = values.reduce((sum, p) => sum + p.mph, 0) / values.length
      }
      this.state.secondsRemaining = Math.max(0, Math.ceil((end - now) / 1000))
      await pause(100)
    }
    this.current(token)
    if (
      this.now() - end > 500 ||
      values.length < Math.ceil(profile.averagingSeconds * 3) ||
      values.at(-1)!.at - values[0]!.at < profile.averagingSeconds * 1000 - 500
    )
      throw Error('Insufficient fresh samples across the averaging window; point discarded')
    const meanMph = values.reduce((sum, p) => sum + p.mph, 0) / values.length
    const standardDeviationMph = Math.sqrt(
      values.reduce((sum, p) => sum + (p.mph - meanMph) ** 2, 0) / values.length,
    )
    const half = Math.floor(values.length / 2)
    const driftMph =
      values.slice(half).reduce((sum, p, _, a) => sum + p.mph / a.length, 0) -
      values.slice(0, half).reduce((sum, p, _, a) => sum + p.mph / a.length, 0)
    if (
      standardDeviationMph > Math.max(0.75, meanMph * 0.03) ||
      Math.abs(driftMph) > Math.max(1, meanMph * 0.02)
    )
      return null
    return {
      percent: this.state.percent,
      targetMph: this.state.targetMph,
      meanMph,
      standardDeviationMph,
      driftMph,
      samples: values.length,
      durationSeconds: profile.averagingSeconds,
      at: new Date().toISOString(),
    }
  }
}
