import { useState } from 'react'
import { createPortal } from 'react-dom'
import { CHANNELS, type Action, type Snapshot } from '../../../shared/model'
import { forceIn, measuredForce, type ForceUnit, type StingSample } from '../../../domain/sting'
import { Panel, QualityBadge, format } from '../components/ui'
import { MultiTrendChart } from '../MultiTrendChart'
import type { TrendPoint } from '../TrendChart'
import { SensorPlots } from './SensorPlots'

const key = `ens-wind-tunnel:${import.meta.env.BASE_URL}:sting-axes`
function loadAxes(): { normal: string; axial: string } {
  try {
    const axes = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (
      axes &&
      /^strain[1-4]$/.test(axes.normal) &&
      /^strain[1-4]$/.test(axes.axial) &&
      axes.normal !== axes.axial
    )
      return axes
  } catch {
    /* Use the installation VI defaults if storage is unavailable. */
  }
  return { normal: 'strain2', axial: 'strain3' }
}
export function StingPage({
  snapshot: s,
  history,
  forceHistory,
  act,
  pending,
  samples,
  onSamples,
  settingsHost,
}: {
  settingsHost?: HTMLElement | null
  snapshot: Snapshot
  history: Record<string, TrendPoint[]>
  forceHistory: Record<string, TrendPoint[]>
  act: (action: Action) => unknown
  pending: boolean
  samples: StingSample[]
  onSamples: (rows: StingSample[]) => void
}) {
  const [axes, setAxes] = useState(loadAxes)
  const [unit, setUnit] = useState<ForceUnit>('N')
  const [message, setMessage] = useState('')
  const [exporting, setExporting] = useState(false)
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
        normalN: measuredForce(normal),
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
    <>
      <Panel title="Sting measurements" subtitle="Live bridge readings · normal and axial force">
        <p className="help-text">
          The installation LabVIEW VI uses Normal = Bridge 2 and Axial = Bridge 3; its user manual
          reverses these labels. Select the actual wiring below and verify with a known directional
          load. The sting’s vertical position is manually adjusted; the DAQ reports bridge readings,
          not height or position.
        </p>
        <div className="button-pair">
          <button
            disabled={pending}
            onClick={() => {
              choose('strain2', 'strain3')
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
      <div className="mapping-fields">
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
    </>
  )
  return (
    <>
      {settingsHost && createPortal(configuration, settingsHost)}
      <div className="two-columns">
        {(['normal', 'axial'] as const).map((axis, i) => {
          const id = axes[axis],
            m = s.measurements[id],
            value = measuredForce(m),
            label = i ? 'Axial' : 'Normal'
          return (
            <Panel
              key={axis}
              title={`${label} force`}
              subtitle={`${id} · ${m?.unit === 'N' ? 'saved N calibration' : 'raw counts — calibration required'}`}
            >
              <div className="airspeed-value" data-testid={`sting-${axis}`}>
                {format(value === null ? null : forceIn(value, unit), 3)} <span>{unit}</span>
              </div>
              <div className="detail-line">
                <span>Live bridge counts</span>
                <strong data-testid={`sting-${axis}-raw`}>
                  {m?.rawSpecial ?? format(m?.raw, 0)}
                </strong>
              </div>
              <div className="detail-line">
                <span>Quality</span>
                <QualityBadge quality={m?.quality ?? 'missing'} />
              </div>
              <p className="help-text">
                Calibration version {m?.calibrationVersion ?? 0}.{' '}
                {m?.unit !== 'N'
                  ? 'Live raw readings are available below. Apply the LabVIEW preset or fit this bridge in Calibration to display force.'
                  : 'Tare changes the host calibration for future samples; original counts remain recorded.'}
              </p>
              <button
                disabled={pending || s.disconnecting || value === null}
                onClick={() => act({ type: 'tare', channelId: id })}
              >
                Tare {label.toLowerCase()} force
              </button>
            </Panel>
          )
        })}
      </div>
      <Panel
        title="Normal and axial force history"
        subtitle={`Calibrated samples in ${unit} · original calibration at acquisition time`}
      >
        <MultiTrendChart
          unit={unit}
          series={(['normal', 'axial'] as const).map((axis, i) => ({
            id: axis,
            label: i ? 'Axial' : 'Normal',
            color: i ? '#407fd5' : '#009e88',
            points: (forceHistory[axes[axis]] ?? []).map((p) => ({
              ...p,
              value: p.value === null ? null : forceIn(p.value, unit),
            })),
          }))}
        />
      </Panel>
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
      <SensorPlots
        channels={CHANNELS.filter((c) => c.bank === 2)}
        history={history}
        snapshot={s}
        initiallyAll
        title="Raw sting bridge history"
        popupSettings
        settingsHost={settingsHost}
      />
    </>
  )
}
