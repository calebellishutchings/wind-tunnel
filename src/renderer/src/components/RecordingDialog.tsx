import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, Download, FileChartLine, LockKeyhole, Trash2, X } from 'lucide-react'
import {
  recordingCsv,
  type RecordingCapture,
  type RecordingChannel,
  type RecordingPreferences,
} from '../recording'
import { seriesColor } from '../MultiTrendChart'
import { Panel } from './ui'

export function RecordingSettings({
  value,
  change,
  disabled,
}: {
  value: RecordingPreferences
  change: (v: RecordingPreferences) => void
  disabled: boolean
}) {
  return (
    <>
      <Panel title="Recording">
        <label className="field">
          Recording length{' '}
          <span className="recording-length-input">
            <input
              aria-label="Recording length (seconds)"
              type="number"
              min="1"
              max="600"
              step="1"
              value={value.seconds}
              disabled={disabled}
              onChange={(e) =>
                change({
                  ...value,
                  seconds: Math.max(1, Math.min(600, Math.round(Number(e.target.value) || 1))),
                })
              }
            />
            <span>sec</span>
          </span>
        </label>
        <label className="field">
          Samples/sec{' '}
          <select
            aria-label="Recording samples/sec"
            value={value.rate}
            disabled={disabled}
            onChange={(e) => change({ ...value, rate: Number(e.target.value) })}
          >
            {[1, 2, 5, 10].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <p className="recording-summary">
          {value.seconds * value.rate} samples over {value.seconds} seconds. Applies to every tab.
        </p>
        <div className="settings-advanced">
          <h3>Advanced recording settings</h3>
          <label className="setting-row">
            <span>Include raw readings as export options</span>
            <input
              type="checkbox"
              role="switch"
              aria-label="Enable raw recording readings"
              checked={value.raw}
              disabled={disabled}
              onChange={(e) => change({ ...value, raw: e.target.checked })}
            />
          </label>
          <p className="help-text">
            Raw channels, including sting bridge counts, remain unselected in the save dialog.
            Calibrated readings are always captured.
          </p>
        </div>
      </Panel>
    </>
  )
}

export function RecordingDialog({
  capture,
  onClose,
  discard,
}: {
  capture: RecordingCapture
  onClose: () => void
  discard: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [selected, setSelected] = useState(
    capture.selection ?? capture.channels.filter((c) => c.selected || c.required).map((c) => c.id),
  )
  const [saving, setSaving] = useState(false),
    [saved, setSaved] = useState(capture.saved ?? false),
    [message, setMessage] = useState(''),
    [confirmDiscard, setConfirmDiscard] = useState(false)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const dialog = ref.current!
    dialog.showModal()
    return () => {
      dialog.close()
      previous?.focus()
    }
  }, [])
  const columns = capture.channels.filter((c) => c.required || selected.includes(c.id))
  useEffect(() => {
    capture.selection = selected
  }, [capture, selected])
  const primaryGroup =
    capture.page === 'Force Balance'
      ? 'Sting'
      : capture.page === 'Pressure array'
        ? 'Pressure array'
        : ['Main', 'Pitot'].includes(capture.page)
          ? 'Wind speed'
          : 'Pressure'
  const groupPriority = (group: string) =>
    group === primaryGroup ? -1 : group === 'Raw readings' ? 10 : 0
  const groups = [...new Set(capture.channels.map((c) => c.group))].sort(
    (a, b) => groupPriority(a) - groupPriority(b),
  )
  const primaryUnit =
    capture.page === 'Force Balance' ? 'N' : ['Main', 'Pitot'].includes(capture.page) ? 'mph' : 'Pa'
  const plotPriority = (group: string) =>
    group === primaryUnit
      ? 0
      : (({ mph: 1, Pa: 2, N: 3, mm: 4, atmosphere: 5, C: 6 } as Record<string, number>)[group] ??
        7)
  const plotGroups = [
    ...new Set(columns.map((c) => (c.id === 'abs_pressure' ? 'atmosphere' : c.unit))),
  ].sort((a, b) => plotPriority(a) - plotPriority(b))
  const close = () => {
    if (!saving) saved ? discard() : onClose()
  }
  const save = async () => {
    setMessage('')
    setSaving(true)
    try {
      if (!window.showSaveFilePicker)
        throw Error('Saving CSV files requires desktop Edge or Chrome.')
      // Reach the picker directly from the Save click so browser user activation is preserved.
      const handle = await window.showSaveFilePicker({
        suggestedName: `wind-tunnel-${new Date(capture.started).toISOString().replaceAll(':', '-')}.csv`,
        types: [{ description: 'CSV data', accept: { 'text/csv': ['.csv'] } }],
      })
      const output = await handle.createWritable()
      try {
        await output.write(recordingCsv(capture, selected))
        await output.close()
      } catch (error) {
        await output.abort().catch(() => {})
        throw error
      }
      setSaved(true)
      capture.saved = true
      setMessage('CSV saved.')
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError'))
        setMessage(`Could not save CSV: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      setSaving(false)
    }
  }
  const toggle = (ids: string[], checked: boolean) => {
    setSaved(false)
    capture.saved = false
    setSelected((old) =>
      checked ? [...new Set([...old, ...ids])] : old.filter((id) => !ids.includes(id)),
    )
    setMessage('')
  }
  return (
    <dialog
      ref={ref}
      className="settings-dialog recording-dialog"
      aria-label="Review recording"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const r = e.currentTarget.getBoundingClientRect()
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          close()
      }}
    >
      <header>
        <h2>
          <FileChartLine size={20} />
          Review recording
        </h2>
        <button aria-label="Close recording review" disabled={saving} onClick={close}>
          <X size={21} />
        </button>
      </header>
      <div className="recording-overview">
        <strong>{capture.rows.length} samples</strong>
        <span>
          {capture.seconds} sec · {capture.rate} samples/sec ·{' '}
          {capture.page === 'Main'
            ? 'Home'
            : capture.page === 'Force Balance'
              ? 'Sting'
              : capture.page}
        </span>
        <p>
          {capture.reason}{' '}
          {capture.rows.length < capture.expected
            ? `${capture.expected - capture.rows.length} scheduled samples were not captured.`
            : ''}{' '}
          Missing or invalid sensor readings are blank in the CSV.
        </p>
      </div>
      <div className="recording-review-body">
        <aside className="recording-channels">
          <h3>Include in CSV</h3>
          <p>Time (seconds from start) and atmospheric pressure are always included.</p>
          {groups.map((group) => {
            const fields = capture.channels.filter((c) => c.group === group),
              optional = fields.filter((c) => !c.required)
            return (
              <section key={group}>
                <div className="recording-group-title">
                  <h4>{group}</h4>
                  {optional.length > 1 && (
                    <button
                      disabled={saving}
                      onClick={() =>
                        toggle(
                          optional.map((c) => c.id),
                          !optional.every((c) => selected.includes(c.id)),
                        )
                      }
                    >
                      {optional.every((c) => selected.includes(c.id)) ? 'Clear' : 'Select all'}
                    </button>
                  )}
                </div>
                {fields.map((c) => {
                  const count = capture.rows.filter((r) => r.values[c.id] != null).length
                  return (
                    <label key={c.id} className="recording-channel">
                      <input
                        type="checkbox"
                        disabled={c.required || saving}
                        checked={!!c.required || selected.includes(c.id)}
                        onChange={(e) => toggle([c.id], e.target.checked)}
                      />
                      <span>
                        {c.label}
                        <small>
                          {c.unit}
                          {count === 0
                            ? ' · no valid readings'
                            : count < capture.rows.length
                              ? ` · ${count} valid`
                              : ''}
                        </small>
                      </span>
                      {c.required && <LockKeyhole size={12} aria-label="Always included" />}
                    </label>
                  )
                })}
              </section>
            )
          })}
        </aside>
        <section className="recording-preview">
          <h3>
            CSV preview{' '}
            <span>
              {columns.length + 1} columns · {capture.rows.length} rows
            </span>
          </h3>
          <p>
            Separate scales for each unit and atmospheric pressure. The CSV uses the original values
            shown here.
          </p>
          {plotGroups.map((group) => (
            <RecordingPlot
              key={group}
              capture={capture}
              channels={columns.filter(
                (c) => (c.id === 'abs_pressure' ? 'atmosphere' : c.unit) === group,
              )}
              unit={group === 'atmosphere' ? 'Pa' : group}
            />
          ))}
        </section>
      </div>
      <footer className="settings-footer">
        <div className="recording-footer-leading">
          <button
            disabled={saving}
            className="recording-discard"
            onClick={() => (confirmDiscard ? discard() : setConfirmDiscard(true))}
          >
            <Trash2 size={14} />
            {confirmDiscard ? 'Confirm discard' : 'Discard'}
          </button>
          <span role="status">
            {message ||
              (confirmDiscard
                ? 'Discard this recording without saving?'
                : 'Select channels, then save your CSV.')}
          </span>
        </div>
        <div className="recording-footer-actions">
          <button disabled={saving} onClick={close}>
            {saved ? 'Done' : 'Review later'}
          </button>
          <button
            className="settings-done"
            disabled={saving || !capture.rows.length}
            onClick={() => void save()}
          >
            {saved ? <Check size={15} /> : <Download size={15} />}
            {saving ? 'Saving…' : 'Save CSV'}
          </button>
        </div>
      </footer>
    </dialog>
  )
}

function RecordingPlot({
  capture,
  channels,
  unit,
}: {
  capture: RecordingCapture
  channels: RecordingChannel[]
  unit: string
}) {
  const host = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(500)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([e]) => {
      if (e) setWidth(Math.max(200, e.contentRect.width))
    })
    observer.observe(host.current!)
    return () => observer.disconnect()
  }, [])
  const height = 200,
    left = 66,
    right = width - 16,
    top = 22,
    bottom = height - 37
  const values = capture.rows.flatMap((r) =>
    channels.flatMap((c) => (r.values[c.id] == null ? [] : [r.values[c.id]!])),
  )
  let low = Infinity,
    high = -Infinity
  for (const v of values) {
    low = Math.min(low, v)
    high = Math.max(high, v)
  }
  if (!values.length) {
    low = 0
    high = 1
  }
  const pad = Math.max(high - low, Math.abs(high) * 0.0001, 0.01) * 0.08
  low -= pad
  high += pad
  const decimals = Math.max(0, Math.min(6, Math.ceil(-Math.log10((high - low) / 4))))
  const tickLabel = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: decimals })
  const x = (t: number) => left + (t / capture.seconds) * (right - left)
  const y = (v: number) => bottom - ((v - low) / (high - low)) * (bottom - top)
  const color = (c: RecordingChannel) =>
    c.id.includes('central_ring')
      ? '#009e88'
      : c.id.includes('pitot')
        ? '#407fd5'
        : c.id === 'normal_force'
          ? '#c49a00'
          : c.id === 'axial_force'
            ? '#d93636'
            : c.id === 'anemometer_speed'
              ? '#8b5bc7'
              : seriesColor(capture.channels.findIndex((v) => v.id === c.id))
  return (
    <div className="recording-plot" ref={host}>
      <div className="recording-plot-legend">
        {channels.map((c) => (
          <span key={c.id}>
            <i style={{ background: color(c) }} />
            {c.label} <small>{unit}</small>
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Recorded ${unit} preview`}>
        <rect x={left} y={top} width={right - left} height={bottom - top} fill="#f8f9fb" />
        <text x="10" y="13">
          {unit}
        </text>
        {[0, 1, 2, 3, 4].map((i) => {
          const value = low + ((high - low) * i) / 4,
            px = left + ((right - left) * i) / 4
          return (
            <g key={i}>
              <line x1={left} x2={right} y1={y(value)} y2={y(value)} />
              <text x={left - 8} y={y(value) + 4} textAnchor="end">
                {tickLabel(value)}
              </text>
              <line x1={px} x2={px} y1={top} y2={bottom} />
              <text x={px} y={bottom + 17} textAnchor="middle">
                {Number(((capture.seconds * i) / 4).toFixed(2))}
              </text>
            </g>
          )
        })}
        {channels.map((c) => {
          let down = false
          let last = -Infinity
          const d = capture.rows
            .map((r) => {
              const v = r.values[c.id]
              if (v == null) {
                down = false
                return ''
              }
              if (r.time - last > 1.8 / capture.rate) down = false
              const command = `${down ? 'L' : 'M'}${x(r.time).toFixed(2)},${y(v).toFixed(2)}`
              down = true
              last = r.time
              return command
            })
            .join(' ')
          return <path key={c.id} d={d} fill="none" stroke={color(c)} strokeWidth="1.6" />
        })}
        {!values.length && (
          <text x={(left + right) / 2} y={(top + bottom) / 2} textAnchor="middle">
            No valid readings captured
          </text>
        )}
        <text x={(left + right) / 2} y={height - 3} textAnchor="middle">
          Time (s)
        </text>
      </svg>
    </div>
  )
}
