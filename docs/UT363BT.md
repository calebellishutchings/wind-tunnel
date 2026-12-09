# UT363BT live anemometer

The **Anemometer** tab reads wind speed broadcasts from a UNI-T UT363BT. The listener runs on the computer that has Bluetooth access to the meter. The Wind Tunnel website connects to that listener at `127.0.0.1`, so the meter data remains on the measurement computer.

## Start the listener

Install Python 3.10 or newer and the small BLE dependency once:

```powershell
python -m pip install -r tools/requirements-ut363bt.txt
```

Turn on the UT363BT. Long-press its power button to enable Bluetooth and confirm the Bluetooth icon is flashing. In PowerShell from the repository folder, run:

```powershell
python tools/ut363bt_bridge.py
```

Leave this terminal open while using the Anemometer tab. In the existing Wind Tunnel site, select **Anemometer** and click **Connect listener**. If the browser asks to allow the site to access a device on the local network, allow it. The listener binds only to localhost and permits the published Wind Tunnel origin and local Vite development origins by default.

The listener writes timestamped CSV files to `Documents\ENS-WindTunnel-Logs`. The page also has a **Download CSV** link for the current listener session. Stop the listener with Ctrl+C.

## Readings

The decoder interprets the supported UT363BT advertisement's speed field as m/s, regardless of the unit selected on its screen. The page displays m/s or converted mph, a rolling two-minute chart, a sample average, a peak, and Bluetooth signal strength. This monitor decodes speed only; it does not expose temperature.

After five seconds without a fresh reading, the live speed becomes unavailable while the two-minute history remains visible. Disconnect listener closes this page's stream; the Python listener continues its CSV log until stopped. Download CSV fetches the current listener session's complete log.

The bridge and browser integration are covered by HTTP and synthetic-advertisement tests without opening Bluetooth or the tunnel hardware. Confirm decoded m/s against the physical meter before using it as a calibration reference. This feature is an independent monitor; its readings are not added to DAQ recordings or used to command the fan. The website remains static on GitHub Pages, and requires the optional local Python listener for this tab.

This uses the UT363BT's public BLE manufacturer-data advertisement and does not pair with the device. If the listener receives advertisements but shows no readings in the page, confirm that the browser accepted the localhost connection and that the listener terminal is still open.
