import { channelLabel } from '../../../shared/model'
import type { Anemometer } from './Anemometer'
import { useState, useEffect, useLayoutEffect, useRef, useId } from 'react'
import { Check, OctagonX, Settings } from 'lucide-react'
import type { FanTarget } from '../../../domain/live-fan'
import { CHANNELS, type Snapshot, type Action, type Result } from '../../../shared/model'
import type { OperatorSettings } from '../../../shared/operator'
import { snapshotAirspeed, speedIn, airspeedStatus } from '../../../domain/measurements'
import { percentForMph, windProfileCompatible } from '../../../domain/wind-speed'
import { Panel, format } from '../components/ui'
import type { TrendPoint } from '../TrendChart'
import { visibleTrendPoints } from '../../../domain/trend-window'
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
  anemometer,
  appliedTarget,
  applying,
  stopping,
  apply,
  stop,
  pending,
  openSettings,
  record,
  recordingLabel,
  recordingBusy,
}: {
  snapshot: Snapshot
  settings: OperatorSettings
  onSettings: (next: OperatorSettings) => void
  speedHistory: Record<'pitot' | 'ring', TrendPoint[]>
  anemometer: Anemometer
  appliedTarget: FanTarget | null
  applying: boolean
  stopping: boolean
  apply: () => void
  stop: () => void
  pending: boolean
  openSettings: () => void
  record: () => void
  recordingLabel: string
  recordingBusy: boolean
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
  const blocked =
    !connected ||
    s.disconnecting ||
    s.emergencyStopped ||
    !!s.windSpeed?.active ||
    s.recovery?.daq.phase === 'recovering' ||
    s.recovery?.pitot.phase === 'recovering'
  const invalid = targetError(s, settings)
  const change = (n: number) => {
    if (Number.isFinite(n))
      onSettings({
        ...settings,
        [mph ? 'requestedMph' : 'requestedPercent']: Math.max(0, Math.min(max, n)),
      })
  }
  const confirmed = s.fan.confirmedMillivolts
  const outputActive = applying || s.fan.requestedMillivolts > 0 || (confirmed ?? 0) > 0
  const changed = appliedTarget
    ? appliedTarget.mode !== settings.fanMode || Math.abs(value - appliedTarget.value) > 0.00001
    : value !== 0 || outputActive
  const validInput = draft.trim() !== '' && Number.isFinite(Number(draft))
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
                const n = e.currentTarget.valueAsNumber
                const bounded = Math.max(0, Math.min(max, n))
                setDraft(
                  Number.isFinite(n) && n !== bounded ? String(bounded) : e.currentTarget.value,
                )
                change(bounded)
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
            className="tunnel-toggle start-tunnel"
            disabled={
              blocked ||
              pending ||
              applying ||
              !!invalid ||
              !validInput ||
              !changed ||
              s.fan.status !== 'confirmed'
            }
            title={
              invalid || 'Sets the DAQ fan reference. Use the physical VFD controls as required.'
            }
            onClick={apply}
          >
            <Check size={17} />
            {applying ? 'Applying…' : 'Apply wind speed'}
          </button>
          <button
            className="tunnel-toggle stop-tunnel tunnel-emergency-stop"
            disabled={!connected || s.disconnecting || stopping || !outputActive}
            title="Immediately request zero fan output and cancel pending speed changes."
            onClick={stop}
          >
            <OctagonX size={17} />
            {stopping ? 'Stopping…' : 'Emergency stop'}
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
              ? 'Stopped'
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
        <div className="control-settings-footer">
          <button
            className="home-settings-button"
            aria-label="Home settings"
            title="Home settings"
            onClick={openSettings}
          >
            <Settings size={18} />
            <span>Settings</span>
          </button>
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
        <div
          className={`speed-readouts live-readout-band ${anemometer.showGraph ? 'with-anemometer' : ''}`}
        >
          {(['ring', 'pitot'] as const).map((kind) => {
            const result = connected ? snapshotAirspeed(s, settings.sources[kind]) : null
            return (
              <div key={kind} className={kind} title={airspeedStatus(s, settings.sources[kind])}>
                <strong>
                  <i />
                  {kind === 'ring' ? 'central_ring' : 'pitot'}
                </strong>
                <div className="live-reading-value" data-testid={`${kind}-airspeed`}>
                  {format(result ? speedIn(result.speed, settings.unit) : null)}{' '}
                  <span>{settings.unit}</span>
                </div>
              </div>
            )
          })}
          {anemometer.showGraph && (
            <div className="anemometer" title={anemometer.status}>
              <strong>
                <i />
                Anemometer
              </strong>
              <div className="live-reading-value" data-testid="anemometer-airspeed">
                {format(
                  anemometer.current ? speedIn(anemometer.current.speed_m_s, settings.unit) : null,
                )}{' '}
                <span>{settings.unit}</span>
              </div>
            </div>
          )}
        </div>
        <div className="home-chart">
          <SpeedChart
            history={speedHistory}
            at={anemometer.showGraph ? Math.max(s.at, anemometer.now) : s.at}
            anemometer={anemometer}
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
            disabled={
              pending ||
              recordingBusy ||
              (!s.recording.active && !connected && recordingLabel !== 'Review recording')
            }
            onClick={record}
          >
            <RecordIcon />
            {recordingLabel}
          </button>
        </div>
      </section>
    </div>
  )
}

export function SpeedChart({
  history,
  anemometer,
  at,
  seconds,
  connected,
  unit,
}: {
  history: Record<'ring' | 'pitot', TrendPoint[]>
  anemometer?: Anemometer
  at: number
  seconds: number
  connected: boolean
  unit: OperatorSettings['unit']
}) {
  const clipId = useId()
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 640, height: 360 })
  useLayoutEffect(() => {
    const node = host.current!
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      setSize({ width: Math.max(1, width), height: Math.max(1, height) })
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const { width, height } = size
  const left = 46,
    right = width - 22,
    top = 30,
    bottom = Math.max(top + 1, height - 45)
  const max = unit === 'mph' ? 75 : 35
  const x = (time: number) =>
    left + ((time - (at - seconds * 1000)) / (seconds * 1000)) * (right - left)
  const y = (value: number) => bottom - (value / max) * (bottom - top)
  return (
    <div ref={host} className="home-chart-surface">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`Wind speed over the last ${seconds} seconds`}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={left} y={top} width={Math.max(1, right - left)} height={bottom - top} />
          </clipPath>
        </defs>
        <text x="14" y="18">
          {unit}
        </text>
        <rect
          x={left}
          y={top}
          width={Math.max(1, right - left)}
          height={bottom - top}
          fill="#f9fafc"
        />
        {Array.from(
          { length: unit === 'mph' ? 8 : 7 },
          (_, i) => i * (unit === 'mph' ? 10 : 5),
        ).map((n) => (
          <g key={n}>
            <line x1={left} x2={right} y1={y(n)} y2={y(n)} />
            <text x={left - 10} y={y(n) + 4} textAnchor="end">
              {n}
            </text>
          </g>
        ))}
        {Array.from({ length: 7 }, (_, i) => {
          const px = left + (i * (right - left)) / 6
          return (
            <g key={i}>
              <line x1={px} x2={px} y1={top} y2={bottom} />
              <text x={px} y={bottom + 20} textAnchor="middle">
                {i === 6 ? 'Now' : `−${Math.round(seconds * (1 - i / 6))}s`}
              </text>
            </g>
          )
        })}
        <path d={`M${left} ${top} V${bottom} H${right}`} className="chart-axis" />
        {[
          ...(connected
            ? (['ring', 'pitot'] as const).map((kind) => ({
                kind,
                points: history[kind],
                gap: 2000,
              }))
            : []),
          ...(anemometer?.showGraph
            ? [{ kind: 'anemometer', points: anemometer.points, gap: 5000 }]
            : []),
        ].map(({ kind, points: sourcePoints, gap }) => {
          let down = false
          const points = visibleTrendPoints(sourcePoints, at, seconds * 1000, gap)
          const path = points
            .map((p, i) => {
              if (p.value === null || (i > 0 && p.at - points[i - 1]!.at > gap)) down = false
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
              clipPath={`url(#${clipId})`}
            />
          )
        })}
        {!connected && !(anemometer?.showGraph && anemometer.current) && (
          <text
            x={(left + right) / 2}
            y={(top + bottom) / 2}
            textAnchor="middle"
            className="chart-message"
          >
            {anemometer?.showGraph ? 'Waiting for anemometer readings' : 'DAQ disconnected'}
          </text>
        )}
        <text x={(left + right) / 2} y={height - 6} textAnchor="middle">
          Time
        </text>
      </svg>
    </div>
  )
}

export function RecordIcon() {
  return (
    <svg className="record-icon" width="17" height="17" viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="10" cy="10" r="4.8" fill="currentColor" />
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
        <div className={windMaintenance ? 'setting-row' : 'settings-hidden'}>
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
        <div className="settings-advanced">
          {(['pitot', 'ring'] as const).map((kind) => (
            <label key={kind} className="field">
              {kind === 'pitot' ? 'pitot' : 'central_ring'} pressure source
              <select
                disabled={enabled}
                aria-label={`${kind === 'ring' ? 'central_ring' : 'pitot'} pressure source`}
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
                    {c.name === channelLabel(c.id) ? c.name : `${c.name} (${channelLabel(c.id)})`}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </Panel>
      <AcquisitionPanel snapshot={s} act={act} pending={pending || enabled} />
      <div className="settings-advanced">
        {windMaintenance && (
          <WindCalibrationPanel snapshot={s} run={run} pending={pending || enabled} />
        )}
      </div>
    </>
  )
}
