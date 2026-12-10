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
} from 'lucide-react'
import type { Action, Result, Snapshot } from '../../shared/model'
import type { TrendPoint } from './TrendChart'
import { ChannelTable } from './views/Measurements'
import { PressureArray, PressureGraphs } from './views/Pressure'
import { Home, HomeSettings, RecordIcon, targetError } from './views/Home'
import { SettingsDialog } from './components/SettingsDialog'
import { GradientIcon, PitotGradientDialog } from './components/PitotGradientDialog'
import { Toast } from './components/Toast'
import { Turbine } from './components/Turbine'
import { LiveFan, type FanTarget } from '../../domain/live-fan'
import { PressureTareControls } from './components/PressureTareControls'
import { isDaqPort, preferredDaqPath } from '../../shared/daq-device'
import { AcquisitionPanel } from './views/AcquisitionPanel'
import { CalibrationPage } from './views/Calibration'
import { Hardware } from './views/Hardware'
import { useRecording } from './recording'
import { RecordingDialog, RecordingSettings } from './components/RecordingDialog'
import { SensorPlots } from './views/SensorPlots'
import { PitotPage } from './views/LabViews'
import { PitotConnection } from './views/Pitot'
import { CHANNELS } from '../../shared/model'
import type { OperatorSettings } from '../../shared/operator'
import { snapshotAirspeed } from '../../domain/measurements'
import type { PitotAction } from '../../shared/pitot'
import { StingPage, loadAxes } from './views/Sting'
import { retainTrendPoints } from '../../domain/trend-window'
import { useAnemometer, AnemometerSettings } from './views/Anemometer'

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
  const anemometer = useAnemometer()
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [startupError, setStartupError] = useState('')
  const [page, setPage] = useState<Page>('Main')
  const [stingAxes, setStingAxes] = useState(loadAxes)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [modal, setModal] = useState<'DAQ' | 'Page' | null>(null)
  const [gradientOpen, setGradientOpen] = useState(false)
  const [pageSettingsHost, setPageSettingsHost] = useState<HTMLDivElement | null>(null)
  const [settingsTab, setSettingsTab] = useState('General')
  const [appliedTarget, setAppliedTarget] = useState<FanTarget | null>(null)
  const [applying, setApplying] = useState(false)
  const applyGeneration = useRef(0)
  const [stopping, setStopping] = useState(false)
  const [live] = useState(
    () =>
      new LiveFan(
        async (target) => {
          const generation = applyGeneration.current
          setApplying(true)
          try {
            const result =
              target.mode === 'mph'
                ? await window.tunnel.windAct({ type: 'fan-speed', mph: target.value })
                : await window.tunnel.act({ type: 'fan-output', percent: target.value })
            if (!result.ok) throw Error(result.error)
            if (generation === applyGeneration.current) setAppliedTarget(target)
          } finally {
            setApplying(false)
          }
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
        (active) => {
          if (!active) {
            applyGeneration.current++
            setAppliedTarget(null)
          }
        },
        (e) => setError(String(e)),
      ),
  )
  const [pending, setPending] = useState(false)
  const [pitotPending, setPitotPending] = useState(false)
  const [history, setHistory] = useState<Record<string, TrendPoint[]>>({})
  const [pressureHistory, setPressureHistory] = useState<
    Record<string, (TrendPoint & { version: string })[]>
  >({})
  const [forceHistory, setForceHistory] = useState<
    Record<string, (TrendPoint & { version: number })[]>
  >({})
  const [settings, setSettings] = useState<OperatorSettings>({
    sources: { pitot: 'press1', ring: 'press2' },
    unit: 'mph',
    requestedPercent: 0,
    fanMode: 'mph',
    requestedMph: 0,
    target: { x: 0, y: 0 },
  })
  const recording = useRecording(snapshot, settings, anemometer, page, setError)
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
    if (
      snapshot &&
      next.fanMode !== settings.fanMode &&
      (applying ||
        snapshot.fan.requestedMillivolts > 0 ||
        (snapshot.fan.confirmedMillivolts ?? 0) > 0)
    )
      return
    sourcesRef.current = next.sources
    window.tunnel.setRecoverySources?.('pressure', [next.sources.pitot, next.sources.ring])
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
        setPressureHistory({})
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
      setPressureHistory((old) => {
        const changed = { ...old }
        for (const m of Object.values(next.measurements).filter(
          (m) => m.unit === 'Pa' || m.channelId === 'abs_pressure',
        )) {
          const version = `${m.calibrationVersion}:${m.pressureTareVersion ?? 0}`
          const previous = old[m.channelId] ?? []
          const points = previous.at(-1)?.version === version ? previous : []
          if (points.at(-1)?.at === m.receivedAt) continue
          changed[m.channelId] = [
            ...retainTrendPoints(points, m.receivedAt).slice(-1999),
            { at: m.receivedAt, value: m.quality === 'good' ? m.value : null, version },
          ]
        }
        return changed
      })
      setForceHistory((old) => {
        const changed = { ...old }
        for (const m of Object.values(next.measurements).filter((m) =>
          m.channelId.startsWith('strain'),
        )) {
          const points = old[m.channelId] ?? []
          if (points.at(-1)?.at === m.receivedAt) continue
          changed[m.channelId] = [
            ...retainTrendPoints(points, m.receivedAt).slice(-1998),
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
          ? [...retainTrendPoints(old.pitot, next.at, 300000).slice(-5999), added.pitot]
          : old.pitot,
        ring: added.ring
          ? [...retainTrendPoints(old.ring, next.at, 300000).slice(-5999), added.ring]
          : old.ring,
      }))
      setHistory((old) => {
        const changed = { ...old }
        for (const [id, measurement] of Object.entries(next.measurements)) {
          const points = old[id] ?? []
          if (points.at(-1)?.at === measurement.receivedAt) continue
          changed[id] = [
            ...retainTrendPoints(points, measurement.receivedAt).slice(-1999),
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
  const connectDetected = useCallback(async () => {
    const ports = await window.tunnel.listPorts()
    if (!ports.ok) throw Error(ports.error)
    const boards = ports.value.filter(isDaqPort)
    const path = preferredDaqPath(boards)
    if (!path)
      throw Error(
        boards.length
          ? 'Multiple DAQ boards detected. Select the board in DAQ Settings → Advanced.'
          : 'DAQ not detected. Check USB and power. For first-time USB permission, use DAQ Settings → Advanced → Choose DAQ device.',
      )
    await connect(path)
  }, [connect])
  const recoveryNotice = useRef('')
  useEffect(() => {
    const states = snapshot?.recovery
    if (!states) return
    const status =
      [states.daq, states.pitot].find((s) => s.phase === 'recovering') ??
      [states.daq, states.pitot].find((s) => s.phase === 'exhausted') ??
      [states.daq, states.pitot].find((s) => s.phase === 'waiting' || s.phase === 'paused')
    const message = status?.message ?? ''
    if (message === recoveryNotice.current) return
    const previous = recoveryNotice.current
    recoveryNotice.current = message
    setError((current) => (current === previous ? '' : current))
    if (message) {
      if (status?.phase === 'exhausted') setError(message)
      else setNotice(message)
    } else setNotice((current) => (current === previous ? '' : current))
  }, [snapshot?.recovery])
  useEffect(() => {
    if (!error && !notice) return
    const timer = setTimeout(() => {
      setError('')
      setNotice('')
    }, 8000)
    return () => clearTimeout(timer)
  }, [error, notice])
  const previousDaqError = useRef<string | null>(null)
  useEffect(() => {
    const message = snapshot?.daq.error ?? null
    const previous = previousDaqError.current
    previousDaqError.current = message
    if (message) setError(message)
    else if (previous) setError((current) => (current === previous ? '' : current))
  }, [snapshot?.daq.error])
  const previousFanError = useRef<string | null>(null)
  useEffect(() => {
    const message = snapshot?.fan.error ?? null
    const previous = previousFanError.current
    previousFanError.current = message
    if (message) setError((current) => current || message)
    else if (previous) setError((current) => (current === previous ? '' : current))
  }, [snapshot?.fan.error])
  const reconnect = () =>
    void run(async () => {
      await connectDetected()
      return { ok: true, value: undefined }
    }, 'DAQ connected. Fan output verified at zero.')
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
  const record = () => void recording.start()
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
              s.recovery?.daq.phase === 'recovering' ||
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
      <main
        className={`console-workspace ${page === 'Main' ? 'is-home' : ''} ${page === 'Pressure graphs' || page === 'Pressure array' || page === 'Data Viewer' ? 'pressure-workspace' : ''} ${page === 'Pitot' ? 'pitot-workspace' : ''} ${page === 'Force Balance' ? 'sting-workspace' : ''}`}
      >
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
                    : page === 'Data Viewer'
                      ? 'Raw sensor viewer'
                      : page}
            </h1>
            <div>
              {page === 'Pitot' && (
                <PitotConnection
                  snapshot={s}
                  act={pitotAct}
                  pending={pitotPending}
                  resetTarget={() => setSettings((old) => ({ ...old, target: { x: 0, y: 0 } }))}
                />
              )}
              {(page === 'Pressure array' ||
                page === 'Pressure graphs' ||
                page === 'Force Balance') && (
                <PressureTareControls
                  snapshot={s}
                  scope={
                    page === 'Force Balance'
                      ? 'sting'
                      : page === 'Pressure array'
                        ? 'array'
                        : 'sources'
                  }
                  channels={[stingAxes.normal, stingAxes.axial]}
                  pending={pending}
                  run={run}
                />
              )}
              <button
                aria-label={`${page === 'Force Balance' ? 'Sting' : page} settings`}
                onClick={openPageSettings}
              >
                <Settings size={18} />
                Settings
              </button>
              {page === 'Pitot' && (
                <button onClick={() => setGradientOpen(true)}>
                  <GradientIcon />
                  Gradient
                </button>
              )}
              <button
                disabled={
                  pending ||
                  recording.busy ||
                  (!recording.review && !s.recording.active && s.daq.state !== 'connected')
                }
                onClick={record}
              >
                <RecordIcon />
                {recording.label}
              </button>
            </div>
          </div>
        )}
        {page === 'Main' && (
          <Home
            snapshot={s}
            settings={settings}
            onSettings={onSettings}
            anemometer={anemometer}
            speedHistory={speedHistory}
            appliedTarget={appliedTarget}
            applying={applying}
            stopping={stopping}
            apply={() => {
              const issue = targetError(s, settings)
              if (issue) {
                setError(issue)
                return
              }
              live.start({
                mode: settings.fanMode,
                value:
                  settings.fanMode === 'mph' ? settings.requestedMph : settings.requestedPercent,
              })
            }}
            stop={() => {
              setSettings((old) => ({ ...old, requestedMph: 0, requestedPercent: 0 }))
              void live.stop()
            }}
            pending={pending || stopping}
            openSettings={openPageSettings}
            record={record}
            recordingLabel={recording.label}
            recordingBusy={recording.busy}
          />
        )}
        {page === 'Pitot' && (
          <PitotPage
            snapshot={s}
            settings={settings}
            onSettings={onSettings}
            history={history}
            settingsHost={pageSettingsHost}
            pitotAct={pitotAct}
            pitotPending={pitotPending || s.disconnecting}
          />
        )}
        {page === 'Force Balance' && (
          <StingPage
            axes={stingAxes}
            onAxes={setStingAxes}
            snapshot={s}
            history={history}
            forceHistory={forceHistory}
            speedHistory={speedHistory}
            sources={settings.sources}
            act={act}
            pending={pending || s.disconnecting}
            settingsHost={pageSettingsHost}
          />
        )}
        {page === 'Pressure graphs' && (
          <PressureGraphs snapshot={s} history={pressureHistory} settingsHost={pageSettingsHost} />
        )}
        {page === 'Data Viewer' && (
          <SensorPlots
            consoleView
            popupSettings
            settingsHost={pageSettingsHost}
            channels={CHANNELS}
            history={history}
            snapshot={s}
            title="All raw sensor streams"
          />
        )}
        {page === 'Pressure array' && (
          <PressureArray
            snapshot={s}
            history={pressureHistory}
            sources={settings.sources}
            settingsHost={pageSettingsHost}
          />
        )}
      </main>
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
      {recording.open && recording.review && (
        <RecordingDialog
          capture={recording.review}
          onClose={() => recording.setOpen(false)}
          discard={recording.discard}
        />
      )}
      {gradientOpen && (
        <PitotGradientDialog
          snapshot={s}
          channelId={settings.sources.pitot}
          onClose={() => setGradientOpen(false)}
        />
      )}
      {modal && (
        <SettingsDialog
          title={
            modal === 'DAQ'
              ? 'DAQ Settings'
              : `${page === 'Main' ? 'Home' : page === 'Force Balance' ? 'Sting' : page === 'Pressure array' ? 'Pressure Array' : page === 'Pressure graphs' ? 'Pressure Graphs' : page} Settings`
          }
          onClose={() => setModal(null)}
          onLevelChange={() => setSettingsTab('General')}
          status={
            modal === 'DAQ' ? (
              <span className={s.daq.state === 'connected' ? 'connected' : ''}>
                ● {s.daq.state === 'connected' ? 'Connected' : 'Disconnected'}
              </span>
            ) : undefined
          }
        >
          <div className="settings-tabs settings-advanced">
            {(modal === 'DAQ'
              ? ['General', 'Calibration', 'Data Viewer']
              : ['General', 'Calibration']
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
                <RecordingSettings
                  value={recording.preferences}
                  change={recording.changePreferences}
                  disabled={recording.busy || s.recording.active}
                />
                <section className="settings-basic settings-viewer-link">
                  <span>Other sensors</span>
                  <button
                    onClick={() => {
                      setModal(null)
                      setPage('Data Viewer')
                    }}
                  >
                    Choose sensors to display
                  </button>
                </section>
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
                  enabled={
                    applying ||
                    s.fan.requestedMillivolts > 0 ||
                    (s.fan.confirmedMillivolts ?? 0) > 0
                  }
                />
                <div ref={setPageSettingsHost} />
              </>
            ) : (
              <div ref={setPageSettingsHost} />
            ))}
          {settingsTab === 'Calibration' && (
            <>
              {modal === 'Page' && page === 'Main' && (
                <AnemometerSettings meter={anemometer} unit={settings.unit} />
              )}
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
            </>
          )}
          {settingsTab === 'Data Viewer' && (
            <>
              <ChannelTable snapshot={s} />
              <button
                className="full"
                onClick={() => {
                  setModal(null)
                  setPage('Data Viewer')
                }}
              >
                Open raw sensor viewer
              </button>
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
      `${/Pitot/i.test(message) ? 'Pitot' : 'USB'} port is busy or unavailable. Close other serial apps and check the USB cable; automatic recovery will retry when safe. ` +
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
