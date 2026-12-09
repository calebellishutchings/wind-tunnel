import { useEffect, useRef, useState } from 'react'
import { CHANNELS, channelLabel, type Snapshot } from '../../shared/model'
import { snapshotAirspeed, speedIn } from '../../domain/measurements'
import { measuredForce } from '../../domain/sting'
import type { OperatorSettings } from '../../shared/operator'
import type { Anemometer } from './views/Anemometer'
import { loadAxes } from './views/Sting'

export interface RecordingPreferences {
  seconds: number
  rate: number
  raw: boolean
}
export interface RecordingChannel {
  id: string
  label: string
  unit: string
  group: string
  selected: boolean
  required?: boolean
}
export interface RecordingRow {
  time: number
  values: Record<string, number | null>
}
export interface RecordingCapture {
  started: number
  page: string
  channels: RecordingChannel[]
  rows: RecordingRow[]
  expected: number
  seconds: number
  rate: number
  reason: string
  selection?: string[]
  saved?: boolean
}
const key = `ens-wind-tunnel:${import.meta.env.BASE_URL}:recording-preferences-v1`
function loadPreferences(): RecordingPreferences {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (
      v &&
      Number.isInteger(v.seconds) &&
      v.seconds >= 1 &&
      v.seconds <= 600 &&
      [1, 2, 5, 10].includes(v.rate)
    )
      return { seconds: v.seconds, rate: v.rate, raw: v.raw === true }
  } catch {
    /* Use safe defaults if browser storage is unavailable. */
  }
  return { seconds: 10, rate: 10, raw: false }
}

function channels(
  page: string,
  raw: boolean,
  meterVisible: boolean,
  snapshot: Snapshot,
  axes: ReturnType<typeof loadAxes>,
): RecordingChannel[] {
  const speedPage = ['Main', 'Pitot', 'Force Balance', 'Pressure array'].includes(page)
  const result: RecordingChannel[] = [
    {
      id: 'abs_pressure',
      label: 'Atmospheric pressure',
      unit: 'Pa',
      group: 'Pressure',
      selected: true,
      required: true,
    },
    {
      id: 'pitot_pressure',
      label: 'pitot pressure',
      unit: 'Pa',
      group: 'Pressure',
      selected: ['Main', 'Pitot', 'Pressure graphs'].includes(page),
    },
    {
      id: 'central_ring_pressure',
      label: 'central_ring pressure',
      unit: 'Pa',
      group: 'Pressure',
      selected: ['Main', 'Pressure graphs'].includes(page),
    },
    {
      id: 'pitot_speed',
      label: 'pitot wind speed',
      unit: 'mph',
      group: 'Wind speed',
      selected: speedPage,
    },
    {
      id: 'central_ring_speed',
      label: 'central_ring wind speed',
      unit: 'mph',
      group: 'Wind speed',
      selected: speedPage,
    },
    {
      id: 'anemometer_speed',
      label: 'Anemometer wind speed',
      unit: 'mph',
      group: 'Wind speed',
      selected: page === 'Main' && meterVisible,
    },
    {
      id: 'normal_force',
      label: 'Normal force',
      unit: 'N',
      group: 'Sting',
      selected: page === 'Force Balance',
    },
    {
      id: 'axial_force',
      label: 'Axial force',
      unit: 'N',
      group: 'Sting',
      selected: page === 'Force Balance',
    },
    {
      id: 'pitot_x',
      label: 'Pitot X position',
      unit: 'mm',
      group: 'Position',
      selected: page === 'Pitot',
    },
    {
      id: 'pitot_y',
      label: 'Pitot Y position',
      unit: 'mm',
      group: 'Position',
      selected: page === 'Pitot',
    },
    {
      id: 'room_temperature',
      label: 'Room temperature',
      unit: 'C',
      group: 'Temperature',
      selected: true,
    },
    ...CHANNELS.filter(
      (c) => c.bank === 3 || c.bank === 6 || ['press3', 'press4'].includes(c.id),
    ).map((c) => ({
      id: c.id,
      label: c.bank === 6 ? c.name : channelLabel(c.id),
      unit: c.bank === 3 ? 'C' : c.unit,
      group: c.bank === 6 ? 'Pressure array' : c.group,
      selected: c.bank === 6 && page === 'Pressure array',
    })),
    ...CHANNELS.filter(
      (c) =>
        c.bank === 2 &&
        c.id !== axes.normal &&
        c.id !== axes.axial &&
        snapshot.calibrations[c.id]?.unit === 'N',
    ).map((c) => ({
      id: c.id,
      label: `${c.name} force`,
      unit: 'N',
      group: 'Sting',
      selected: false,
    })),
  ]
  if (raw)
    result.push(
      ...CHANNELS.map((c) => ({
        id: `${c.id}_raw`,
        label: `${c.name} raw`,
        unit: c.bank === 2 ? 'counts' : c.unit === '°C' ? 'C' : c.unit,
        group: 'Raw readings',
        selected: false,
      })),
    )
  return result
}

function readings(
  s: Snapshot,
  now: number,
  sources: OperatorSettings['sources'],
  axes: ReturnType<typeof loadAxes>,
  meter: Anemometer,
  raw: boolean,
) {
  const fresh = (id: string) => {
    const m = s.measurements[id]
    return m && now - m.receivedAt <= Math.max(2000, s.samplePeriodMs * 2) && m.quality === 'good'
      ? m
      : undefined
  }
  const value = (id: string) => fresh(id)?.value ?? null
  const pressure = value('abs_pressure')
  const values: Record<string, number | null> = {
    abs_pressure: pressure === null ? null : pressure * 1000,
    pitot_pressure: value(sources.pitot),
    central_ring_pressure: value(sources.ring),
    pitot_speed: fresh(sources.pitot)
      ? (snapshotAirspeed({ ...s, at: now }, sources.pitot)?.speed ?? null)
      : null,
    central_ring_speed: fresh(sources.ring)
      ? (snapshotAirspeed({ ...s, at: now }, sources.ring)?.speed ?? null)
      : null,
    anemometer_speed:
      meter.current && now - Date.parse(meter.current.timestamp) <= 5000
        ? meter.current.speed_m_s
        : null,
    normal_force: measuredForce(fresh(axes.normal)),
    axial_force: measuredForce(fresh(axes.axial)),
    pitot_x:
      s.pitot.status === 'ready' || s.pitot.status === 'moving'
        ? (s.pitot.position?.x ?? null)
        : null,
    pitot_y:
      s.pitot.status === 'ready' || s.pitot.status === 'moving'
        ? (s.pitot.position?.y ?? null)
        : null,
    room_temperature: s.roomTemperatureC,
  }
  if (values.normal_force !== null) values.normal_force = -values.normal_force!
  for (const id of ['pitot_speed', 'central_ring_speed', 'anemometer_speed'])
    if (values[id] != null) values[id] = speedIn(values[id]!, 'mph')
  for (const c of CHANNELS) {
    if (!(c.id in values)) values[c.id] = value(c.id)
    if (raw) values[`${c.id}_raw`] = fresh(c.id)?.raw ?? null
  }
  for (const id of Object.keys(values))
    if (values[id] !== null && !Number.isFinite(values[id])) values[id] = null
  return values
}

/** Fixed-rate sampling never backfills a delayed timer with copies of the latest reading. */
export function useRecording(
  snapshot: Snapshot | null,
  settings: OperatorSettings,
  meter: Anemometer,
  page: string,
  report: (message: string) => void,
) {
  const [preferences, setPreferences] = useState(loadPreferences)
  const [review, setReview] = useState<RecordingCapture | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ count: number; expected: number } | null>(null)
  const latest = useRef({ snapshot, meter })
  latest.current = { snapshot, meter }
  const active = useRef<RecordingCapture | null>(null)
  const finishRef = useRef<(reason: string) => void>(() => {})
  const timers = useRef<ReturnType<typeof setInterval>[]>([])
  const unsubscribe = useRef<(() => void) | null>(null)
  const clearTimers = () => {
    unsubscribe.current?.()
    unsubscribe.current = null
    timers.current.forEach(clearInterval)
    timers.current = []
  }
  const finish = async (reason: string) => {
    const capture = active.current
    if (!capture) return
    active.current = null
    clearTimers()
    setBusy(true)
    try {
      const result = await window.tunnel.stopRecording()
      capture.reason = reason
      if (!result.ok) capture.reason += ` Run log finalization failed: ${result.error}`
      setReview(capture)
      setOpen(true)
    } catch (error) {
      capture.reason = `${reason} Run log finalization failed: ${String(error)}`
      setReview(capture)
      setOpen(true)
    } finally {
      setProgress(null)
      setBusy(false)
    }
  }
  finishRef.current = (reason) => {
    void finish(reason)
  }
  useEffect(() => () => clearTimers(), [])
  useEffect(() => {
    if (
      active.current &&
      snapshot &&
      (snapshot.daq.state !== 'connected' ||
        snapshot.disconnecting ||
        snapshot.acquisition !== 'running' ||
        snapshot.recording.error)
    )
      finishRef.current(
        'Recording ended early because acquisition stopped or the DAQ became unavailable.',
      )
  }, [snapshot])
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (!active.current && (!review || review.saved)) return
      e.preventDefault()
      e.returnValue = ''
    }
    if (!progress && !review) return
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [progress, review])
  const start = async () => {
    if (busy) return
    if (review) {
      setOpen(true)
      return
    }
    if (active.current) {
      await finish('Recording stopped by the user.')
      return
    }
    const s = latest.current.snapshot
    if (!s || s.daq.state !== 'connected' || s.acquisition !== 'running') {
      report('Connect the DAQ and start acquisition before recording.')
      return
    }
    if (preferences.rate > 1000 / s.samplePeriodMs) {
      report(
        `Recording rate exceeds the DAQ acquisition rate (${1000 / s.samplePeriodMs} samples/sec). Lower the recording rate in DAQ Settings.`,
      )
      return
    }
    setBusy(true)
    try {
      const result = await window.tunnel.startRecording()
      if (!result.ok) throw Error(result.error)
      const axes = loadAxes()
      const capture: RecordingCapture = {
        started: Date.now(),
        page,
        channels: channels(page, preferences.raw, meter.showGraph, s, axes),
        rows: [],
        expected: preferences.seconds * preferences.rate,
        seconds: preferences.seconds,
        rate: preferences.rate,
        reason: '',
      }
      const sources =
          page === 'Pressure graphs'
            ? { pitot: 'press1', ring: 'press2' }
            : { ...settings.sources },
        raw = preferences.raw
      active.current = capture
      let current = s,
        lastSlot = -1
      const sample = (incoming?: Snapshot) => {
        if (incoming) current = incoming
        else if (latest.current.snapshot && latest.current.snapshot.at > current.at)
          current = latest.current.snapshot
        const now = Date.now(),
          s = current
        if (!s || active.current !== capture) return
        if (!capture.rows.length) capture.started = now
        if (
          s.daq.state !== 'connected' ||
          s.acquisition !== 'running' ||
          s.disconnecting ||
          s.sourceVersion !== currentSource
        ) {
          finishRef.current(
            'Recording ended early because acquisition stopped or the DAQ connection changed.',
          )
          return
        }
        if (now - capture.started >= capture.seconds * 1000) {
          finishRef.current('Recording complete.')
          return
        }
        if (capture.rows.length >= capture.expected) return
        const slot = Math.floor(((now - capture.started) * capture.rate) / 1000)
        if (slot <= lastSlot) return
        lastSlot = slot
        capture.rows.push({
          time: (now - capture.started) / 1000,
          values: readings(s, now, sources, axes, latest.current.meter, raw),
        })
        setProgress({ count: capture.rows.length, expected: capture.expected })
      }
      const currentSource = s.sourceVersion
      unsubscribe.current = window.tunnel.subscribeAcquisition?.(sample) ?? null
      sample()
      timers.current.push(setInterval(sample, 1000 / capture.rate))
      timers.current.push(
        setInterval(() => {
          if (Date.now() - capture.started >= capture.seconds * 1000)
            finishRef.current('Recording complete.')
        }, 100),
      )
    } catch (error) {
      report(String(error))
    } finally {
      setBusy(false)
    }
  }
  return {
    preferences,
    changePreferences: (next: RecordingPreferences) => {
      setPreferences(next)
      try {
        localStorage.setItem(key, JSON.stringify(next))
      } catch {
        report('Recording settings will apply for this visit; browser storage is unavailable.')
      }
    },
    review,
    open,
    setOpen,
    busy,
    progress,
    start,
    discard: () => {
      setReview(null)
      setOpen(false)
    },
    label: progress
      ? `Stop recording · ${progress.count}/${progress.expected}`
      : review
        ? 'Review recording'
        : 'Record data',
  }
}

export function recordingCsv(capture: RecordingCapture, selected: string[]): string {
  const columns = capture.channels.filter((c) => c.required || selected.includes(c.id))
  const lines = [['time_s', ...columns.map((c) => `${c.id}_${c.unit}`)].join(',')]
  for (const row of capture.rows)
    lines.push(
      [
        row.time.toFixed(6),
        ...columns.map((c) => {
          const value = row.values[c.id]
          return value == null || !Number.isFinite(value)
            ? ''
            : String(Number(value.toPrecision(12)))
        }),
      ].join(','),
    )
  return lines.join('\r\n') + '\r\n'
}
