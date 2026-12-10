import type { Snapshot } from '../shared/model'
import type { PitotAction } from '../shared/pitot'
import {
  initialPitotMap,
  PITOT_MAP_OPTIONS,
  type PitotMapMode,
  type PitotMapPoint,
  type PitotMapState,
} from '../shared/pitot-map'
import { pitotMapContext, pitotMapGrid, pitotMapUnavailable } from '../domain/pitot-map'
import { airspeed, airspeedStatus, snapshotAirspeed, speedIn } from '../domain/measurements'

/** One owner sequences verified moves and fresh acquisition events, independent of React. */
export class PitotMap {
  private state = initialPitotMap()
  private running: Promise<void> | null = null
  private canceled = false
  private failure = ''
  private context = ''
  private collecting: {
    after: number
    sequence: number
    deviceMicros: number
    values: { pressure: number; atmosphere: number }[]
    resolve(): void
    reject(error: Error): void
  } | null = null

  constructor(
    private readonly io: {
      snapshot(): Snapshot
      move(action: PitotAction): Promise<void>
      changed(): void
      log(message: string): void
    },
  ) {}

  get active(): boolean {
    return this.state.active
  }
  snapshot(): PitotMapState {
    return structuredClone(this.state)
  }

  start(mode: PitotMapMode, channelId: string): void {
    if (this.active) throw Error('Finish or cancel the current Pitot map first.')
    if (mode !== 'crude' && mode !== 'full') throw Error('Choose Crude map or Full map.')
    const s = this.io.snapshot()
    const reason = pitotMapUnavailable(s, channelId)
    if (reason) throw Error(reason)
    this.context = pitotMapContext(s, channelId)
    this.canceled = false
    this.failure = ''
    this.state = {
      ...initialPitotMap(),
      active: true,
      stage: 'moving',
      mode,
      channelId,
      startedAt: Date.now(),
      total: pitotMapGrid(mode).length,
    }
    this.io.log(
      `Pitot ${mode} map started: ${this.state.total} points; fan output and calibration held unchanged.`,
    )
    this.running = this.run(mode).finally(() => {
      this.running = null
      this.io.changed()
    })
    this.io.changed()
  }

  /** Normal cancellation never sends M112: finish the in-flight move and queue nothing else. */
  async cancel(): Promise<void> {
    if (!this.active) return
    this.canceled = true
    this.state.stage = 'cancelling'
    this.state.message =
      this.io.snapshot().pitot.status === 'moving'
        ? 'Finishing the current move. No more points will be measured.'
        : 'Cancelling map…'
    this.collecting?.reject(Error('Map cancelled'))
    this.io.changed()
    await this.running
  }

  /** Used by existing stop/disconnect paths; never delays their own safety action. */
  interrupt(reason: string): void {
    if (!this.active || this.canceled || this.failure) return
    this.failure = reason
    this.state.stage = 'cancelling'
    this.state.message = `${reason} Finishing any current move.`
    this.collecting?.reject(Error(reason))
    this.io.changed()
  }

  private check(): Snapshot {
    if (this.canceled) throw Error('Map cancelled')
    if (this.failure) throw Error(this.failure)
    const s = this.io.snapshot()
    if (
      s.disconnecting ||
      s.emergencyStopped ||
      s.daq.state !== 'connected' ||
      s.acquisition !== 'running' ||
      !s.pitot.homed ||
      !['ready', 'moving'].includes(s.pitot.status)
    )
      throw Error(
        'Mapping stopped because an instrument disconnected, stopped, or lost its position.',
      )
    if (
      s.fan.status !== 'confirmed' ||
      s.fan.requestedMillivolts !== s.fan.confirmedMillivolts ||
      pitotMapContext(s, this.state.channelId!) !== this.context
    )
      throw Error(
        'Mapping stopped because fan output, acquisition, pressure calibration, or temperature changed.',
      )
    return s
  }

  /** Duplicate snapshots, old USB frames and travel samples can never fill a point average. */
  receive(s: Snapshot): void {
    const c = this.collecting
    if (!c || !this.active || this.canceled || this.failure) return
    if (c.values.length >= PITOT_MAP_OPTIONS[this.state.mode!].samples) return
    try {
      this.check()
      const m = s.measurements[this.state.channelId!]
      if (
        !m ||
        m.sequence <= c.sequence ||
        m.receivedAt <= c.after ||
        m.elapsedMicros <= c.deviceMicros
      )
        return
      c.sequence = m.sequence
      c.deviceMicros = m.elapsedMicros
      if (
        m.quality !== 'good' ||
        m.value === null ||
        !Number.isFinite(m.value) ||
        m.unit !== 'Pa' ||
        s.at - m.receivedAt > 500 ||
        !snapshotAirspeed(s, this.state.channelId!)
      )
        throw Error(
          `Invalid sample at X ${this.state.target!.x}, Y ${this.state.target!.y} mm. ${airspeedStatus(s, this.state.channelId!)}`,
        )
      const target = this.state.target!,
        position = s.pitot.position
      if (
        s.pitot.status !== 'ready' ||
        !position ||
        Math.abs(position.x - target.x) > 0.02 ||
        Math.abs(position.y - target.y) > 0.02
      )
        throw Error('Pitot position changed while sampling; the map was stopped.')
      c.values.push({ pressure: m.value, atmosphere: s.airspeedAtmosphere!.value! })
      this.state.samples = c.values.length
      if (c.values.length === PITOT_MAP_OPTIONS[this.state.mode!].samples) c.resolve()
    } catch (error) {
      c.reject(error instanceof Error ? error : Error(String(error)))
    }
  }

  private async sample(): Promise<PitotMapPoint> {
    const s = this.check(),
      m = s.measurements[this.state.channelId!]!
    let collection!: NonNullable<PitotMap['collecting']>
    let timeout!: ReturnType<typeof setTimeout>
    try {
      await new Promise<void>((resolve, reject) => {
        collection = {
          after: Date.now(),
          sequence: m.sequence,
          deviceMicros: m.elapsedMicros,
          values: [],
          resolve,
          reject,
        }
        this.collecting = collection
        timeout = setTimeout(
          () =>
            reject(
              Error(
                `No complete set of fresh pressure samples at X ${this.state.target!.x}, Y ${this.state.target!.y} mm. Check DAQ acquisition.`,
              ),
            ),
          5000,
        )
      })
      this.check()
      const count = collection.values.length
      const pressurePa = collection.values.reduce((sum, p) => sum + p.pressure, 0) / count
      const atmosphereKpa = collection.values.reduce((sum, p) => sum + p.atmosphere, 0) / count
      const measured = airspeed(pressurePa, atmosphereKpa, s.roomTemperatureC)
      if (!measured) throw Error('The averaged pressure cannot produce a valid airspeed.')
      return {
        ...this.state.target!,
        pressurePa,
        atmosphereKpa,
        samples: count,
        temperatureC: s.roomTemperatureC,
        mph: speedIn(measured.speed, 'mph'),
        elapsedSeconds: (Date.now() - this.state.startedAt!) / 1000,
      }
    } finally {
      clearTimeout(timeout)
      this.collecting = null
    }
  }

  private async run(mode: PitotMapMode): Promise<void> {
    const watchdog = setInterval(() => {
      try {
        this.check()
      } catch (error) {
        this.interrupt(error instanceof Error ? error.message : String(error))
      }
    }, 200)
    try {
      for (const point of pitotMapGrid(mode)) {
        this.check()
        this.state.target = point
        this.state.stage = 'moving'
        this.state.samples = 0
        this.io.changed()
        // actPitot resolves only after M400 and a matching M114 for all safe-speed segments.
        await this.io.move({ type: 'move', ...point })
        this.check()
        this.state.stage = 'sampling'
        this.io.changed()
        this.state.points.push(await this.sample())
      }
      this.check()
      this.state.stage = 'complete'
      this.state.finishedAt = Date.now()
      this.state.message = `${this.state.total} points measured. CSV is ready to save.`
      this.io.log(`Pitot ${mode} map complete: ${this.state.total} averaged pressure measurements.`)
    } catch (error) {
      if (this.canceled) {
        this.state = initialPitotMap()
        this.io.log('Pitot map cancelled after the current move; partial results cleared.')
      } else {
        this.state.stage = 'error'
        this.state.finishedAt = Date.now()
        this.state.message =
          this.failure || (error instanceof Error ? error.message : String(error))
        this.io.log(this.state.message)
      }
    } finally {
      clearInterval(watchdog)
      this.state.active = false
    }
  }
}
