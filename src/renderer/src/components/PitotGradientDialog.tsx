import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Grid2X2, Grid3X3, RotateCcw, Square, X } from 'lucide-react'
import type { Snapshot } from '../../../shared/model'
import {
  initialPitotMap,
  PITOT_MAP_OPTIONS,
  type PitotMapMode,
  type PitotMapPoint,
} from '../../../shared/pitot-map'
import { pitotMapUnavailable } from '../../../domain/pitot-map'

/** Small surface icon in the same line style as the console's other controls. */
export function GradientIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m3 16 6-9 6 3 6-6M3 16l6 4 6-3 6 3M3 16l6-3 6 1 6-5M9 7v13m6-10v7m6-13v16M3 11v9" />
    </svg>
  )
}

type View = { yaw: number; pitch: number }
const defaultView: View = { yaw: -0.65, pitch: 0.75 }
const stops = [
  [74, 111, 227],
  [0, 169, 149],
  [246, 207, 98],
  [226, 102, 77],
]
function color(value: number): string {
  const t = Math.max(0, Math.min(1, value)) * (stops.length - 1)
  const i = Math.min(stops.length - 2, Math.floor(t)),
    fraction = t - i
  return `rgb(${stops[i]!.map((n, c) => Math.round(n + (stops[i + 1]![c]! - n) * fraction)).join(',')})`
}
const number = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 })

function SurfaceMap({
  points,
  field,
  view,
  onView,
}: {
  points: PitotMapPoint[]
  field: 'pressurePa' | 'mph'
  view: View
  onView: (view: View) => void
}) {
  const drag = useRef<{ x: number; y: number; view: View } | null>(null)
  const unit = field === 'mph' ? 'mph' : 'Pa'
  const min = points.length ? Math.min(...points.map((p) => p[field])) : 0
  const max = points.length ? Math.max(...points.map((p) => p[field])) : 1
  const fraction = (value: number) => (max === min ? 0.5 : (value - min) / (max - min))
  const project = (x: number, y: number, z = 0) => {
    const u = x * Math.cos(view.yaw) - y * Math.sin(view.yaw)
    const v = x * Math.sin(view.yaw) + y * Math.cos(view.yaw)
    return {
      x: 250 + u * 132,
      y: 310 + (v * Math.sin(view.pitch) - z * Math.cos(view.pitch)) * 132,
      depth: v * Math.cos(view.pitch) + z * Math.sin(view.pitch),
    }
  }
  const coordinate = (p: PitotMapPoint) =>
    project(p.x / 180 - 1, p.y / 180 - 1, max === min ? 0.45 : fraction(p[field]) * 1.2)
  const faces = useMemo(() => {
    const lookup = new Map(points.map((p) => [`${p.x},${p.y}`, p]))
    const xs = [...new Set(points.map((p) => p.x))].sort((a, b) => a - b)
    const ys = [...new Set(points.map((p) => p.y))].sort((a, b) => a - b)
    const cells: PitotMapPoint[][] = []
    for (let y = 0; y < ys.length - 1; y++)
      for (let x = 0; x < xs.length - 1; x++) {
        const cell = [
          lookup.get(`${xs[x]},${ys[y]}`),
          lookup.get(`${xs[x + 1]},${ys[y]}`),
          lookup.get(`${xs[x + 1]},${ys[y + 1]}`),
          lookup.get(`${xs[x]},${ys[y + 1]}`),
        ]
        if (cell.every((p) => p !== undefined)) cells.push(cell as PitotMapPoint[])
      }
    return cells
  }, [points])
  const projected = faces
    .map((cell, id) => {
      const vertices = cell.map(coordinate)
      return {
        id,
        path: vertices.map((p) => `${p.x},${p.y}`).join(' '),
        depth: vertices.reduce((sum, p) => sum + p.depth, 0) / vertices.length,
        color: color(fraction(cell.reduce((sum, p) => sum + p[field], 0) / cell.length)),
        title: cell.map((p) => `X ${p.x}, Y ${p.y} mm: ${number(p[field])} ${unit}`).join('\n'),
      }
    })
    .sort((a, b) => a.depth - b.depth)
  const origin = project(-1, -1),
    xEnd = project(1, 1),
    yEnd = project(-1, 1),
    zEnd = project(-1, -1, 1.42)
  return (
    <section
      className="gradient-map-card"
      aria-label={`${field === 'mph' ? 'Wind speed' : 'Pressure'} map`}
    >
      <div className="gradient-map-title">
        <h3>{field === 'mph' ? 'Wind speed' : 'Differential pressure'}</h3>
        <span>{unit}</span>
      </div>
      <svg
        className={`gradient-surface ${points.length ? 'has-data' : ''}`}
        viewBox="0 0 500 500"
        role="img"
        aria-label={`3D ${field === 'mph' ? 'wind speed' : 'pressure'} surface, X and Y in millimeters. Drag or use arrow keys to rotate.`}
        tabIndex={0}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current = { x: e.clientX, y: e.clientY, view }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (d)
            onView({
              yaw: d.view.yaw + (e.clientX - d.x) * 0.006,
              pitch: Math.max(0.3, Math.min(1.12, d.view.pitch + (e.clientY - d.y) * 0.004)),
            })
        }}
        onPointerUp={() => {
          drag.current = null
        }}
        onPointerCancel={() => {
          drag.current = null
        }}
        onKeyDown={(e) => {
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
          e.preventDefault()
          onView({
            yaw: view.yaw + (e.key === 'ArrowLeft' ? -0.1 : e.key === 'ArrowRight' ? 0.1 : 0),
            pitch: Math.max(
              0.3,
              Math.min(
                1.12,
                view.pitch + (e.key === 'ArrowDown' ? -0.05 : e.key === 'ArrowUp' ? 0.05 : 0),
              ),
            ),
          })
        }}
      >
        <g className="gradient-axes">
          <line
            x1={points.length ? yEnd.x : origin.x}
            y1={points.length ? yEnd.y : origin.y}
            x2={points.length ? xEnd.x : project(1, -1).x}
            y2={points.length ? xEnd.y : project(1, -1).y}
          />
          {[yEnd, zEnd].map((end, i) => (
            <line key={i} x1={origin.x} y1={origin.y} x2={end.x} y2={end.y} />
          ))}
        </g>
        {projected.map((face) => (
          <polygon
            key={face.id}
            points={face.path}
            fill={face.color}
            stroke={face.color}
            strokeWidth="0.6"
          >
            <title>{face.title}</title>
          </polygon>
        ))}
        {points.length > 0 && (
          <g className="gradient-axis-labels">
            {[0, 120, 240, 360].map((tick) => {
              const x = project(tick / 180 - 1, 1),
                y = project(-1, tick / 180 - 1)
              return (
                <g key={tick}>
                  <text x={x.x + 8} y={x.y + 20} textAnchor="middle">
                    {tick}
                  </text>
                  {
                    <text x={y.x - 14} y={y.y + 13} textAnchor="end">
                      {tick}
                    </text>
                  }
                </g>
              )
            })}
            <text x={(yEnd.x + xEnd.x) / 2 + 26} y={(yEnd.y + xEnd.y) / 2 + 37} textAnchor="middle">
              X (mm)
            </text>
            <text
              x={(origin.x + yEnd.x) / 2 - 25}
              y={(origin.y + yEnd.y) / 2 + 26}
              textAnchor="end"
            >
              Y (mm)
            </text>
            <text x={zEnd.x - 10} y={zEnd.y - 10} textAnchor="end">
              {unit}
            </text>
            {(max === min ? [0.45] : [0, 0.6, 1.2]).map((z) => {
              const p = project(-1, -1, z)
              return (
                <text key={z} x={p.x - 10} y={p.y + 4} textAnchor="end">
                  {number(max === min ? min : min + (z / 1.2) * (max - min))}
                </text>
              )
            })}
          </g>
        )}
      </svg>
      <div className={`gradient-legend ${points.length ? '' : 'is-empty'}`}>
        {points.length > 0 ? (
          <>
            <span>
              {number(min)} {unit}
            </span>
            <i />
            <span>
              {number(max)} {unit}
            </span>
          </>
        ) : (
          <span>No map yet</span>
        )}
      </div>
    </section>
  )
}

export function PitotGradientDialog({
  snapshot: s,
  channelId,
  onClose,
}: {
  snapshot: Snapshot
  channelId: string
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [view, setView] = useState(defaultView)
  const [pending, setPending] = useState(false),
    [closing, setClosing] = useState(false)
  const [saving, setSaving] = useState(false),
    [message, setMessage] = useState('')
  const [messageError, setMessageError] = useState(false)
  const state = s.pitotMap ?? initialPitotMap()
  const complete = state.stage === 'complete'
  const unavailable = pitotMapUnavailable(s, channelId)
  useEffect(() => {
    const dialog = ref.current!,
      previous = document.activeElement as HTMLElement | null
    dialog.showModal()
    return () => {
      dialog.close()
      previous?.focus()
    }
  }, [])
  const cancelOrStart = async (mode: PitotMapMode) => {
    setPending(true)
    setMessage('')
    setMessageError(false)
    if (!state.active) setView(defaultView)
    try {
      const result = await window.tunnel.pitotMapAct(
        state.active ? { type: 'cancel' } : { type: 'start', mode, channelId },
      )
      if (!result.ok) {
        setMessage(result.error)
        setMessageError(true)
      }
    } finally {
      setPending(false)
    }
  }
  const close = async () => {
    if (closing || saving) return
    setClosing(true)
    try {
      const result = await window.tunnel.pitotMapAct({ type: 'cancel' })
      if (!result.ok) {
        setMessage(result.error)
        setMessageError(true)
        return
      }
      onClose()
    } finally {
      setClosing(false)
    }
  }
  const elapsed =
    state.startedAt === null ? 0 : Math.floor(((state.finishedAt ?? s.at) - state.startedAt) / 1000)
  const elapsedLabel = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`
  return (
    <dialog
      ref={ref}
      className="settings-dialog gradient-dialog"
      aria-label="Pitot gradient mapping"
      onCancel={(e) => {
        e.preventDefault()
        void close()
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const r = e.currentTarget.getBoundingClientRect()
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          void close()
      }}
    >
      <header>
        <h2>
          <GradientIcon size={21} />
          Pitot gradient
        </h2>
        <button
          aria-label={state.active ? 'Cancel map and close' : 'Close gradient'}
          title={state.active ? 'Finish the current move, cancel, and close' : 'Close gradient'}
          disabled={closing || saving}
          onClick={() => void close()}
        >
          <X size={21} />
        </button>
      </header>
      <div className="gradient-toolbar">
        <div className="gradient-map-buttons">
          {(['crude', 'full'] as const).map((mode) => {
            const options = PITOT_MAP_OPTIONS[mode],
              active = state.active && state.mode === mode
            const Icon = active ? Square : mode === 'crude' ? Grid2X2 : Grid3X3
            return (
              <button
                key={mode}
                className={active ? 'gradient-cancel' : 'gradient-start'}
                disabled={
                  pending ||
                  closing ||
                  saving ||
                  (state.active ? !active || state.stage === 'cancelling' : !!unavailable)
                }
                title={
                  active
                    ? 'Finish the current move, then cancel and clear this map'
                    : `${options.step} mm spacing · ${mode === 'crude' ? '100' : '361'} points · ${options.samples} fresh samples at each point`
                }
                onClick={() => void cancelOrStart(mode)}
              >
                <Icon size={18} />
                <span>
                  {active
                    ? state.stage === 'cancelling'
                      ? 'Cancelling…'
                      : 'Cancel map'
                    : options.label}
                  <small>
                    {options.step} mm · {mode === 'crude' ? '100' : '361'} points ·{' '}
                    {options.samples} samples/point
                  </small>
                </span>
              </button>
            )
          })}
        </div>
        <div className="gradient-progress" aria-live="polite">
          <strong>
            {state.active
              ? state.stage === 'moving'
                ? 'Moving Pitot'
                : state.stage === 'sampling'
                  ? 'Averaging pressure'
                  : 'Cancelling map'
              : complete
                ? 'Map complete'
                : state.stage === 'error'
                  ? 'Map stopped'
                  : 'Ready to map'}
          </strong>
          <span>
            {state.mode
              ? `${state.points.length} / ${state.total} points · ${elapsedLabel}`
              : '0–360 mm on both axes'}
            {state.active && state.target ? ` · X ${state.target.x}, Y ${state.target.y} mm` : ''}
            {state.stage === 'sampling'
              ? ` · ${state.samples}/${PITOT_MAP_OPTIONS[state.mode!].samples} samples`
              : ''}
          </span>
          <progress
            aria-label="Mapping progress"
            value={state.points.length}
            max={state.total || 100}
          />
        </div>
      </div>
      <div
        className="gradient-notice"
        role={state.stage === 'error' || messageError ? 'alert' : 'status'}
      >
        {message ||
          state.message ||
          (!state.active && unavailable) ||
          'Keep flow steady and travel clear. Drag either map to rotate. Existing motion speeds are preserved.'}
      </div>
      <div className="gradient-map-grid">
        <SurfaceMap
          points={complete ? state.points : emptyPoints}
          field="pressurePa"
          view={view}
          onView={setView}
        />
        <SurfaceMap
          points={complete ? state.points : emptyPoints}
          field="mph"
          view={view}
          onView={setView}
        />
      </div>
      <footer className="settings-footer">
        <button onClick={() => setView(defaultView)} title="Restore the initial 3D view">
          <RotateCcw size={16} />
          Reset view
        </button>
        <span className="gradient-footer-note">
          {state.active
            ? 'Cancel finishes the current move and clears this scan.'
            : 'Pressure is averaged first; mph uses the existing airspeed calculation.'}
        </span>
        <button
          className="settings-done"
          disabled={!complete || pending || saving || closing}
          onClick={async () => {
            setSaving(true)
            setMessage('')
            try {
              const result = await window.tunnel.exportPitotMap()
              setMessageError(!result.ok)
              setMessage(result.ok ? (result.value ? 'CSV saved.' : '') : result.error)
            } finally {
              setSaving(false)
            }
          }}
        >
          <Download size={17} />
          {saving ? 'Saving…' : 'Download CSV'}
        </button>
      </footer>
    </dialog>
  )
}
const emptyPoints: PitotMapPoint[] = []
