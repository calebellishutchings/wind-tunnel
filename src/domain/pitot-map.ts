import { CHANNELS, type Snapshot } from '../shared/model'
import { PITOT_LIMITS_MM } from '../shared/pitot'
import { PITOT_MAP_OPTIONS, type PitotMapMode, type PitotMapState } from '../shared/pitot-map'
import { airspeedStatus, snapshotAirspeed } from './measurements'

/** Alternating rows avoid empty return traverses; every endpoint is sampled exactly once. */
export function pitotMapGrid(mode: PitotMapMode): { x: number; y: number }[] {
  const step = PITOT_MAP_OPTIONS[mode].step
  const points: { x: number; y: number }[] = []
  for (let y = 0, row = 0; y <= PITOT_LIMITS_MM.y; y += step, row++) {
    const xs = Array.from({ length: PITOT_LIMITS_MM.x / step + 1 }, (_, i) => i * step)
    for (const x of row % 2 ? xs.reverse() : xs) points.push({ x, y })
  }
  return points
}

export function pitotMapUnavailable(s: Snapshot, channelId: string): string {
  if (s.disconnecting) return 'Wait for Disconnect to finish.'
  if (s.emergencyStopped) return 'Clear the existing emergency stop before mapping.'
  if (s.windSpeed?.active) return 'Finish wind-speed calibration before mapping.'
  if (s.recording.active) return 'Finish the recording before mapping.'
  if (s.recovery?.daq.phase === 'recovering' || s.recovery?.pitot.phase === 'recovering')
    return 'Wait for instrument connection recovery to finish.'
  if (s.pitot.status !== 'ready' || !s.pitot.homed || !s.pitot.position)
    return 'Connect and home the Pitot, then wait for it to stop.'
  if (s.daq.state !== 'connected' || s.acquisition !== 'running')
    return 'Connect the DAQ and start acquisition before mapping.'
  if (s.samplePeriodMs !== 100) return 'Choose 10 Hz acquisition in DAQ settings before mapping.'
  if (s.fan.status !== 'confirmed') return 'Wait for the DAQ to confirm fan output.'
  if (!CHANNELS.some((c) => c.id === channelId && c.unit === 'Pa'))
    return 'Select a differential pressure source in Pitot settings.'
  if (!snapshotAirspeed(s, channelId)) return airspeedStatus(s, channelId)
  return ''
}

/** The fingerprint freezes interpretation, never changes calibration or fan output. */
export function pitotMapContext(s: Snapshot, channelId: string): string {
  const pressure = s.measurements[channelId]
  return JSON.stringify([
    s.sourceVersion,
    s.samplePeriodMs,
    s.roomTemperatureC,
    s.fan.confirmedMillivolts,
    s.calibrations[channelId] ?? null,
    s.calibrations.abs_pressure ?? null,
    pressure?.calibrationVersion,
    pressure?.pressureTareVersion ?? 0,
    pressure?.pressureTareOffset ?? 0,
    s.pitot.path,
    s.daq.path,
  ])
}

export function pitotMapCsv(state: PitotMapState): string {
  if (state.stage !== 'complete' || state.active || state.points.length !== state.total)
    throw Error('Complete a map before saving its CSV.')
  return (
    'x_mm,y_mm,pitot_pressure_Pa,pitot_speed_mph,atmospheric_pressure_Pa,temperature_C,samples,time_s\r\n' +
    state.points
      .map((p) =>
        [
          p.x,
          p.y,
          p.pressurePa,
          p.mph,
          p.atmosphereKpa * 1000,
          p.temperatureC,
          p.samples,
          p.elapsedSeconds,
        ].join(','),
      )
      .join('\r\n') +
    '\r\n'
  )
}
