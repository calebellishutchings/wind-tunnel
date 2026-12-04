import { expect, test } from '@playwright/test'
import { connectDaq, fixtureBrowser, settings, closeSettings } from './fixtures'
test('sting raw inputs, LabVIEW curves, force units, tare, history, samples and CSV work without motion commands', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.goto('./')
  await connectDaq(page)
  await page.getByRole('button', { name: 'Sting', exact: true }).click()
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
  await page.getByRole('button', { name: 'Sample sting', exact: true }).click()
  await expect(page.locator('.wind-points tbody tr')).toHaveCount(1)
  await page.getByRole('button', { name: 'Home', exact: true }).click()
  await page.getByRole('button', { name: 'Sting', exact: true }).click()
  await expect(page.locator('.wind-points tbody tr')).toHaveCount(1)
  await page.getByRole('button', { name: 'Export sting CSV', exact: true }).click()
  await expect(page.getByLabel('Sting sample status')).toContainText('Sting CSV saved')
  const csv = await page.evaluate(
    () => Object.entries(window.fixture.files).find(([name]) => name.startsWith('ENS-sting-'))?.[1],
  )
  expect(csv).toContain('"normalN","axialN"')
  expect(csv).toContain('"strain2","strain3"')
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: 'test-results/sting-force-balance.png', fullPage: true })
  await page.evaluate(() => window.fixture.loseDaq())
  await expect(page.getByTestId('sting-normal')).toContainText('—')
  await expect(page.getByRole('button', { name: 'Sample sting', exact: true })).toBeDisabled()
  expect(await page.evaluate(() => window.fixture.opens.pitot)).toBe(0)
})
