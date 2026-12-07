import { expect, it } from 'vitest'
import { recentTrendPoints } from '../src/domain/trend-window'

it('drops history across a long inactive gap immediately, retaining only the last 20 seconds', () => {
  const points = [0, 10000, 20000, 79000, 80000, 81000].map((at) => ({ at, value: at }))
  expect(recentTrendPoints(points, 80000).map((p) => p.at)).toEqual([79000, 80000])
  expect(recentTrendPoints(points, 30000).map((p) => p.at)).toEqual([10000, 20000])
})
