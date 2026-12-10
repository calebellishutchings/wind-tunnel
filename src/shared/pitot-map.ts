export type PitotMapMode = 'crude' | 'full'
export interface PitotMapPoint {
  x: number
  y: number
  pressurePa: number
  mph: number
  atmosphereKpa: number
  temperatureC: number
  samples: number
  elapsedSeconds: number
}
export interface PitotMapState {
  active: boolean
  stage: 'idle' | 'moving' | 'sampling' | 'cancelling' | 'complete' | 'error'
  mode: PitotMapMode | null
  channelId: string | null
  startedAt: number | null
  finishedAt: number | null
  target: { x: number; y: number } | null
  total: number
  samples: number
  points: PitotMapPoint[]
  message: string
}
export type PitotMapAction =
  { type: 'start'; mode: PitotMapMode; channelId: string } | { type: 'cancel' }
export const PITOT_MAP_OPTIONS = {
  crude: { step: 40, samples: 5, label: 'Crude map' },
  full: { step: 20, samples: 8, label: 'Full map' },
} as const
export const initialPitotMap = (): PitotMapState => ({
  active: false,
  stage: 'idle',
  mode: null,
  channelId: null,
  startedAt: null,
  finishedAt: null,
  target: null,
  total: 0,
  samples: 0,
  points: [],
  message: '',
})
