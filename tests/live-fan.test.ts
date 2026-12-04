import { expect, it } from 'vitest'
import { LiveFan, type FanTarget } from '../src/domain/live-fan'

it('previews are inert; active edits coalesce behind acknowledgments and Stop discards every unsent target', async () => {
  const sent: FanTarget[] = []
  let acknowledge!: () => void
  let zeros = 0
  const live = new LiveFan(
    async (target) => {
      sent.push(target)
      await new Promise<void>((resolve) => {
        acknowledge = resolve
      })
    },
    async () => {
      zeros++
    },
    () => {},
    () => {},
  )
  live.update({ mode: 'percent', value: 5 })
  expect(sent).toEqual([])
  live.start({ mode: 'percent', value: 5 })
  live.update({ mode: 'percent', value: 10 })
  live.update({ mode: 'percent', value: 12 })
  acknowledge()
  await new Promise((r) => setTimeout(r, 0))
  expect(sent.map((t) => t.value)).toEqual([5, 12])
  live.update({ mode: 'percent', value: 20 })
  await live.stop()
  acknowledge()
  await new Promise((r) => setTimeout(r, 0))
  expect(sent.map((t) => t.value)).toEqual([5, 12])
  expect(zeros).toBe(1)
  live.update({ mode: 'percent', value: 25 })
  expect(sent).toHaveLength(2)
})

it('a failed acknowledgment disables live control and reconnect cancellation never resumes a previous target', async () => {
  const errors: unknown[] = []
  const states: boolean[] = []
  let sends = 0
  const live = new LiveFan(
    async () => {
      sends++
      throw Error('No acknowledgment')
    },
    async () => {},
    (s) => states.push(s),
    (e) => errors.push(e),
  )
  live.start({ mode: 'mph', value: 20 })
  await new Promise((r) => setTimeout(r, 0))
  live.update({ mode: 'mph', value: 30 })
  expect(sends).toBe(1)
  expect(states).toEqual([true, false])
  expect(errors).toHaveLength(1)
  live.cancel()
  live.update({ mode: 'mph', value: 40 })
  expect(sends).toBe(1)
})
