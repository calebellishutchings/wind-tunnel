import { useState, useEffect } from 'react'
import { CirclePlay, Square, Settings, Circle, Download } from 'lucide-react'
import { CHANNELS, type Snapshot, type Action, type Result } from '../../../shared/model'
import type { OperatorSettings } from '../../../shared/operator'
import { snapshotAirspeed, speedIn, airspeedStatus } from '../../../domain/measurements'
import { percentForMph, windProfileCompatible } from '../../../domain/wind-speed'
import { Panel, format } from '../components/ui'
import type { TrendPoint } from '../TrendChart'
import { AcquisitionPanel } from './AcquisitionPanel'
import { WindCalibrationPanel } from './WindCalibration'

export function targetError(s: Snapshot, settings: OperatorSettings): string {
  if (settings.fanMode !== 'mph') return ''
  try {
    if (
      settings.requestedMph > 0 &&
      (!s.windSpeed?.profile || !windProfileCompatible(s.windSpeed.profile, s))
    )
      throw Error('The speed curve needs the matching pressure calibration. Use Home settings.')
    percentForMph(s.windSpeed?.profile ?? null, settings.requestedMph)
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

export function Home({
  snapshot: s,
  settings,
  onSettings,
  speedHistory,
  enabled,
  start,
  stop,
  pending,
  openSettings,
  record,
}: {
  snapshot: Snapshot
  settings: OperatorSettings
  onSettings: (next: OperatorSettings) => void
  speedHistory: Record<'pitot' | 'ring', TrendPoint[]>
  enabled: boolean
  start: () => void
  stop: () => void
  pending: boolean
  openSettings: () => void
  record: () => void
}) {
  const [focused, setFocused] = useState(false)
  const [draft, setDraft] = useState('0.0')
  const [seconds, setSeconds] = useState(60)
  const mph = settings.fanMode === 'mph'
  const value = mph ? settings.requestedMph : settings.requestedPercent
  useEffect(() => {
    if (!focused) setDraft(value.toFixed(1))
  }, [value, focused])
  const max = mph ? 70 : 59
  const unit = mph ? 'mph' : '%'
  const connected = s.daq.state === 'connected'
  const blocked = !connected || s.disconnecting || s.emergencyStopped || !!s.windSpeed?.active
  const invalid = targetError(s, settings)
  const change = (n: number) => {
    if (Number.isFinite(n))
      onSettings({
        ...settings,
        [mph ? 'requestedMph' : 'requestedPercent']: Math.max(0, Math.min(max, n)),
      })
  }
  const confirmed = s.fan.confirmedMillivolts
  return (
    <div className="home-layout">
      <section className="tunnel-controls">
        <h2>Tunnel controls</h2>
        <div className="tunnel-inputs">
          <label htmlFor="speed-number">{mph ? 'Target wind speed' : 'Motor output'}</label>
          <div className="target-input">
            <input
              id="speed-number"
              aria-label={mph ? 'Wind speed value' : 'Fan percentage value'}
              type="number"
              min="0"
              max={max}
              step="0.1"
              value={draft}
              style={{ width: `${Math.max(3, draft.length)}ch` }}
              disabled={blocked}
              onFocus={() => setFocused(true)}
              onBlur={() => {
                setFocused(false)
                setDraft(value.toFixed(1))
              }}
              onChange={(e) => {
                setDraft(e.target.value)
                change(e.target.valueAsNumber)
              }}
            />
            <span>{unit}</span>
          </div>
          <input
            className="target-slider"
            aria-label={mph ? 'Wind speed' : 'Fan percentage'}
            type="range"
            min="0"
            max={max}
            step="0.1"
            value={value}
            disabled={blocked}
            onChange={(e) => change(Number(e.target.value))}
          />
          <div className="target-limits">
            <span>0</span>
            <span>
              {max} {unit}
            </span>
          </div>
          <button
            className={`tunnel-toggle ${enabled ? 'stop-tunnel' : 'start-tunnel'}`}
            disabled={
              !enabled &&
              (blocked || pending || !!invalid || value === 0 || s.fan.status !== 'confirmed')
            }
            title={
              invalid || 'Sets the DAQ fan reference. Use the physical VFD controls as required.'
            }
            onClick={enabled ? stop : start}
          >
            {enabled ? <Square size={17} /> : <CirclePlay size={17} />}
            {enabled ? 'Stop tunnel' : 'Start tunnel'}
          </button>
          <button
            className="home-settings-button"
            aria-label="Home settings"
            title="Home settings"
            onClick={openSettings}
          >
            <Settings size={18} />
            <span>Settings</span>
          </button>
          {invalid && (
            <p className="target-warning" role="status">
              {invalid}
            </p>
          )}
        </div>
        <div className="motor-status">
          <span>Motor status</span>
          <strong
            className={connected && (confirmed ?? 0) > 0 ? 'motor-running' : ''}
            title="Board-acknowledged DAC reference; motor rotation is not measured."
          >
            <i />
            {!connected
              ? 'Stopped · disconnected'
              : s.fan.status === 'sending'
                ? 'Updating…'
                : (confirmed ?? 0) > 0
                  ? 'Running'
                  : 'Stopped'}
          </strong>
          <small data-testid="fan-confirmed" title="Board-confirmed DAC output">
            {s.fan.status === 'confirmed' && confirmed !== null
              ? `${(confirmed / 30).toFixed(1)}% · ${(confirmed / 1000).toFixed(3)} V`
              : s.fan.status}
          </small>
        </div>
      </section>
      <section className="speed-panel">
        <header>
          <h2>Wind speed</h2>
          <div className="time-selector" aria-label="History duration">
            {[30, 60, 300].map((n) => (
              <button key={n} aria-pressed={seconds === n} onClick={() => setSeconds(n)}>
                {n === 30 ? '30s' : n === 60 ? '1m' : '5m'}
              </button>
            ))}
          </div>
        </header>
        <div className="speed-readouts">
          {(['ring', 'pitot'] as const).map((kind) => {
            const result = connected ? snapshotAirspeed(s, settings.sources[kind]) : null
            return (
              <div key={kind} className={kind} title={airspeedStatus(s, settings.sources[kind])}>
                <strong>
                  <i />
                  {kind === 'ring' ? 'Central Ring' : 'Pitot'}
                </strong>
                <div data-testid={`${kind}-airspeed`}>
                  {format(result ? speedIn(result.speed, settings.unit) : null)}{' '}
                  <span>{settings.unit}</span>
                </div>
              </div>
            )
          })}
        </div>
        <div className="home-chart">
          <SpeedChart
            history={speedHistory}
            at={s.at}
            seconds={seconds}
            connected={connected}
            unit={settings.unit}
          />
        </div>
        <div className="speed-footer">
          <span title="Requested DAQ acquisition rate; not a guarantee of each sensor’s update rate.">
            Sampling rate:{' '}
            {connected && s.acquisition === 'running'
              ? `${format(1000 / s.samplePeriodMs, 0)} Hz`
              : '—'}
          </span>
          <button
            className={s.recording.active ? 'recording-button' : ''}
            disabled={pending || (!s.recording.active && !connected)}
            onClick={record}
          >
            <Circle size={19} />
            {s.recording.active ? 'Stop recording' : 'Record data'}
          </button>
        </div>
      </section>
    </div>
  )
}

function SpeedChart({
  history,
  at,
  seconds,
  connected,
  unit,
}: {
  history: Record<'ring' | 'pitot', TrendPoint[]>
  at: number
  seconds: number
  connected: boolean
  unit: OperatorSettings['unit']
}) {
  const max = unit === 'mph' ? 75 : 35
  const x = (time: number) => 58 + ((time - (at - seconds * 1000)) / (seconds * 1000)) * 650
  const y = (value: number) => 450 - (value / max) * 385
  return (
    <svg
      viewBox="0 0 740 530"
      preserveAspectRatio="none"
      role="img"
      aria-label={`Wind speed over the last ${seconds} seconds`}
    >
      <defs>
        <clipPath id="speed-clip">
          <rect x="58" y="65" width="650" height="385" />
        </clipPath>
      </defs>
      <text x="22" y="46">
        {unit}
      </text>
      <rect x="58" y="65" width="650" height="385" fill="#f9fafc" />
      {Array.from({ length: unit === 'mph' ? 8 : 7 }, (_, i) => i * (unit === 'mph' ? 10 : 5)).map(
        (n) => (
          <g key={n}>
            <line x1="58" x2="708" y1={y(n)} y2={y(n)} />
            <text x="46" y={y(n) + 5} textAnchor="end">
              {n}
            </text>
          </g>
        ),
      )}
      {Array.from({ length: 7 }, (_, i) => (
        <g key={i}>
          <line x1={58 + (i * 650) / 6} x2={58 + (i * 650) / 6} y1="65" y2="450" />
          <text x={58 + (i * 650) / 6} y="476" textAnchor="middle">
            {i === 6 ? 'Now' : `−${Math.round(seconds * (1 - i / 6))}s`}
          </text>
        </g>
      ))}
      <path d="M58 65 V450 H708" className="chart-axis" />
      {connected &&
        (['ring', 'pitot'] as const).map((kind) => {
          let down = false
          const points = history[kind].filter((p) => p.at >= at - seconds * 1000 && p.at <= at)
          const path = points
            .map((p, i) => {
              if (p.value === null || (i > 0 && p.at - points[i - 1]!.at > 2000)) down = false
              if (p.value === null) return ''
              const segment = `${down ? 'L' : 'M'}${x(p.at).toFixed(2)},${y(speedIn(p.value, unit)).toFixed(2)}`
              down = true
              return segment
            })
            .join(' ')
          return (
            <path
              key={kind}
              d={path}
              className={`speed-trace ${kind}`}
              clipPath="url(#speed-clip)"
            />
          )
        })}
      {!connected && (
        <text x="383" y="258" textAnchor="middle" className="chart-message">
          DAQ disconnected
        </text>
      )}
      <text x="383" y="510" textAnchor="middle">
        Time
      </text>
    </svg>
  )
}

export function HomeSettings({
  snapshot: s,
  settings,
  onSettings,
  act,
  run,
  pending,
  enabled,
  windMaintenance = true,
}: {
  windMaintenance?: boolean
  snapshot: Snapshot
  settings: OperatorSettings
  onSettings: (s: OperatorSettings) => void
  act: (a: Action) => unknown
  run: <T>(op: () => Promise<Result<T>>, success?: string) => Promise<T | undefined>
  pending: boolean
  enabled: boolean
}) {
  return (
    <>
      <Panel title="Display & controls">
        <div className="setting-row">
          <span>Motor control</span>
          <button
            className={`sliding-switch ${settings.fanMode}`}
            role="switch"
            aria-label="Use mph control"
            aria-checked={settings.fanMode === 'mph'}
            disabled={enabled || pending || s.windSpeed?.active}
            title={
              enabled
                ? 'Stop the tunnel before changing control mode'
                : 'Switch between percentage and mph'
            }
            onClick={() =>
              onSettings({
                ...settings,
                fanMode: settings.fanMode === 'mph' ? 'percent' : 'mph',
                requestedPercent: 0,
                requestedMph: 0,
              })
            }
          >
            <span>%</span>
            <span>mph</span>
          </button>
        </div>
        <label className="field">
          Wind speed unit
          <select
            aria-label="Wind speed unit"
            value={settings.unit}
            onChange={(e) =>
              onSettings({ ...settings, unit: e.target.value as OperatorSettings['unit'] })
            }
          >
            <option>mph</option>
            <option>m/s</option>
          </select>
        </label>
        {(['pitot', 'ring'] as const).map((kind) => (
          <label key={kind} className="field">
            {kind === 'pitot' ? 'Pitot' : 'Central ring'} pressure source
            <select
              disabled={enabled}
              aria-label={`${kind} pressure source`}
              value={settings.sources[kind]}
              onChange={(e) =>
                onSettings({
                  ...settings,
                  sources: { ...settings.sources, [kind]: e.target.value },
                })
              }
            >
              {CHANNELS.filter((c) => c.unit === 'Pa').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.id})
                </option>
              ))}
            </select>
          </label>
        ))}
      </Panel>
      <AcquisitionPanel snapshot={s} act={act} pending={pending || enabled} />
      {windMaintenance && (
        <WindCalibrationPanel snapshot={s} run={run} pending={pending || enabled} />
      )}
      <button
        disabled={s.recording.active || !s.recording.path}
        onClick={() => void run(() => window.tunnel.exportCsv(), 'CSV saved.')}
      >
        <Download size={17} />
        Export CSV
      </button>
    </>
  )
}
