import type { Result, Snapshot } from '../../../shared/model'
import { isFanZeroConfirmed } from '../../../domain/fan'

export function PressureTareControls({
  snapshot: s,
  scope,
  pending,
  run,
}: {
  snapshot: Snapshot
  scope: 'sources' | 'array'
  pending: boolean
  run: <T>(operation: () => Promise<Result<T>>, success?: string) => Promise<T | undefined>
}) {
  const status = s.pressureTare?.[scope] ?? {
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
              'Fan zero acknowledged. Collect 3 steady seconds before taring pressure.',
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
          'Subtract the average of the previous 3 seconds of steady pressure readings'
        }
        onClick={() =>
          void run(
            () => window.tunnel.act({ type: 'pressure-tare', scope }),
            'Pressure tare applied from the previous 3 steady seconds.',
          )
        }
      >
        Tare
      </button>
    </div>
  )
}
