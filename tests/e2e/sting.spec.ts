import { expect, test } from '@playwright/test'
import { connectDaq, fixtureBrowser, settings, closeSettings } from './fixtures'
test('sting raw inputs, LabVIEW curves, force units, tare, history, samples and CSV work without motion commands', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.goto('./')
  await connectDaq(page)
  await page.getByRole('button', { name: 'Sting', exact: true }).click()
  await expect(page.locator('.sting-page-layout > .sting-graph-card')).toHaveCount(1)
  await expect(page.getByRole('heading', { name: 'Sting sampled data', exact: true })).toHaveCount(
    0,
  )
  await expect(
    page.getByRole('heading', { name: 'All sting bridge inputs', exact: true }),
  ).toHaveCount(0)
  await expect(
    page.getByRole('heading', { name: 'Raw sting bridge history', exact: true }),
  ).toHaveCount(0)
  await expect(page.getByTestId('sting-normal-raw')).not.toContainText('—')
  await expect(page.getByTestId('sting-normal')).toContainText('—')
  const writes = await page.evaluate(() => window.fixture.writes.length)
  await settings(page, 'General', 'Sting')
  await page
    .getByRole('button', { name: 'Use LabVIEW sting curves (Bridges 2/3)', exact: true })
    .click()
  await closeSettings(page)
  await expect(page.getByTestId('sting-normal')).not.toContainText('—')
  await expect(page.getByTestId('sting-axial')).not.toContainText('—')
  expect(await page.evaluate(() => window.fixture.writes.length)).toBe(writes)
  await settings(page, 'General', 'Sting')
  await page.getByLabel('Sting force unit').selectOption('lbf')
  await closeSettings(page)
  await expect(page.getByTestId('sting-normal')).toContainText('lbf')
  await page.getByRole('button', { name: 'Tare normal force', exact: true }).click()
  await expect
    .poll(() =>
      page.evaluate(() => window.tunnel.snapshot().then((s) => s.calibrations.strain2?.version)),
    )
    .toBe(2)
  await settings(page, 'General', 'Sting')
  await expect(
    page.getByRole('heading', { name: 'Raw sting bridge history', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Sample sting', exact: true }).click()
  await expect(page.locator('.wind-points tbody tr')).toHaveCount(1)
  await closeSettings(page)
  await page.getByRole('button', { name: 'Home', exact: true }).click()
  await page.getByRole('button', { name: 'Sting', exact: true }).click()
  await settings(page, 'General', 'Sting')
  await expect(page.locator('.wind-points tbody tr')).toHaveCount(1)
  await page.getByRole('button', { name: 'Export sting CSV', exact: true }).click()
  await expect(page.getByLabel('Sting sample status')).toContainText('Sting CSV saved')
  const csv = await page.evaluate(
    () => Object.entries(window.fixture.files).find(([name]) => name.startsWith('ENS-sting-'))?.[1],
  )
  expect(csv).toContain('"normalN","axialN"')
  expect(csv).toContain('"strain2","strain3"')
  await closeSettings(page)
  const verifyLayout = async (raw: boolean) => {
    for (const viewport of [
      { width: 1035, height: 690 },
      { width: 1280, height: 720 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize(viewport)
      await expect
        .poll(() =>
          page.evaluate((raw) => {
            const workspace = document.querySelector('.sting-workspace')!
            const force = document.querySelector('.sting-force-card')!.getBoundingClientRect()
            const other = document
              .querySelector('.sting-page-layout > .sting-raw-card')
              ?.getBoundingClientRect()
            const graphs = [
              ...document.querySelectorAll('.sting-page-layout .pressure-trend svg'),
            ] as SVGSVGElement[]
            return (
              document.documentElement.scrollHeight <= innerHeight &&
              workspace.scrollHeight <= workspace.clientHeight &&
              force.bottom <= innerHeight &&
              graphs.every((svg) => {
                const m = svg.getScreenCTM()!
                return Math.abs(m.a - m.d) < 0.0001
              }) &&
              (raw
                ? !!other &&
                  force.right < other.left &&
                  Math.abs(force.width - other.width) < 1 &&
                  other.bottom <= innerHeight
                : !other)
            )
          }, raw),
        )
        .toBe(true)
      await page.screenshot({
        path: `test-results/sting-${raw ? 'raw' : 'force'}-${viewport.width}.png`,
      })
    }
  }
  await verifyLayout(false)
  await settings(page, 'General', 'Sting')
  await page.getByText('Advanced settings', { exact: true }).click()
  await page
    .getByRole('switch', { name: 'Show raw sting bridge history on page', exact: true })
    .check()
  await closeSettings(page)
  await expect(page.locator('.sting-page-layout > .sting-graph-card')).toHaveCount(2)
  await verifyLayout(true)
  await settings(page, 'General', 'Sting')
  await page.getByText('Advanced settings', { exact: true }).click()
  await page.getByLabel('Raw bridge graph layout', { exact: true }).selectOption('separate')
  await closeSettings(page)
  await expect(page.locator('.sting-raw-multiples .pressure-trend')).toHaveCount(4)
  await page.reload()
  await page.getByRole('button', { name: 'Sting', exact: true }).click()
  await expect(page.locator('.sting-page-layout > .sting-graph-card')).toHaveCount(2)
  await settings(page, 'General', 'Sting')
  await page.getByText('Advanced settings', { exact: true }).click()
  await expect(
    page.getByRole('switch', { name: 'Show raw sting bridge history on page', exact: true }),
  ).toBeChecked()
  await page
    .getByRole('switch', { name: 'Show raw sting bridge history on page', exact: true })
    .uncheck()
  await closeSettings(page)
  await expect(page.locator('.sting-page-layout > .sting-graph-card')).toHaveCount(1)
  await page.evaluate(() => window.fixture.loseDaq())
  await expect(page.getByTestId('sting-normal')).toContainText('—')
  await settings(page, 'General', 'Sting')
  await expect(page.getByRole('button', { name: 'Sample sting', exact: true })).toBeDisabled()
  expect(await page.evaluate(() => window.fixture.opens.pitot)).toBe(0)
})
