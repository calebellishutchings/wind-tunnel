import { channelLabel } from '../../../shared/model'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { Channel, Snapshot } from '../../../shared/model'
import type { TrendPoint } from '../TrendChart'
import { MultiTrendChart, seriesColor } from '../MultiTrendChart'
import { Panel, format } from '../components/ui'
import { PressureTrend } from './Pressure'

export function SensorPlots({
  channels,
  history,
  snapshot,
  title = 'Raw sensor graphs',
  initiallyAll = false,
  settingsHost,
  popupSettings = false,
  consoleView = false,
}: {
  settingsHost?: HTMLElement | null
  popupSettings?: boolean
  consoleView?: boolean
  channels: Channel[]
  history: Record<string, TrendPoint[]>
  snapshot: Snapshot
  title?: string
  initiallyAll?: boolean
}) {
  const [selected, setSelected] = useState<string[]>(
    initiallyAll ? channels.map((c) => c.id) : channels.slice(0, 2).map((c) => c.id),
  )
  const [layout, setLayout] = useState<'overlay' | 'separate'>('overlay')
  const chosen = channels.filter((c) => selected.includes(c.id))
  const groups =
    layout === 'separate'
      ? chosen.map((c) => [c])
      : Object.values(
          chosen.reduce<Record<string, Channel[]>>((out, c) => {
            ;(out[c.unit] ??= []).push(c)
            return out
          }, {}),
        )
  const toggle = (id: string) =>
    setSelected((old) => (old.includes(id) ? old.filter((s) => s !== id) : [...old, id]))
  const configuration = (
    <>
      <label className="field">
        Graph layout{' '}
        <select
          aria-label="Graph layout"
          value={layout}
          onChange={(e) => setLayout(e.target.value as 'overlay' | 'separate')}
        >
          <option value="overlay">Overlay by unit</option>
          <option value="separate">One plot per sensor</option>
        </select>
      </label>{' '}
      {consoleView && (
        <div className="settings-basic">
          <div className="setting-row">
            <span>Visible sensors</span>
            <strong>
              {selected.length} of {channels.length}
            </strong>
          </div>
          <p className="settings-hint">Choose individual sensors in Advanced settings.</p>
        </div>
      )}
      <div className={consoleView ? 'settings-advanced' : undefined}>
        <div className="sensor-toolbar">
          <button onClick={() => setSelected(channels.map((c) => c.id))}>All sensors</button>
          <button onClick={() => setSelected([])}>Clear selection</button>
          <span>
            {selected.length} of {channels.length} selected
          </span>
        </div>
        <div className="sensor-picker">
          {channels.map((c, i) => {
            const m = snapshot.measurements[c.id]
            return (
              <label key={c.id} className={selected.includes(c.id) ? 'selected' : ''}>
                <input
                  type="checkbox"
                  aria-label={`Plot ${channelLabel(c.id)}`}
                  checked={selected.includes(c.id)}
                  onChange={() => toggle(c.id)}
                />
                <i style={{ background: seriesColor(i) }} />
                <span>
                  {c.name}
                  <small>{channelLabel(c.id)}</small>
                </span>
                <strong>
                  {m?.rawSpecial ?? format(m?.raw, 1)} <small>{c.unit}</small>
                </strong>
              </label>
            )
          })}
        </div>
      </div>
    </>
  )
  if (consoleView)
    return (
      <>
        {settingsHost &&
          createPortal(<Panel title="On this page">{configuration}</Panel>, settingsHost)}
        <div className="raw-sensor-viewer">
          {groups.length === 0 ? (
            <p className="panel-note">Choose sensors in Settings to display their readings.</p>
          ) : (
            groups.map((group) => (
              <section className="pressure-source-card" key={group.map((c) => c.id).join(',')}>
                <header>
                  <h2>
                    {layout === 'separate'
                      ? `Raw ${group[0]!.name}`
                      : `Raw ${group[0]!.unit} sensors`}
                  </h2>
                </header>
                <div
                  className="raw-sensor-readouts"
                  title="Original sensor readings, before channel calibration and pressure tare."
                >
                  {group.map((c) => (
                    <div key={c.id} style={{ color: seriesColor(channels.indexOf(c)) }}>
                      <span>{channelLabel(c.id)}</span>
                      <strong>
                        {snapshot.measurements[c.id]?.rawSpecial ??
                          format(snapshot.measurements[c.id]?.raw, 2)}{' '}
                        <small>{c.unit}</small>
                      </strong>
                    </div>
                  ))}
                </div>
                <PressureTrend
                  unit={group[0]!.unit}
                  label={`${group.map((c) => channelLabel(c.id)).join(', ')} raw history`}
                  series={group.map((c) => ({
                    id: c.id,
                    label: channelLabel(c.id),
                    color: seriesColor(channels.indexOf(c)),
                    points: history[c.id] ?? [],
                  }))}
                />
              </section>
            ))
          )}
        </div>
      </>
    )
  return (
    <Panel title={title}>
      {popupSettings ? settingsHost && createPortal(configuration, settingsHost) : configuration}
      {groups.length === 0 ? (
        <p className="panel-note">Select sensors to display their raw readings.</p>
      ) : (
        groups.map((group) => (
          <div className="sensor-plot" key={group.map((c) => c.id).join(',')}>
            <h3>{layout === 'separate' ? group[0]!.name : `${group[0]!.unit} channels`}</h3>
            <MultiTrendChart
              unit={group[0]!.unit}
              series={group.map((c) => ({
                id: c.id,
                label: channelLabel(c.id),
                color: seriesColor(channels.indexOf(c)),
                points: history[c.id] ?? [],
              }))}
            />
          </div>
        ))
      )}
    </Panel>
  )
}
