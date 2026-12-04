import { useCallback, useEffect, useState, useRef } from 'react'
import {
  Activity,
  Home as HomeIcon,
  ArrowRight,
  Scale,
  Grid2X2,
  Settings,
  Link,
  Unlink,
  Octagon,
} from 'lucide-react'
import type { Action, Result, Snapshot } from '../../shared/model'
import type { TrendPoint } from './TrendChart'
import { Panel } from './components/ui'
import { PressureGrid, ChannelTable } from './views/Measurements'
import { Home, HomeSettings, targetError } from './views/Home'
import { SettingsDialog } from './components/SettingsDialog'
import { Toast } from './components/Toast'
import { Turbine } from './components/Turbine'
import { LiveFan } from '../../domain/live-fan'
import { isDaqPort, preferredDaqPath } from '../../shared/daq-device'
import { AcquisitionPanel } from './views/AcquisitionPanel'
import { CalibrationPage } from './views/Calibration'
import { Hardware } from './views/Hardware'
import { Sessions } from './views/Sessions'
import { SensorPlots } from './views/SensorPlots'
import { PitotPage } from './views/LabViews'
import { CHANNELS } from '../../shared/model'
import type { OperatorSettings } from '../../shared/operator'
import { snapshotAirspeed } from '../../domain/measurements'
import type { PitotAction } from '../../shared/pitot'
import { StingPage } from './views/Sting'
import type { StingSample } from '../../domain/sting'

type Page =
  | 'Main'
  | 'Pitot'
  | 'Force Balance'
  | 'Pressure graphs'
  | 'Data Viewer'
  | 'Pressure array'
  | 'Calibration'
  | 'Sessions'
  | 'Hardware'
const navigation: { name: Page; label: string; icon: typeof Activity }[] = [
  { name: 'Main', label: 'Home', icon: HomeIcon },
  { name: 'Pitot', label: 'Pitot', icon: ArrowRight },
  { name: 'Force Balance', label: 'Sting', icon: Scale },
  { name: 'Pressure graphs', label: 'Pressure Graphs', icon: Activity },
  { name: 'Pressure array', label: 'Pressure Array', icon: Grid2X2 },
]
export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [startupError, setStartupError] = useState('')
  const [page, setPage] = useState<Page>('Main')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [modal, setModal] = useState<'DAQ' | 'Page' | null>(null)
  const [pageSettingsHost, setPageSettingsHost] = useState<HTMLDivElement | null>(null)
  const [settingsTab, setSettingsTab] = useState('General')
  const [authorized, setAuthorized] = useState<import('../../shared/model').PortInfo[]>([])
  const [enabled, setEnabled] = useState(false)
  const [stopping, setStopping] = useState(false)
  const autoAttempted = useRef(false)
  const [live] = useState(
    () =>
      new LiveFan(
        async (target) => {
          const result =
            target.mode === 'mph'
              ? await window.tunnel.windAct({ type: 'fan-speed', mph: target.value })
              : await window.tunnel.act({ type: 'fan-output', percent: target.value })
          if (!result.ok) throw Error(result.error)
        },
        async () => {
          setStopping(true)
          try {
            const result = await window.tunnel.act({ type: 'fan-output', percent: 0 })
            if (!result.ok) throw Error(result.error)
          } finally {
            setStopping(false)
          }
        },
        setEnabled,
        (e) => setError(String(e)),
      ),
  )
  const [pending, setPending] = useState(false)
  const [pitotPending, setPitotPending] = useState(false)
  const [history, setHistory] = useState<Record<string, TrendPoint[]>>({})
  const [forceHistory, setForceHistory] = useState<
    Record<string, (TrendPoint & { version: number })[]>
  >({})
  const [stingSamples, setStingSamples] = useState<StingSample[]>([])
  const [settings, setSettings] = useState<OperatorSettings>({
    sources: { pitot: 'press1', ring: 'press2' },
    unit: 'mph',
    requestedPercent: 0,
    fanMode: 'mph',
    requestedMph: 0,
    target: { x: 0, y: 0 },
  })
  const sourcesRef = useRef(settings.sources)
  const speedSeq = useRef<Record<string, number>>({})
  const [speedHistory, setSpeedHistory] = useState<Record<'pitot' | 'ring', TrendPoint[]>>({
    pitot: [],
    ring: [],
  })
  const onSettings = (next: OperatorSettings) => {
    if (
      next.sources.pitot !== sourcesRef.current.pitot ||
      next.sources.ring !== sourcesRef.current.ring
    ) {
      setSpeedHistory({ pitot: [], ring: [] })
      speedSeq.current = {}
    }
    if (snapshot && enabled) {
      if (next.fanMode !== settings.fanMode) return
      const changed =
        next.requestedMph !== settings.requestedMph ||
        next.requestedPercent !== settings.requestedPercent
      if (changed) {
        const issue = targetError(snapshot, next)
        if (issue) {
          setError(issue)
          return
        }
        live.update({
          mode: next.fanMode,
          value: next.fanMode === 'mph' ? next.requestedMph : next.requestedPercent,
        })
      }
    }
    sourcesRef.current = next.sources
    setSettings(next)
  }

  useEffect(() => {
    let active = true
    let sourceVersion = -1
    const update = (next: Snapshot) => {
      if (!active) return
      if (sourceVersion !== next.sourceVersion) {
        live.cancel()
        setSettings((old) => ({ ...old, requestedPercent: 0, requestedMph: 0 }))
        setHistory({})
        setForceHistory({})
        setSpeedHistory({ pitot: [], ring: [] })
        speedSeq.current = {}
        sourceVersion = next.sourceVersion
      }
      if (
        next.emergencyStopped ||
        next.disconnecting ||
        next.daq.state !== 'connected' ||
        next.windSpeed?.active ||
        next.fan.status === 'error'
      )
        live.cancel()
      if (next.emergencyStopped)
        setSettings((old) =>
          old.requestedPercent === 0 && old.requestedMph === 0
            ? old
            : { ...old, requestedPercent: 0, requestedMph: 0 },
        )
      setSnapshot(next)
      setForceHistory((old) => {
        const changed = { ...old }
        for (const m of Object.values(next.measurements).filter((m) =>
          m.channelId.startsWith('strain'),
        )) {
          const points = old[m.channelId] ?? []
          if (points.at(-1)?.at === m.receivedAt) continue
          changed[m.channelId] = [
            ...points.slice(-118),
            ...(points.length && points.at(-1)?.version !== m.calibrationVersion
              ? [{ at: m.receivedAt - 0.01, value: null, version: m.calibrationVersion }]
              : []),
            {
              at: m.receivedAt,
              value: m.quality === 'good' && m.unit === 'N' ? m.value : null,
              version: m.calibrationVersion,
            },
          ]
        }
        return changed
      })
      const added: Partial<Record<'pitot' | 'ring', TrendPoint>> = {}
      for (const kind of ['pitot', 'ring'] as const) {
        const measurement = next.measurements[sourcesRef.current[kind]]
        if (measurement && measurement.sequence !== speedSeq.current[kind]) {
          speedSeq.current[kind] = measurement.sequence
          added[kind] = {
            at: measurement.receivedAt,
            value: snapshotAirspeed(next, measurement.channelId)?.speed ?? null,
          }
        }
      }
      setSpeedHistory((old) => ({
        pitot: added.pitot
          ? [...old.pitot.filter((p) => p.at >= next.at - 300000).slice(-5999), added.pitot]
          : old.pitot,
        ring: added.ring
          ? [...old.ring.filter((p) => p.at >= next.at - 300000).slice(-5999), added.ring]
          : old.ring,
      }))
      setHistory((old) => {
        const changed = { ...old }
        for (const [id, measurement] of Object.entries(next.measurements)) {
          const points = old[id] ?? []
          if (points.at(-1)?.at === measurement.receivedAt) continue
          changed[id] = [
            ...points.slice(-119),
            {
              at: measurement.receivedAt,
              value: measurement.quality === 'stale' ? null : measurement.raw,
            },
          ]
        }
        return changed
      })
    }
    const unsubscribe = window.tunnel.subscribe(update)
    void window.tunnel
      .snapshot()
      .then(update)
      .catch((e: unknown) => setStartupError(String(e)))
    return () => {
      active = false
      unsubscribe()
    }
  }, [live])
  const run = useCallback(
    async <T,>(operation: () => Promise<Result<T>>, success?: string): Promise<T | undefined> => {
      setPending(true)
      setError('')
      setNotice('')
      try {
        const result = await operation()
        if (!result.ok) {
          setError(result.error)
          return undefined
        }
        if (success) setNotice(success)
        return result.value
      } catch (e) {
        setError(String(e))
        return undefined
      } finally {
        setPending(false)
      }
    },
    [],
  )
  const act = (action: Action) => {
    if (action.type === 'emergency-stop' || action.type === 'daq-disconnect') live.cancel()
    return run(() => window.tunnel.act(action))
  }
  const connect = useCallback(async (path: string, baudRate = 115200) => {
    const result = await window.tunnel.act({ type: 'daq-connect', path, baudRate })
    if (!result.ok) throw Error(result.error)
  }, [])
  useEffect(() => {
    if (autoAttempted.current) return
    autoAttempted.current = true
    void run(async () => {
      const ports = await window.tunnel.listPorts()
      if (!ports.ok) return ports
      setAuthorized(ports.value)
      const boards = ports.value.filter(isDaqPort)
      if (!boards.length)
        return {
          ok: false,
          error:
            'DAQ not detected. Connect the board, then click the green connect icon to grant USB access.',
        }
      const path = preferredDaqPath(boards)
      if (!path)
        return {
          ok: false,
          error: 'Multiple DAQ boards detected. Select the board in DAQ Settings → Advanced.',
        }
      await connect(path)
      return { ok: true, value: undefined }
    })
  }, [connect, run])
  useEffect(() => {
    if (!error && !notice) return
    const timer = setTimeout(() => {
      setError('')
      setNotice('')
    }, 8000)
    return () => clearTimeout(timer)
  }, [error, notice])
  useEffect(() => {
    if (snapshot?.daq.error) setError(snapshot.daq.error)
  }, [snapshot?.daq.error])
  useEffect(() => {
    const message = snapshot?.fan.error
    if (message) setError((current) => current || message)
  }, [snapshot?.fan.error])
  const reconnect = () => {
    // Begin the chooser in this click's activation, before an asynchronous port refresh.
    const selection =
      authorized.filter(isDaqPort).length === 0 ? window.tunnel.requestPort('daq') : null
    void run(async () => {
      if (selection) {
        const chosen = await selection
        if (!chosen.ok) return chosen
        if (!chosen.value)
          return {
            ok: false,
            error: 'Device selection canceled. Click the green connect icon to try again.',
          }
        await connect(chosen.value.path)
      } else {
        const ports = await window.tunnel.listPorts()
        if (!ports.ok) return ports
        setAuthorized(ports.value)
        const path = preferredDaqPath(ports.value)
        if (!path)
          return {
            ok: false,
            error: ports.value.some(isDaqPort)
              ? 'Multiple DAQ boards detected. Select the board in DAQ Settings → Advanced.'
              : 'DAQ unplugged or permission removed. Reconnect it, then click the green connect icon again.',
          }
        await connect(path)
      }
      return { ok: true, value: undefined }
    }, 'DAQ connected. Fan output verified at zero.')
  }
  const disconnect = () => {
    live.cancel()
    setSettings((old) => ({ ...old, requestedPercent: 0, requestedMph: 0 }))
    void run(
      () => window.tunnel.disconnect(),
      'Disconnected. Recordings finalized; fan zero acknowledged.',
    )
  }
  const pitotAct = async (action: PitotAction) => {
    setPitotPending(true)
    setError('')
    try {
      const result = await window.tunnel.pitotAct(action)
      if (!result.ok) setError(result.error)
    } catch (e) {
      setError(String(e))
    } finally {
      setPitotPending(false)
    }
  }
  if (!snapshot)
    return (
      <main className="startup">
        <Turbine />
        <h1>ENS Wind Tunnel</h1>
        <p>{startupError || 'Opening browser acquisition workspace…'}</p>
      </main>
    )
  const s = snapshot
  const startRecord = async () => {
    const path = await run(() => window.tunnel.startRecording())
    if (path) setNotice(`Recording ${s.mode} data to ${path}`)
  }
  const record = () =>
    void (s.recording.active
      ? run(() => window.tunnel.stopRecording(), 'Run log finalized. Ready to export CSV.')
      : startRecord())
  const openPageSettings = () => {
    setSettingsTab('General')
    setModal('Page')
  }
  return (
    <div className="console-shell">
      <header className="console-header">
        <div className="console-brand">
          <Turbine />
          <span>Wind Tunnel</span>
        </div>
        <div className="daq-group">
          <strong>DAQ</strong>
          <button
            className={`daq-connection ${s.daq.state === 'connected' ? 'connected' : 'disconnected'}`}
            aria-label={s.daq.state === 'connected' ? 'Disconnect' : 'Connect DAQ'}
            title={
              s.daq.state === 'connected'
                ? 'Disconnect: zeros fan and finalizes recordings'
                : 'Connect DAQ'
            }
            disabled={
              s.disconnecting ||
              s.daq.state === 'connecting' ||
              (pending && s.daq.state !== 'connected')
            }
            onClick={s.daq.state === 'connected' ? disconnect : reconnect}
          >
            {s.daq.state === 'connected' ? <Unlink size={24} /> : <Link size={24} />}
          </button>
          <button
            aria-label="DAQ settings"
            title="DAQ settings"
            onClick={() => {
              setSettingsTab('General')
              setModal('DAQ')
            }}
          >
            <Settings size={24} />
          </button>
        </div>
      </header>
      <nav className="console-tabs" aria-label="Main navigation">
        {navigation.map(({ name, label, icon: Icon }) => (
          <button
            key={name}
            className={page === name ? 'active' : ''}
            aria-current={page === name ? 'page' : undefined}
            onClick={() => setPage(name)}
          >
            <Icon size={19} />
            {label}
          </button>
        ))}
      </nav>
      <main className={`console-workspace ${page === 'Main' ? 'is-home' : ''}`}>
        {s.emergencyStopped && (
          <div role="alert" className="emergency-banner">
            <strong>EMERGENCY STOP — NONZERO OUTPUT BLOCKED</strong>
            <span>DAC zero requested. Use the physical VFD Stop.</span>
            <button disabled={pending} onClick={() => void act({ type: 'emergency-reset' })}>
              Reset command block
            </button>
          </div>
        )}
        {s.recording.error && (
          <div role="alert" className="feedback error">
            Recording failed: {s.recording.error}
          </div>
        )}
        {page !== 'Main' && (
          <div className="compact-page-heading">
            <h1>
              {page === 'Force Balance'
                ? 'Sting force balance'
                : page === 'Pressure graphs'
                  ? 'Pressure Graphs'
                  : page === 'Pressure array'
                    ? 'Pressure Array'
                    : page}
            </h1>
            <div>
              <button
                aria-label={`${page === 'Force Balance' ? 'Sting' : page} settings`}
                onClick={openPageSettings}
              >
                <Settings size={18} />
                Settings
              </button>
              <button
                disabled={pending || (!s.recording.active && s.daq.state !== 'connected')}
                onClick={record}
              >
                <Activity size={17} />
                {s.recording.active ? 'Stop recording' : 'Record data'}
              </button>
            </div>
          </div>
        )}
        {page === 'Main' && (
          <Home
            snapshot={s}
            settings={settings}
            onSettings={onSettings}
            speedHistory={speedHistory}
            enabled={enabled}
            start={() =>
              live.start({
                mode: settings.fanMode,
                value:
                  settings.fanMode === 'mph' ? settings.requestedMph : settings.requestedPercent,
              })
            }
            stop={() => void live.stop()}
            pending={pending || stopping}
            openSettings={openPageSettings}
            record={record}
          />
        )}
        {page === 'Pitot' && (
          <PitotPage
            snapshot={s}
            settings={settings}
            onSettings={onSettings}
            history={history}
            pitotAct={pitotAct}
            pitotPending={pitotPending || s.disconnecting}
          />
        )}
        {page === 'Force Balance' && (
          <StingPage
            snapshot={s}
            history={history}
            forceHistory={forceHistory}
            act={act}
            pending={pending || s.disconnecting}
            settingsHost={pageSettingsHost}
            samples={stingSamples}
            onSamples={setStingSamples}
          />
        )}
        {page === 'Pressure graphs' && (
          <SensorPlots
            channels={CHANNELS.filter(
              (c) => c.group === 'Pressure' || c.group === 'Array' || c.group === 'Atmosphere',
            )}
            history={history}
            snapshot={s}
            title="Raw pressure sensor selection"
            popupSettings
            settingsHost={pageSettingsHost}
          />
        )}
        {page === 'Data Viewer' && (
          <>
            <ChannelTable snapshot={s} />
            <SensorPlots
              channels={CHANNELS}
              history={history}
              snapshot={s}
              title="All raw sensor streams"
            />
          </>
        )}
        {page === 'Pressure array' && (
          <>
            <Panel
              title="Backpack differential pressures"
              subtitle="Three banks of eight taps · physical channel order and polarity await verification"
            >
              <PressureGrid snapshot={s} />
              <p className="panel-note">
                Zeros are retained as measured. Invalid and stale readings remain visible through
                their quality flags.
              </p>
            </Panel>
            <SensorPlots
              channels={CHANNELS.filter((c) => c.bank === 6)}
              history={history}
              snapshot={s}
              title="24 pressure array graphs"
              popupSettings
              settingsHost={pageSettingsHost}
              initiallyAll
            />
          </>
        )}
      </main>
      <div className="console-utility">
        <span title="Wind tunnel web interface">v0.10.0</span>
        <button
          aria-label="Emergency Stop"
          title="Requests DAC zero, stops Pitot and blocks nonzero commands. Use physical VFD Stop if needed."
          onClick={() => void act({ type: 'emergency-stop' })}
        >
          <Octagon size={15} />
          Emergency Stop
        </button>
      </div>
      {(error || notice) && (
        <Toast
          key={error || notice}
          message={error ? connectionWarning(error) : notice}
          warning={!!error}
          dismiss={() => {
            setError('')
            setNotice('')
          }}
        />
      )}
      {modal && (
        <SettingsDialog
          title={
            modal === 'DAQ'
              ? 'DAQ Settings'
              : `${page === 'Main' ? 'Home' : page === 'Force Balance' ? 'Sting' : page} Settings`
          }
          onClose={() => setModal(null)}
        >
          <div className="settings-tabs">
            {(modal === 'DAQ'
              ? ['General', 'Calibration', 'Recordings', 'Data Viewer']
              : ['General', 'Calibration', 'Recordings']
            ).map((tab) => (
              <button
                key={tab}
                aria-pressed={settingsTab === tab}
                onClick={() => setSettingsTab(tab)}
              >
                {tab}
              </button>
            ))}
          </div>
          {settingsTab === 'General' &&
            (modal === 'DAQ' ? (
              <>
                <Hardware snapshot={s} act={act} pending={pending || s.disconnecting} run={run} />
                <AcquisitionPanel snapshot={s} act={act} pending={pending} />
              </>
            ) : page === 'Main' || page === 'Pitot' ? (
              <>
                <HomeSettings
                  windMaintenance={page === 'Main'}
                  snapshot={s}
                  settings={settings}
                  onSettings={onSettings}
                  act={act}
                  run={run}
                  pending={pending}
                  enabled={enabled}
                />
                <div ref={setPageSettingsHost} />
              </>
            ) : (
              <div ref={setPageSettingsHost} />
            ))}
          {settingsTab === 'Calibration' && (
            <CalibrationPage
              snapshot={s}
              initialChannel={
                modal === 'Page' && (page === 'Pitot' || page === 'Main')
                  ? settings.sources.pitot
                  : 'strain2'
              }
              act={act}
              pending={pending || s.disconnecting || s.emergencyStopped}
              reportError={setError}
            />
          )}
          {settingsTab === 'Recordings' && <Sessions snapshot={s} run={run} />}
          {settingsTab === 'Data Viewer' && (
            <>
              <ChannelTable snapshot={s} />
              <SensorPlots
                channels={CHANNELS}
                history={history}
                snapshot={s}
                title="All raw sensor streams"
              />
            </>
          )}
        </SettingsDialog>
      )}
    </div>
  )
}
function connectionWarning(message: string): string {
  if (/Another wind tunnel tab/.test(message))
    return 'Another wind tunnel tab owns USB control. Disconnect it there, then reconnect here.'
  if (/NetworkError|already.*(?:open|use)|Access denied|Failed to open/i.test(message))
    return (
      'DAQ port is busy or unavailable. Close LabVIEW and other serial apps, check the USB cable, then retry. ' +
      message
    )
  if (/SecurityError|permission.*denied|NotAllowedError/i.test(message))
    return 'USB permission was denied. Allow serial access in Edge/Chrome site settings, then reconnect.'
  if (/timed out|acknowledgment/i.test(message))
    return (
      'The board did not acknowledge the command. Check power and USB; use the physical VFD Stop if needed. ' +
      message
    )
  if (/USB device disconnected|device.*lost/i.test(message))
    return 'DAQ connection lost. Readings are unavailable; check USB and click the green connect icon.'
  return message.replace(/^Error: /, '')
}
