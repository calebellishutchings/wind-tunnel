import { expect, test } from '@playwright/test'
import { fixtureBrowser, connectDaq, settings, closeSettings, percentage } from './fixtures'

test('toolbar rescans without a chooser; permission setup is only in Advanced', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.goto('./')
  await expect(page.getByRole('alert')).toContainText('DAQ not detected')
  await page.getByRole('button', { name: 'Connect DAQ', exact: true }).click()
  expect(await page.evaluate(() => window.fixture.chooserCalls)).toBe(0)
  await expect(page.getByRole('alert')).toContainText('DAQ Settings → Advanced')
  // A board authorized after page load must be found by a fresh scan, without opening a chooser.
  await page.evaluate(() => localStorage.setItem('fixture-grant-daq', 'yes'))
  await page.getByRole('button', { name: 'Connect DAQ', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible()
  expect(await page.evaluate(() => window.fixture.chooserCalls)).toBe(0)
  expect(await page.evaluate(() => window.fixture.opens.daq)).toBe(1)
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'serial', { value: undefined, configurable: true }),
  )
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('desktop Edge or Chrome')
})

test('Advanced permission setup reports cancellation and denied access without opening hardware', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.goto('./')
  await settings(page)
  await page.getByText('Advanced connection settings', { exact: true }).click()
  await page.evaluate(() => {
    window.fixture.cancelChooser = true
  })
  await page.getByRole('button', { name: 'Choose DAQ device', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('Device selection canceled')
  await page.evaluate(() => {
    navigator.serial!.requestPort = async () => {
      throw new DOMException('Denied', 'NotAllowedError')
    }
  })
  await page.getByRole('button', { name: 'Choose DAQ device', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('USB permission was denied')
  expect(await page.evaluate(() => window.fixture.opens.daq)).toBe(0)
})

test('multiple authorized DAQs require an explicit advanced selection and never auto-open', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.addInitScript(() => {
    localStorage.setItem('fixture-grant-daq', 'yes')
    const getPorts = navigator.serial!.getPorts.bind(navigator.serial)
    navigator.serial!.getPorts = async () => {
      const ports = await getPorts()
      return [...ports, Object.create(ports[0]!)]
    }
  })
  await page.goto('./')
  await expect(page.getByRole('alert')).toContainText('Multiple DAQ boards detected')
  expect(await page.evaluate(() => window.fixture.opens.daq)).toBe(0)
  expect(await page.evaluate(() => window.fixture.opens.pitot)).toBe(0)
})

test('reference Home states, live updates, stop, popup dismissal and zero-only reconnect', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1054, height: 1040 })
  await fixtureBrowser(page)
  await page.clock.install()
  await page.goto('./')
  await expect(page.getByRole('button', { name: 'Start tunnel', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Connect DAQ', exact: true })).toBeEnabled()
  await expect(page.getByTestId('pitot-airspeed')).toContainText('—')
  await page.getByRole('button', { name: 'Dismiss notification' }).click()
  await page.screenshot({ path: 'test-results/redesign-disconnected.png', fullPage: true })
  await page.evaluate(() => {
    window.fixture.windModel = true
  })
  await connectDaq(page)
  await page.getByLabel('Wind speed value', { exact: true }).fill('34')
  await expect(page.getByRole('button', { name: 'Start tunnel', exact: true })).toBeEnabled()
  const before = await page.evaluate(() => window.fixture.writes.length)
  await page.getByLabel('Wind speed value', { exact: true }).fill('35')
  expect(await page.evaluate(() => window.fixture.writes.length)).toBe(before)
  await expect(page.getByTestId('pitot-airspeed')).not.toContainText('—')
  await page.screenshot({ path: 'test-results/redesign-stopped.png', fullPage: true })
  await page.getByRole('button', { name: 'Start tunnel', exact: true }).click()
  await expect
    .poll(() =>
      page.evaluate(() => window.tunnel.snapshot().then((s) => s.fan.confirmedMillivolts)),
    )
    .toBeGreaterThan(0)
  await page.getByLabel('Wind speed value', { exact: true }).fill('40')
  await expect.poll(() => page.evaluate(() => window.fixture.writes.length)).toBe(before + 2)
  await page.clock.runFor(65000)
  await page.getByRole('button', { name: '1m', exact: true }).click()
  await page.screenshot({ path: 'test-results/redesign-running.png', fullPage: true })
  await settings(page, 'General', 'Home')
  await expect(page.getByRole('switch', { name: 'Use mph control' })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Home settings' })).toBeFocused()
  await page.getByRole('button', { name: 'Stop tunnel', exact: true }).click()
  await expect(page.getByTestId('fan-confirmed')).toContainText('0.000 V')
  const stopped = await page.evaluate(() => window.fixture.writes.length)
  await page.getByLabel('Wind speed value', { exact: true }).fill('45')
  expect(await page.evaluate(() => window.fixture.writes.length)).toBe(stopped)
  await percentage(page)
  await page.getByLabel('Fan percentage value').fill('5')
  await page.getByRole('button', { name: 'Start tunnel', exact: true }).click()
  await expect(page.getByTestId('fan-confirmed')).toContainText('0.150 V')
  await page.getByLabel('Fan percentage', { exact: true }).fill('10')
  await expect(page.getByTestId('fan-confirmed')).toContainText('0.300 V')
  await page.getByRole('button', { name: 'Record data', exact: true }).click()
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Connect DAQ', exact: true })).toBeEnabled()
  expect((await page.evaluate(() => window.tunnel.snapshot())).recording.active).toBe(false)
  await connectDaq(page)
  await expect(page.getByTestId('fan-confirmed')).toContainText('0.000 V')
  await expect(page.getByRole('button', { name: 'Start tunnel', exact: true })).toBeVisible()
  await settings(page)
  await expect(page.getByLabel('DAQ baud rate')).toBeHidden()
  await page.getByText('Advanced connection settings', { exact: true }).click()
  await expect(page.getByLabel('DAQ baud rate')).toBeVisible()
  await page.screenshot({ path: 'test-results/redesign-daq-settings.png', fullPage: true })
  await page.mouse.click(5, 5)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeEnabled()
  await expect(page.getByTestId('fan-confirmed')).toContainText('0.000 V')
  expect(await page.evaluate(() => window.fixture.opens.pitot)).toBe(0)
  await settings(page, 'General', 'Home')
  await closeSettings(page)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: 'test-results/redesign-mobile.png', fullPage: true })
})

test('Home fills desktop and zoomed viewports with undistorted labels and compact controls', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.goto('./')
  for (const viewport of [
    { width: 1280, height: 720 },
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
    { width: 2560, height: 1400 },
    { width: 1035, height: 690 },
  ]) {
    await page.setViewportSize(viewport)
    await expect
      .poll(() =>
        page.evaluate(() => {
          const svg = document.querySelector('.home-chart svg') as SVGSVGElement
          const transform = svg.getScreenCTM()!
          const box = document.querySelector('.console-shell')!.getBoundingClientRect()
          const home = document.querySelector('.home-layout')!.getBoundingClientRect()
          const gear = document.querySelector('.home-settings-button')!.getBoundingClientRect()
          return {
            documentFits:
              document.documentElement.scrollHeight <= innerHeight &&
              document.documentElement.scrollWidth <= innerWidth,
            homeFits: home.bottom <= innerHeight,
            origin: box.x === 0 && box.y === 0,
            isotropic: Math.abs(transform.a - transform.d) < 0.0001,
            nativeTextSize: Math.abs(transform.a - 1) < 0.02,
            gearAtBottom: home.bottom - gear.bottom < 25,
          }
        }),
      )
      .toEqual({
        documentFits: true,
        homeFits: true,
        origin: true,
        isotropic: true,
        nativeTextSize: true,
        gearAtBottom: true,
      })
    await expect(page.getByRole('button', { name: 'Emergency Stop', exact: true })).toHaveCount(0)
    await expect(page.locator('body')).not.toContainText('v0.10')
    expect(
      await page
        .locator('.console-tabs button')
        .first()
        .evaluate((n) => parseFloat(getComputedStyle(n).fontSize)),
    ).toBeLessThanOrEqual(14)
    await page.screenshot({
      path: `test-results/corrected-home-${viewport.width}x${viewport.height}.png`,
    })
  }
  await expect(page.locator('.record-icon circle')).toHaveCount(2)
  await settings(page)
  await expect(page.getByRole('dialog')).toHaveCSS('scrollbar-width', 'thin')
  await page.screenshot({ path: 'test-results/corrected-daq-popup.png' })
})
