# ENS Wind Tunnel web app — v0.10.1

Browser acquisition and control for the ENS wind tunnel, using desktop **Edge or Chrome** on the computer connected to the DAQ and Pitot USB cables. The existing React interface and control state machines run locally in the browser. No Electron, Python, LabVIEW, local server, or application installation is needed to use a deployed build.

**Use Disconnect before closing or reloading.** It requests acknowledged fan zero, stops acquisition, finalizes the recording, and releases both USB connections. Closing a tab cannot reliably finish asynchronous hardware cleanup. Physical VFD Stop and Pitot power cutoff remain available to the operator.

**Connecting the identified Pitot automatically homes X and Y.** Opening the website also attempts this when it already has permission for a single matching controller. Keep the mechanism clear. A single previously authorized DAQ also connects automatically; it starts acquisition with a DAC-zero attempt and never resumes a nonzero fan target. Automatic recovery now handles transient startup failures and stale/missing sensor streams with bounded retries; see [USB recovery behavior](docs/INTERFACE.md#automatic-usb-recovery). It pauses during active runs and respects explicit Disconnect/Stop actions.

The original desktop application is preserved on the `electron-app` branch at `f6b4492`; `main` is the browser application. Existing dated capture/commissioning/distribution documents describe the Electron releases and remain historical evidence.

## DAQ firmware

The December 7, 2026 Rev. 2 firmware resolves the backpack zero dropouts and the absolute-pressure NaNs. See the [firmware notes and bench results](docs/DAQ-PRESSURE-FIRMWARE-2026-12-07.md) or [download the RP2350B UF2](https://calebellishutchings.github.io/wind-tunnel/firmware/ens-daq-rev2-pressure-fixes-2026-12-07.uf2).

## Connect and operate

1. Open the deployed site over HTTPS, or a local development build over localhost. Use the USB-connected computer; the website does not remotely control another computer's ports.
2. A single previously authorized RP2350 DAQ connects automatically on load, with fan output verified at zero. The green **Connect DAQ** icon always rescans and connects directly without opening a chooser. For first-time browser permission, use **DAQ Settings → Advanced settings → Advanced connection settings → Choose DAQ device**, then reconnect. Only USB **2E8A:F00F** is used. **DAQ Settings → Advanced settings → Advanced connection settings** provides port/baud setup; `USB-1`, etc. are browser-session labels, not Windows COM numbers.
3. For a manual connection, expand **DAQ Settings → Advanced settings → Advanced connection settings**, select 115200 baud and click **Connect and read DAQ**. Binary measurements begin after an initial DAC-zero attempt. Missing DAC acknowledgment disables fan output while a healthy acquisition connection remains available.
4. In **Pitot**, click **Connect and home Pitot** to grant separate access to the CH340 controller (**1A86:7523**). Machine name, UUID, emergency parser, settings and endstops are verified before X/Y homing. DAQ and Pitot operate independently.
5. Use the **Home**, **Pitot**, **Sting**, **Pressure Graphs** and **Pressure Array** tabs. **Apply wind speed** sends the edited target explicitly; all speed edits remain drafts until applied. **Emergency stop** cancels pending changes, clears the target and requests zero. It is red for nonzero controller output and gray at zero; there is no Start mode. Pitot arrows remain previews until **Move Pitot**. Each tab’s gear opens compact settings. **Advanced settings** contains calibration, device selection and diagnostics. **DAQ Settings → Choose sensors to display** opens the raw sensor viewer; select its channels in the viewer’s settings. Display settings take effect as edited; use **Done**, X, Escape or the backdrop to close.
6. Click **Record data** on any tab to start a timed capture: by default **100 samples over 10 seconds at 10 samples/sec**. Change **Recording length** and **Samples/sec** in **DAQ Settings**. On completion, a wide review dialog lets you choose channels, preview their graphs, and **Save CSV** to your filesystem. Defaults follow the tab where recording began; atmospheric pressure and elapsed time are always included. **Stop recording** or Disconnect finalizes a partial capture. **Review later** keeps the result available through the Record button during this visit; save it before reloading.
7. Click the header's **Disconnect** before closing, reloading, unplugging, or switching control tabs. Wait for success. If fan zero is not acknowledged, the DAQ stays connected for a retry, the recording is finalized, and an error is shown. Use physical VFD Stop if zero cannot be verified. Recording-finalization failures are reported and can also be retried with Disconnect.

One browser tab owns USB control at a time. A second tab can view its own workspace and saved runs but cannot take over an active control session. After disconnect, another tab can connect. Browser/site USB policies and the operating system's device drivers still apply. A first USB permission grant requires an operator click; the app never bypasses the browser chooser.

The built application caches its UI for offline use after a successful online visit. Updates wait for existing tabs to close; they do not force a reload during a control session. Offline access still requires the same browser profile and previously cached assets.

## Recordings and calibration

### Sting / Force Balance

Open **Sting** to see all four live HX711 bridge inputs, selectable normal/axial force channels, calibrated force histories, tare, N/lbf/kgf display units, and timed recording through the shared Record data button. If no N calibration is active, raw counts remain visible and the page explicitly says calibration is required. Saved calibrations are restored automatically, with an exact local backup; missing curves are never silently replaced. **Use LabVIEW sting curves (Bridges 2/3)** explicitly loads the installation VI's saved mass calibrations converted to N. Check directional wiring and a known load, then tare unloaded. The VI assigns Normal to strain2 and Axial to strain3; its manual reverses them, so the selections remain editable and persistent. Existing custom calibrations are preserved until replacement. See [sting source evidence and operation](docs/STING.md). No firmware or LabVIEW edits are required.

### Wind-speed control and measured mapping

The Home speed control starts in **mph** mode using the physically measured curve bundled with this website. The commissioned running range is **4–70 mph**, with **0 mph for Stop**. The 2 mph tests read zero, so lower running targets are unavailable. **Home Settings → Motor control** switches to percentage backup. Stop the tunnel before switching modes. Both modes are capped at **59% output (1770 mV DAC)**. Editing only changes the draft target; **Apply wind speed** sends the fixed mapped output. Typed values are immediately capped at 70 mph or 59%. **Emergency stop** clears pending changes and requests zero. There is no PID or continuous correction.

In **Home Settings → Advanced settings → Wind-speed calibration**, select the pressure reference (default Pitot `press1`) and a 5-, 8- or 10-second averaging window. Use a 100 or 200 ms acquisition period, valid atmospheric pressure and a fixed Pitot position. The operator authorized a **59%** calibration ceiling, slightly above the expected output for 70 mph.

1. **Start coarse sweep (max 59%)** tests 0, 11.8, 23.6, 35.4, 47.2 and 59% output. Each point holds its output through five seconds of settling and then the averaging window. Six averaged observations produce the initial linear fit, constrained to its measured upper endpoint.
2. After an explicit new coarse calibration, the first **Verify every 2 mph** pass supplies local corrections and fixes the curve. With the commissioned minimum, its targets are 0, 4, 6, …, 70 mph. Small measured reversals are pooled to keep the inverse mapping monotone.
3. Later verification passes measure errors without altering the fixed mapping. The table shows actual averaged speed, supported-range target error, standard deviation and sample count. Recalibrate only after changed hardware/tunnel configuration or consistent measured drift.

At the default eight-second average, a stable coarse pass takes about 80 seconds and a verification pass about eight minutes. Drifting windows repeat up to three times at the same output. A window needs distinct fresh samples across its full duration. Missing pressure, changed calibration/temperature/Pitot position, manual commands, a hidden tab, Stop or Disconnect interrupt the sweep and request zero. A measured speed above 80 mph also stops it. A zero-output mean above 1.5 mph prevents fitting and calls for checking residual airflow/fan-off tare.

The measured default is versioned in [src/config/wind-speed.json](src/config/wind-speed.json) and shipped in the website. It survives reloads, clearing site data and new browser profiles. Ordinary room-temperature changes do not invalidate it. A newer explicit complete local recalibration can override it; partial, stale or corrupt local runs fall back to the published values. Import/export supports backups. Pressure-calibration changes are flagged for compatibility review. No automatic recalibration or routine refitting runs on page load.

The [December 3 physical commissioning record](docs/WIND-SPEED-2026-12-03.md) contains six coarse points and two complete 2 mph passes using real Pitot readings. The second pass confirmed the fixed curve with **0.204 mph RMS error** and **0.646 mph maximum averaged error** over Stop and 4–70 mph. The board acknowledged zero at shutdown; raw capture audits confirm the 59% ceiling. These are observed pass results, not a guarantee against later flow variation.

Runs and calibrations belong to this website's origin, path, and browser profile. They are stored on the operating computer, not uploaded to GitHub. Normal reloads retain committed recordings and calibration. Clearing site data or using another browser/profile changes that local storage; export files to keep or share them.

The timed CSV is a wide table: one row per captured sample, `time_s` measured from recording start, and only the selected sensor columns. Headers identify units, for example `abs_pressure_Pa`, `pitot_pressure_Pa`, `central_ring_speed_mph`, `normal_force_N`, and `array1_Pa`. Atmospheric pressure is converted from the board's kPa to Pa; force uses the same saved calibration, axis mapping and sign as the Sting display. Invalid/missing readings are empty cells, not zero. Review graphs separate atmospheric pressure and different units so their scales stay useful.

**DAQ Settings → Advanced settings → Advanced recording settings** enables optional raw export channels, including Sting bridge counts. These remain unchecked in the review dialog. Recording preferences persist across reloads. Capture follows read-only acquisition notifications independently of the UI refresh timer. The recording rate cannot exceed the current DAQ acquisition rate; the app never silently changes hardware acquisition settings. Delayed browser timers are not backfilled with copies of a later reading; partial/short captures are identified in the review.

The underlying run evidence still uses append-only IndexedDB chunks with atomic progress updates, bounded queues, and visible storage/quota failures. Disconnect waits for accepted records to commit. The previous run-list, point-sampling and CSV download controls are no longer shown in Advanced settings. The current review is retained in memory for this visit; export it before closing/reloading. Saving opens the native filesystem picker and reports success only after the file is finalized.

Use **Calibration → Import calibration JSON** while the DAQ is disconnected to migrate the desktop app's `hardware-calibrations.json`. Its usual Windows location is `%APPDATA%\ens-wind-tunnel\hardware-calibrations.json`. The browser cannot automatically read that directory. Export calibration JSON to back it up or transfer it. Imports are validated before saving; archived LabVIEW force curves are never activated automatically.

Calibration uses `reference = raw × scale + offset` and affects future samples only. Tare requires a fresh valid reading. Bridge inputs are raw counts until calibrated to N; the normal/axial channel assignments remain selectable because the older VI and manual disagree.

## Pitot gradient mapping

**Pitot → Gradient** opens two linked, rotatable 3D surface previews. With the Pitot homed and DAQ acquisition at **10 Hz**, choose **Crude map** (40 mm spacing, 10 × 10 positions, five fresh samples per position) or **Full map** (20 mm spacing, 19 × 19 positions, eight fresh samples per position). Both cover X/Y 0–360 mm in alternating rows. Set the desired airflow before starting; mapping never changes fan output or calibration.

Each move uses the existing end-zone speeds and waits for `M400` and matching `M114` position confirmation before collecting pressure samples. Pressure is averaged at each position; mph is calculated from that mean, the corresponding averaged atmospheric input and the configured room temperature using the existing airspeed calculation. Acquisition alone takes about 50 seconds or 4.8 minutes; motion adds time. Pressure sources, taring, calibration, fan changes and recordings are locked during mapping; existing stop and disconnect commands remain available. Invalid readings, connection loss or a changed measurement context stop the scan rather than fill in missing values. Recovery cannot restart an interrupted map.

**Cancel map**, closing the popup, Escape or clicking its backdrop finishes the current move, clears the partial scan and leaves the Pitot ready without sending an emergency stop. After completion, **Download CSV** saves all averaged pressure and mph points with X/Y coordinates, atmospheric pressure, temperature, sample count and elapsed time. The completed map remains available during this visit; download it before reloading. No firmware, LabVIEW, calibration or motion settings are changed by this feature.

## Hardware behavior retained

- All **37 channels**: four bridges, four thermocouples, atmospheric pressure, four local differential pressures, and 24 backpack pressures. Literal zeros, signed pressures, NaN/Infinity identity, quality, timestamp rollover, and raw serial monitoring are preserved.
- Percentage backup uses **0–59% → 0–1770 mV** before nominal ×3 amplification. MPH mode uses the fixed measured curve. Each live target edit sends a fixed output, with exact board acknowledgment required; unsent edits coalesce and Stop discards them. Only explicitly started test sweeps advance through timed points. Neither mode establishes VFD run-state feedback. The December 3 physical sweep reached 71.730 mph at the 59% ceiling.
- **Stop acquisition does not stop the fan.** **Stop tunnel** requests zero. The software fault block still prevents nonzero commands after a failed output request; reset never restores output. There is no Emergency Stop button in this interface. USB/process/power failure cannot guarantee physical stopping.
- Pitot targets remain **X0–360/Y0–360 mm**, without swapping. X is horizontal and Y vertical. Each connection homes only X then Y. Homing persists across navigation and idle time; `M84 S0` retains holding torque. Moves use 300 mm/min in 5-mm end zones and 4000 mm/min in the interior, awaiting `M400` and matching `M114` per segment. Position is Marlin-reported/open loop. Stop requires a controller power cycle and reconnect/home. No EEPROM or firmware writes are performed.
- Airspeed retains separate Pitot/ring mappings (defaults `press1`/`press2`), manual room temperature, mph/m/s, two-second startup settling and a maximum two-second last-valid atmospheric hold. Differential pressure from −3 through zero Pa is clamped only for derived speed; lower, invalid or stale pressure suppresses it. Raw graphs and recordings are unchanged.
- UI snapshots publish at 10 Hz with bounded histories; recording receives every sample independently of the display. Source changes/reconnect clear display histories, and nonzero fan output is never restored.

The supplied SensorBoard source selects ASCII in `Defines.h`; the physical board and this app use its **binary** output branch. Do not reflash it for this port. Replies are a bank byte, little-endian float32 values, and a little-endian uint32 microsecond timestamp. Banks 02/03/04/05/06 have 4/4/1/4/24 values. D0/E0/E1-delimited diagnostics remain visible.

Host arguments are big-endian: acquisition starts with `01 00 01 86 A0`, stops with `00`, and DAC zero is `21 00 00`. Commands remain spaced by at least 250 ms because the firmware consumes pending bytes together. The wire protocol has no checksum; the app retains original evidence rather than claiming guaranteed resynchronization.

## Develop and verify

Use Node.js 24 and pnpm 11.25.0:

```powershell
pnpm install --frozen-lockfile
pnpm dev
```

Open the printed URL under `/wind-tunnel/`. Development tools are needed only on a build/development computer.

| Command         | Purpose                                                         |
| --------------- | --------------------------------------------------------------- |
| `pnpm check`    | TypeScript, offline regressions, formatting                     |
| `pnpm build`    | Static production build plus offline asset cache in `dist/`     |
| `pnpm start`    | Preview the built site at localhost:4173/wind-tunnel/           |
| `pnpm test:e2e` | Browser workflows with injected native USB/file-picker fixtures |
| `pnpm format`   | Format application code, tests, configuration and README        |

Install Playwright's Chromium once for browser tests:

```powershell
pnpm exec playwright install chromium
pnpm build
pnpm test:e2e
```

To test an already-installed Edge browser on Windows:

```powershell
$env:WT_BROWSER_CHANNEL = 'msedge'
pnpm test:e2e
```

Tests inject native-API fixtures before the page starts. They use original captured board bytes through the production decoder, services, browser storage and UI, and never open physical hardware. No fixture/replay/simulation switch is included in the production build. Node filesystem adapters live only under `tests/support` for comparison with the desktop recording behavior.

`src/browser/runtime.ts` supplies the typed browser API and exclusive-tab ownership. `src/main/` retains the portable control state machines; its Electron entry was removed. `src/infrastructure/` implements Web Serial, persistent recording, settings and byte utilities. `src/domain` and `src/shared` retain protocol, calculation, validation and channel contracts. `src/renderer` retains the React interface.

## GitHub Pages

The repository workflow [pages.yml](.github/workflows/pages.yml) validates, builds and tests pushes to `main`, then publishes **only `dist/`** to GitHub Pages. Pull requests run the same validation without publishing. `electron-app` does not deploy this website.

In the GitHub repository, set **Settings → Pages → Build and deployment → Source → GitHub Actions**. Push the browser changes to `main`, then check the workflow's deployment result. The expected project address is [calebellishutchings.github.io/wind-tunnel/](https://calebellishutchings.github.io/wind-tunnel/); that address is live only after a successful deployment. Adding the workflow locally does not publish it.

The Vite base defaults to `/wind-tunnel/`. For a different repository path, set `WT_BASE_PATH` during build and update the test base URL accordingly. GitHub Pages serves static files; USB access, computation and storage execute in the visitor's browser. Captures, original firmware, tests and local recordings are excluded from the deployment artifact.

The [interface reference map](docs/INTERFACE.md) describes the new console layout, popup settings and connection behavior. The new interface does not modify firmware or LabVIEW files.
