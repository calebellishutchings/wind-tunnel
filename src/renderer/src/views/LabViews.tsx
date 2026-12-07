import { useState } from 'react'
import { CHANNELS, type Snapshot } from '../../../shared/model'
import type { TrendPoint } from '../TrendChart'
import { Panel, format } from '../components/ui'
import { SensorPlots } from './SensorPlots'
export { PitotPage } from './Pitot'
export function ForceBalancePage({
  snapshot: s,
  history,
}: {
  snapshot: Snapshot
  history: Record<string, TrendPoint[]>
}) {
  const [normal, setNormal] = useState('strain2'),
    [axial, setAxial] = useState('strain3')
  return (
    <>
      <div className="two-columns">
        {[
          { name: 'Normal', id: normal, set: setNormal },
          { name: 'Axial', id: axial, set: setAxial },
        ].map((axis) => {
          const m = s.measurements[axis.id]
          return (
            <Panel
              key={axis.name}
              title={`${axis.name} force`}
              subtitle="Axis assignment requires a directional-load test"
            >
              <label className="field">
                Bridge channel
                <select
                  aria-label={`${axis.name} force source`}
                  value={axis.id}
                  onChange={(e) => axis.set(e.target.value)}
                >
                  {CHANNELS.filter((c) => c.bank === 2).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="airspeed-value">
                {format(m?.quality === 'good' && m.unit === 'N' ? m.value : null)} <span>N</span>
              </div>
              <p className="help-text">
                Raw: {format(m?.raw, 1)} counts. Apply a valid N calibration in Calibration before
                using this force reading. Archived source and manual disagree about normal/axial
                wiring.
              </p>
            </Panel>
          )
        })}
      </div>
      <SensorPlots
        channels={CHANNELS.filter((c) => c.bank === 2)}
        history={history}
        snapshot={s}
        initiallyAll
        title="Raw bridge readings"
      />
    </>
  )
}
