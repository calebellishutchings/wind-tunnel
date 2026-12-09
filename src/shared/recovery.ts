export type Instrument = 'daq' | 'pitot'
export interface RecoveryStatus {
  phase: 'idle' | 'recovering' | 'waiting' | 'paused' | 'exhausted'
  message: string
  attempt: number
}
export type RecoverySnapshot = Record<Instrument, RecoveryStatus>
