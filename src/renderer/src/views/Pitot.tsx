import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CirclePlay,
  Home as HomeIcon,
  LoaderCircle,
  Plug,
  Square,
  Unplug,
} from 'lucide-react'
import type { Snapshot } from '../../../shared/model'
import type { OperatorSettings, PitotTarget } from '../../../shared/operator'
import { PITOT_LIMITS_MM, type PitotAction } from '../../../shared/pitot'
import { airspeedStatus, snapshotAirspeed, speedIn } from '../../../domain/measurements'
import { Panel, format } from '../components/ui'
import type { TrendPoint } from '../TrendChart'
import { PressureTrend } from './Pressure'

type Controls = { snapshot: Snapshot; act: (action: PitotAction) => unknown; pending: boolean }

/** The title-bar controls reflect the shared live controller, including startup homing. */
export function PitotConnection({
  snapshot: s,
  act,
  pending,
  resetTarget,
}: Controls & { resetTarget: () => void }) {
  const p = s.pitot
  const connected = !!p.path && p.status !== 'disconnected'
  const busy = ['connecting', 'homing', 'moving'].includes(p.status)
  return (
    <>
      <button
        className={`pitot-connection-button ${connected ? 'connected' : ''}`}
        aria-label={connected ? 'Disconnect Pitot' : 'Connect and home Pitot'}
        title={
          connected
            ? `Disconnect Pitot · ${p.status}${p.homed ? ' · homed' : ''}`
            : 'Connect the Pitot controller and home X/Y'
        }
        disabled={s.disconnecting || (!connected && (pending || busy || s.emergencyStopped))}
        onClick={() => {
          if (!connected) resetTarget()
          void act({ type: connected ? 'disconnect' : 'connect' })
        }}
      >
        {p.status === 'connecting' || p.status === 'homing' ? (
          <LoaderCircle className="pitot-spinner" size={17} />
        ) : connected ? (
          <Unplug size={17} />
        ) : (
          <Plug size={17} />
        )}
      </button>
      <button
        className="pitot-home-button"
        aria-label="Home Pitot"
        title={p.homed ? 'Home X/Y again (already homed)' : 'Home Pitot X/Y'}
        disabled={
          !connected || p.status !== 'ready' || pending || s.disconnecting || s.emergencyStopped
        }
        onClick={() => {
          resetTarget()
          void act({ type: 'home' })
        }}
      >
        <HomeIcon size={17} />
      </button>
    </>
  )
}

export function PitotPage({
  snapshot: s,
  settings,
  onSettings,
  history,
  pitotAct,
  pitotPending,
  settingsHost,
}: {
  snapshot: Snapshot
  settings: OperatorSettings
  onSettings: (s: OperatorSettings) => void
  history: Record<string, TrendPoint[]>
  pitotAct: (action: PitotAction) => unknown
  pitotPending: boolean
  settingsHost?: HTMLElement | null
}) {
  const p = s.pitot
  const moving = p.status === 'moving' || p.status === 'homing'
  const locked =
    pitotPending || moving || p.status === 'connecting' || s.disconnecting || s.emergencyStopped
  const result = snapshotAirspeed(s, settings.sources.pitot)
  const pressure = s.measurements[settings.sources.pitot]
  const status =
    p.status === 'ready' && p.homed
      ? 'Connected · homed'
      : p.status === 'disconnected'
        ? 'Disconnected'
        : p.status === 'fault'
          ? 'Recovery required'
          : p.status === 'homing'
            ? 'Homing…'
            : p.status === 'moving'
              ? 'Moving…'
              : 'Connecting…'
  return (
    <>
      {settingsHost &&
        createPortal(
          <Panel title="Pitot serial transcript" subtitle="Controller traffic for this connection">
            <pre className="pitot-transcript" aria-label="Pitot serial transcript">
              {p.transcript.map((row) => `${row.direction.toUpperCase()} ${row.text}`).join('\n') ||
                'No serial traffic'}
            </pre>
          </Panel>,
          settingsHost,
        )}
      <div className="pitot-page-layout">
        <section className="pitot-controller-card">
          <header>
            <h2>Pitot controller</h2>
            <span
              className={`pitot-live-status ${p.homed ? 'homed' : ''} ${p.status === 'fault' ? 'fault' : ''}`}
              role="status"
              title={
                p.position
                  ? `Marlin reports X ${p.position.x.toFixed(2)} mm · Y ${p.position.y.toFixed(2)} mm. Open-loop position; no encoder feedback.`
                  : (p.error ?? status)
              }
            >
              <i />
              {status}
            </span>
          </header>
          {p.error && (
            <p className="pitot-state-note" role="note">
              {p.error}
            </p>
          )}
          <PitotPosition
            target={settings.target}
            onChange={(target) => onSettings({ ...settings, target })}
            disabled={locked}
          />
          <div className="pitot-move-footer">
            <button
              className={`pitot-move-button ${moving ? 'stop-tunnel' : 'start-tunnel'}`}
              disabled={moving ? s.disconnecting : locked || p.status !== 'ready' || !p.homed}
              onClick={() =>
                void pitotAct(moving ? { type: 'stop' } : { type: 'move', ...settings.target })
              }
              title={
                moving
                  ? 'Halt Pitot motion. Controller recovery and homing are required after a stop.'
                  : 'Move the Pitot to the selected X/Y target'
              }
            >
              {moving ? <Square size={17} /> : <CirclePlay size={17} />}
              {moving ? 'Stop Pitot' : 'Move Pitot'}
            </button>
          </div>
        </section>
        <section className="pitot-measurement-card">
          <header>
            <h2>Pitot measurement</h2>
          </header>
          <div className="pitot-measurement-readouts">
            <div title={airspeedStatus(s, settings.sources.pitot)}>
              <strong>Wind speed</strong>
              <div data-testid="pitot-measurement-speed">
                {format(result ? speedIn(result.speed, settings.unit) : null)}{' '}
                <span>{settings.unit}</span>
              </div>
            </div>
            <div title="Calibrated differential pressure">
              <strong>Pressure</strong>
              <div data-testid="pitot-measurement-pressure">
                {pressure?.rawSpecial ??
                  format(pressure?.quality === 'good' ? pressure.value : null)}{' '}
                <span>Pa</span>
              </div>
            </div>
          </div>
          <h3>Raw pitot pressure</h3>
          <PressureTrend
            unit="Pa"
            label="Raw pitot pressure history"
            series={[
              {
                id: settings.sources.pitot,
                label: 'pitot',
                color: '#407fd5',
                points: history[settings.sources.pitot] ?? [],
              },
            ]}
          />
        </section>
      </div>
    </>
  )
}

function PitotPosition({
  target,
  onChange,
  disabled,
}: {
  target: PitotTarget
  onChange: (target: PitotTarget) => void
  disabled: boolean
}) {
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 500, height: 400 })
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(host.current!)
    return () => observer.disconnect()
  }, [])
  const side = Math.max(25, Math.min(size.width - 84 - 8 - 60 - 16, size.height - 44 - 8 - 38 - 16))
  const width = side + 60,
    height = side + 44
  const limit = (axis: 'x' | 'y', n: number) =>
    Math.round(Math.max(0, Math.min(PITOT_LIMITS_MM[axis], Number.isFinite(n) ? n : 0)) * 100) / 100
  const change = (axis: 'x' | 'y', n: number) => onChange({ ...target, [axis]: limit(axis, n) })
  const select = (e: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return
    const box = e.currentTarget.getBoundingClientRect()
    const px = ((e.clientX - box.left) / box.width) * width
    const py = ((e.clientY - box.top) / box.height) * height
    onChange({
      x: limit('x', Math.round(((px - 48) / side) * PITOT_LIMITS_MM.x * 2) / 2),
      y: limit('y', Math.round(((12 + side - py) / side) * PITOT_LIMITS_MM.y * 2) / 2),
    })
  }
  const x = 48 + (limit('x', target.x) / PITOT_LIMITS_MM.x) * side
  const y = 12 + side - (limit('y', target.y) / PITOT_LIMITS_MM.y) * side
  const stepButton = (axis: 'x' | 'y', increase: boolean) => {
    const Icon = axis === 'x' ? (increase ? ArrowRight : ArrowLeft) : increase ? ArrowUp : ArrowDown
    return (
      <button
        disabled={disabled}
        aria-label={`${increase ? 'Increase' : 'Decrease'} Pitot ${axis.toUpperCase()} target`}
        title={`${increase ? 'Increase' : 'Decrease'} ${axis.toUpperCase()} target by 0.5 mm`}
        onClick={() => change(axis, target[axis] + (increase ? 0.5 : -0.5))}
      >
        <Icon size={14} />
        <span>
          {increase ? '+' : '−'}
          {axis.toUpperCase()}
        </span>
      </button>
    )
  }
  const input = (axis: 'x' | 'y') => (
    <label className="pitot-target-field" title={`${axis.toUpperCase()} target in millimeters`}>
      <input
        aria-label={`Pitot ${axis.toUpperCase()} target`}
        type="number"
        min="0"
        max={PITOT_LIMITS_MM[axis]}
        step="0.5"
        value={target[axis]}
        style={{ width: `${Math.max(1, String(target[axis]).length)}ch` }}
        disabled={disabled}
        onChange={(e) => change(axis, e.target.valueAsNumber)}
      />
      <span aria-hidden="true">mm</span>
    </label>
  )
  return (
    <div ref={host} className="pitot-position-region">
      <div className="pitot-position-layout" style={{ width: width + 92 }}>
        <div className="pitot-axis-control pitot-axis-y">
          {stepButton('y', true)}
          {input('y')}
          {stepButton('y', false)}
        </div>
        <svg
          className={`pitot-position-graph ${disabled ? 'locked' : ''}`}
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="xMidYMid meet"
          role="img"
          aria-label="Pitot requested position preview"
          onPointerDown={(e) => {
            if (disabled) return
            e.currentTarget.setPointerCapture(e.pointerId)
            select(e)
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) select(e)
          }}
          onPointerUp={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              e.currentTarget.releasePointerCapture(e.pointerId)
          }}
        >
          <defs>
            <clipPath id="pitot-position-bounds">
              <rect x="48" y="12" width={side} height={side} />
            </clipPath>
          </defs>
          <rect x="48" y="12" width={side} height={side} fill="#f9fafc" />
          {Array.from({ length: 7 }, (_, i) => {
            const px = 48 + (i * side) / 6,
              py = 12 + side - (i * side) / 6
            return (
              <g key={i}>
                <line x1={px} x2={px} y1="12" y2={12 + side} className="pitot-grid-line" />
                <line x1="48" x2={48 + side} y1={py} y2={py} className="pitot-grid-line" />
                <line x1={px} x2={px} y1={12 + side} y2={17 + side} className="pitot-axis-tick" />
                <line x1="43" x2="48" y1={py} y2={py} className="pitot-axis-tick" />
                <text x={px} y={28 + side} textAnchor="middle">
                  {(i * PITOT_LIMITS_MM.x) / 6}
                </text>
                <text x="39" y={py + 3} textAnchor="end">
                  {(i * PITOT_LIMITS_MM.y) / 6}
                </text>
              </g>
            )
          })}
          <path d={`M48 12 V${12 + side} H${48 + side}`} className="pitot-axis-tick" fill="none" />
          <text x={48 + side / 2} y={height - 2} textAnchor="middle">
            X (mm)
          </text>
          <text
            x="9"
            y={12 + side / 2}
            textAnchor="middle"
            transform={`rotate(-90 9 ${12 + side / 2})`}
          >
            Y (mm)
          </text>
          <g clipPath="url(#pitot-position-bounds)">
            {' '}
            <g
              className="pitot-target-crosshair"
              data-testid="pitot-crosshair"
              transform={`translate(${x} ${y})`}
            >
              <circle r="5" />
              <path d="M-10 0 H10 M0 -10 V10" fill="none" />
            </g>
          </g>
        </svg>
        <div className="pitot-axis-control pitot-axis-x">
          {stepButton('x', false)}
          {input('x')}
          {stepButton('x', true)}
        </div>
      </div>
    </div>
  )
}
