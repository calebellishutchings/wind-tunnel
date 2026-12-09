import { useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'

const readingSchema = z.object({
  type: z.literal('reading'),
  timestamp: z.string().refine((value) => Number.isFinite(Date.parse(value))),
  speed_m_s: z.number().finite().nonnegative(),
  rssi_dbm: z.number().finite(),
  device_name: z.string(),
})
type Reading = z.infer<typeof readingSchema>
const messageSchema = z.union([
  readingSchema,
  z.object({ type: z.literal('status'), connected: z.boolean(), ever_seen: z.boolean() }),
])
const BRIDGE_ORIGIN = 'http://127.0.0.1:8765'
export function Ut363bt() {
  const stream = useRef<EventSource | null>(null)
  const [listenerOpen, setListenerOpen] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('Start the local UT363BT listener, then connect.')
  const [unit, setUnit] = useState<'mph' | 'm/s'>('mph')
  const [readings, setReadings] = useState<Reading[]>([])
  const [now, setNow] = useState(Date.now)
  const [downloading, setDownloading] = useState(false)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const at = Date.now()
      setNow(at)
      setReadings((old) => old.filter((reading) => Date.parse(reading.timestamp) >= at - 120000))
    }, 1000)
    return () => {
      window.clearInterval(timer)
      stream.current?.close()
      stream.current = null
    }
  }, [])
  const disconnect = () => {
    stream.current?.close()
    stream.current = null
    setListenerOpen(false)
    setConnecting(false)
    setStatus(
      'Local listener disconnected. Its CSV logging continues until the listener is stopped.',
    )
  }
  const connect = () => {
    stream.current?.close()
    setError('')
    setListenerOpen(false)
    setConnecting(true)
    setStatus('Connecting to the local listener…')
    const source = new EventSource(`${BRIDGE_ORIGIN}/events`)
    stream.current = source
    source.onopen = () => {
      if (stream.current !== source) return
      setConnecting(false)
      setListenerOpen(true)
      setStatus('Connected to local listener. Waiting for the meter…')
    }
    source.onmessage = (event) => {
      if (stream.current !== source) return
      try {
        const message = messageSchema.parse(JSON.parse(event.data))
        if (message.type === 'reading') {
          if (Date.parse(message.timestamp) > Date.now() + 5000)
            throw Error('Reading timestamp is in the future')
          setNow(Date.now())
          setStatus(`Receiving ${message.device_name} · ${message.rssi_dbm} dBm`)
          setReadings((old) =>
            [...old.filter((r) => Date.parse(r.timestamp) >= Date.now() - 120000), message].slice(
              -2000,
            ),
          )
        } else {
          setStatus(
            message.connected
              ? 'Receiving UT363BT readings.'
              : message.ever_seen
                ? 'Listener open, but the meter is not being heard.'
                : 'Listener open, searching for UT363BT.',
          )
        }
      } catch {
        setError('The listener sent an invalid reading; it was ignored.')
      }
    }
    source.onerror = () => {
      if (stream.current !== source) return
      setListenerOpen(false)
      setConnecting(false)
      setError(
        'Could not reach the local listener. Start tools/ut363bt_bridge.py and allow localhost access in browser site settings if prompted.',
      )
      setStatus('Local listener unavailable.')
      source.close()
      stream.current = null
    }
  }
  const download = async () => {
    setDownloading(true)
    try {
      const response = await fetch(`${BRIDGE_ORIGIN}/download.csv`, {
        signal: AbortSignal.timeout(10000),
      })
      if (!response.ok) throw Error(`Listener returned HTTP ${response.status}`)
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = 'UT363BT-readings.csv'
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch {
      setError(
        'Could not download CSV. Check that the local listener is running and localhost access is allowed.',
      )
    } finally {
      setDownloading(false)
    }
  }
  const visibleReadings = useMemo(
    () =>
      readings.filter(
        (r) => Date.parse(r.timestamp) >= now - 120000 && Date.parse(r.timestamp) <= now,
      ),
    [readings, now],
  )
  const values = visibleReadings.map((reading) => convertUt363Speed(reading.speed_m_s, unit))
  const latest = visibleReadings.at(-1)
  const connected = listenerOpen && !!latest && now - Date.parse(latest.timestamp) <= 5000
  const current = connected ? latest : undefined
  const average = values.length
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null
  const peak = values.length ? Math.max(...values) : null

  return (
    <section className="ut363-page">
      <div className="ut363-toolbar">
        <div>
          <p className="muted">Bluetooth wind-speed instrument</p>
          <p className="ut363-status" role="status">
            <span className={`ut363-indicator ${connected ? 'live' : ''}`} />
            {listenerOpen && !connected && readings.length > 0
              ? 'Listener open, but no recent meter readings.'
              : status}
          </p>
        </div>
        <div className="ut363-actions">
          {(listenerOpen || connecting) && (
            <button onClick={disconnect}>Disconnect listener</button>
          )}
          <button className="primary" disabled={connecting} onClick={connect}>
            {connecting ? 'Connecting…' : listenerOpen ? 'Reconnect listener' : 'Connect listener'}
          </button>
          <button
            className="ut363-download"
            disabled={!listenerOpen || downloading}
            onClick={() => void download()}
          >
            Download CSV
          </button>
        </div>
      </div>

      {error && (
        <div className="feedback error" role="alert">
          {error}
        </div>
      )}

      <div className="ut363-grid">
        <article className="ut363-card ut363-primary-card">
          <div className="ut363-card-heading">
            <span>Live wind speed</span>
            <div className="ut363-units" aria-label="Display units">
              <button className={unit === 'mph' ? 'active' : ''} onClick={() => setUnit('mph')}>
                mph
              </button>
              <button className={unit === 'm/s' ? 'active' : ''} onClick={() => setUnit('m/s')}>
                m/s
              </button>
            </div>
          </div>
          <div className="ut363-reading">
            <strong>{current ? convertUt363Speed(current.speed_m_s, unit).toFixed(2) : '—'}</strong>
            <span>{unit}</span>
          </div>
          <p className="muted ut363-last">
            {current
              ? `Meter broadcast ${current.speed_m_s.toFixed(2)} m/s · ${new Date(current.timestamp).toLocaleTimeString()}`
              : readings.length
                ? 'No fresh meter reading'
                : 'Waiting for the first measurement'}
          </p>
        </article>

        <article className="ut363-card ut363-chart-card">
          <div className="ut363-card-heading">
            <span>Recent readings</span>
            <span className="muted">2 minutes</span>
          </div>
          <div className="ut363-chart" aria-label="Wind speed history">
            {values.length < 2 ? (
              <p className="muted">The chart will appear as readings arrive.</p>
            ) : (
              <svg
                viewBox="0 0 600 180"
                preserveAspectRatio="none"
                role="img"
                aria-label="Recent wind speed trace"
              >
                <path className="ut363-gridline" d="M0 45H600 M0 90H600 M0 135H600" />
                <path
                  className="ut363-trace"
                  d={values
                    .map(
                      (value, index) =>
                        `${index === 0 || Date.parse(visibleReadings[index]!.timestamp) - Date.parse(visibleReadings[index - 1]!.timestamp) > 5000 ? 'M' : 'L'}${((Date.parse(visibleReadings[index]!.timestamp) - (now - 120000)) / 120000) * 600},${170 - (value / Math.max(1, peak ?? 1)) * 150}`,
                    )
                    .join(' ')}
                />
              </svg>
            )}
          </div>
          <div className="ut363-stats">
            <div>
              <span>2-minute average</span>
              <strong>{average === null ? '—' : `${average.toFixed(2)} ${unit}`}</strong>
            </div>
            <div>
              <span>Peak in view</span>
              <strong>{peak === null ? '—' : `${peak.toFixed(2)} ${unit}`}</strong>
            </div>
            <div>
              <span>Recent samples</span>
              <strong>{visibleReadings.length}</strong>
            </div>
          </div>
        </article>
      </div>
      <p className="ut363-note">
        Keep the local listener running on the computer with Bluetooth. The UT363BT broadcasts speed
        in m/s for this decoder. Temperature is not decoded by this monitor.
      </p>
    </section>
  )
}

export function convertUt363Speed(speedMps: number, unit: 'mph' | 'm/s') {
  return unit === 'mph' ? speedMps * 2.2369362921 : speedMps
}
