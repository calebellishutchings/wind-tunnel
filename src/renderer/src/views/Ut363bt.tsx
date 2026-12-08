import { useEffect, useMemo, useState } from 'react'

type Reading = {
  type: 'reading'
  timestamp: string
  speed_m_s: number
  speed_mph: number
  rssi_dbm: number
  device_name: string
}

type BridgeMessage =
  | Reading
  | { type: 'status'; connected: boolean; ever_seen: boolean }

const BRIDGE_ORIGIN = 'http://127.0.0.1:8765'
export function Ut363bt() {
  const [stream, setStream] = useState<EventSource | null>(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('Start the local UT363BT listener, then connect.')
  const [connected, setConnected] = useState(false)
  const [unit, setUnit] = useState<'mph' | 'm/s'>('mph')
  const [readings, setReadings] = useState<Reading[]>([])

  useEffect(() => () => stream?.close(), [stream])

  useEffect(() => {
    if (!connected || readings.length === 0) return
    const timer = window.setInterval(() => {
      const cutoff = Date.now() - 5000
      if (Date.now() - Date.parse(readings.at(-1)!.timestamp) > 5000) {
        setStatus('Listener open, but no recent meter readings.')
        setConnected(false)
      }
      setReadings((old) => old.filter((reading) => Date.parse(reading.timestamp) >= cutoff))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [connected, readings])

  const connect = () => {
    stream?.close()
    setError('')
    setStatus('Connecting to the local listener…')
    const source = new EventSource(`${BRIDGE_ORIGIN}/events`)
    setStream(source)
    source.onopen = () => setStatus('Connected to local listener. Waiting for the meter…')
    source.onmessage = (event) => {
      const message = JSON.parse(event.data) as BridgeMessage
      if (message.type === 'reading') {
        setConnected(true)
        setStatus(`Receiving ${message.device_name} · ${message.rssi_dbm} dBm`)
        setReadings((old) => [...old, message].slice(-600))
      } else {
        setConnected(message.connected)
        setStatus(
          message.connected
            ? 'Receiving UT363BT readings.'
            : message.ever_seen
              ? 'Listener open, but the meter is not being heard.'
              : 'Listener open, searching for UT363BT.',
        )
      }
    }
    source.onerror = () => {
      setConnected(false)
      setError(
        'Could not reach the local listener. Start tools/ut363bt_bridge.py and allow this page to connect to localhost if your browser asks.',
      )
      setStatus('Local listener unavailable.')
      source.close()
    }
  }

  const visibleReadings = useMemo(
    () => readings.filter((reading) => Date.now() - Date.parse(reading.timestamp) <= 120_000),
    [readings],
  )
  const values = visibleReadings.map((reading) =>
    convertUt363Speed(reading.speed_m_s, unit),
  )
  const current = visibleReadings.at(-1)
  const average = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  const peak = values.length ? Math.max(...values) : null

  return (
    <section className="ut363-page">
      <div className="ut363-toolbar">
        <div>
          <p className="muted">Bluetooth wind-speed instrument</p>
          <p className="ut363-status" role="status">
            <span className={`ut363-indicator ${connected ? 'live' : ''}`} />
            {status}
          </p>
        </div>
        <div className="ut363-actions">
          <button className="primary" onClick={connect}>
            {stream ? 'Reconnect listener' : 'Connect listener'}
          </button>
          <a className="ut363-download" href={`${BRIDGE_ORIGIN}/download.csv`}>
            Download CSV
          </a>
        </div>
      </div>

      {error && <div className="feedback error" role="alert">{error}</div>}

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
              : 'Waiting for the first measurement'}
          </p>
        </article>

        <article className="ut363-card ut363-chart-card">
          <div className="ut363-card-heading"><span>Recent readings</span><span className="muted">2 minutes</span></div>
          <div className="ut363-chart" aria-label="Wind speed history">
            {values.length < 2 ? (
              <p className="muted">The chart will appear as readings arrive.</p>
            ) : (
              <svg viewBox="0 0 600 180" preserveAspectRatio="none" role="img" aria-label="Recent wind speed trace">
                <path className="ut363-gridline" d="M0 45H600 M0 90H600 M0 135H600" />
                <polyline
                  points={values.map((value, index) => `${(index / Math.max(1, values.length - 1)) * 600},${170 - (value / Math.max(1, peak ?? 1)) * 150}`).join(' ')}
                />
              </svg>
            )}
          </div>
          <div className="ut363-stats">
            <div><span>2-minute average</span><strong>{average === null ? '—' : `${average.toFixed(2)} ${unit}`}</strong></div>
            <div><span>Peak in view</span><strong>{peak === null ? '—' : `${peak.toFixed(2)} ${unit}`}</strong></div>
            <div><span>Recent samples</span><strong>{visibleReadings.length}</strong></div>
          </div>
        </article>
      </div>
      <p className="ut363-note">
        Keep the local listener running on the computer with Bluetooth. The UT363BT broadcasts speed in m/s. Temperature is not included in its broadcast.
      </p>
    </section>
  )
}

export function convertUt363Speed(speedMps: number, unit: 'mph' | 'm/s') {
  return unit === 'mph' ? speedMps * 2.2369362921 : speedMps
}
