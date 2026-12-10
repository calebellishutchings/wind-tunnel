import { useLayoutEffect, useRef, useState, useId } from 'react'
import { createPortal } from 'react-dom'
import { CHANNELS, channelLabel, type Snapshot } from '../../../shared/model'
import { Panel, format, valid } from '../components/ui'
import { PressureGrid } from './Measurements'
import { seriesColor, type PlotSeries } from '../MultiTrendChart'
import type { TrendPoint } from '../TrendChart'
import { visibleTrendPoints, SENSOR_TREND_WINDOW_MS } from '../../../domain/trend-window'
import { snapshotAirspeed, speedIn, airspeedStatus } from '../../../domain/measurements'
import type { AirspeedSources } from '../../../shared/operator'

/** Pressure views have their own sizing; the other tabs retain their existing layout. */
export function PressureGraphs({
  snapshot: s,
  history,
  settingsHost,
}: {
  snapshot: Snapshot
  history: Record<string, TrendPoint[]>
  settingsHost: HTMLElement | null
}) {
  const ids = ['abs_pressure', 'press1', 'press2']
  const [visible, setVisible] = useState(ids)
  return (
    <>
      {settingsHost &&
        createPortal(
          <Panel title="On this page">
            {ids.map((id) => (
              <label className="setting-row" key={id}>
                <span>{channelLabel(id)}</span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={`Show ${channelLabel(id)} graph`}
                  checked={visible.includes(id)}
                  onChange={(e) =>
                    setVisible((old) =>
                      e.target.checked ? [...old, id] : old.filter((item) => item !== id),
                    )
                  }
                />
              </label>
            ))}
          </Panel>,
          settingsHost,
        )}
      <div
        className="pressure-sources-layout"
        style={{ gridTemplateColumns: `repeat(${Math.max(1, visible.length)}, minmax(0, 1fr))` }}
      >
        {ids.map((id, i) => {
          if (!visible.includes(id)) return null
          const channel = CHANNELS.find((c) => c.id === id)!
          const m = s.measurements[id]
          return (
            <section className="pressure-source-card" key={id}>
              <header>
                <h2>{channelLabel(id)}</h2>
              </header>
              <div
                className="pressure-current live-readout-band"
                data-testid={`pressure-value-${channelLabel(id)}`}
                style={{ color: ['#687b91', '#407fd5', '#009e88'][i] }}
                title={m?.quality ?? 'missing'}
              >
                <div className="live-reading-value">
                  {m?.rawSpecial ?? format(valid(m), id === 'abs_pressure' ? 3 : 2)}{' '}
                  <span>{m?.unit ?? channel.unit}</span>
                </div>
              </div>
              <PressureTrend
                unit={channel.unit}
                label={`${channelLabel(id)} pressure history`}
                series={[
                  {
                    id,
                    label: channelLabel(id),
                    color: ['#687b91', '#407fd5', '#009e88'][i]!,
                    points: history[id] ?? [],
                  },
                ]}
              />
            </section>
          )
        })}
        {!visible.length && (
          <p className="panel-note">All pressure graphs are hidden. Choose sensors in Settings.</p>
        )}
      </div>
    </>
  )
}

export function PressureArray({
  snapshot: s,
  history,
  sources,
  settingsHost,
}: {
  snapshot: Snapshot
  history: Record<string, TrendPoint[]>
  sources: AirspeedSources
  settingsHost: HTMLElement | null
}) {
  const channels = CHANNELS.filter((c) => c.bank === 6)
  const [selected, setSelected] = useState(channels.map((c) => c.id))
  const [layout, setLayout] = useState('overlay')
  const chosen = channels.filter((c) => selected.includes(c.id))
  const series: PlotSeries[] = chosen.map((c) => ({
    id: c.id,
    label: channelLabel(c.id),
    color: seriesColor(c.index),
    points: history[c.id] ?? [],
  }))
  const configuration = (
    <Panel title="On this page">
      <label className="field">
        Graph layout
        <select
          aria-label="Graph layout"
          value={layout}
          onChange={(e) => setLayout(e.target.value)}
        >
          <option value="overlay">Overlay by unit</option>
          <option value="separate">One plot per sensor</option>
        </select>
      </label>
      <div className="settings-basic">
        <div className="setting-row">
          <span>Visible sensors</span>
          <strong>{selected.length} of 24</strong>
        </div>
        <p className="settings-hint">Choose individual pressure taps in Advanced settings.</p>
      </div>
      <div className="settings-advanced">
        <div className="sensor-toolbar">
          <button onClick={() => setSelected(channels.map((c) => c.id))}>All sensors</button>
          <button onClick={() => setSelected([])}>Clear selection</button>
          <span>{selected.length} of 24 selected</span>
        </div>
        <div className="sensor-picker">
          {channels.map((c) => (
            <label key={c.id} className={selected.includes(c.id) ? 'selected' : ''}>
              <input
                type="checkbox"
                aria-label={`Plot ${channelLabel(c.id)}`}
                checked={selected.includes(c.id)}
                onChange={() =>
                  setSelected((old) =>
                    old.includes(c.id) ? old.filter((id) => id !== c.id) : [...old, c.id],
                  )
                }
              />
              <i style={{ background: seriesColor(c.index) }} />
              <span>
                {c.name}
                <small>{channelLabel(c.id)}</small>
              </span>
            </label>
          ))}
        </div>
      </div>
    </Panel>
  )
  return (
    <>
      {settingsHost && createPortal(configuration, settingsHost)}
      <div className="pressure-array-layout">
        <section className="pressure-array-values">
          <section className="pressure-array-wind" aria-label="Wind speed readings">
            <h3>Wind speed</h3>
            <div className="speed-readouts live-readout-band">
              {(['ring', 'pitot'] as const).map((kind) => {
                const result =
                  s.daq.state === 'connected' ? snapshotAirspeed(s, sources[kind]) : null
                return (
                  <div key={kind} className={kind} title={airspeedStatus(s, sources[kind])}>
                    <strong>
                      <i />
                      {kind === 'ring' ? 'central_ring' : 'pitot'}
                    </strong>
                    <div className="live-reading-value" data-testid={`array-${kind}-airspeed`}>
                      {format(result ? speedIn(result.speed, 'mph') : null)} <span>mph</span>
                    </div>
                  </div>
                )
              })}
            </div>
          </section>
          <header>
            <h2>Backpack differential pressures</h2>
          </header>
          <PressureGrid snapshot={s} />
        </section>
        <section className="pressure-array-chart">
          <header>
            <h2>24 pressure array graphs</h2>
          </header>
          {layout === 'overlay' ? (
            <PressureTrend unit="Pa" label="24 pressure array history" series={series} />
          ) : (
            <div className="pressure-small-multiples">
              {series.map((item) => (
                <section key={item.id}>
                  <h3>{item.label}</h3>
                  <PressureTrend
                    unit="Pa"
                    label={`${item.label} pressure history`}
                    series={[item]}
                  />
                </section>
              ))}
            </div>
          )}
          <div className="pressure-array-legend">
            {series.map((item) => (
              <span key={item.id}>
                <i style={{ background: item.color }} />
                {item.label}
              </span>
            ))}
          </div>
        </section>
      </div>
    </>
  )
}

export function PressureTrend({
  series,
  unit,
  label,
}: {
  series: PlotSeries[]
  unit: string
  label: string
}) {
  const clipId = useId()
  const host = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 400, height: 280 })
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        setSize({
          width: Math.max(1, entry.contentRect.width),
          height: Math.max(1, entry.contentRect.height),
        })
    })
    observer.observe(host.current!)
    return () => observer.disconnect()
  }, [])
  const { width, height } = size
  const last = Date.now(),
    first = last - SENSOR_TREND_WINDOW_MS
  series = series.map((item) => ({ ...item, points: visibleTrendPoints(item.points, last) }))
  const small = height < 120
  const left = small ? 6 : width < 240 ? 38 : 52,
    right = Math.max(left + 1, width - 16),
    top = small ? 6 : 25,
    bottom = Math.max(top + 1, height - (small ? 6 : 29))
  const all = series.flatMap((s) => s.points)
  const finite = all.flatMap((p) => (p.value !== null && Number.isFinite(p.value) ? [p.value] : []))
  const lo = finite.length ? Math.min(...finite) : 0,
    hi = finite.length ? Math.max(...finite) : 10
  const span = Math.max(hi - lo, Math.abs(hi) * 0.002, 0.1),
    low = lo - span * 0.1,
    high = hi + span * 0.1
  const x = (at: number) => left + ((at - first) / (last - first || 1)) * (right - left)
  const y = (v: number) => bottom - ((v - low) / (high - low)) * (bottom - top)
  const ticks = width < 240 ? 2 : 4
  const decimals = Math.max(1, Math.min(5, Math.ceil(-Math.log10((high - low) / 4))))
  const number = (n: number) => (Math.abs(n) >= 1e5 ? n.toExponential(1) : n.toFixed(decimals))
  const timeDecimals = last - first < 5000 ? 1 : 0
  return (
    <div ref={host} className="pressure-trend">
      <svg
        role="img"
        aria-label={label}
        data-window-ms={SENSOR_TREND_WINDOW_MS}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={left} y={top} width={right - left} height={bottom - top} />
          </clipPath>
        </defs>
        <rect x={left} y={top} width={right - left} height={bottom - top} fill="#f9fafc" />
        {!small && (
          <text x="8" y="15">
            {unit}
          </text>
        )}
        {Array.from({ length: 5 }, (_, i) => {
          const v = low + ((high - low) * i) / 4
          return (
            <g key={i}>
              <line x1={left} x2={right} y1={y(v)} y2={y(v)} />
              {!small && (
                <text x={left - 7} y={y(v) + 4} textAnchor="end">
                  {number(v)}
                </text>
              )}
            </g>
          )
        })}
        {!small &&
          Array.from({ length: ticks + 1 }, (_, i) => (
            <text
              key={i}
              x={left + ((right - left) * i) / ticks}
              y={height - 9}
              textAnchor="middle"
            >
              {i === ticks
                ? 'Now'
                : `−${(((last - first) / 1000) * (1 - i / ticks)).toFixed(timeDecimals)}s`}
            </text>
          ))}
        {series.map((s) => {
          let down = false
          const d = s.points
            .map((p, i) => {
              if (
                p.value === null ||
                !Number.isFinite(p.value) ||
                (i && p.at - s.points[i - 1]!.at > 2000)
              )
                down = false
              if (p.value === null || !Number.isFinite(p.value)) return ''
              const segment = `${down ? 'L' : 'M'}${x(p.at).toFixed(2)},${y(p.value).toFixed(2)}`
              down = true
              return segment
            })
            .join(' ')
          return (
            <path
              key={s.id}
              d={d}
              fill="none"
              stroke={s.color}
              strokeWidth="1.6"
              clipPath={`url(#${clipId})`}
            />
          )
        })}
        {!finite.length && !small && (
          <text x={(left + right) / 2} y={(top + bottom) / 2} textAnchor="middle">
            Waiting for data
          </text>
        )}
      </svg>
    </div>
  )
}
