import { expect, test } from '@playwright/test'
import { fixtureBrowser, connectDaq } from './fixtures'

test('three-second pressure tares, absolute pressure preservation, offsets, labels and viewport layouts', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.clock.install()
  await page.goto('./')
  await page.evaluate(() => {
    window.fixture.pressureModel = true
  })
  await connectDaq(page)
  await page.getByRole('button', { name: 'Pressure Graphs', exact: true }).click()
  // Restart acquisition so even a slow test machine has less than three seconds before pressing Tare.
  await page.evaluate(async () => {
    await window.tunnel.act({ type: 'acquisition', running: false, periodMs: 100 })
    await window.tunnel.act({ type: 'acquisition', running: true, periodMs: 100 })
  })
  await expect(page.getByRole('button', { name: 'Tare', exact: true })).toBeDisabled()
  await expect(page.locator('#pressure-tare-status')).toContainText('3 seconds')
  await page.clock.runFor(3500)
  const before = await page.evaluate(async () => ({
    s: await window.tunnel.snapshot(),
    writes: window.fixture.writes.length,
  }))
  await page.getByRole('button', { name: 'Tare', exact: true }).click()
  await expect(page.getByTestId('pressure-value-pitot')).toContainText('0.00 Pa')
  await expect(page.getByTestId('pressure-value-central_ring')).toContainText('0.00 Pa')
  await expect(page.getByTestId('pressure-value-abs_pressure')).toContainText('101.325 kPa')
  const after = await page.evaluate(async () => ({
    s: await window.tunnel.snapshot(),
    writes: window.fixture.writes.length,
  }))
  expect(after.writes).toBe(before.writes)
  expect(after.s.calibrations).toEqual(before.s.calibrations)
  expect(after.s.windSpeed?.profile).toEqual(before.s.windSpeed?.profile)
  expect(after.s.measurements.press1?.raw).toBe(12)
  expect(after.s.measurements.press1?.pressureTareOffset).toBe(12)
  await page.evaluate(() => {
    window.fixture.pressureValues.pitot = 17
    window.fixture.pressureValues.ring = 29
  })
  await page.clock.runFor(400)
  await expect(page.getByTestId('pressure-value-pitot')).toContainText('5.00 Pa')
  await expect(page.getByTestId('pressure-value-central_ring')).toContainText('9.00 Pa')

  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1440, height: 900 },
    { width: 1035, height: 690 },
    { width: 1920, height: 1080 },
  ]) {
    await page.setViewportSize(viewport)
    await expect
      .poll(() =>
        page.locator('.pressure-source-card').evaluateAll((cards) => {
          const boxes = cards.map((c) => c.getBoundingClientRect())
          return (
            boxes.every(
              (box, i) =>
                box.bottom <= innerHeight &&
                box.y === boxes[0]!.y &&
                (!i || box.x > boxes[i - 1]!.right),
            ) && document.documentElement.scrollHeight <= innerHeight
          )
        }),
      )
      .toBe(true)
  }
  await page.screenshot({ path: 'test-results/pressure-three-graphs.png' })
  await page.getByRole('button', { name: 'Pressure Array', exact: true }).click()
  await page.getByRole('button', { name: 'Tare', exact: true }).click()
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.tunnel
          .snapshot()
          .then((s) =>
            Array.from({ length: 24 }, (_, i) => s.measurements[`array${i + 1}`]?.value),
          ),
      ),
    )
    .toEqual(Array(24).fill(0))
  expect((await page.evaluate(() => window.tunnel.snapshot())).measurements.press1?.value).toBe(5)
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1440, height: 900 },
    { width: 1035, height: 690 },
    { width: 1920, height: 1080 },
  ]) {
    await page.setViewportSize(viewport)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const left = document.querySelector('.pressure-array-values')!.getBoundingClientRect()
          const right = document.querySelector('.pressure-array-chart')!.getBoundingClientRect()
          return (
            left.x < right.x &&
            left.right < right.left &&
            Math.abs(left.y - right.y) < 1 &&
            left.bottom <= innerHeight &&
            right.bottom <= innerHeight &&
            document.documentElement.scrollHeight <= innerHeight &&
            Array.from(document.querySelectorAll('.pressure-cell')).every(
              (cell) => cell.getBoundingClientRect().bottom <= left.bottom,
            )
          )
        }),
      )
      .toBe(true)
  }
  await page.screenshot({ path: 'test-results/pressure-backpack-layout.png' })
  await page.evaluate(() => {
    window.fixture.pressureValues.invalidTap = 24
    window.fixture.pressureValues.arrayBase = 8
  })
  await page.clock.runFor(3500)
  const offsets = (await page.evaluate(() => window.tunnel.snapshot())).measurements.array1
    ?.pressureTareOffset
  await expect(page.getByRole('button', { name: 'Tare', exact: true })).toBeDisabled()
  await expect(page.locator('#pressure-tare-status')).toContainText('array24')
  expect(
    (await page.evaluate(() => window.tunnel.snapshot())).measurements.array1?.pressureTareOffset,
  ).toBe(offsets)
  await page.getByRole('button', { name: 'Home', exact: true }).click()
  await expect(page.locator('.speed-readouts')).toContainText('central_ring')
  await expect(page.locator('.speed-readouts')).toContainText('pitot')
  await page.getByLabel('Wind speed value', { exact: true }).fill('20')
  await expect(page.getByRole('button', { name: 'Start tunnel', exact: true })).toBeEnabled()
  expect(await page.evaluate(() => window.fixture.opens.pitot)).toBe(0)
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
})
