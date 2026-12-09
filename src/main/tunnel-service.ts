import {
  CHANNELS,
  channelLabel,
  type Action,
  type Calibration,
  type Diagnostic,
  type Snapshot,
  type Measurement,
  type DaqState,
} from '../shared/model'
import { actionSchema } from '../shared/validation'
import { DaqDecoder, DeviceClock, acquisitionCommand } from '../domain/protocol'
import { fitCalibration, qualityAt, transform } from '../domain/measurements'
import { Recorder } from '../infrastructure/recording'
import type { CalibrationStore, SessionRecorder } from '../shared/storage'
import { hexOf, previewText, viewOf } from '../infrastructure/bytes'
import { SerialDaqTransport, type DaqTransport } from '../infrastructure/serial'
import { FanOutput } from './fan-output'
import { FanRequestSupersededError, isFanZeroConfirmed } from '../domain/fan'
import { PitotService } from './pitot-service'
import { pitotActionSchema } from '../shared/pitot'
import { calibrationSchema } from '../shared/calibration'
import { PressureTare, PRESSURE_TARE_WINDOW_MS } from '../domain/pressure-tare'
import { stingCalibration } from '../domain/sting'
import { StingTare } from '../domain/sting-tare'

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
type PressureBaseline = {
  at: number
  offsets: Record<string, number>
  versions: Record<string, number>
  generation: number
}
const initialDaq = (): DaqState => ({
  state: 'disconnected',
  path: null,
  baudRate: 115200,
  requestedFormat: 'binary',
  format: 'binary',
  receivedBytes: 0,
  sentBytes: 0,
  lastReceivedAt: null,
  error: null,
  wireLog: [],
})

/** Owns the session. React never owns acquisition, serial state, or files. */
export class TunnelService {
  readonly pitot: PitotService
  private pitotStop: Promise<void> = Promise.resolve()
  readonly recorder: SessionRecorder
  private decoder = new DaqDecoder()
  private clock = new DeviceClock()
  private measurements: Record<string, Measurement> = {}
  private pressureTare = new PressureTare()
  private stingTare = new StingTare()
  private lastGoodAtmosphere: Measurement | null = null
  private pressureSettlingUntil: number | null = null
  private calibrations: Record<string, Calibration> = {}
  private diagnostics: Diagnostic[] = []
  private diagnosticId = 0
  private sequence = 0
  private frameCount = 0
  private acquisition: Snapshot['acquisition'] = 'stopped'
  private periodMs = 100
  private roomTemperatureC = 22
  private actionQueue: Promise<void> = Promise.resolve()
  private disposed = false
  private disconnecting = false
  private disconnectPromise: Promise<void> | null = null
  private clockFault = false
  private emergencyStopped = false
  private fanRevision = 0
  private lastTransmitAt = 0
  private readonly fan: FanOutput
  private sourceVersion = 0
  private daq = initialDaq()
  private transport: DaqTransport | null = null
  private wireSequence = 0
  private noDataTimer: ReturnType<typeof setTimeout> | undefined
  private recoveryBlock: string | null = null
  constructor(
    private readonly settings: CalibrationStore,
    private readonly options: {
      recorder?: SessionRecorder
      onMeasurements?: () => void
      transportFactory?: () => DaqTransport
      commandSpacingMs?: number
      fanAckTimeoutMs?: number
      pitotOptions?: ConstructorParameters<typeof PitotService>[0]
    } = {},
  ) {
    this.recorder = options.recorder ?? new Recorder()
    this.fan = new FanOutput((command) => this.transmit(command), options.fanAckTimeoutMs)
    this.pitot = new PitotService(options.pitotOptions, (message) =>
      this.diagnostic('info', message),
    )
  }
  async initialize(): Promise<void> {
    try {
      this.calibrations = await this.settings.load()
    } catch (error) {
      this.diagnostic(
        'error',
        `Saved hardware calibration could not be loaded: ${String(error)}. Defaults used.`,
      )
    }
    this.diagnostic(
      'info',
      'DAQ ready. Connect a board to receive binary measurements; no data is generated while disconnected.',
    )
  }
  snapshot(now = Date.now()): Snapshot {
    const measurements = Object.fromEntries(
      Object.entries(this.measurements).map(([id, m]) => [
        id,
        { ...m, quality: qualityAt(m, now, Math.max(1000, this.periodMs * 3)) },
      ]),
    )
    return structuredClone({
      stingTare: Object.fromEntries(
        CHANNELS.filter((c) => c.bank === 2).map((c) => [
          c.id,
          this.stingTareAvailability(c.id, now),
        ]),
      ),
      disconnecting: this.disconnecting,
      pitot: this.pitot.snapshot(),
      fan: this.fan.snapshot(),
      pressureTare: {
        sources: this.pressureTareAvailability(['press1', 'press2'], now),
        array: this.pressureTareAvailability(
          CHANNELS.filter((c) => c.bank === 6).map((c) => c.id),
          now,
        ),
      },
      at: now,
      airspeedAtmosphere:
        this.daq.state === 'connected' &&
        this.lastGoodAtmosphere &&
        now - this.lastGoodAtmosphere.receivedAt <= 2000
          ? this.lastGoodAtmosphere
          : null,
      pressureSettlingUntil: this.pressureSettlingUntil,
      emergencyStopped: this.emergencyStopped,
      mode: 'hardware',
      sourceVersion: this.sourceVersion,
      daq: { ...this.daq, format: this.decoder.format },
      acquisition: this.acquisition,
      samplePeriodMs: this.periodMs,
      measurements,
      diagnostics: this.diagnostics,
      frameCount: this.frameCount,
      recording: {
        active: this.recorder.active,
        path: this.recorder.path,
        rows: this.recorder.rows,
        error: this.recorder.error,
      },
      calibrations: this.calibrations,
      roomTemperatureC: this.roomTemperatureC,
    })
  }
  diagnostic(level: Diagnostic['level'], message: string): void {
    const event = { id: ++this.diagnosticId, at: Date.now(), level, message }
    this.diagnostics = [...this.diagnostics.slice(-99), event]
    this.recorder.append({ type: 'diagnostic', ...event })
  }
  automaticRecoveryBlock(): string | null {
    return this.recoveryBlock
  }
  /** Restart only the sensor stream at the existing rate. Never change output or calibration. */
  recoverDaq(reopen?: { path: string; baudRate: number }): Promise<void> {
    const source = this.sourceVersion
    const operation = this.actionQueue
      .catch(() => {})
      .then(async () => {
        const s = this.snapshot()
        if (
          source !== this.sourceVersion ||
          this.disposed ||
          this.disconnecting ||
          s.emergencyStopped
        )
          throw Error('DAQ recovery canceled because the session changed.')
        if (this.recoveryBlock) throw Error(this.recoveryBlock)
        if (
          s.recording.active ||
          ['moving', 'homing', 'connecting'].includes(s.pitot.status) ||
          s.fan.requestedMillivolts > 0 ||
          (s.fan.confirmedMillivolts ?? 0) > 0 ||
          s.fan.status === 'sending'
        )
          throw Error(
            'DAQ recovery is waiting for zero output, idle Pitot and a completed recording.',
          )
        this.fanRevision++
        if (reopen) {
          await this.connectDaq(reopen.path, reopen.baudRate, true)
        } else {
          if (!this.transport || this.daq.state !== 'connected')
            throw Error('DAQ USB is not connected.')
          // STOP and ALL_MEASURE must be separate, paced commands. Drain old input before resetting framing.
          this.acquisition = 'stopped'
          await this.transmit(new Uint8Array([0]))
          await delay(300)
          this.decoder = new DaqDecoder()
          this.clock = new DeviceClock()
          this.clockFault = false
          this.lastGoodAtmosphere = null
          this.pressureTare.clearHistory()
          this.stingTare.clear()
          for (const m of Object.values(this.measurements)) m.quality = 'stale'
          await this.transmit(acquisitionCommand(this.periodMs * 1000))
          this.acquisition = 'running'
          this.pressureSettlingUntil = Date.now() + 2000
          this.diagnostic(
            'info',
            'Sensor stream restarted at the existing sampling rate; output, calibrations and pressure tare offsets preserved.',
          )
        }
      })
    this.actionQueue = operation
    return operation
  }
  private pressureTareAvailability(ids: string[], now: number): { ready: boolean; reason: string } {
    let reason = ''
    const fan = this.fan.snapshot()
    if (this.disconnecting) reason = 'Disconnect is in progress.'
    else if (this.daq.state !== 'connected') reason = 'Connect the DAQ to tare pressure.'
    else if (this.emergencyStopped) reason = 'Reset the command block before taring pressure.'
    else if (this.acquisition !== 'running')
      reason = 'Start acquisition and collect 3 seconds of pressure readings.'
    else if (fan.requestedMillivolts > 0 || (fan.confirmedMillivolts ?? 0) > 0)
      reason = 'Stop tunnel to tare pressure.'
    else if (!isFanZeroConfirmed(fan))
      reason =
        fan.status === 'sending'
          ? 'Waiting for the DAQ to acknowledge zero fan output.'
          : 'Verify fan zero, then collect 3 seconds of pressure readings.'
    else {
      try {
        this.pressureTare.average(ids, now, Math.min(1500, this.periodMs * 1.5 + 75))
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error)
      }
    }
    return { ready: !reason, reason }
  }
  private stingTareAvailability(id: string, now: number): { ready: boolean; reason: string } {
    let reason = ''
    if (this.daq.state !== 'connected' || this.disconnecting)
      reason = 'Connect the DAQ before taring the sting.'
    else if (this.emergencyStopped) reason = 'Reset the command stop before taring the sting.'
    else if (this.acquisition !== 'running')
      reason = 'Start acquisition and collect 3 seconds of sting readings.'
    else if (!isFanZeroConfirmed(this.fan.snapshot()))
      reason = 'Stop the tunnel and wait for confirmed zero fan output before taring the sting.'
    else if (this.calibration(id).unit !== 'N')
      reason = `${id}: force calibration in N is required before tare.`
    else {
      try {
        this.stingTare.average([id], now, Math.min(1500, this.periodMs * 1.5 + 75))
      } catch (error) {
        reason = error instanceof Error ? error.message : String(error)
      }
    }
    return { ready: !reason, reason }
  }
  private calibration(id: string): Calibration {
    return (
      this.calibrations[id] ?? {
        channelId: id,
        scale: 1,
        offset: 0,
        version: 0,
        unit: CHANNELS.find((c) => c.id === id)!.unit,
      }
    )
  }
  ingest(chunk: Uint8Array, receivedAt = Date.now()): void {
    if (!this.transport || !['connecting', 'connected'].includes(this.daq.state)) return
    this.daq.receivedBytes += chunk.length
    this.daq.lastReceivedAt = receivedAt
    this.wire('rx', chunk, receivedAt)
    const previousFrames = this.frameCount
    for (const packet of this.decoder.push(chunk)) {
      if (packet.type === 'diagnostic') {
        this.fan.message(packet.message)
        this.diagnostic(packet.level, packet.message)
        continue
      }
      // A sample clock fault must never suppress DAC acknowledgments or prevent a zero request.
      if (this.disposed || this.clockFault) continue
      let elapsedMicros: number
      try {
        elapsedMicros = this.clock.update(packet.deviceMicros)
      } catch (error) {
        this.clockFault = true
        this.acquisition = 'stopped'
        this.diagnostic('error', String(error))
        continue
      }
      this.frameCount++
      const collectPressure =
        (packet.bank === 5 || packet.bank === 6) &&
        this.acquisition === 'running' &&
        isFanZeroConfirmed(this.fan.snapshot())
      for (const channel of CHANNELS.filter((c) => c.bank === packet.bank)) {
        const raw = packet.values[channel.index]!
        const calibration = this.calibration(channel.id)
        const baseValue = transform(raw, calibration)
        if (
          packet.bank === 2 &&
          this.acquisition === 'running' &&
          isFanZeroConfirmed(this.fan.snapshot())
        )
          this.stingTare.record(channel.id, {
            at: receivedAt,
            deviceMs: elapsedMicros / 1000,
            raw: Number.isFinite(raw) ? raw : null,
            version: calibration.version,
          })
        const differential = channel.unit === 'Pa'
        if (collectPressure)
          this.pressureTare.record(channel.id, {
            at: receivedAt,
            deviceMs: elapsedMicros / 1000,
            value: baseValue,
            calibrationVersion: calibration.version,
          })
        const tareOffset = differential ? this.pressureTare.offset(channel.id) : 0
        const value = baseValue === null ? null : baseValue - tareOffset
        const measurement: Measurement = {
          channelId: channel.id,
          raw: Number.isFinite(raw) ? raw : null,
          ...(!Number.isFinite(raw)
            ? { rawSpecial: String(raw) as Measurement['rawSpecial'] }
            : {}),
          value,
          unit: calibration.unit,
          quality: value === null ? 'invalid' : 'good',
          deviceMicros: packet.deviceMicros,
          elapsedMicros,
          receivedAt,
          sequence: ++this.sequence,
          calibrationVersion: calibration.version,
          ...(differential
            ? {
                pressureTareOffset: tareOffset,
                pressureTareVersion: this.pressureTare.version(channel.id),
              }
            : {}),
        }
        this.measurements[channel.id] = measurement
        if (
          channel.id === 'abs_pressure' &&
          value !== null &&
          value > 0 &&
          measurement.unit === 'kPa'
        )
          this.lastGoodAtmosphere = measurement
        this.recorder.measurement(measurement)
      }
    }
    if (this.frameCount !== previousFrames) this.options.onMeasurements?.()
  }
  async act(input: unknown): Promise<void> {
    const action = actionSchema.parse(input)
    const requestedSource = this.sourceVersion
    let pressureBaseline: PressureBaseline | undefined
    let stingBaseline: PressureBaseline | undefined
    if (action.type === 'sting-tare') {
      const at = Date.now()
      for (const id of action.channels) {
        const status = this.stingTareAvailability(id, at)
        if (!status.ready) throw Error(status.reason)
      }
      stingBaseline = {
        at,
        offsets: this.stingTare.average(
          action.channels,
          at,
          Math.min(1500, this.periodMs * 1.5 + 75),
        ),
        versions: Object.fromEntries(
          action.channels.map((id) => [id, this.calibration(id).version]),
        ),
        generation: this.stingTare.generation,
      }
    }
    const ids =
      action.type === 'pressure-tare'
        ? action.scope === 'array'
          ? CHANNELS.filter((c) => c.bank === 6).map((c) => c.id)
          : ['press1', 'press2']
        : action.type === 'tare' &&
            CHANNELS.some((channel) => channel.id === action.channelId && channel.unit === 'Pa')
          ? [action.channelId]
          : null
    if (ids) {
      if (this.daq.state !== 'connected') throw Error('Connect a DAQ port from Hardware first')
      if (this.acquisition !== 'running')
        throw Error('Start pressure acquisition and collect 3 seconds before tare.')
      if (!isFanZeroConfirmed(this.fan.snapshot()))
        throw Error(
          'Stop the tunnel and wait for the DAQ to acknowledge zero fan output before taring pressure.',
        )
      const at = Date.now()
      pressureBaseline = {
        at,
        offsets: this.pressureTare.average(ids, at, Math.min(1500, this.periodMs * 1.5 + 75)),
        versions: Object.fromEntries(ids.map((id) => [id, this.calibration(id).version])),
        generation: this.pressureTare.generation,
      }
    }
    // Latch immediately, ahead of queued connection/start actions and any await.
    if (action.type === 'emergency-stop') {
      this.pitotStop = this.pitot
        .stop()
        .catch((error) =>
          this.diagnostic(
            'error',
            `Pitot stop: ${String(error)}. Use physical motor power cutoff.`,
          ),
        )
      if (!this.emergencyStopped) {
        this.emergencyStopped = true
        this.diagnostic(
          'warning',
          'Emergency Stop latched: requesting DAC zero and blocking nonzero output. Physical VFD Stop remains necessary; incoming measurements may continue.',
        )
      }
    }
    const revision =
      action.type === 'fan-output' || action.type === 'emergency-stop'
        ? ++this.fanRevision
        : this.fanRevision
    const operation = this.actionQueue
      .catch(() => {})
      .then(async () => {
        if (this.disposed) throw new Error('Session is closing')
        if (
          action.type === 'fan-output' &&
          action.percent > 0 &&
          requestedSource !== this.sourceVersion
        )
          throw new Error('DAQ connection changed; apply the fan percentage again')
        if (action.type === 'fan-output' && action.percent > 0 && revision !== this.fanRevision)
          throw new Error('Fan request superseded by a newer request or stop')
        if ((pressureBaseline || stingBaseline) && requestedSource !== this.sourceVersion)
          throw Error(
            `DAQ connection changed. Collect 3 seconds and retry ${stingBaseline ? 'sting' : 'pressure'} tare.`,
          )
        await this.perform(action, pressureBaseline, stingBaseline)
      })
    this.actionQueue = operation
    return operation
  }
  private async perform(
    action: Action,
    pressureBaseline?: PressureBaseline,
    stingBaseline?: PressureBaseline,
  ): Promise<void> {
    const zeroOutput = action.type === 'fan-output' && action.percent === 0
    if (
      this.disconnecting &&
      !zeroOutput &&
      !['emergency-stop', 'daq-disconnect'].includes(action.type)
    )
      throw Error('Disconnect is in progress; wait before sending commands')
    if (
      this.emergencyStopped &&
      !zeroOutput &&
      !['emergency-stop', 'emergency-reset', 'daq-disconnect'].includes(action.type)
    )
      throw new Error('Emergency Stop is latched. Reset it before sending commands.')
    if (
      ![
        'emergency-stop',
        'emergency-reset',
        'daq-connect',
        'daq-disconnect',
        'sting-preset',
      ].includes(action.type) &&
      this.daq.state !== 'connected'
    )
      throw new Error('Connect a DAQ port from Hardware first')
    switch (action.type) {
      case 'emergency-stop':
        try {
          if (this.transport && this.daq.state === 'connected') await this.setFanOutput(0)
          else
            this.diagnostic(
              'warning',
              'No connected DAQ to verify zero. Use the physical VFD Stop.',
            )
        } finally {
          await this.pitotStop
        }
        break
      case 'fan-output':
        try {
          await this.setFanOutput(action.percent)
        } catch (error) {
          if (error instanceof FanRequestSupersededError) throw error
          if (action.percent > 0 && this.transport && this.daq.state === 'connected') {
            this.emergencyStopped = true
            this.fanRevision++
            await this.setFanOutput(0).catch((stopError) =>
              this.diagnostic(
                'error',
                `DAC zero could not be verified: ${String(stopError)}. Use the physical VFD Stop.`,
              ),
            )
          }
          throw error
        }
        break
      case 'emergency-reset':
        this.emergencyStopped = false
        this.diagnostic(
          'info',
          'Command block reset. No board command was sent; reapply a percentage explicitly to request fan output.',
        )
        break
      case 'daq-connect':
        this.recoveryBlock = null
        await this.connectDaq(action.path, action.baudRate)
        break
      case 'daq-disconnect':
        await this.disconnectDaq()
        break
      case 'acquisition':
        if (action.running && this.clockFault)
          throw new Error('Device clock fault. Restart the application to begin a new session.')
        this.pressureTare.clearHistory()
        this.stingTare.clear()
        this.periodMs = action.periodMs
        if (!this.transport || this.daq.state !== 'connected')
          throw new Error('Connect a DAQ port from Hardware first')
        await this.transmit(
          action.running ? acquisitionCommand(this.periodMs * 1000) : new Uint8Array([0]),
        )
        this.acquisition = action.running ? 'running' : 'stopped'
        if (action.running) this.pressureSettlingUntil = Date.now() + 2000
        this.diagnostic('info', `DAQ acquisition ${this.acquisition} (${this.periodMs} ms).`)
        break
      case 'temperature':
        this.roomTemperatureC = action.celsius
        this.recorder.append({ type: 'temperature', celsius: action.celsius, at: Date.now() })
        break
      case 'tare':
      case 'pressure-tare': {
        if (action.type === 'tare' && !pressureBaseline) {
          if (action.channelId === 'abs_pressure')
            throw Error('Absolute pressure uses a barometer reference and cannot be tared.')
          const measurement = this.snapshot().measurements[action.channelId]
          if (!measurement || measurement.quality !== 'good' || measurement.raw === null)
            throw new Error('A fresh, valid measurement is required for tare')
          const old = this.calibration(action.channelId)
          await this.saveCalibration({
            ...old,
            offset: -measurement.raw * old.scale,
            version: old.version + 1,
          })
          break
        }
        if (!isFanZeroConfirmed(this.fan.snapshot()))
          throw Error(
            'Fan output changed. Stop the tunnel and collect 3 steady seconds before taring pressure.',
          )
        if (this.acquisition !== 'running')
          throw Error('Start pressure acquisition and collect 3 seconds before tare.')
        if (
          !pressureBaseline ||
          pressureBaseline.generation !== this.pressureTare.generation ||
          Object.entries(pressureBaseline.versions).some(
            ([id, version]) => this.calibration(id).version !== version,
          )
        )
          throw Error(
            'Pressure acquisition or calibration changed. Collect 3 seconds and retry tare.',
          )
        const { offsets } = pressureBaseline
        const ids = Object.keys(offsets)
        this.pressureTare.apply(offsets)
        for (const id of ids) {
          const m = this.measurements[id]!
          const base = m.raw === null ? null : transform(m.raw, this.calibration(id))
          this.measurements[id] = {
            ...m,
            value: base === null ? null : base - offsets[id]!,
            pressureTareOffset: offsets[id],
            pressureTareVersion: this.pressureTare.version(id),
          }
        }
        this.recorder.append({
          type: 'pressure-tare',
          at: pressureBaseline.at,
          windowMs: PRESSURE_TARE_WINDOW_MS,
          offsets,
        })
        this.diagnostic(
          'info',
          `${action.type === 'tare' ? channelLabel(action.channelId) : action.scope === 'array' ? 'All 24 backpack pressures' : 'pitot and central_ring'} tared from the previous 3 steady seconds.`,
        )
        break
      }
      case 'sting-tare': {
        if (
          !stingBaseline ||
          !isFanZeroConfirmed(this.fan.snapshot()) ||
          this.acquisition !== 'running' ||
          stingBaseline.generation !== this.stingTare.generation ||
          Object.entries(stingBaseline.versions).some(
            ([id, version]) => this.calibration(id).version !== version,
          )
        )
          throw Error(
            'Fan output, acquisition or sting calibration changed. Collect 3 seconds and retry tare.',
          )
        const updates = action.channels.map((id) => {
          const old = this.calibration(id)
          return {
            ...old,
            offset: -stingBaseline.offsets[id]! * old.scale,
            version: old.version + 1,
          }
        })
        // Save both force offsets atomically; an invalid axis cannot partially tare the sting.
        const next = {
          ...this.calibrations,
          ...Object.fromEntries(updates.map((c) => [c.channelId, c])),
        }
        await this.settings.save(next)
        this.calibrations = next
        this.stingTare.clear()
        for (const calibration of updates) {
          const m = this.measurements[calibration.channelId]
          if (m)
            this.measurements[calibration.channelId] = {
              ...m,
              value: m.raw === null ? null : transform(m.raw, calibration),
              calibrationVersion: calibration.version,
            }
          this.recorder.append({ type: 'calibration', at: stingBaseline.at, calibration })
        }
        this.diagnostic(
          'info',
          'Normal and axial force tared together from the previous 3 seconds of bridge readings. Calibration gains and raw counts unchanged.',
        )
        break
      }
      case 'sting-preset': {
        const updates = (['strain2', 'strain3'] as const).map((id) =>
          stingCalibration(id, this.calibration(id).version + 1),
        )
        await this.settings.save({
          ...this.calibrations,
          ...Object.fromEntries(updates.map((c) => [c.channelId, c])),
        })
        this.stingTare.clear()
        for (const calibration of updates) {
          this.calibrations[calibration.channelId] = calibration
          this.recorder.append({ type: 'calibration', at: Date.now(), calibration })
        }
        this.diagnostic(
          'info',
          'Archived installation-VI sting curves applied to strain2/strain3 in N. Verify directional assignment and known-load response; tare unloaded.',
        )
        break
      }
      case 'calibrate': {
        const fit = fitCalibration(action.points)
        await this.saveCalibration({
          channelId: action.channelId,
          ...fit,
          unit: action.unit,
          points: action.points,
          version: this.calibration(action.channelId).version + 1,
        })
        break
      }
      case 'reset-calibration':
        await this.saveCalibration({
          channelId: action.channelId,
          scale: 1,
          offset: 0,
          unit: CHANNELS.find((c) => c.id === action.channelId)!.unit,
          version: this.calibration(action.channelId).version + 1,
        })
        break
    }
  }
  private setFanOutput(percent: number): Promise<void> {
    this.pressureTare.clearHistory()
    this.stingTare.clear()
    return this.fan.setPercent(percent)
  }
  private async saveCalibration(calibration: Calibration): Promise<void> {
    const next = { ...this.calibrations, [calibration.channelId]: calibration }
    await this.settings.save(next)
    this.calibrations = next
    this.pressureTare.resetChannel(calibration.channelId)
    if (calibration.channelId.startsWith('strain')) this.stingTare.clear()
    if (calibration.channelId === 'abs_pressure') this.lastGoodAtmosphere = null
    this.recorder.append({ type: 'calibration', at: Date.now(), calibration })
    this.diagnostic(
      'info',
      `${channelLabel(calibration.channelId)} calibration v${calibration.version} saved for future samples.`,
    )
  }
  private requireSourceSwitch(): void {
    if (this.recorder.active) throw new Error('Stop recording before changing the data source')
  }
  private resetSource(): void {
    this.sourceVersion++
    this.stingTare.clear()
    this.pressureTare = new PressureTare()
    this.acquisition = 'stopped'
    this.measurements = {}
    this.lastGoodAtmosphere = null
    this.pressureSettlingUntil = null
    this.frameCount = 0
    this.sequence = 0
    this.clockFault = false
    this.clock = new DeviceClock()
    this.decoder = new DaqDecoder()
    this.daq = initialDaq()
  }
  private wire(direction: 'rx' | 'tx', chunk: Uint8Array, at = Date.now()): void {
    const preview = chunk.subarray(0, 512)
    this.daq.wireLog = [
      ...this.daq.wireLog.slice(-79),
      {
        id: ++this.wireSequence,
        at,
        direction,
        bytes: chunk.length,
        hex:
          hexOf(preview)
            .match(/.{1,2}/g)
            ?.join(' ') ?? '',
        text: previewText(preview),
        truncated: chunk.length > preview.length,
      },
    ]
    this.recorder.append({ type: 'wire', direction, receivedAt: at, hex: hexOf(chunk) })
  }
  private async transmit(data: Uint8Array): Promise<void> {
    const zeroDac = data.length === 3 && data[0] === 0x21 && data[1] === 0 && data[2] === 0
    const revision = this.fanRevision
    const wait = (this.options.commandSpacingMs ?? 250) - (Date.now() - this.lastTransmitAt)
    if (wait > 0) await delay(wait)
    if (data[0] === 0x21 && !zeroDac && revision !== this.fanRevision)
      throw new FanRequestSupersededError('Fan request superseded before transmission')
    // Recheck after pacing; Emergency Stop can latch during this await.
    if (this.emergencyStopped && !zeroDac)
      throw new Error('Emergency Stop blocks outgoing board commands except DAC zero')
    if (this.disconnecting && !zeroDac && data[0] !== 0)
      throw Error('Disconnect blocks outgoing commands except stop and DAC zero')
    if (!(
      (data[0] === 0 && data.length === 1) ||
      (data[0] === 1 && data.length === 5) ||
      (data[0] === 0x21 && data.length === 3 && viewOf(data).getUint16(1, false) <= 3000)
    ))
      throw new Error('Unsupported live DAQ command')
    if (!this.transport) throw new Error('DAQ serial port is not connected')
    this.wire('tx', data)
    this.lastTransmitAt = Date.now()
    try {
      await this.transport.write(data)
      this.daq.sentBytes += data.length
    } catch (error) {
      this.transportLost(error instanceof Error ? error : new Error(String(error)))
      throw error
    }
  }
  private markDisconnected(): void {
    this.pressureTare.clearHistory()
    this.stingTare.clear()
    this.fan.reset()
    this.acquisition = 'stopped'
    for (const measurement of Object.values(this.measurements)) measurement.quality = 'stale'
    if (this.noDataTimer) clearTimeout(this.noDataTimer)
    void this.recorder.stop().catch((error) => this.diagnostic('error', String(error)))
  }
  private transportLost(error: Error): void {
    if (this.daq.state === 'error') return
    const transport = this.transport
    const s = this.snapshot()
    if (s.fan.requestedMillivolts > 0 || (s.fan.confirmedMillivolts ?? 0) > 0 || s.recording.active)
      this.recoveryBlock =
        'DAQ connection was lost during an active run. Stop the equipment and use Reconnect to verify zero; automatic recovery will not resume that run.'
    this.transport = null
    this.markDisconnected()
    this.daq.state = 'error'
    this.daq.error = error.message
    this.diagnostic('error', `DAQ connection lost: ${error.message}`)
    void transport?.close().catch(() => {})
  }
  private async disconnectDaq(keepOnZeroFailure = false): Promise<void> {
    let failure: unknown
    if (this.transport && this.daq.state === 'connected' && !this.emergencyStopped) {
      try {
        await this.setFanOutput(0)
        await this.transmit(new Uint8Array([0]))
      } catch (error) {
        failure = error
      }
    }
    if (this.transport && this.daq.state === 'connected' && this.emergencyStopped) {
      try {
        await this.setFanOutput(0)
      } catch (error) {
        failure = error
      }
    }
    if (failure && keepOnZeroFailure && this.transport && this.daq.state === 'connected')
      throw Error(
        `Fan zero is unverified; DAQ kept connected for a zero retry. Use the physical VFD Stop. ${String(failure)}`,
      )
    const transport = this.transport
    this.transport = null
    try {
      await transport?.close()
    } finally {
      this.markDisconnected()
      this.daq.state = failure ? 'error' : 'disconnected'
      if (failure) this.daq.error = String(failure)
    }
    if (failure) throw failure
  }
  private async connectDaq(path: string, baudRate: number, preserveTare = false): Promise<void> {
    this.requireSourceSwitch()
    await this.disconnectDaq()
    const tare = this.pressureTare
    this.resetSource()
    if (preserveTare) {
      this.pressureTare = tare
      this.pressureTare.clearHistory()
      this.stingTare.clear()
    }
    this.daq = { ...initialDaq(), state: 'connecting', path, baudRate }
    const transport = this.options.transportFactory?.() ?? new SerialDaqTransport()
    this.transport = transport
    try {
      await transport.open(
        { path, baudRate },
        {
          data: (chunk) => {
            if (this.transport === transport) this.ingest(chunk)
          },
          error: (error) => {
            if (this.transport === transport) this.transportLost(error)
          },
          close: () => {
            if (this.transport === transport)
              this.transportLost(new Error('Serial port closed or USB device was disconnected'))
          },
        },
      )
      if (this.transport !== transport) throw new Error('DAQ disconnected during startup')
      this.daq.state = 'connected'
      await delay(250)
      // Begin every connection at acknowledged zero; never restore a previous percentage.
      let zeroVerified = false
      try {
        await this.setFanOutput(0)
        zeroVerified = true
      } catch (error) {
        // A missing DAC acknowledgment is a fan fault, not proof of lost USB or VFD state.
        if (this.transport !== transport || this.daq.state !== 'connected') throw error
        this.diagnostic(
          'warning',
          `Fan output unavailable: ${String(error)}. Sensor acquisition will continue; fan controls stay disabled.`,
        )
      }
      // ALL_MEASURE resets all bank states itself. Do not queue a preceding STOP:
      // the firmware reads all pending bytes as one command's arguments during startup.
      await this.transmit(acquisitionCommand(this.periodMs * 1000))
      this.acquisition = 'running'
      this.pressureSettlingUntil = Date.now() + 2000
      this.diagnostic(
        'info',
        `DAQ ${path} connected at ${baudRate} baud, 8N1. ${zeroVerified ? 'DAC zero verified.' : 'DAC zero unverified; fan controls disabled.'} Binary sensor acquisition started independently of VFD run state.`,
      )
      this.noDataTimer = setTimeout(() => {
        if (
          this.daq.state === 'connected' &&
          this.acquisition === 'running' &&
          this.frameCount === 0
        )
          this.diagnostic(
            'warning',
            `No decoded measurements after 4 seconds (${this.daq.receivedBytes} bytes received). Inspect Raw serial and response format.`,
          )
      }, 4000)
    } catch (error) {
      this.transportLost(error instanceof Error ? error : new Error(String(error)))
      throw error
    }
  }
  async dispose(): Promise<void> {
    this.disposed = true
    await this.pitot.disconnect().catch((error) => this.diagnostic('error', String(error)))
    await this.actionQueue.catch(() => {})
    this.acquisition = 'stopped'
    try {
      await this.disconnectDaq()
    } finally {
      await this.recorder.stop()
    }
  }
  /** Explicit browser shutdown. Stop wins over unsent nonzero work immediately. */
  disconnectAll(): Promise<void> {
    if (this.disconnectPromise) return this.disconnectPromise
    this.disconnecting = true
    this.fanRevision++
    const unavailableDaq = this.daq.state === 'error'
    // Cancel motion now, independently of a DAC acknowledgment or the DAQ queue.
    const pitotClosing = this.pitot.disconnect()
    const daqClosing = this.actionQueue
      .catch(() => {})
      .then(async () => {
        try {
          await this.disconnectDaq(true)
        } finally {
          await this.recorder.stop()
        }
      })
    this.actionQueue = daqClosing
    this.disconnectPromise = Promise.allSettled([daqClosing, pitotClosing])
      .then((results) => {
        const errors = results.flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []))
        if (errors.length) throw Error(errors.join(' '))
        if (unavailableDaq)
          throw Error(
            'USB connections released and recordings finalized, but the DAQ was unavailable to verify fan zero. Use the physical VFD Stop.',
          )
        this.diagnostic(
          'info',
          'Disconnect completed: connected DAQ acknowledged zero, recordings finalized, USB connections released.',
        )
      })
      .finally(() => {
        this.disconnecting = false
        this.disconnectPromise = null
      })
    return this.disconnectPromise
  }
  async importCalibrations(input: unknown): Promise<void> {
    if (
      this.disconnecting ||
      this.disposed ||
      this.daq.state !== 'disconnected' ||
      this.recorder.active
    )
      throw Error('Disconnect the DAQ before importing calibrations')
    const next = calibrationSchema.parse(input)
    await this.settings.save(next)
    this.calibrations = next
    this.lastGoodAtmosphere = null
    this.diagnostic('info', 'Hardware calibrations imported for future measurements.')
  }
  async actPitot(input: unknown): Promise<void> {
    const action = pitotActionSchema.parse(input)
    if (this.disposed) throw Error('Session is closing')
    if (this.disconnecting && !['stop', 'disconnect'].includes(action.type))
      throw Error('Disconnect is in progress; wait before operating the Pitot')
    if (this.emergencyStopped && !['stop', 'disconnect'].includes(action.type))
      throw Error('Reset Emergency Stop before operating the Pitot')
    await this.pitot.act(action)
  }
}
