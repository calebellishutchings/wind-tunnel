import { expect, test } from '@playwright/test'
import { fixtureBrowser, settings, closeSettings } from './fixtures'

test('startup homing is shared across visits; graph targets, axis controls, transcript and move/stop work', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.addInitScript(() => {
    localStorage.setItem('fixture-grant-pitot', 'yes')
    localStorage.setItem('fixture-grant-daq', 'yes')
  })
  await page.goto('./')
  await page.evaluate(() => {
    window.fixture.pressureModel = true
  })
  await expect
    .poll(() => page.evaluate(() => window.tunnel.snapshot().then((s) => s.pitot.status)))
    .toBe('connecting')
  const duplicate = page.evaluate(() => window.tunnel.pitotAct({ type: 'connect' }))
  await page.getByRole('button', { name: 'Pitot', exact: true }).click()
  expect((await duplicate).ok).toBe(true)
  await expect(page.getByRole('button', { name: 'Move Pitot', exact: true })).toBeEnabled()
  await expect(
    page.getByRole('button', { name: 'Connect and home Pitot', exact: true }),
  ).toHaveCount(0)
  await expect(page.getByText('Connected · homed', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.fixture.opens.pitot)).toBe(1)
  expect(await page.evaluate(() => window.fixture.chooserCalls)).toBe(0)
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Home', exact: true }).click()
    await page.getByRole('button', { name: 'Pitot', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Move Pitot', exact: true })).toBeEnabled()
  }
  expect(
    await page.evaluate(() => window.fixture.writes.filter((w) => w.command === 'G28 X').length),
  ).toBe(1)
  const before = await page.evaluate(() => window.fixture.writes.length)
  const graph = page.getByRole('img', { name: 'Pitot requested position preview', exact: true })
  const bounds = await graph.locator('rect[fill]').evaluate((n) => ({
    x: Number(n.getAttribute('x')),
    y: Number(n.getAttribute('y')),
    side: Number(n.getAttribute('width')),
  }))
  await graph.click({
    position: { x: bounds.x + bounds.side * 0.75, y: bounds.y + bounds.side * 0.25 },
  })
  await expect(page.getByLabel('Pitot X target', { exact: true })).toHaveValue('270')
  await expect(page.getByLabel('Pitot Y target', { exact: true })).toHaveValue('270')
  await expect(page.getByTestId('pitot-crosshair')).toHaveCSS('stroke', 'rgb(0, 158, 136)')
  await expect(graph.getByText('X (mm)', { exact: true })).toBeVisible()
  await expect(graph.getByText('Y (mm)', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Increase Pitot X target', exact: true }).click()
  await page.getByRole('button', { name: 'Increase Pitot Y target', exact: true }).click()
  await expect(page.getByLabel('Pitot X target', { exact: true })).toHaveValue('270.5')
  await expect(page.getByLabel('Pitot Y target', { exact: true })).toHaveValue('270.5')
  expect(await page.evaluate(() => window.fixture.writes.length)).toBe(before)
  await expect(
    page.getByRole('heading', { name: 'Pitot serial transcript', exact: true }),
  ).toHaveCount(0)
  await settings(page, 'General', 'Pitot')
  await expect(
    page.getByRole('heading', { name: 'Pitot serial transcript', exact: true }),
  ).toBeVisible()
  await expect(page.getByLabel('Pitot serial transcript', { exact: true })).toContainText('G28 X')
  await closeSettings(page)
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
    { width: 1035, height: 690 },
  ]) {
    await page.setViewportSize(viewport)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const left = document.querySelector('.pitot-controller-card')!.getBoundingClientRect()
          const right = document.querySelector('.pitot-measurement-card')!.getBoundingClientRect()
          const svg = document.querySelector('.pitot-position-graph')!.getBoundingClientRect()
          const x = document.querySelector('.pitot-axis-x')!.getBoundingClientRect()
          const y = document.querySelector('.pitot-axis-y')!.getBoundingClientRect()
          const move = document.querySelector('.pitot-move-button')!.getBoundingClientRect()
          const matrix = (
            document.querySelector('.pitot-position-graph') as SVGSVGElement
          ).getScreenCTM()!
          return (
            left.bottom <= innerHeight &&
            right.bottom <= innerHeight &&
            right.width > left.width &&
            document.documentElement.scrollHeight <= innerHeight &&
            document.querySelector('.pitot-workspace')!.scrollHeight <=
              document.querySelector('.pitot-workspace')!.clientHeight &&
            x.top >= svg.bottom &&
            y.right <= svg.left &&
            move.top > x.bottom &&
            Math.abs(move.width - (left.width - 26)) < 2 &&
            Math.abs(matrix.a - matrix.d) < 0.0001
          )
        }),
      )
      .toBe(true)
    await page.screenshot({ path: `test-results/pitot-layout-${viewport.width}.png` })
  }
  await expect(page.getByRole('button', { name: 'Move Pitot', exact: true })).toHaveCSS(
    'background-color',
    'rgb(28, 136, 94)',
  )
  await page.evaluate(() => {
    window.fixture.hold = 'M400'
  })
  await page.getByRole('button', { name: 'Move Pitot', exact: true }).click()
  await page.mouse.move(0, 0)
  const stop = page.getByRole('button', { name: 'Stop Pitot', exact: true })
  await expect(stop).toBeEnabled()
  await expect(stop).toHaveCSS('background-color', 'rgb(223, 41, 45)')
  await expect(page.getByLabel('Pitot X target', { exact: true })).toBeDisabled()
  await page.screenshot({ path: 'test-results/pitot-moving.png' })
  await stop.click()
  await expect
    .poll(() =>
      page.evaluate(() => window.fixture.writes.filter((w) => w.kind === 'pitot').at(-1)?.command),
    )
    .toBe('M112')
  expect((await page.evaluate(() => window.tunnel.snapshot())).pitot.homed).toBe(false)
  await expect(page.getByRole('button', { name: 'Move Pitot', exact: true })).toBeDisabled()
  await expect(page.locator('.pitot-state-note')).toContainText('Power-cycle')
  await page.getByRole('button', { name: 'Disconnect Pitot', exact: true }).click()
})
