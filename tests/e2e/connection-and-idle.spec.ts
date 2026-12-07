import { expect, test } from '@playwright/test'
import { fixtureBrowser, connectDaq, settings, closeSettings } from './fixtures'

test('Pitot toolbar rescans without a picker; permission selection lives in Settings', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.goto('./')
  await page.getByRole('button', { name: 'Pitot', exact: true }).click()
  await page.getByRole('button', { name: 'Connect and home Pitot', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Pitot Settings')
  expect(await page.evaluate(() => window.fixture.chooserCalls)).toBe(0)
  expect(await page.evaluate(() => window.fixture.opens.pitot)).toBe(0)
  await settings(page, 'General', 'Pitot')
  await expect(page.getByRole('button', { name: 'Choose Pitot device', exact: true })).toBeHidden()
  await page.getByText('Advanced connection settings', { exact: true }).click()
  await page.evaluate(() => {
    window.fixture.cancelChooser = true
  })
  await page.getByRole('button', { name: 'Choose Pitot device', exact: true }).click()
  await expect(
    page.getByText('Pitot device selection canceled. No controller was opened.', { exact: true }),
  ).toBeVisible()
  await page.evaluate(() => {
    window.fixture.cancelChooser = false
  })
  await page.getByRole('button', { name: 'Choose Pitot device', exact: true }).click()
  await closeSettings(page)
  await page.getByRole('button', { name: 'Connect and home Pitot', exact: true }).click()
  await expect(page.getByText('Connected · homed', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.fixture.chooserCalls)).toBe(2)
  await page.getByRole('button', { name: 'Disconnect Pitot', exact: true }).click()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect(await page.evaluate(() => window.fixture.opens.pitot)).toBe(1)
})

test('a previously authorized Pitot arriving after page load connects and homes without a picker', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.addInitScript(() => {
    localStorage.setItem('fixture-grant-pitot', 'yes')
    const getPorts = navigator.serial!.getPorts.bind(navigator.serial)
    let visible = false
    navigator.serial!.getPorts = async () => (visible ? getPorts() : [])
    window.addEventListener('fixture-pitot-ready', () => {
      visible = true
      navigator.serial!.dispatchEvent(new Event('connect'))
    })
  })
  await page.goto('./')
  await page.getByRole('button', { name: 'Pitot', exact: true }).click()
  await expect(page.getByText('Disconnected', { exact: true })).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('fixture-pitot-ready')))
  await expect(page.getByText('Connected · homed', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.fixture.chooserCalls)).toBe(0)
  expect(await page.evaluate(() => window.fixture.opens.pitot)).toBe(1)
})

test('pressure tare explains blocked states, recovers a missing zero acknowledgement and requires three seconds', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.clock.install()
  await page.goto('./')
  await page.evaluate(() => {
    window.fixture.dropDac = true
    window.fixture.pressureModel = true
  })
  await connectDaq(page)
  await page.getByRole('button', { name: 'Pressure Graphs', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Tare', exact: true })).toBeDisabled()
  await expect(page.locator('#pressure-tare-status')).toContainText('Verify fan zero')
  await page.evaluate(() => {
    window.fixture.dropDac = false
  })
  await page.getByRole('button', { name: 'Verify fan zero', exact: true }).click()
  await expect(page.locator('#pressure-tare-status')).toContainText('3 seconds')
  await page.clock.runFor(3500)
  await expect(page.getByRole('button', { name: 'Tare', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Tare', exact: true }).click()
  await expect(page.getByTestId('pressure-value-pitot')).toContainText('0.00 Pa')
  await page.evaluate(() => window.tunnel.act({ type: 'fan-output', percent: 10 }))
  for (const tab of ['Pressure Graphs', 'Pressure Array']) {
    await page.getByRole('button', { name: tab, exact: true }).click()
    await expect(page.getByRole('button', { name: 'Tare', exact: true })).toBeDisabled()
    await expect(page.locator('#pressure-tare-status')).toHaveText('Stop tunnel to tare pressure.')
  }
  await page.evaluate(() => window.tunnel.act({ type: 'fan-output', percent: 0 }))
  await page.clock.runFor(3500)
  await expect(page.getByRole('button', { name: 'Tare', exact: true })).toBeEnabled()
})

test('sensor plot windows stay at 20 seconds after an inactive interval and tab navigation', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.clock.install()
  await page.goto('./')
  await page.evaluate(() => {
    window.fixture.pressureModel = true
  })
  await connectDaq(page)
  await page.clock.runFor(22000)
  await page.getByRole('button', { name: 'Pressure Graphs', exact: true }).click()
  const graph = page.getByRole('img', { name: 'pitot pressure history', exact: true })
  await expect(graph).toContainText('−20s')
  await page.clock.fastForward(60000)
  await page.clock.runFor(300)
  await expect(graph).toContainText('−20s')
  await expect(graph).not.toContainText('−60s')
  for (const tab of ['Home', 'Pressure Array', 'Pitot', 'Sting', 'Pressure Graphs']) {
    await page.getByRole('button', { name: tab, exact: true }).click()
    if (tab === 'Home') continue
    for (const svg of await page.locator('.console-workspace svg[data-window-ms]').all()) {
      await expect(svg).toHaveAttribute('data-window-ms', '20000')
      await expect(svg).toContainText('−20s')
    }
  }
})
