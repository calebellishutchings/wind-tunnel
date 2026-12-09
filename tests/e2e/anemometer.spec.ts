import { expect, test } from '@playwright/test'
import { fixtureBrowser } from './fixtures'

declare global {
  interface Window {
    meter: { send: (value: unknown) => void; fail: () => void; closed: () => boolean }
  }
}

test('anemometer freshness, two-minute history, validation, units, CSV and cleanup stay independent of hardware', async ({
  page,
}) => {
  await fixtureBrowser(page)
  await page.clock.install()
  await page.addInitScript(() => {
    let current: MockSource
    class MockSource {
      onopen: (() => void) | null = null
      onmessage: ((event: { data: string }) => void) | null = null
      onerror: (() => void) | null = null
      isClosed = false
      constructor() {
        current = this
        queueMicrotask(() => this.onopen?.())
      }
      close() {
        this.isClosed = true
      }
    }
    Object.defineProperty(window, 'EventSource', { value: MockSource })
    window.meter = {
      send: (value) => current.onmessage?.({ data: JSON.stringify(value) }),
      fail: () => current.onerror?.(),
      closed: () => current.isClosed,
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
  await page.getByRole('button', { name: 'Anemometer', exact: true }).click()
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
  await expect(page.locator('.ut363-reading strong')).toHaveText('22.37')
  await page.getByRole('button', { name: 'm/s', exact: true }).click()
  await expect(page.locator('.ut363-reading strong')).toHaveText('10.00')
  await page.clock.runFor(6000)
  await expect(page.locator('.ut363-reading strong')).toHaveText('—')
  await expect(page.locator('.ut363-stats').getByText('10.00 m/s', { exact: true })).toHaveCount(2)
  await page.evaluate(() =>
    window.meter.send({
      type: 'reading',
      timestamp: new Date().toISOString(),
      speed_m_s: 20,
      rssi_dbm: -65,
      device_name: 'UT363BT',
    }),
  )
  await expect(page.locator('.ut363-stats')).toContainText('15.00 m/s')
  await page.evaluate(() => window.meter.send({ type: 'reading', speed_m_s: 'bad' }))
  await expect(page.locator('.ut363-page [role=alert]')).toContainText('invalid reading')
  await expect(page.locator('.ut363-reading strong')).toHaveText('20.00')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download CSV', exact: true }).click()
  expect((await download).suggestedFilename()).toBe('UT363BT-readings.csv')
  for (const viewport of [
    { width: 1035, height: 690 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport)
    expect(
      await page
        .locator('.console-tabs button')
        .evaluateAll((nodes) =>
          nodes.every((n) => n.getBoundingClientRect().y === nodes[0]!.getBoundingClientRect().y),
        ),
    ).toBe(true)
    expect(
      await page.locator('.console-workspace').evaluate((n) => n.scrollHeight <= n.clientHeight),
    ).toBe(true)
  }
  await page.screenshot({ path: 'test-results/anemometer.png' })
  await page.evaluate(() => window.meter.fail())
  await expect(page.locator('.ut363-reading strong')).toHaveText('—')
  await expect(page.getByRole('button', { name: 'Download CSV', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Connect listener', exact: true }).click()
  await page.clock.runFor(121000)
  await expect(page.locator('.ut363-stats')).toContainText('Recent samples0')
  await page.getByRole('button', { name: 'Home', exact: true }).click()
  expect(await page.evaluate(() => window.meter.closed())).toBe(true)
  expect(await page.evaluate(() => window.fixture.writes.length)).toBe(0)
})
