import { useEffect, useState } from 'react'
import type { Result, Snapshot } from '../../../shared/model'
import { CHANNELS } from '../../../shared/model'
import { windContext } from '../../../domain/wind-speed'
import { Panel } from '../components/ui'

export function WindCalibrationPanel({
  snapshot: s,
  run,
  pending,
}: {
  snapshot: Snapshot
  run: <T>(operation: () => Promise<Result<T>>, success?: string) => Promise<T | undefined>
  pending: boolean
}) {
  const [channelId, setChannelId] = useState('press1')
  const [averagingSeconds, setAveragingSeconds] = useState<5 | 8 | 10>(8)
  const [expanded, setExpanded] = useState(false)
  const state = s.windSpeed,
    profile = state?.profile
  const busy = !!state?.active
  useEffect(() => {
    if (busy) setExpanded(true)
  }, [busy])
  const connected =
    s.daq.state === 'connected' &&
    s.acquisition === 'running' &&
    s.fan.status === 'confirmed' &&
    !s.emergencyStopped &&
    !s.disconnecting
  const compatible =
    profile && profile.channelId === channelId && profile.context === windContext(s, channelId)
  const lastPass = profile?.passes.at(-1)
  const rows = lastPass?.points.length ? lastPass.points : (profile?.coarse ?? [])
  return (
    <Panel
      title="Wind-speed calibration"
      subtitle="Measured mapping · 59% output ceiling · fixed output during each sample"
    >
      <details
        className="wind-calibration"
        open={expanded}
        onToggle={(e) => setExpanded(e.currentTarget.open)}
      >
        <summary>
          {profile?.curve
            ? `${profile.curve.knots.length ? 'Refined' : 'Coarse linear'} mapping · 0–${profile.curve.maxMph.toFixed(1)} mph · ${profile.channelId}`
            : 'Set up the coarse and 2 mph calibration sweeps'}
        </summary>
        <p className="help-text">
          Keep the Pitot at a fixed reference position and the tunnel configuration unchanged. The
          coarse sweep tests 0, 11.8, 23.6, 35.4, 47.2 and 59% output. Then test 0–70 mph in 2 mph
          steps using that fit. Each point settles for 5 seconds and averages fresh readings for the
          selected time; drifting windows repeat up to three times. Completion or interruption
          requests fan zero.
        </p>
        <div className="mapping-fields">
          <label className="field">
            Calibration pressure reference
            <select
              aria-label="Wind calibration pressure source"
              value={channelId}
              disabled={busy}
              onChange={(e) => setChannelId(e.target.value)}
            >
              {CHANNELS.filter((c) => c.unit === 'Pa').map((c) => (
                <option key={c.id} value={c.id}>
                  {c.id === 'press1' ? 'Pitot · ' : c.id === 'press2' ? 'Central ring · ' : ''}
                  {c.name} ({c.id})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Average each point
            <select
              aria-label="Wind averaging duration"
              value={averagingSeconds}
              disabled={busy}
              onChange={(e) => setAveragingSeconds(Number(e.target.value) as 5 | 8 | 10)}
            >
              {[5, 8, 10].map((n) => (
                <option key={n} value={n}>
                  {n} seconds
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="button-pair">
          <button
            className="primary"
            disabled={pending || busy || !connected}
            onClick={() =>
              void run(() =>
                window.tunnel.windAct({
                  type: 'wind-calibration-start',
                  phase: 'rough',
                  channelId,
                  averagingSeconds,
                }),
              )
            }
          >
            Start coarse sweep (max 59%)
          </button>
          <button
            disabled={
              pending ||
              busy ||
              !connected ||
              !compatible ||
              !profile?.curve ||
              profile.curve.maxMph < 70
            }
            onClick={() =>
              void run(() =>
                window.tunnel.windAct({
                  type: 'wind-calibration-start',
                  phase: 'verify',
                  channelId,
                  averagingSeconds,
                }),
              )
            }
          >
            Verify every 2 mph
          </button>
          <button
            className="stop-button"
            disabled={!busy}
            onClick={() => void run(() => window.tunnel.windAct({ type: 'wind-calibration-stop' }))}
          >
            Stop sweep and zero fan
          </button>
        </div>
        <p className="help-text" role="status" aria-label="Wind calibration status">
          {state?.message ?? 'No measured mph mapping yet.'}
        </p>
        {busy && (
          <div className="wind-progress" data-testid="wind-progress">
            <progress max={state.totalPoints} value={Math.max(0, state.pointIndex - 1)} />
            <strong>
              {state.phase === 'rough' ? 'Coarse' : '2 mph verification'} · point {state.pointIndex}
              /{state.totalPoints} · {state.percent.toFixed(2)}%
              {state.targetMph !== null && ` → target ${state.targetMph} mph`}
            </strong>
            <span>
              {state.stage} · {state.secondsRemaining} s · {state.samples} samples
              {state.meanMph !== null && ` · average ${state.meanMph.toFixed(2)} mph`}
            </span>
          </div>
        )}
        {profile?.curve && (
          <p className="help-text">
            Linear fit: mph = {profile.curve.slope.toFixed(4)} × output %{' '}
            {profile.curve.intercept < 0 ? '−' : '+'} {Math.abs(profile.curve.intercept).toFixed(3)}
            . RMS deviation {profile.curve.rmsErrorMph.toFixed(2)} mph.
            {profile.curve.knots.length > 0 &&
              ' Local linear corrections use the measured 2 mph checks.'}
            {lastPass &&
              ` Latest pass: ${lastPass.points.length}/36 points; maximum measured target error ${lastPass.maximumErrorMph.toFixed(2)} mph. The corrected curve can be tested with another pass.`}
          </p>
        )}
        {profile && !compatible && (
          <p className="help-text">
            This saved mapping uses another reference, pressure calibration or room temperature.
            Select its reference or collect a new mapping.
          </p>
        )}
        {rows.length > 0 && (
          <div className="wind-points">
            <table>
              <thead>
                <tr>
                  <th>Target mph</th>
                  <th>Output %</th>
                  <th>Mean mph</th>
                  <th>Error mph</th>
                  <th>SD mph</th>
                  <th>Samples</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p, i) => (
                  <tr key={i}>
                    <td>{p.targetMph ?? 'Coarse'}</td>
                    <td>{p.percent.toFixed(3)}</td>
                    <td>{p.meanMph.toFixed(3)}</td>
                    <td>{p.targetMph === null ? '—' : (p.meanMph - p.targetMph).toFixed(3)}</td>
                    <td>{p.standardDeviationMph.toFixed(3)}</td>
                    <td>
                      {p.samples} / {p.durationSeconds}s
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="button-pair">
          <button
            disabled={!profile || busy || pending}
            onClick={() =>
              void run(() => window.tunnel.exportWindProfile(), 'Wind-speed mapping saved.')
            }
          >
            Export wind mapping JSON
          </button>
          <button
            disabled={busy || pending || s.daq.state !== 'disconnected'}
            onClick={() =>
              void run(() => window.tunnel.importWindProfile(), 'Wind-speed mapping imported.')
            }
          >
            Import wind mapping JSON
          </button>
        </div>
        <p className="help-text">
          Sweeps need this tab visible and fresh pressure data. Accepted points are saved in this
          browser after each window. A missing reference, changed calibration, Stop, Disconnect or
          hidden tab cancels the sweep. MPH targets use only the measured range, up to 70 mph;
          percentage mode remains available separately.
        </p>
      </details>
    </Panel>
  )
}
