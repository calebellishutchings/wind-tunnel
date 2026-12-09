import { useState, useEffect } from 'react'
import { Plug } from 'lucide-react'
import type { Action, PortInfo, Result, Snapshot } from '../../../shared/model'
import { Panel } from '../components/ui'
import { SerialMonitor } from './SerialMonitor'
import { isDaqPort, preferredDaqPath } from '../../../shared/daq-device'

export function Hardware({
  snapshot: s,
  act,
  pending,
  run,
}: {
  snapshot: Snapshot
  act: (action: Action) => unknown
  pending: boolean
  run: <T>(operation: () => Promise<Result<T>>, success?: string) => Promise<T | undefined>
}) {
  const [ports, setPorts] = useState<PortInfo[] | null>(null)
  const [path, setPath] = useState(s.daq.path ?? '')
  const [baudRate, setBaudRate] = useState(s.daq.baudRate)
  const connected = s.daq.state === 'connected'
  useEffect(() => {
    let active = true
    void window.tunnel
      .listPorts()
      .then((result) => {
        if (!active || !result.ok) return
        setPorts(result.value)
        if (!s.daq.path) setPath(preferredDaqPath(result.value) ?? '')
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [s.daq.path])
  const discover = async () => {
    const result = await run(() => window.tunnel.listPorts())
    if (result) {
      setPorts(result)
      if (!connected) setPath(preferredDaqPath(result) ?? '')
    }
  }
  const choose = async () => {
    const port = await run(async () => {
      const result = await window.tunnel.requestPort('daq')
      if (result.ok && !result.value)
        return { ok: false as const, error: 'Device selection canceled. No device was opened.' }
      return result
    })
    if (port) {
      const authorized = await run(() => window.tunnel.listPorts())
      if (authorized) setPorts(authorized)
      setPath(port.path)
    }
  }
  return (
    <>
      <Panel title="Connection" className="settings-basic">
        <div className="setting-row">
          <span>Serial port</span>
          <strong>{s.daq.path ?? 'Auto detect'}</strong>
        </div>
        <div className="setting-row">
          <span>Baud rate</span>
          <strong>{s.daq.baudRate}</strong>
        </div>
        <p className="settings-hint">
          Authorized boards connect automatically. Change devices in Advanced settings.
        </p>
      </Panel>
      <div className="settings-advanced">
        <Panel title="Automatic connection recovery">
          <p className="help-text">
            Enabled by default. Up to 3 stream restarts, then 3 USB reconnects at the existing baud
            rate. Recovery waits for zero output, idle motion and completed recordings. No
            calibration or sensor values are changed.
          </p>
          <p role="status">
            {s.recovery?.daq.message ||
              'DAQ connection and sensor freshness are monitored automatically.'}
          </p>
        </Panel>
        <div className="two-columns">
          <Panel
            title="DAQ connection"
            subtitle="USB DAQ · binary acquisition · zero output on connect"
            action={
              <button disabled={pending} onClick={() => void discover()}>
                <Plug size={15} />
                Scan ports
              </button>
            }
          >
            <details className="advanced-settings">
              <summary>Advanced connection settings</summary>
              <div className="connection-fields">
                <label className="field">
                  Serial port
                  <input
                    aria-label="DAQ serial port"
                    list="daq-ports"
                    value={path}
                    onChange={(e) => setPath(e.target.value.toUpperCase())}
                    disabled={connected || pending}
                  />
                  <datalist id="daq-ports">
                    {ports?.filter(isDaqPort).map((port) => (
                      <option key={port.path} value={port.path}>
                        {port.manufacturer}
                      </option>
                    ))}
                  </datalist>
                </label>
                <label className="field">
                  Baud rate
                  <select
                    aria-label="DAQ baud rate"
                    value={baudRate}
                    onChange={(e) => setBaudRate(Number(e.target.value))}
                    disabled={connected || pending}
                  >
                    <option value="115200">115200</option>
                    <option value="9600">9600</option>
                  </select>
                </label>
                <div className="field">
                  Response format<strong>Binary float32 + device timestamps</strong>
                </div>
              </div>
              <div className="button-pair">
                <button disabled={pending || connected} onClick={() => void choose()}>
                  Choose DAQ device
                </button>
                <button
                  className="primary"
                  disabled={
                    pending ||
                    s.emergencyStopped ||
                    connected ||
                    s.recording.active ||
                    !ports?.some(
                      (port) =>
                        port.path.toUpperCase() === path.trim().toUpperCase() && isDaqPort(port),
                    )
                  }
                  onClick={() => act({ type: 'daq-connect', path: path.trim(), baudRate })}
                >
                  <Plug size={15} />
                  Connect and read DAQ
                </button>
                <button
                  disabled={pending || !connected}
                  onClick={() =>
                    void run(
                      () => window.tunnel.disconnect(),
                      'Disconnected and recordings finalized.',
                    )
                  }
                >
                  Disconnect DAQ
                </button>
              </div>
            </details>
            <div className="detail-line">
              <span>Connection</span>
              <strong>
                {s.daq.path ?? 'No port'} · {s.daq.state}
              </strong>
            </div>
            <div className="detail-line">
              <span>Response format</span>
              <strong>{s.daq.format.toUpperCase()}</strong>
            </div>
            <div className="detail-line">
              <span>Received / sent</span>
              <strong>
                {s.daq.receivedBytes.toLocaleString()} / {s.daq.sentBytes.toLocaleString()} bytes
              </strong>
            </div>
            <div className="detail-line">
              <span>Decoded bank packets</span>
              <strong>{s.mode === 'hardware' ? s.frameCount.toLocaleString() : '—'}</strong>
            </div>
            {s.daq.error && (
              <p className="panel-note" role="alert">
                {s.daq.error}
              </p>
            )}
            <p className="help-text">
              Previously authorized DAQ boards connect automatically on load. First-time access
              requires the browser’s device picker. Disconnect zeros the fan and finalizes
              recordings.
            </p>
            <details className="advanced-settings">
              <summary>Authorized devices & diagnostics</summary>
              {ports &&
                (ports.length ? (
                  ports.map((port) => (
                    <div className="port-item" key={port.path}>
                      <strong>
                        {port.path}
                        <span>
                          {isDaqPort(port)
                            ? 'DAQ · available for acquisition'
                            : 'Other device · excluded from DAQ connection'}
                        </span>
                      </strong>
                      <p>
                        VID {port.vendorId ?? '—'} · PID {port.productId ?? '—'}
                      </p>
                    </div>
                  ))
                ) : (
                  <p className="panel-note">
                    No authorized USB devices. Use Choose DAQ device to grant access.
                  </p>
                ))}
            </details>
          </Panel>
        </div>
        <details className="advanced-settings">
          <summary>Device reference & troubleshooting</summary>
          <p className="help-text">
            RP2350B DAQ · USB 2E8A:F00F · 115200 baud, 8N1. The official board uses binary float32
            measurements with device microsecond timestamps and D0 debug text. All five measurement
            banks and 37 channel slots, including the 24-pressure backpack, are retained. NaN, zero
            and repeated values are kept as received; verify physical sensors and tubing.
          </p>
          <p className="help-text">
            Increasing received bytes with no decoded frames indicates a response-format or framing
            issue: inspect the raw serial monitor. No received bytes indicates a USB, power,
            permission or port-ownership problem. Other serial devices, including CH340/Pitot, are
            excluded from DAQ connection. Pitot motion connects separately, homes before movement
            and retains its travel limits.
          </p>
        </details>
        <SerialMonitor snapshot={s} />
      </div>
    </>
  )
}
