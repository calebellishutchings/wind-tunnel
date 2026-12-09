import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { RotateCcw } from 'lucide-react'
import { CHANNELS, type Action, type Snapshot } from '../../../shared/model'
import { forceIn, measuredForce, type ForceUnit, type StingSample } from '../../../domain/sting'
import { Panel, QualityBadge, format } from '../components/ui'
import { seriesColor } from '../MultiTrendChart'
import type { TrendPoint } from '../TrendChart'
import { PressureTrend } from './Pressure'
import { SpeedChart } from './Home'
import { snapshotAirspeed, speedIn, airspeedStatus } from '../../../domain/measurements'
import type { AirspeedSources } from '../../../shared/operator'

const legacyKey = `ens-wind-tunnel:${import.meta.env.BASE_URL}:sting-axes`
const key = `${legacyKey}-v2`
const bridges = CHANNELS.filter((c) => c.bank === 2)
function loadAxes(): { normal: string; axial: string } {
  let selected = { normal: 'strain3', axial: 'strain2' }
  try {
    for (const storageKey of [key, legacyKey]) {
      const axes = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
      if (
        axes &&
        /^strain[1-4]$/.test(axes.normal) &&
        /^strain[1-4]$/.test(axes.axial) &&
        axes.normal !== axes.axial
      ) {
        if (storageKey === key) return axes
        selected = { normal: axes.axial, axial: axes.normal }
        break
      }
    }
    localStorage.setItem(key, JSON.stringify(selected))
  } catch {
    /* Use the corrected wiring if storage is unavailable. */
  }
  return selected
}
const orientedForce = (value: number | null, axis: 'normal' | 'axial') =>
  value === null ? null : axis === 'normal' ? -value : value
export function StingPage({
  snapshot: s,
  history,
  forceHistory,
  speedHistory,
  sources,
  act,
  pending,
  samples,
  onSamples,
  settingsHost,
}: {
  settingsHost?: HTMLElement | null
  snapshot: Snapshot
  history: Record<string, TrendPoint[]>
  speedHistory: Record<'pitot' | 'ring', TrendPoint[]>
  sources: AirspeedSources
  forceHistory: Record<string, TrendPoint[]>
  act: (action: Action) => unknown
  pending: boolean
  samples: StingSample[]
  onSamples: (rows: StingSample[]) => void
}) {
  const [axes, setAxes] = useState(loadAxes)
  useEffect(() => {
    window.tunnel.setRecoverySources?.('sting', [axes.normal, axes.axial])
  }, [axes.normal, axes.axial])
  const [unit, setUnit] = useState<ForceUnit>('N')
  const [message, setMessage] = useState('')
  const [exporting, setExporting] = useState(false)
  const [seconds, setSeconds] = useState(60)
  const [rawSelected, setRawSelected] = useState(bridges.map((c) => c.id))
  const [rawLayout, setRawLayout] = useState('overlay')
  const rawHistory = (
    <StingRawHistory snapshot={s} history={history} selected={rawSelected} layout={rawLayout} />
  )
  const choose = (normal: string, axial: string) => {
    setAxes({ normal, axial })
    try {
      localStorage.setItem(key, JSON.stringify({ normal, axial }))
    } catch {
      setMessage('Channel selection is available for this visit; browser storage is unavailable.')
    }
  }
  const normal = s.measurements[axes.normal],
    axial = s.measurements[axes.axial]
  const fresh =
    normal?.quality === 'good' &&
    axial?.quality === 'good' &&
    normal.calibrationVersion === (s.calibrations[axes.normal]?.version ?? 0) &&
    axial.calibrationVersion === (s.calibrations[axes.axial]?.version ?? 0)
  const sample = () => {
    if (!fresh || samples.length >= 1000) return
    onSamples([
      ...samples,
      {
        at: s.at,
        normalChannel: axes.normal,
        axialChannel: axes.axial,
        normalN: orientedForce(measuredForce(normal), 'normal'),
        axialN: measuredForce(axial),
        normalRaw: normal.raw,
        axialRaw: axial.raw,
        normalVersion: normal.calibrationVersion,
        axialVersion: axial.calibrationVersion,
      },
    ])
    setMessage('Sting sample added. CSV retains canonical N and original bridge counts.')
  }
  const exportSamples = async () => {
    setExporting(true)
    setMessage('')
    try {
      const result = await window.tunnel.exportStingSamples(samples)
      if (!result.ok) throw Error(result.error)
      if (result.value) setMessage('Sting CSV saved.')
    } catch (error) {
      setMessage(String(error))
    } finally {
      setExporting(false)
    }
  }
  const configuration = (
    <div className="sting-settings">
      <Panel title="Sting measurements" subtitle="Live bridge readings · normal and axial force">
        <p className="help-text">
          Normal uses Bridge 3 with its force direction inverted; axial uses Bridge 2. Raw bridge
          counts are unchanged. The sting’s vertical position is manually adjusted.
        </p>
        <div className="button-pair">
          <button
            className="settings-advanced"
            disabled={pending}
            onClick={() => {
              choose('strain3', 'strain2')
              act({ type: 'sting-preset' })
            }}
          >
            Use LabVIEW sting curves (Bridges 2/3)
          </button>
          <label className="field">
            Force display unit
            <select
              aria-label="Sting force unit"
              value={unit}
              onChange={(e) => setUnit(e.target.value as ForceUnit)}
            >
              {(['N', 'lbf', 'kgf'] as const).map((u) => (
                <option key={u}>{u}</option>
              ))}
            </select>
          </label>
        </div>
        <p className="help-text">
          The preset converts the VI’s saved raw-per-kg fits into N using its 9.81 multiplier. Apply
          it only for the same sting, wiring and HX711 gain; confirm a known load and tare unloaded
          before relying on the force values. Existing custom channel calibrations are used until
          you explicitly replace them.
        </p>
      </Panel>
      <div className="settings-advanced mapping-fields">
        {(['normal', 'axial'] as const).map((axis) => (
          <label className="field" key={axis}>
            {axis === 'normal' ? 'Normal' : 'Axial'} bridge
            <select
              aria-label={`${axis === 'normal' ? 'Normal' : 'Axial'} force source`}
              value={axes[axis]}
              onChange={(e) =>
                choose(
                  axis === 'normal' ? e.target.value : axes.normal,
                  axis === 'axial' ? e.target.value : axes.axial,
                )
              }
            >
              {CHANNELS.filter((c) => c.bank === 2).map((c) => (
                <option
                  key={c.id}
                  value={c.id}
                  disabled={c.id === axes[axis === 'normal' ? 'axial' : 'normal']}
                >
                  {c.name} ({c.id})
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="settings-advanced">
        <Panel title="Raw bridge readings">
          <label className="field">
            Raw bridge graph layout
            <select
              aria-label="Raw bridge graph layout"
              value={rawLayout}
              onChange={(e) => setRawLayout(e.target.value)}
            >
              <option value="overlay">Overlay by unit</option>
              <option value="separate">One plot per sensor</option>
            </select>
          </label>
          <div className="sensor-toolbar">
            <button onClick={() => setRawSelected(bridges.map((c) => c.id))}>All sensors</button>
            <button onClick={() => setRawSelected([])}>Clear selection</button>
            <span>{rawSelected.length} of 4 selected</span>
          </div>
          <div className="sensor-picker">
            {bridges.map((c, i) => (
              <label key={c.id} className={rawSelected.includes(c.id) ? 'selected' : ''}>
                <input
                  type="checkbox"
                  aria-label={`Plot ${c.id}`}
                  checked={rawSelected.includes(c.id)}
                  onChange={() =>
                    setRawSelected((old) =>
                      old.includes(c.id) ? old.filter((id) => id !== c.id) : [...old, c.id],
                    )
                  }
                />
                <i style={{ background: seriesColor(i) }} />
                <span>
                  {c.name}
                  <small>{c.id}</small>
                </span>
              </label>
            ))}
          </div>
        </Panel>
        {rawHistory}
      </div>
      <div className="settings-advanced">
        <Panel
          title="Sting sampled data"
          subtitle="LabVIEW-style point samples · up to 1000 rows · retained while navigating this visit"
        >
          <div className="button-pair">
            <button
              className="primary"
              disabled={!fresh || pending || samples.length >= 1000}
              onClick={sample}
            >
              Sample sting
            </button>
            <button disabled={!samples.length || exporting} onClick={() => void exportSamples()}>
              Export sting CSV
            </button>
          </div>
          <p role="status" aria-label="Sting sample status" className="help-text">
            {message ||
              `${samples.length} sampled rows. Use Record session for continuous acquisition and full raw-data export.`}
          </p>
          <div className="wind-points">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Normal bridge</th>
                  <th>Normal ({unit})</th>
                  <th>Axial bridge</th>
                  <th>Axial ({unit})</th>
                  <th>Raw normal</th>
                  <th>Raw axial</th>
                </tr>
              </thead>
              <tbody>
                {samples.map((r, i) => (
                  <tr key={i}>
                    <td>{new Date(r.at).toLocaleTimeString()}</td>
                    <td>{r.normalChannel}</td>
                    <td>{format(r.normalN === null ? null : forceIn(r.normalN, unit), 3)}</td>
                    <td>{r.axialChannel}</td>
                    <td>{format(r.axialN === null ? null : forceIn(r.axialN, unit), 3)}</td>
                    <td>{format(r.normalRaw, 0)}</td>
                    <td>{format(r.axialRaw, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
        <Panel
          title="All sting bridge inputs"
          subtitle="Four raw HX711 channels · counts are not strain or force units"
        >
          <div className="two-columns">
            {CHANNELS.filter((c) => c.bank === 2).map((c) => (
              <div key={c.id} className="detail-line">
                <span>
                  {c.name} ({c.id}) · {s.measurements[c.id]?.quality ?? 'missing'}
                </span>
                <strong>
                  {s.measurements[c.id]?.rawSpecial ?? format(s.measurements[c.id]?.raw, 0)} counts
                </strong>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  )
  return (
    <>
      {settingsHost && createPortal(configuration, settingsHost)}
      <div className="sting-page-layout">
        <section className="sting-graph-card sting-force-card">
          <header>
            <h2>Normal and axial force history</h2>
          </header>
          {[axes.normal, axes.axial].some(
            (id) => !s.calibrations[id] || s.calibrations[id]?.unit !== 'N',
          ) && (
            <p className="sting-calibration-notice" role="status">
              Force calibration required. Open Sting Settings → Advanced settings → Calibration, or
              explicitly apply the saved LabVIEW curves. USB reconnection does not replace
              calibration.
            </p>
          )}
          <div className="sting-force-readouts">
            {(['normal', 'axial'] as const).map((axis, i) => {
              const id = axes[axis],
                m = s.measurements[id],
                value = orientedForce(measuredForce(m), axis)
              const label = i ? 'Axial' : 'Normal',
                color = i ? '#407fd5' : '#009e88'
              return (
                <div key={axis} className="sting-force-readout">
                  <div className="sting-readout-label">
                    <strong>
                      <i style={{ background: color }} />
                      {label} force
                    </strong>
                    <button
                      disabled={pending || s.disconnecting || value === null}
                      aria-label={`Tare ${label.toLowerCase()} force`}
                      title={`Tare ${label.toLowerCase()} force`}
                      onClick={() => act({ type: 'tare', channelId: id })}
                    >
                      <RotateCcw size={13} /> Tare
                    </button>
                  </div>
                  <div
                    className="sting-force-value"
                    data-testid={`sting-${axis}`}
                    style={{ color }}
                    title={`${id} · calibration version ${m?.calibrationVersion ?? 0}${m?.unit !== 'N' ? ' · force calibration required' : ''}`}
                  >
                    {format(value === null ? null : forceIn(value, unit), 3)} <span>{unit}</span>
                  </div>
                  <div className="sting-readout-detail" title="Reading quality">
                    <QualityBadge quality={m?.quality ?? 'missing'} />
                  </div>
                </div>
              )
            })}
          </div>
          <PressureTrend
            unit={unit}
            label="Normal and axial force history"
            series={(['normal', 'axial'] as const).map((axis, i) => ({
              id: axis,
              label: i ? 'Axial' : 'Normal',
              color: i ? '#407fd5' : '#009e88',
              points: (forceHistory[axes[axis]] ?? []).map((p) => ({
                ...p,
                value: p.value === null ? null : forceIn(orientedForce(p.value, axis)!, unit),
              })),
            }))}
          />
        </section>
        <section className="sting-graph-card sting-speed-card speed-panel">
          <header>
            <h2>Wind speed</h2>
            <div className="time-selector" aria-label="Sting wind speed history duration">
              {[30, 60, 300].map((n) => (
                <button key={n} aria-pressed={seconds === n} onClick={() => setSeconds(n)}>
                  {n === 30 ? '30s' : n === 60 ? '1m' : '5m'}
                </button>
              ))}
            </div>
          </header>
          <div className="speed-readouts">
            {(['ring', 'pitot'] as const).map((kind) => {
              const result = s.daq.state === 'connected' ? snapshotAirspeed(s, sources[kind]) : null
              return (
                <div key={kind} className={kind} title={airspeedStatus(s, sources[kind])}>
                  <strong>
                    <i />
                    {kind === 'ring' ? 'central_ring' : 'pitot'}
                  </strong>
                  <div data-testid={`sting-${kind}-airspeed`}>
                    {format(result ? speedIn(result.speed, 'mph') : null)} <span>mph</span>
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
              connected={s.daq.state === 'connected'}
              unit="mph"
            />
          </div>
        </section>
      </div>
    </>
  )
}

function StingRawHistory({
  snapshot: s,
  history,
  selected,
  layout,
}: {
  snapshot: Snapshot
  history: Record<string, TrendPoint[]>
  selected: string[]
  layout: string
}) {
  const chosen = bridges.filter((c) => selected.includes(c.id))
  const series = chosen.map((c) => ({
    id: c.id,
    label: c.name,
    color: seriesColor(bridges.indexOf(c)),
    points: history[c.id] ?? [],
  }))
  return (
    <section className="sting-graph-card sting-raw-card">
      <header>
        <h2>Raw sting bridge history</h2>
      </header>
      <div className="sting-raw-readouts">
        {chosen.map((c) => {
          const m = s.measurements[c.id],
            color = seriesColor(bridges.indexOf(c))
          return (
            <div key={c.id} title={`${c.id} · ${m?.quality ?? 'missing'}`}>
              <strong>
                <i style={{ background: color }} />
                {c.name}
              </strong>
              <div className="sting-raw-value" style={{ color }}>
                {m?.quality === 'good' ? (m.rawSpecial ?? format(m.raw, 0)) : '—'}{' '}
                <span>counts</span>
              </div>
            </div>
          )
        })}
      </div>
      {!series.length ? (
        <p className="sting-graph-empty">Select bridges in Sting Settings → Advanced settings.</p>
      ) : layout === 'overlay' ? (
        <PressureTrend unit="counts" label="Raw sting bridge history" series={series} />
      ) : (
        <div className="sting-raw-multiples">
          {series.map((item) => (
            <section key={item.id}>
              <h3>{item.label}</h3>
              <PressureTrend unit="counts" label={`${item.label} raw history`} series={[item]} />
            </section>
          ))}
        </div>
      )}
    </section>
  )
}
