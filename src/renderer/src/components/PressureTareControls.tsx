import type { Result, Snapshot } from '../../../shared/model'
import { isFanZeroConfirmed } from '../../../domain/fan'

export function PressureTareControls({
  snapshot: s,
  scope,
  pending,
  run,
  channels,
}: {
  snapshot: Snapshot
  scope: 'sources' | 'array' | 'sting'
  channels?: [string, string]
  pending: boolean
  run: <T>(operation: () => Promise<Result<T>>, success?: string) => Promise<T | undefined>
}) {
  const stingStatuses = channels?.map(
    (id) => s.stingTare?.[id] ?? { ready: false, reason: 'Waiting for sting readings.' },
  )
  const status = (scope === 'sting'
    ? (stingStatuses?.find((status) => !status.ready) ??
      (stingStatuses?.length === 2 ? { ready: true, reason: '' } : undefined))
    : s.pressureTare?.[scope]) ?? {
    ready: false,
    reason: 'Waiting for pressure readings.',
  }
  const recoverZero =
    s.daq.state === 'connected' &&
    !s.disconnecting &&
    !isFanZeroConfirmed(s.fan) &&
    s.fan.requestedMillivolts === 0 &&
    ['error', 'unverified'].includes(s.fan.status)
  return (
    <div className="pressure-tare-controls">
      {!status.ready && (
        <span
          className="pressure-tare-reason"
          id="pressure-tare-status"
          role="status"
          title={status.reason}
        >
          {status.reason}
        </span>
      )}
      {recoverZero && (
        <button
          disabled={pending}
          onClick={() =>
            void run(
              () => window.tunnel.act({ type: 'fan-output', percent: 0 }),
              `Fan zero acknowledged. Collect 3 seconds before taring ${scope === 'sting' ? 'the sting' : 'pressure'}.`,
            )
          }
        >
          Verify fan zero
        </button>
      )}
      <button
        disabled={pending || !status.ready}
        aria-describedby={status.ready ? undefined : 'pressure-tare-status'}
        title={
          status.reason ||
          `Subtract the average of the previous 3 seconds of ${scope === 'sting' ? 'both force channels' : 'steady pressure readings'}`
        }
        onClick={() =>
          void run(
            () =>
              window.tunnel.act(
                scope === 'sting'
                  ? { type: 'sting-tare', channels: channels! }
                  : { type: 'pressure-tare', scope },
              ),
            scope === 'sting'
              ? 'Normal and axial force tared together from the previous 3 seconds.'
              : 'Pressure tare applied from the previous 3 steady seconds.',
          )
        }
      >
        Tare
      </button>
    </div>
  )
}
