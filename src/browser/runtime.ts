import type { Result, Snapshot, TunnelApi } from '../shared/model'
import type { SaveFileHandle } from '../shared/browser'
import { CHANNELS } from '../shared/model'
import { TunnelService } from '../main/tunnel-service'
import { SettingsStore } from '../infrastructure/settings'
import { Recorder, recordingCsv } from '../infrastructure/recording'
import { BrowserRecordingStorage } from '../infrastructure/browser-storage'
import { serialRegistry, SerialDaqTransport } from '../infrastructure/serial'
import { SerialPitotTransport } from '../infrastructure/pitot-serial'
import { WindCalibration } from '../main/wind-calibration'
import { percentForMph, windProfileCompatible } from '../domain/wind-speed'
import { PersistentWindProfileStore } from '../infrastructure/wind-profile-store'
import publishedWindProfile from '../config/wind-speed.json'
import { WIND_SWEEP_LIMIT_PERCENT } from '../shared/wind-speed'
import { z } from 'zod'
import { stingCsv, stingSamplesSchema } from '../domain/sting'
import { ConnectionRecovery } from '../main/connection-recovery'
import { isDaqPort } from '../shared/daq-device'
import { PitotMap } from '../main/pitot-map'
import { pitotMapCsv } from '../domain/pitot-map'

const canceled = (error: unknown) =>
  error instanceof DOMException && ['AbortError', 'NotFoundError'].includes(error.name)

/** A single browser tab owns control; viewing another tab never duplicates hardware owners. */
export class HardwareLock {
  private release: (() => void) | null = null
  private acquiring: Promise<void> | null = null
  constructor(private readonly name: string) {}
  acquire(): Promise<void> {
    if (this.acquiring) return this.acquiring
    if (this.release) return Promise.resolve()
    this.acquiring = new Promise<void>((resolve, reject) => {
      if (!navigator.locks) {
        reject(Error('This browser does not support exclusive USB control'))
        return
      }
      void navigator.locks
        .request(this.name, { ifAvailable: true }, async (lock) => {
          if (!lock) {
            reject(Error('Another wind tunnel tab owns USB control. Disconnect it first.'))
            return
          }
          const held = new Promise<void>((release) => {
            this.release = release
          })
          resolve()
          await held
        })
        .catch(reject)
    }).finally(() => {
      this.acquiring = null
    })
    return this.acquiring
  }
  unlock(): void {
    this.release?.()
    this.release = null
  }
}

export async function createBrowserRuntime(): Promise<TunnelApi> {
  const scope = import.meta.env.BASE_URL
  const recorder = new Recorder(new BrowserRecordingStorage(`ens-wind-tunnel:${scope}:recordings`))
  const settings = new SettingsStore(`ens-wind-tunnel:${scope}:hardware-calibrations`)
  const acquisitionSubscribers = new Set<(snapshot: Snapshot) => void>()
  const service = new TunnelService(settings, {
    recorder,
    onMeasurements: () => {
      if (gradient.active) gradient.receive(service.snapshot())
      if (!acquisitionSubscribers.size) return
      const snapshot = currentSnapshot()
      for (const callback of acquisitionSubscribers) {
        try {
          callback(snapshot)
        } catch (error) {
          service.diagnostic('error', `Recording sample listener failed: ${String(error)}`)
        }
      }
    },
    transportFactory: () => new SerialDaqTransport(serialRegistry),
    pitotOptions: {
      listPorts: async () => serialRegistry.pitotPorts(),
      transportFactory: () => new SerialPitotTransport(serialRegistry),
    },
  })
  const hardwareLock = new HardwareLock(`ens-wind-tunnel:${scope}:usb-owner`)
  const windKey = `ens-wind-tunnel:${scope}:wind-speed-profile`
  const windStore = new PersistentWindProfileStore(windKey, publishedWindProfile)
  const wind = new WindCalibration({
    snapshot: () => service.snapshot(),
    apply: (percent) => service.act({ type: 'fan-output', percent }),
    store: windStore,
    log: (message) => service.diagnostic('info', message),
  })
  const gradient = new PitotMap({
    snapshot: () => service.snapshot(),
    move: (action) => service.actPitot(action),
    changed: () => publish(),
    log: (message) => service.diagnostic('info', message),
  })
  const subscribers = new Set<(snapshot: Snapshot) => void>()
  let fileOperation = false
  let fileCompletion: Promise<unknown> | null = null
  let shuttingDown = false
  let connectionRevision = 0
  let hardwareRequests = 0
  let recovery: ConnectionRecovery | null = null
  let allDisconnected = false
  const monitored = { pressure: ['press1', 'press2'], sting: ['strain2', 'strain3'] }
  try {
    const axes = JSON.parse(
      localStorage.getItem(`ens-wind-tunnel:${scope}:sting-axes-v2`) ??
        localStorage.getItem(`ens-wind-tunnel:${scope}:sting-axes`) ??
        'null',
    )
    if (
      axes &&
      /^strain[1-4]$/.test(axes.normal) &&
      /^strain[1-4]$/.test(axes.axial) &&
      axes.normal !== axes.axial
    )
      monitored.sting = [axes.normal, axes.axial]
  } catch {
    /* Default wiring is used only for connection health monitoring. */
  }
  let shutdown: Promise<Result> | null = null
  const currentSnapshot = () => {
    const snapshot = service.snapshot()
    snapshot.disconnecting ||= shuttingDown
    snapshot.windSpeed = wind.snapshot()
    snapshot.pitotMap = gradient.snapshot()
    if (recovery) snapshot.recovery = recovery.snapshot()
    return snapshot
  }
  const publish = () => {
    const snapshot = currentSnapshot()
    for (const callback of subscribers) callback(snapshot)
  }
  const ownsHardware = () => {
    const s = service.snapshot()
    return s.daq.state !== 'disconnected' || s.pitot.status !== 'disconnected'
  }
  const releaseIfIdle = () => {
    if (!hardwareRequests && !ownsHardware()) hardwareLock.unlock()
  }
  async function result<T>(operation: () => Promise<T>): Promise<Result<T>> {
    try {
      return { ok: true, value: await operation() }
    } catch (error) {
      const message =
        error instanceof DOMException
          ? `${error.name}: ${error.message}`
          : error instanceof Error
            ? error.message
            : String(error)
      service.diagnostic('error', message)
      return { ok: false, error: message }
    } finally {
      publish()
      releaseIfIdle()
    }
  }
  function files<T>(operation: () => Promise<T>): Promise<T> {
    if (gradient.active) return Promise.reject(Error('Finish or cancel the Pitot map first.'))
    if (fileOperation) return Promise.reject(Error('Finish the current file operation first'))
    if (shuttingDown) return Promise.reject(Error('Disconnect is in progress'))
    fileOperation = true
    // Invoke now: file/USB choosers must be reached in the original click's activation.
    const completion = operation().finally(() => {
      fileOperation = false
      fileCompletion = null
    })
    fileCompletion = completion
    return completion
  }
  function chooseFile(name: string, extension: 'csv' | 'jsonl' | 'json'): Promise<SaveFileHandle> {
    if (!window.showSaveFilePicker) throw Error('Saving files requires desktop Edge or Chrome')
    return window.showSaveFilePicker({
      suggestedName: name,
      types: [
        {
          description: extension.toUpperCase(),
          accept: { 'text/plain': [`.${extension}`] },
        },
      ],
    })
  }
  async function save(handle: SaveFileHandle, chunks: AsyncIterable<string>): Promise<void> {
    if ((await handle.getFile()).size > 0)
      throw Error('Choose a new, empty file; existing data will not be overwritten')
    const output = await handle.createWritable()
    try {
      for await (const chunk of chunks) await output.write(chunk)
      await output.close()
    } catch (error) {
      await output.abort().catch(() => {})
      throw error
    }
  }
  function saveRecording(
    id: string | null,
    format: 'jsonl' | 'csv',
  ): Promise<Result<string | null>> {
    return result(() =>
      files(async () => {
        const selected = id ?? recorder.id
        if (!selected) throw Error('Record a run before exporting')
        if (selected === recorder.id && recorder.active)
          throw Error('Stop recording before exporting a completed run')
        // No storage await before the native picker; validation continues after it resolves.
        const name =
          id && id !== recorder.id
            ? `ENS-${id}.${format}`
            : (recorder.path ?? 'ENS-run.jsonl').replace(/\.jsonl$/i, '') + `.${format}`
        let handle: SaveFileHandle
        try {
          handle = await chooseFile(name, format)
        } catch (error) {
          if (canceled(error)) return null
          throw error
        }
        const session = (await recorder.storage.list()).find((s) => s.id === selected)
        if (!session) throw Error('The selected recording is unavailable')
        if (session.status === 'recording')
          service.diagnostic(
            'warning',
            'Exporting committed chunks of an unfinalized recording; its final samples may be missing.',
          )
        const chunks = recorder.storage.chunks(selected)
        await save(handle, format === 'csv' ? recordingCsv(chunks) : chunks)
        return name
      }),
    )
  }
  const api: TunnelApi = {
    pitotMapAct: (action) =>
      result(async () => {
        if (action.type === 'cancel') return gradient.cancel()
        const options = z
          .object({
            type: z.literal('start'),
            mode: z.enum(['crude', 'full']),
            channelId: z.string(),
          })
          .strict()
          .parse(action)
        if (
          shuttingDown ||
          fileOperation ||
          hardwareRequests > 0 ||
          wind.active ||
          recovery?.isRecovering('daq') ||
          recovery?.isRecovering('pitot')
        )
          throw Error('Wait for the current connection, calibration, or file operation to finish.')
        // Include recovery/recording interlocks in the start check as well as live acquisition.
        const session = currentSnapshot()
        if (session.recording.active) throw Error('Finish the recording before mapping.')
        gradient.start(options.mode, options.channelId)
      }),
    exportPitotMap: () =>
      result(() =>
        files(async () => {
          const csv = pitotMapCsv(gradient.snapshot())
          const name = `wind-tunnel-gradient-${new Date().toISOString().replaceAll(':', '-')}.csv`
          let handle: SaveFileHandle
          try {
            handle = await chooseFile(name, 'csv')
          } catch (error) {
            if (canceled(error)) return null
            throw error
          }
          async function* data() {
            yield csv
          }
          await save(handle, data())
          return name
        }),
      ),
    setRecoverySources(kind, ids) {
      if (
        ids.length !== 2 ||
        (kind === 'sting' && new Set(ids).size !== 2) ||
        !ids.every((id) =>
          CHANNELS.some((c) => c.id === id && (kind === 'sting' ? c.bank === 2 : c.unit === 'Pa')),
        )
      )
        return
      if (
        kind === 'pressure' &&
        gradient.active &&
        JSON.stringify(ids) !== JSON.stringify(monitored.pressure)
      )
        gradient.interrupt('Pressure sources changed; start a new map.')
      monitored[kind] = [...new Set(ids)]
    },
    exportStingSamples: (rows) =>
      result(() =>
        files(async () => {
          const validated = stingSamplesSchema.parse(rows)
          let handle: SaveFileHandle
          const name = `ENS-sting-${new Date().toISOString().replaceAll(':', '-')}.csv`
          try {
            handle = await chooseFile(name, 'csv')
          } catch (error) {
            if (canceled(error)) return null
            throw error
          }
          async function* data() {
            yield stingCsv(validated)
          }
          await save(handle, data())
          return name
        }),
      ),
    windAct(action) {
      return result(async () => {
        if (gradient.active) {
          if (action.type === 'fan-speed' && action.mph === 0)
            gradient.interrupt('Mapping stopped by the zero-speed command.')
          else throw Error('Finish or cancel the Pitot map before changing speed or calibration.')
        }
        if (shuttingDown) throw Error('Disconnect is in progress')
        if (action.type === 'wind-calibration-stop') {
          await wind.cancel()
          return
        }
        if (recovery?.isRecovering('daq') || recovery?.isRecovering('pitot'))
          throw Error(
            'Instrument connection recovery is in progress. Apply speed or start calibration after it finishes.',
          )
        if (fileOperation) throw Error('Finish the current file operation first')
        if (action.type === 'wind-calibration-start') {
          const options = z
            .object({
              type: z.literal('wind-calibration-start'),
              phase: z.enum(['rough', 'verify']),
              channelId: z.string(),
              averagingSeconds: z.union([z.literal(5), z.literal(8), z.literal(10)]),
            })
            .strict()
            .parse(action)
          await wind.start(options)
          return
        }
        const speed = z
          .object({ type: z.literal('fan-speed'), mph: z.number().finite().min(0).max(70) })
          .strict()
          .parse(action)
        if (wind.active) void wind.cancel('Sweep stopped by manual speed control.')
        const profile = wind.snapshot().profile
        if (speed.mph > 0 && (!profile || !windProfileCompatible(profile, service.snapshot())))
          throw Error(
            'Pressure calibration differs from this mapping; verify it before using mph control',
          )
        const percent = percentForMph(profile, speed.mph)
        await service.act({ type: 'fan-output', percent })
        service.diagnostic(
          'info',
          `Applied feed-forward target ${speed.mph.toFixed(1)} mph as ${percent.toFixed(3)}%; no feedback controller is running.`,
        )
      })
    },
    exportWindProfile: () =>
      result(() =>
        files(async () => {
          const profile = wind.snapshot().profile
          if (!profile) throw Error('No wind calibration has been measured yet')
          let handle: SaveFileHandle
          try {
            handle = await chooseFile('wind-speed-calibration.json', 'json')
          } catch (error) {
            if (canceled(error)) return null
            throw error
          }
          async function* data() {
            yield JSON.stringify(profile, null, 2) + '\n'
          }
          await save(handle, data())
          return 'wind-speed-calibration.json'
        }),
      ),
    importWindProfile: () =>
      result(() =>
        files(async () => {
          if (wind.active || service.snapshot().daq.state !== 'disconnected')
            throw Error('Disconnect before importing a wind-speed mapping')
          if (!window.showOpenFilePicker) throw Error('Import requires desktop Edge or Chrome')
          let handles: { getFile(): Promise<File> }[]
          try {
            handles = await window.showOpenFilePicker({
              multiple: false,
              types: [
                {
                  description: 'Wind-speed calibration',
                  accept: { 'application/json': ['.json'] },
                },
              ],
            })
          } catch (error) {
            if (canceled(error)) return
            throw error
          }
          const file = await handles[0]?.getFile()
          if (!file || file.size > 1_048_576)
            throw Error('Choose a mapping JSON file smaller than 1 MiB')
          const imported = JSON.parse(await file.text())
          if (shuttingDown || wind.active || service.snapshot().daq.state !== 'disconnected')
            throw Error('DAQ connection changed while importing the wind-speed mapping')
          await windStore.save(imported)
          await wind.initialize()
        }),
      ),
    snapshot: async () => currentSnapshot(),
    subscribeAcquisition(callback) {
      acquisitionSubscribers.add(callback)
      return () => {
        acquisitionSubscribers.delete(callback)
      }
    },
    subscribe(callback) {
      subscribers.add(callback)
      return () => {
        subscribers.delete(callback)
      }
    },
    act(action) {
      if (gradient.active) {
        if (
          action.type === 'emergency-stop' ||
          action.type === 'daq-disconnect' ||
          (action.type === 'fan-output' && action.percent === 0)
        )
          gradient.interrupt('Mapping stopped by a stop or disconnect command.')
        else
          return result(async () => {
            throw Error(
              'Finish or cancel the Pitot map before changing instrument settings or fan output.',
            )
          })
      }
      if (action.type === 'daq-connect') {
        recovery?.manual('daq', true)
        recovery?.acquisition(true)
        if (allDisconnected) {
          recovery?.manual('pitot', true)
          allDisconnected = false
        }
      } else if (action.type === 'daq-disconnect') {
        connectionRevision++
        recovery?.manual('daq', false)
      } else if (action.type === 'acquisition') recovery?.acquisition(action.running)
      if (wind.active) void wind.cancel('Sweep stopped by a manual command.')
      const requestedRevision = connectionRevision
      return result(async () => {
        if (
          (recovery?.isRecovering('daq') || recovery?.isRecovering('pitot')) &&
          action.type === 'fan-output' &&
          action.percent > 0
        )
          throw Error(
            'DAQ connection recovery is in progress. Apply the speed after recovery finishes.',
          )
        if (action.type === 'fan-output' && action.percent > WIND_SWEEP_LIMIT_PERCENT)
          throw Error('Fan output is capped at 59% for this wind tunnel')
        if (
          shuttingDown &&
          action.type !== 'emergency-stop' &&
          !(action.type === 'fan-output' && action.percent === 0)
        )
          throw Error('Disconnect is in progress')
        const connecting = action.type === 'daq-connect'
        if (connecting) hardwareRequests++
        try {
          if (connecting) {
            await hardwareLock.acquire()
            if (shuttingDown || requestedRevision !== connectionRevision)
              throw Error('Connection canceled by Disconnect')
          }
          await service.act(action)
        } finally {
          if (connecting) hardwareRequests--
        }
      })
    },
    pitotAct(action) {
      if (gradient.active) {
        if (action.type === 'stop' || action.type === 'disconnect')
          gradient.interrupt('Mapping stopped because the Pitot was stopped or disconnected.')
        else
          return result(async () => {
            throw Error('Finish or cancel the Pitot map first.')
          })
      }
      if (action.type === 'disconnect' || action.type === 'stop') {
        connectionRevision++
        recovery?.manual('pitot', false)
      } else if (action.type === 'connect') recovery?.manual('pitot', true)
      if (wind.active) void wind.cancel('Sweep stopped because the Pitot controller was operated.')
      const requestedRevision = connectionRevision
      return result(async () => {
        if (
          (recovery?.isRecovering('daq') || recovery?.isRecovering('pitot')) &&
          !['stop', 'disconnect'].includes(action.type)
        )
          throw Error(
            'Instrument connection recovery is in progress. Operate the Pitot after it finishes.',
          )
        if (shuttingDown && !['stop', 'disconnect'].includes(action.type))
          throw Error('Disconnect is in progress')
        const connecting = action.type === 'connect'
        if (connecting) hardwareRequests++
        try {
          if (connecting) {
            await serialRegistry.refresh()
            const ports = serialRegistry.pitotPorts()
            if (ports.length !== 1)
              throw Error(
                ports.length
                  ? 'Multiple Pitot controllers detected. Select one in Pitot Settings → Advanced connection settings → Choose Pitot device.'
                  : 'No authorized Pitot port is visible to this browser yet. USB discovery will keep checking automatically. If browser permission was lost, use Pitot Settings → Advanced connection settings → Choose Pitot device.',
              )
            await hardwareLock.acquire()
            if (shuttingDown || requestedRevision !== connectionRevision)
              throw Error('Connection canceled by Disconnect')
          }
          await service.actPitot(action)
        } finally {
          if (connecting) hardwareRequests--
        }
      })
    },
    requestPort(kind) {
      return result(async () => {
        if (gradient.active) throw Error('Finish or cancel the Pitot map before choosing a port.')
        if (shuttingDown) throw Error('Disconnect is in progress')
        try {
          const port = await serialRegistry.request(kind)
          recovery?.manual(kind, true)
          recovery?.wake(true)
          return port
        } catch (error) {
          if (canceled(error)) return null
          throw error
        }
      })
    },
    listPorts: () => result(() => serialRegistry.refresh()),
    startRecording: () =>
      result(() =>
        files(async () => {
          if (recovery?.isRecovering('daq') || recovery?.isRecovering('pitot'))
            throw Error('Wait for instrument connection recovery before starting a recording.')
          const session = service.snapshot()
          if (session.daq.state !== 'connected') throw Error('Connect a DAQ before recording')
          const name = `ENS-hardware-${new Date().toISOString().replaceAll(':', '-')}.jsonl`
          await recorder.start(name, {
            channels: CHANNELS,
            settings: {
              samplePeriodMs: session.samplePeriodMs,
              roomTemperatureC: session.roomTemperatureC,
              calibrations: session.calibrations,
              fan: session.fan,
              windSpeed: wind.snapshot().profile,
              daq: { path: session.daq.path, baudRate: session.daq.baudRate, format: 'binary' },
            },
            note: 'Live binary DAQ capture; recorded in this browser profile.',
          })
          if (
            shuttingDown ||
            service.snapshot().sourceVersion !== session.sourceVersion ||
            service.snapshot().daq.state !== 'connected'
          ) {
            await recorder.stop()
            throw Error('DAQ connection changed while starting recording')
          }
          // Persistent storage is requested without blocking acquisition if the browser declines.
          void navigator.storage?.persist?.().catch(() => false)
          return name
        }),
      ),
    // Finalizing IndexedDB has no file chooser. A timed recording must still finish
    // while another export dialog is open; Disconnect already finalizes the same run.
    stopRecording: () =>
      result(async () => {
        if (shutdown) await shutdown
        await recorder.stop()
      }),
    exportCsv: () => saveRecording(null, 'csv'),
    saveRecording,
    listRecordings: () => result(() => recorder.storage.list()),
    disconnect() {
      if (shutdown) return shutdown
      gradient.interrupt('Mapping stopped by Disconnect.')
      recovery?.manual('daq', false)
      recovery?.manual('pitot', false)
      allDisconnected = true
      shuttingDown = true
      void wind.cancel('Sweep stopped by Disconnect.')
      connectionRevision++
      // Service blocks/supersedes commands synchronously, before awaiting a file chooser.
      const disconnecting = service.disconnectAll()
      shutdown = result(async () => {
        const results = await Promise.allSettled([disconnecting, fileCompletion])
        await recorder.stop()
        const failure = results.find((r) => r.status === 'rejected')
        if (failure?.status === 'rejected') throw failure.reason
      }).finally(() => {
        shuttingDown = false
        shutdown = null
        publish()
      })
      publish()
      return shutdown
    },
    importCalibrations: () =>
      result(() =>
        files(async () => {
          if (service.snapshot().daq.state !== 'disconnected')
            throw Error('Disconnect the DAQ before importing calibrations')
          if (!window.showOpenFilePicker) throw Error('Import requires desktop Edge or Chrome')
          let handles: { getFile(): Promise<File> }[]
          try {
            handles = await window.showOpenFilePicker({
              multiple: false,
              types: [
                { description: 'Hardware calibrations', accept: { 'application/json': ['.json'] } },
              ],
            })
          } catch (error) {
            if (canceled(error)) return
            throw error
          }
          const file = await handles[0]?.getFile()
          if (!file || file.size > 1_048_576)
            throw Error('Choose a calibration JSON file smaller than 1 MiB')
          await service.importCalibrations(JSON.parse(await file.text()))
        }),
      ),
    exportCalibrations: () =>
      result(() =>
        files(async () => {
          let handle: SaveFileHandle
          try {
            handle = await chooseFile('hardware-calibrations.json', 'json')
          } catch (error) {
            if (canceled(error)) return null
            throw error
          }
          async function* data() {
            yield JSON.stringify(service.snapshot().calibrations, null, 2) + '\n'
          }
          await save(handle, data())
          return 'hardware-calibrations.json'
        }),
      ),
  }
  await service.initialize()
  if (settings.loadWarning) service.diagnostic('warning', settings.loadWarning)
  try {
    await wind.initialize()
  } catch (error) {
    service.diagnostic('error', `Wind-speed mapping unavailable: ${String(error)}`)
  }
  try {
    await recorder.restore()
  } catch (error) {
    service.diagnostic('error', `Recordings unavailable: ${String(error)}`)
  }
  async function withHardware(operation: () => Promise<void>): Promise<void> {
    const revision = connectionRevision
    hardwareRequests++
    try {
      await hardwareLock.acquire()
      if (shuttingDown || revision !== connectionRevision)
        throw Error('Recovery canceled by Disconnect.')
      await operation()
    } finally {
      hardwareRequests--
      releaseIfIdle()
      publish()
    }
  }
  recovery = new ConnectionRecovery({
    snapshot: () => service.snapshot(),
    requiredChannels: () => [...monitored.pressure, ...monitored.sting],
    ports: async () => {
      const ports = await serialRegistry.refresh()
      return [...ports.filter(isDaqPort), ...serialRegistry.pitotPorts()]
    },
    paused: () =>
      shuttingDown || fileOperation || hardwareRequests > 0 || wind.active || gradient.active,
    blocked: (kind) =>
      kind === 'daq' ? service.automaticRecoveryBlock() : service.pitot.automaticRecoveryBlock(),
    connectDaq: (port, reopen) =>
      withHardware(async () => {
        const baudRate = service.snapshot().daq.baudRate
        if (reopen) await service.recoverDaq({ path: port.path, baudRate })
        else await service.act({ type: 'daq-connect', path: port.path, baudRate })
      }),
    restartStream: () => service.recoverDaq(),
    verifyZero: () => service.act({ type: 'fan-output', percent: 0 }),
    connectPitot: () =>
      withHardware(async () => {
        const revision = connectionRevision
        await service.pitot.recover(
          () =>
            !shuttingDown &&
            revision === connectionRevision &&
            !service.snapshot().emergencyStopped,
        )
      }),
    probePitot: () => service.pitot.probe(),
    log: (message) => service.diagnostic('info', message),
  })
  setInterval(publish, 100)
  setInterval(() => {
    void recovery?.tick()
  }, 1000)
  navigator.serial?.addEventListener('connect', (event) => {
    serialRegistry.usbEvent(event, true)
    recovery?.wake(true)
    void recovery?.tick()
  })
  navigator.serial?.addEventListener('disconnect', (event) => {
    serialRegistry.usbEvent(event, false)
    recovery?.wake()
    void recovery?.tick()
  })
  window.addEventListener('focus', () => {
    recovery?.wake()
    void recovery?.tick()
  })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && wind.active)
      void wind.cancel('Sweep stopped because this tab was hidden.')
    if (!document.hidden) {
      recovery?.wake()
      void recovery?.tick()
    }
  })
  window.addEventListener('beforeunload', (event) => {
    if (ownsHardware() || recorder.active || service.snapshot().disconnecting || fileOperation) {
      event.preventDefault()
      event.returnValue = ''
    }
  })
  // Grant-free listing only. First-time access is always an explicit browser prompt.
  void recovery.tick()
  return api
}
