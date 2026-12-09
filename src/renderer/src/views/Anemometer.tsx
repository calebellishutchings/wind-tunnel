import { useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { Bluetooth, Download, Link, Unlink } from 'lucide-react'
import { Panel, format } from '../components/ui'
import { speedIn } from '../../../domain/measurements'
import type { OperatorSettings } from '../../../shared/operator'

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
export function useAnemometer() {
  const stream = useRef<EventSource | null>(null)
  const [listenerOpen, setListenerOpen] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('Start the local UT363BT listener, then connect.')
  const [showGraph, setShowGraph] = useState(() => {
    try {
      return (
        localStorage.getItem(`ens-wind-tunnel:${import.meta.env.BASE_URL}:anemometer-graph`) ===
        'true'
      )
    } catch {
      return false
    }
  })
  const [readings, setReadings] = useState<Reading[]>([])
  const [now, setNow] = useState(Date.now)
  const [downloading, setDownloading] = useState(false)
  const active = listenerOpen || connecting || readings.length > 0
  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => {
      const at = Date.now()
      setNow(at)
      setReadings((old) => {
        const recent = old.filter((reading) => Date.parse(reading.timestamp) >= at - 300000)
        return recent.length === old.length ? old : recent
      })
    }, 1000)
    return () => window.clearInterval(timer)
  }, [active])
  useEffect(
    () => () => {
      stream.current?.close()
      stream.current = null
    },
    [],
  )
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
    setReadings([])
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
            [...old.filter((r) => Date.parse(r.timestamp) >= Date.now() - 300000), message].slice(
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
      readings
        .filter((r) => Date.parse(r.timestamp) >= now - 300000 && Date.parse(r.timestamp) <= now)
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp)),
    [readings, now],
  )
  const latest = visibleReadings.at(-1)
  const connected = listenerOpen && !!latest && now - Date.parse(latest.timestamp) <= 5000
  const recent = visibleReadings.filter((r) => Date.parse(r.timestamp) >= now - 120000)
  const changeGraph = (show: boolean) => {
    setShowGraph(show)
    try {
      localStorage.setItem(
        `ens-wind-tunnel:${import.meta.env.BASE_URL}:anemometer-graph`,
        String(show),
      )
    } catch {
      setError('Graph visibility is saved for this visit only; browser storage is unavailable.')
    }
  }
  return {
    showGraph,
    changeGraph,
    listenerOpen,
    connecting,
    error,
    connected,
    now,
    connect,
    disconnect,
    downloading,
    download,
    current: connected ? latest : undefined,
    status:
      listenerOpen && !connected && readings.length > 0
        ? 'Listener open, but no recent meter readings.'
        : status,
    points: visibleReadings.map((r) => ({ at: Date.parse(r.timestamp), value: r.speed_m_s })),
    average: recent.length ? recent.reduce((sum, r) => sum + r.speed_m_s, 0) / recent.length : null,
    peak: recent.length ? Math.max(...recent.map((r) => r.speed_m_s)) : null,
    sampleCount: recent.length,
  }
}

export type Anemometer = ReturnType<typeof useAnemometer>

export function AnemometerSettings({
  meter,
  unit,
}: {
  meter: Anemometer
  unit: OperatorSettings['unit']
}) {
  return (
    <Panel title="Bluetooth anemometer" className="anemometer-settings">
      <label className="setting-row">
        Show on wind speed graph
        <input
          type="checkbox"
          role="switch"
          aria-label="Show anemometer on wind speed graph"
          checked={meter.showGraph}
          onChange={(e) => meter.changeGraph(e.target.checked)}
        />
      </label>
      <p role="status" className="anemometer-status">
        <Bluetooth size={14} />
        {meter.status}
      </p>
      <div className="button-pair">
        <button disabled={meter.connecting} onClick={meter.connect}>
          <Link size={15} />
          {meter.connecting
            ? 'Connecting…'
            : meter.listenerOpen
              ? 'Reconnect listener'
              : 'Connect listener'}
        </button>
        {(meter.listenerOpen || meter.connecting) && (
          <button onClick={meter.disconnect}>
            <Unlink size={15} />
            Disconnect listener
          </button>
        )}
        <button
          disabled={!meter.listenerOpen || meter.downloading}
          onClick={() => void meter.download()}
        >
          <Download size={15} />
          Download CSV
        </button>
      </div>
      <div className="setting-row">
        <span>Current wind speed</span>
        <strong>
          {format(meter.current ? speedIn(meter.current.speed_m_s, unit) : null)} {unit}
        </strong>
      </div>
      {meter.error && (
        <p role="alert" className="panel-note">
          {meter.error}
        </p>
      )}
      <details className="advanced-settings">
        <summary>Listener details</summary>
        <p className="help-text">
          Start tools/ut363bt_bridge.py on the computer with Bluetooth. Allow localhost access in
          browser site settings if prompted. Disconnecting here leaves the listener’s CSV log
          running.
        </p>
        <div className="detail-line">
          <span>2-minute average</span>
          <strong>
            {format(meter.average === null ? null : speedIn(meter.average, unit))} {unit}
          </strong>
        </div>
        <div className="detail-line">
          <span>2-minute peak</span>
          <strong>
            {format(meter.peak === null ? null : speedIn(meter.peak, unit))} {unit}
          </strong>
        </div>
        <div className="detail-line">
          <span>Recent samples</span>
          <strong>{meter.sampleCount}</strong>
        </div>
      </details>
    </Panel>
  )
}
