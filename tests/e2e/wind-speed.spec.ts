import { expect, test } from '@playwright/test'
import { connectDaq, fixtureBrowser, settings, closeSettings, percentage } from './fixtures'

test.beforeEach(async ({ page }) => {
  await fixtureBrowser(page)
  await page.clock.install({ time: new Date('2030-01-01T18:00:00Z') })
  await page.goto('./')
  await expect(page.getByRole('heading', { name: 'Tunnel controls', exact: true })).toBeVisible()
  await page.evaluate(() => {
    window.fixture.windModel = true
  })
  await connectDaq(page)
  await page.getByRole('button', { name: 'Home', exact: true }).click()
  await page.clock.pauseAt(new Date('2030-01-01T18:00:10Z'))
  await page.clock.runFor(500)
})

test('coarse and 2 mph sweeps save measured corrections; mph apply is one command and backup remains available', async ({
  page,
}) => {
  test.setTimeout(240000)
  await page.getByLabel('Wind speed value', { exact: true }).fill('20')
  const beforeLimit = await page.evaluate(() => window.fixture.writes.length)
  const blocked = await page.evaluate(() => window.tunnel.act({ type: 'fan-output', percent: 60 }))
  expect(blocked.ok).toBe(false)
  expect(await page.evaluate(() => window.fixture.writes.length)).toBe(beforeLimit)
  await expect(page.getByRole('button', { name: 'Start tunnel', exact: true })).toBeEnabled()
  await page.getByLabel('Wind speed value', { exact: true }).fill('2')
  await expect(page.getByRole('button', { name: 'Start tunnel', exact: true })).toBeDisabled()
  await page.getByLabel('Wind speed value', { exact: true }).fill('20')
  await settings(page, 'General', 'Home')
  await page.locator('.wind-calibration summary').click()
  await page.getByRole('button', { name: 'Start coarse sweep (max 59%)', exact: true }).click()
  await page.clock.runFor(81000)
  const rough = await page.evaluate(() => window.tunnel.snapshot().then((s) => s.windSpeed))
  expect(rough?.stage, rough?.message).toBe('complete')
  expect(rough?.profile?.coarse).toHaveLength(6)
  expect(rough?.profile?.coarse.every((p) => p.samples >= 40 && p.durationSeconds === 8)).toBe(true)
  expect(rough?.profile?.curve?.maxMph).toBe(70)
  await page.getByRole('button', { name: 'Verify every 2 mph', exact: true }).click()
  await page.clock.runFor(480000)
  const refined = await page.evaluate(() => window.tunnel.snapshot().then((s) => s.windSpeed))
  expect(refined?.stage, refined?.message).toBe('complete')
  expect(refined?.profile?.passes[0]?.points.map((p) => p.targetMph)).toEqual([
    0,
    ...Array.from({ length: 34 }, (_, i) => 4 + i * 2),
  ])
  expect(refined?.profile?.curve?.knots.length).toBeGreaterThan(30)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.clock.runFor(100)
  await page.screenshot({ path: 'test-results/wind-calibration.png', fullPage: true })
  await closeSettings(page)
  await page.getByLabel('Wind speed value', { exact: true }).fill('26')
  const count = await page.evaluate(() => window.fixture.writes.length)
  await page.getByRole('button', { name: 'Start tunnel', exact: true }).click()
  await page.clock.runFor(500)
  expect(await page.evaluate(() => window.fixture.writes.length)).toBe(count + 1)
  await page.clock.runFor(10000)
  expect(await page.evaluate(() => window.fixture.writes.length)).toBe(count + 1)
  await page.getByRole('button', { name: 'Stop tunnel', exact: true }).click()
  await page.clock.runFor(500)
  await percentage(page)
  await expect(page.getByLabel('Fan percentage value')).toHaveValue('0.0')
  expect(await page.evaluate(() => window.fixture.writes.length)).toBe(count + 2)
  await settings(page, 'General', 'Home')
  await page.locator('.wind-calibration summary').click()
  await page.getByRole('button', { name: 'Export wind mapping JSON', exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => window.fixture.files['wind-speed-calibration.json']))
    .toContain('schemaVersion')
  await closeSettings(page)
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
  await page.clock.resume()
  await page.reload()
  const restored = await page.evaluate(() =>
    window.tunnel.snapshot().then((s) => s.windSpeed?.profile),
  )
  expect(restored?.passes[0]?.points).toHaveLength(35)
  expect(restored?.curve?.knots.length).toBeGreaterThan(30)
})

test('Disconnect cancels a sweep and no subsequent output can escape the stopped run', async ({
  page,
}) => {
  await settings(page, 'General', 'Home')
  await page.locator('.wind-calibration summary').click()
  await page.getByRole('button', { name: 'Start coarse sweep (max 59%)', exact: true }).click()
  await page.clock.runFor(14500)
  await closeSettings(page)
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
  await page.clock.runFor(3000)
  const count = await page.evaluate(() => window.fixture.writes.length)
  await page.clock.runFor(120000)
  const final = await page.evaluate(() => window.tunnel.snapshot())
  expect(final.windSpeed?.active).toBe(false)
  expect(final.daq.state).toBe('disconnected')
  expect(await page.evaluate(() => window.fixture.writes.length)).toBe(count)
  expect(
    await page.evaluate(
      () => window.fixture.writes.filter((w) => w.kind === 'daq').at(-2)?.command,
    ),
  ).toBe('210000')
})
