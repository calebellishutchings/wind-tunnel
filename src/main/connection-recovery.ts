import type { PortInfo, Snapshot } from '../shared/model'
import type { Instrument, RecoverySnapshot, RecoveryStatus } from '../shared/recovery'
import { isDaqPort } from '../shared/daq-device'
import { isPitotPort } from '../shared/pitot'

const MAX_ATTEMPTS = 3
type Track = {
  enabled: boolean
  attempts: number
  streamAttempts: number
  zeroAttempts: number
  nextAt: number
  badSince: number
  goodSince: number
  probeAt: number
  hadHealthySession: boolean
}
const track = (): Track => ({
  enabled: true,
  attempts: 0,
  streamAttempts: 0,
  zeroAttempts: 0,
  nextAt: 0,
  badSince: 0,
  goodSince: 0,
  probeAt: 0,
  hadHealthySession: false,
})
const idle = (): RecoveryStatus => ({ phase: 'idle', message: '', attempt: 0 })

/** Finite, serialized recovery of existing USB sessions. Never invent data or replay output/moves. */
export class ConnectionRecovery {
  private tracks = { daq: track(), pitot: track() }
  private states: RecoverySnapshot = { daq: idle(), pitot: idle() }
  private inventory: PortInfo[] = []
  private inventoryDirty = true
  private nextInventoryAt = 0
  private busy = false
  private acquisitionWanted = true
  private revision = 0
  constructor(
    private readonly io: {
      snapshot: () => Snapshot
      requiredChannels: () => string[]
      ports: () => Promise<PortInfo[]>
      paused: () => boolean
      blocked: (kind: Instrument) => string | null
      connectDaq: (port: PortInfo, reopen: boolean) => Promise<void>
      restartStream: () => Promise<void>
      verifyZero: () => Promise<void>
      connectPitot: () => Promise<void>
      probePitot: () => Promise<void>
      log: (message: string) => void
    },
  ) {}
  snapshot(): RecoverySnapshot {
    return structuredClone(this.states)
  }
  isRecovering(kind: Instrument): boolean {
    return this.states[kind].phase === 'recovering'
  }
  manual(kind: Instrument, enabled: boolean) {
    this.revision++
    this.tracks[kind] = { ...track(), enabled }
    this.set(
      kind,
      enabled ? 'idle' : 'paused',
      enabled ? '' : 'Automatic connection paused after Disconnect.',
    )
    if (enabled) this.wake()
  }
  acquisition(running: boolean) {
    this.acquisitionWanted = running
    this.tracks.daq.badSince = 0
    if (running) this.tracks.daq.nextAt = Date.now() + 5000
  }
  wake(reset = false) {
    this.inventoryDirty = true
    if (reset)
      for (const kind of ['daq', 'pitot'] as const) {
        const enabled = this.tracks[kind].enabled
        this.tracks[kind] = { ...track(), enabled }
        if (enabled) this.set(kind, 'idle', '')
      }
  }
  private set(kind: Instrument, phase: RecoveryStatus['phase'], message: string, attempt = 0) {
    const old = this.states[kind]
    if (old.phase === phase && old.message === message && old.attempt === attempt) return
    this.states[kind] = { phase, message, attempt }
    if (message && phase !== 'paused') this.io.log(message)
  }
  private resetIfHealthy(kind: Instrument, now: number) {
    const t = this.tracks[kind]
    t.badSince = 0
    t.goodSince ||= now
    t.hadHealthySession = true
    if (now - t.goodSince >= 30000) {
      t.attempts = t.streamAttempts = t.zeroAttempts = 0
    }
    this.set(kind, 'idle', '')
  }
  private idleReason(s: Snapshot): string {
    if (s.emergencyStopped) return 'Automatic recovery is paused while the command stop is latched.'
    if (s.recording.active) return 'Automatic recovery will wait until recording is finalized.'
    if (
      s.fan.requestedMillivolts > 0 ||
      (s.fan.confirmedMillivolts ?? 0) > 0 ||
      s.fan.status === 'sending'
    )
      return 'Automatic recovery will wait for zero tunnel output; it will not interrupt or resume a run.'
    if (['moving', 'homing', 'connecting'].includes(s.pitot.status))
      return 'Automatic recovery is waiting for the Pitot controller to finish.'
    return ''
  }
  private async attempt(
    kind: Instrument,
    message: string,
    n: number,
    operation: () => Promise<void>,
  ) {
    this.set(kind, 'recovering', `${message} (${n}/${MAX_ATTEMPTS}).`, n)
    const revision = this.revision
    try {
      await operation()
    } catch (error) {
      this.io.log(`${message}: ${error instanceof Error ? error.message : String(error)}`)
      this.inventoryDirty = true
    } finally {
      if (revision === this.revision) {
        this.tracks[kind].nextAt = Date.now() + Math.max(5000, Math.min(20000, 2000 * 2 ** (n - 1)))
        this.tracks[kind].badSince = 0
        this.set(
          kind,
          'waiting',
          `Checking ${kind === 'daq' ? 'DAQ readings' : 'Pitot connection'} after recovery.`,
          n,
        )
      }
    }
  }
  async tick(): Promise<void> {
    if (this.busy || this.io.paused()) return
    this.busy = true
    try {
      if (this.inventoryDirty || Date.now() >= this.nextInventoryAt) {
        this.inventoryDirty = false
        this.nextInventoryAt = Date.now() + 2000
        try {
          const previous = this.inventory
          this.inventory = await this.io.ports()
          for (const kind of ['daq', 'pitot'] as const) {
            const matches = kind === 'daq' ? isDaqPort : isPitotPort
            const before = previous
                .filter(matches)
                .map((p) => `${p.path}:${p.connectionVersion ?? 0}`)
                .sort()
                .join(','),
              after = this.inventory
                .filter(matches)
                .map((p) => `${p.path}:${p.connectionVersion ?? 0}`)
                .sort()
                .join(',')
            const samePaths =
              previous
                .filter(matches)
                .map((p) => p.path)
                .sort()
                .join(',') ===
              this.inventory
                .filter(matches)
                .map((p) => p.path)
                .sort()
                .join(',')
            // A new loss after a working session gets a fresh budget. Repeated
            // failures before a session ever becomes healthy must remain bounded.
            if (
              after &&
              before !== after &&
              this.tracks[kind].enabled &&
              (!samePaths || this.tracks[kind].hadHealthySession)
            ) {
              this.tracks[kind] = track()
              this.set(kind, 'idle', '')
            }
          }
        } catch (error) {
          this.inventory = []
          for (const kind of ['daq', 'pitot'] as const)
            if (this.tracks[kind].enabled)
              this.set(
                kind,
                'waiting',
                `USB discovery unavailable: ${error instanceof Error ? error.message : String(error)}`,
              )
          return
        }
      }
      await this.daq()
      if (!this.io.paused()) await this.pitot()
    } catch (error) {
      this.io.log(`Connection recovery: ${String(error)}`)
    } finally {
      this.busy = false
    }
  }
  private async daq() {
    const t = this.tracks.daq,
      s = this.io.snapshot(),
      now = Date.now()
    if (!t.enabled) return
    const ports = this.inventory.filter(isDaqPort)
    const port =
      ports.find((p) => p.path === s.daq.path) ?? (ports.length === 1 ? ports[0] : undefined)
    if (!port) {
      this.set(
        'daq',
        'waiting',
        ports.length
          ? 'Multiple DAQ boards found. Select the board once in DAQ Settings.'
          : 'DAQ USB is absent or not authorized in this browser. Checking authorized ports automatically; no connection attempts while absent. Device permission is in DAQ Settings.',
      )
      return
    }
    if (s.daq.state === 'connecting' || now < t.nextAt) return
    if (s.daq.state === 'connected' && !this.acquisitionWanted) {
      this.set(
        'daq',
        'paused',
        'Acquisition was stopped by the user. Automatic recovery will not restart it.',
      )
      return
    }
    let issue = s.daq.state !== 'connected' ? 'DAQ connection unavailable' : ''
    if (
      !issue &&
      (!s.airspeedAtmosphere ||
        this.io.requiredChannels().some((id) => {
          const m = s.measurements[id]
          return !m || m.quality !== 'good' || m.raw === null
        }))
    )
      issue = 'DAQ sensor samples are missing, stale or invalid'
    if (!issue && s.acquisition !== 'running') issue = 'DAQ acquisition stopped unexpectedly'
    if (!issue && s.fan.requestedMillivolts === 0 && s.fan.status !== 'confirmed')
      issue = 'DAQ zero-output acknowledgment is missing'
    if (!issue) {
      this.resetIfHealthy('daq', now)
      return
    }
    t.goodSince = 0
    t.badSince ||= now
    if (s.daq.state === 'connected' && now - t.badSince < Math.max(5000, s.samplePeriodMs * 5))
      return
    const blocked = this.io.blocked('daq') || this.idleReason(s)
    if (blocked) {
      this.set('daq', 'paused', blocked)
      return
    }
    if (
      s.daq.state === 'connected' &&
      s.fan.requestedMillivolts === 0 &&
      s.fan.status === 'error' &&
      t.zeroAttempts < MAX_ATTEMPTS
    ) {
      await this.attempt(
        'daq',
        'Verifying the existing zero-output request',
        ++t.zeroAttempts,
        this.io.verifyZero,
      )
      return
    }
    if (s.daq.state === 'connected' && t.streamAttempts < MAX_ATTEMPTS) {
      await this.attempt(
        'daq',
        'Restoring the DAQ sensor stream',
        ++t.streamAttempts,
        this.io.restartStream,
      )
      return
    }
    if (t.attempts < MAX_ATTEMPTS) {
      await this.attempt(
        'daq',
        'Reconnecting the DAQ at its existing baud rate',
        ++t.attempts,
        () => this.io.connectDaq(port, s.daq.state !== 'disconnected' || s.sourceVersion > 0),
      )
      return
    }
    this.set(
      'daq',
      'exhausted',
      'DAQ automatic recovery is exhausted. Check USB, power and sensor wiring, then click Reconnect. Calibration and readings were not changed.',
    )
  }
  private async pitot() {
    const t = this.tracks.pitot,
      s = this.io.snapshot(),
      now = Date.now()
    if (!t.enabled) return
    const ports = this.inventory.filter(isPitotPort)
    if (ports.length !== 1) {
      this.set(
        'pitot',
        'waiting',
        ports.length
          ? 'Multiple Pitot controllers found. Select one in Pitot Settings.'
          : 'Pitot USB is absent or not authorized in this browser. Checking authorized ports automatically; no connection attempts while absent. Device permission is in Pitot Settings.',
      )
      return
    }
    if (s.pitot.status === 'ready' && s.pitot.homed) {
      this.resetIfHealthy('pitot', now)
      const lastTraffic = s.pitot.transcript.at(-1)?.at ?? now
      if (now >= t.probeAt && now - lastTraffic >= 15000 && !s.emergencyStopped) {
        t.probeAt = now + 15000
        try {
          await this.io.probePitot()
        } catch (error) {
          this.io.log(`Pitot idle connection check failed: ${String(error)}`)
        }
      }
      return
    }
    t.goodSince = 0
    if (['moving', 'homing', 'connecting'].includes(s.pitot.status) || now < t.nextAt) return
    const blocked = this.io.blocked('pitot') || this.idleReason(s)
    if (blocked) {
      this.set('pitot', 'paused', blocked)
      return
    }
    if (t.attempts < MAX_ATTEMPTS) {
      await this.attempt(
        'pitot',
        'Connecting and verifying the Pitot controller',
        ++t.attempts,
        this.io.connectPitot,
      )
      return
    }
    this.set(
      'pitot',
      'exhausted',
      'Pitot automatic recovery is exhausted. Check its power/USB connection, then reconnect in Pitot. No interrupted move will be resumed.',
    )
  }
}
