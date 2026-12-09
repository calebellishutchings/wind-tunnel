import { expect, test } from '@playwright/test'
import { fixtureBrowser, settings, closeSettings, connectDaq } from './fixtures'

declare global {
  interface Window {
    meter: {
      send: (value: unknown) => void
      fail: () => void
      closed: () => boolean
      count: () => number
    }
  }
}

test('optional anemometer lives in Home calibration; its third trace survives navigation and handles stale data, units, CSV and disconnect', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.clock.install()
  await page.addInitScript(() => {
    let current: MockSource | undefined
    let count = 0
    class MockSource {
      onopen: (() => void) | null = null
      onmessage: ((event: { data: string }) => void) | null = null
      onerror: (() => void) | null = null
      isClosed = false
      constructor() {
        current = this
        count++
        queueMicrotask(() => this.onopen?.())
      }
      close() {
        this.isClosed = true
      }
    }
    Object.defineProperty(window, 'EventSource', { value: MockSource })
    window.meter = {
      send: (value) => current?.onmessage?.({ data: JSON.stringify(value) }),
      fail: () => current?.onerror?.(),
      closed: () => current?.isClosed ?? true,
      count: () => count,
    }
    const nativeFetch = window.fetch.bind(window)
    window.fetch = (input, init) =>
      String(input) === 'http://127.0.0.1:8765/download.csv'
        ? Promise.resolve(
            new Response('timestamp,speed_m_s\nnow,10.00\n', {
              headers: { 'Content-Type': 'text/csv' },
            }),
          )
        : nativeFetch(input, init)
  })
  await page.goto('./')
  await expect(page.getByRole('button', { name: 'Anemometer', exact: true })).toHaveCount(0)
  await expect(page.locator('.console-tabs button')).toHaveCount(5)
  await expect(page.getByTestId('anemometer-airspeed')).toHaveCount(0)
  expect(await page.evaluate(() => window.meter.count())).toBe(0)
  await connectDaq(page)
  const writes = await page.evaluate(() => window.fixture.writes.length)
  await settings(page, 'Calibration', 'Home')
  const toggle = page.getByRole('switch', { name: 'Show anemometer on wind speed graph' })
  await expect(toggle).not.toBeChecked()
  await page.getByRole('button', { name: 'Connect listener', exact: true }).click()
  await page.evaluate(() =>
    window.meter.send({
      type: 'reading',
      timestamp: new Date().toISOString(),
      speed_m_s: 10,
      rssi_dbm: -60,
      device_name: 'UT363BT',
    }),
  )
  await expect(page.locator('.anemometer-settings')).toContainText('22.37 mph')
  await toggle.check()
  await closeSettings(page)
  await expect(page.getByTestId('anemometer-airspeed')).toHaveText('22.37 mph')
  await expect(page.locator('.home-chart .speed-trace')).toHaveCount(3)
  await expect(page.locator('.speed-trace.anemometer')).toHaveCSS('stroke', 'rgb(139, 91, 199)')
  await expect(page.getByTestId('anemometer-airspeed')).toHaveCSS('color', 'rgb(139, 91, 199)')
  await page.clock.runFor(1000)
  await page.evaluate(() =>
    window.meter.send({
      type: 'reading',
      timestamp: new Date().toISOString(),
      speed_m_s: 12,
      rssi_dbm: -60,
      device_name: 'UT363BT',
    }),
  )
  await expect(page.locator('.speed-trace.anemometer')).toHaveAttribute('d', /L/)
  for (const viewport of [
    { width: 1035, height: 690 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport)
    expect(
      await page.locator('.speed-readouts').evaluate((el) => {
        const parent = el.getBoundingClientRect()
        const meter = el.querySelector('.anemometer')!.getBoundingClientRect()
        return Math.abs((meter.left + meter.right) / 2 - (parent.left + parent.right) / 2) < 1
      }),
    ).toBe(true)
    expect(
      await page.locator('.console-workspace').evaluate((n) => n.scrollHeight <= n.clientHeight),
    ).toBe(true)
  }
  await page.screenshot({ path: 'test-results/anemometer-home.png' })
  await page.getByRole('button', { name: 'Pressure Graphs', exact: true }).click()
  expect(await page.evaluate(() => window.meter.closed())).toBe(false)
  await page.getByRole('button', { name: 'Home', exact: true }).click()
  await settings(page, 'General', 'Home')
  await page.getByLabel('Wind speed unit').selectOption('m/s')
  await closeSettings(page)
  await expect(page.getByTestId('anemometer-airspeed')).toHaveText('12.00 m/s')
  await page.clock.runFor(6000)
  await expect(page.getByTestId('anemometer-airspeed')).toHaveText('— m/s')
  await settings(page, 'Calibration', 'Home')
  await page.getByText('Listener details', { exact: true }).click()
  await expect(page.locator('.anemometer-settings')).toContainText('11.00 m/s')
  await page.evaluate(() => window.meter.send({ type: 'reading', speed_m_s: 'bad' }))
  await expect(page.locator('.anemometer-settings [role=alert]')).toContainText('invalid reading')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download CSV', exact: true }).click()
  expect((await download).suggestedFilename()).toBe('UT363BT-readings.csv')
  await page.evaluate(() => window.meter.fail())
  await expect(page.getByRole('button', { name: 'Download CSV', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Connect listener', exact: true }).click()
  await page.evaluate(() =>
    window.meter.send({
      type: 'reading',
      timestamp: new Date().toISOString(),
      speed_m_s: 20,
      rssi_dbm: -65,
      device_name: 'UT363BT',
    }),
  )
  await closeSettings(page)
  await page.getByRole('button', { name: '5m', exact: true }).click()
  await page.clock.runFor(121000)
  await expect(page.locator('.speed-trace.anemometer')).toHaveAttribute('d', /M/)
  await settings(page, 'Calibration', 'Home')
  await page.getByRole('button', { name: 'Disconnect listener', exact: true }).click()
  expect(await page.evaluate(() => window.meter.closed())).toBe(true)
  await toggle.uncheck()
  await closeSettings(page)
  await expect(page.getByTestId('anemometer-airspeed')).toHaveCount(0)
  await expect(page.locator('.home-chart .speed-trace')).toHaveCount(2)
  expect(await page.evaluate(() => window.fixture.writes.length)).toBe(writes)
  await page.reload()
  await expect(page.getByTestId('anemometer-airspeed')).toHaveCount(0)
  expect(await page.evaluate(() => window.meter.count())).toBe(0)
})
