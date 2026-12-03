export const WIND_SWEEP_LIMIT_PERCENT = 59
export const WIND_TARGET_MAX_MPH = 70
export interface WindPoint {
  percent: number
  targetMph: number | null
  meanMph: number
  standardDeviationMph: number
  driftMph: number
  samples: number
  durationSeconds: number
  at: string
}
export interface WindCurve {
  slope: number
  intercept: number
  rmsErrorMph: number
  knots: { percent: number; mph: number }[]
  maxMph: number
}
export interface WindProfile {
  schemaVersion: 1
  channelId: string
  context: string
  maxPercent: number
  averagingSeconds: number
  coarse: WindPoint[]
  passes: { at: string; points: WindPoint[]; maximumErrorMph: number }[]
  curve: WindCurve | null
}
export interface WindSpeedState {
  profile: WindProfile | null
  active: boolean
  phase: 'rough' | 'verify' | null
  stage: 'idle' | 'applying' | 'settling' | 'averaging' | 'stopping' | 'complete' | 'error'
  pointIndex: number
  totalPoints: number
  targetMph: number | null
  percent: number
  secondsRemaining: number
  samples: number
  meanMph: number | null
  message: string
}
export type WindSpeedAction =
  | { type: 'fan-speed'; mph: number }
  | {
      type: 'wind-calibration-start'
      phase: 'rough' | 'verify'
      channelId: string
      averagingSeconds: 5 | 8 | 10
    }
  | { type: 'wind-calibration-stop' }
export interface WindProfileStore {
  load(): Promise<WindProfile | null>
  save(profile: WindProfile): Promise<void>
}
