export type FanTarget = { mode: 'mph' | 'percent'; value: number }

/** Keep only the latest unsent edit. A stop invalidates every pending target. */
export class LiveFan {
  private enabled = false
  private busy = false
  private target: FanTarget | null = null
  private generation = 0
  constructor(
    private send: (target: FanTarget) => Promise<void>,
    private zero: () => Promise<void>,
    private changed: (enabled: boolean) => void,
    private failed: (error: unknown) => void,
  ) {}
  start(target: FanTarget) {
    this.enabled = true
    this.changed(true)
    this.update(target)
  }
  update(target: FanTarget) {
    if (!this.enabled) return
    this.target = target
    void this.pump()
  }
  cancel() {
    this.generation++
    this.target = null
    this.enabled = false
    this.changed(false)
  }
  async stop() {
    this.cancel()
    try {
      await this.zero()
    } catch (error) {
      this.failed(error)
    }
  }
  private async pump() {
    if (this.busy) return
    this.busy = true
    const generation = this.generation
    try {
      while (this.enabled && this.target && generation === this.generation) {
        const target = this.target
        this.target = null
        await this.send(target)
      }
    } catch (error) {
      if (generation === this.generation) {
        this.cancel()
        this.failed(error)
        try {
          await this.zero()
        } catch (stopError) {
          this.failed(stopError)
        }
      }
    } finally {
      this.busy = false
      if (this.enabled && this.target) void this.pump()
    }
  }
}
