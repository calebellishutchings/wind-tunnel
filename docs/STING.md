# Sting force display

The Sting / Force Balance view follows the installed `redesignedWindTunnelLab_ENS.vi` and its Wind Tunnel Lab LabVIEW VI User Manual, sections describing Force Balance and Strain Calibration: normal and axial readouts, tare, graphs and CSV recordings. All four bridge inputs remain visible, including their raw counts and quality. The shared Record data button captures a timed recording, with the Sting tab selecting calibrated forces and wind speeds for CSV export by default.

The supplied `StrainSensor.cpp` returns HX711 raw counts; `BoardCore.cpp` calls its raw measurement path for bank 02. No firmware force conversion is available. The web decoder already receives all four floats and their timestamp. No firmware, LabVIEW, DAC output, motion command or device-tare command was added for this feature. The sting's manually adjusted height is not measured by the protocol.

The VI's return-unbundle wiring identifies strain2 as Normal and strain3 as Axial. The operator manual reverses those names. Defaults follow the VI; selectable axes persist in the browser and require a known directional load to establish the actual installation. Counts must not be labeled strain or Newtons without a calibration.

The explicit **Use LabVIEW sting curves** button applies the saved installation-VI fits to Bridges 2 and 3. Source: `Documentation/Software Rewrite Reference/labview_saved_constants.json`, VI SHA-256 `32bd0763e8e5171e15dcfd27ea67a6546df7ab17528998cafd0d33076e2b22e0`:

| Channel | Saved raw intercept | Saved raw / kg slope |
| ------- | ------------------: | -------------------: |
| strain2 | -412697.89567430026 |   253617.55725190838 |
| strain3 |   284822.3364131303 |    91540.49568411769 |

The installation parser computes `force_N = (raw - intercept) / slope * 9.81`, so the preset uses the inverse raw-per-kg fit, not a second regression with exchanged axes. Applying is explicit: these archived coefficients do not certify today's wiring, HX711 gain, zero or known-load response. Existing custom calibrations are preserved until replacement. The Aerolab PGB-19-40 report describes a three-component balance and mV-based calibration; its matrix cannot be applied directly to HX711 counts, and no unsupported moment/lift/drag or position values are invented.

Tare is a host offset change for future calibrated samples and is recorded with a new calibration version. Original counts remain unchanged. Force history retains the value calculated at acquisition time and breaks the line on calibration changes. Stale, missing and invalid readings suppress force readouts and sampling. N, lbf and kgf are display units; the shared timed recording exports canonical N with the same axis orientation as the live indicators. The review dialog offers raw bridge counts only when enabled under DAQ Settings → Advanced settings → Advanced recording settings, and leaves them unchecked by default. Atmospheric pressure and time from recording start are always included. The former point-sampling table and its separate CSV button have been removed.

The force graph and its normal/axial live readouts share the left card, with tare controls beside the readings. The right card always shows central_ring and Pitot wind speed in mph using the same sources and calculations as Home, with a fixed 20-second history matching the force graph. Normal force is yellow/gold and axial force is red; central_ring stays green and Pitot blue. Both graph headers and readout bands have matching heights without white spacer strips. Raw bridge counts and history, channel selection and overlay/separate raw layouts are confined to Sting Settings → Advanced settings. Timed recording and the CSV review/save dialog are accessible through the page’s Record data button. There is no option to put raw bridge history on the main page. The two main graph cards fill the viewport at equal widths on desktop.

The sting view does not operate any actuator or open a second DAQ connection. Live movement or force calibration with physical weights has not been performed for this UI update; validation uses the saved board capture and native browser fixtures.
