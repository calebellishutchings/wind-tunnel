# Sting force display

The Sting / Force Balance view follows the installed `redesignedWindTunnelLab_ENS.vi` and its Wind Tunnel Lab LabVIEW VI User Manual, sections describing Force Balance and Strain Calibration: normal and axial readouts, tare, graphs, point samples and CSV. All four bridge inputs remain visible, including their raw counts and quality. Continuous Record session remains independent of this view.

The supplied `StrainSensor.cpp` returns HX711 raw counts; `BoardCore.cpp` calls its raw measurement path for bank 02. No firmware force conversion is available. The web decoder already receives all four floats and their timestamp. No firmware, LabVIEW, DAC output, motion command or device-tare command was added for this feature. The sting's manually adjusted height is not measured by the protocol.

The VI's return-unbundle wiring identifies strain2 as Normal and strain3 as Axial. The operator manual reverses those names. Defaults follow the VI; selectable axes persist in the browser and require a known directional load to establish the actual installation. Counts must not be labeled strain or Newtons without a calibration.

The explicit **Use LabVIEW sting curves** button applies the saved installation-VI fits to Bridges 2 and 3. Source: `Documentation/Software Rewrite Reference/labview_saved_constants.json`, VI SHA-256 `32bd0763e8e5171e15dcfd27ea67a6546df7ab17528998cafd0d33076e2b22e0`:

| Channel | Saved raw intercept | Saved raw / kg slope |
| ------- | ------------------: | -------------------: |
| strain2 | -412697.89567430026 |   253617.55725190838 |
| strain3 |   284822.3364131303 |    91540.49568411769 |

The installation parser computes `force_N = (raw - intercept) / slope * 9.81`, so the preset uses the inverse raw-per-kg fit, not a second regression with exchanged axes. Applying is explicit: these archived coefficients do not certify today's wiring, HX711 gain, zero or known-load response. Existing custom calibrations are preserved until replacement. The Aerolab PGB-19-40 report describes a three-component balance and mV-based calibration; its matrix cannot be applied directly to HX711 counts, and no unsupported moment/lift/drag or position values are invented.

Tare is a host offset change for future calibrated samples and is recorded with a new calibration version. Original counts remain unchanged. Force history retains the value calculated at acquisition time and breaks the line on calibration changes. Stale, missing and invalid readings suppress force readouts and sampling. N, lbf and kgf are display units; exported samples always identify canonical N, both raw readings, source channel IDs, time and calibration versions. The bounded 1000-row point table survives navigation during the visit; use CSV or continuous session recording to retain it after closing/reloading.

The force graph and its normal/axial live readouts share one card, with tare controls beside the readings. Sampled data, CSV export, all four bridge diagnostics and the default raw-history graph are in Sting Settings. General → Advanced settings → Show raw sting bridge history on page moves the raw-history card beside the force card at equal widths on desktop; this display preference persists across reloads. Raw channel selection and overlay/separate graph layouts remain available in Advanced settings. Both graph cards use the same responsive plotting style as the pressure views, and the main Sting page fills the viewport.

The sting view does not operate any actuator or open a second DAQ connection. Live movement or force calibration with physical weights has not been performed for this UI update; validation uses the saved board capture and native browser fixtures.
