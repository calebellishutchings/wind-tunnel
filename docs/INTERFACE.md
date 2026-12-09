# Interface reference map

The three supplied references show connected/stopped, connected/running and disconnected Home states. Follow their horizontal top navigation (confirmed by the operator).

## Shared shell

- Full-window layout flush with all viewport edges; charcoal (#30363f) header, turbine geometry traced from the supplied reference and Wind Tunnel title. No outer card or version footer. The Home controls include the requested zero-output Emergency stop button.
- Upper-right DAQ group: red disconnect icon when connected; green reconnect icon when disconnected; gear opens DAQ Settings.
- Five equal gray tabs: Home, Pitot, Sting, Pressure Graphs, Pressure Array. Active tab has pale background, blue text and blue bottom border.
- Gray workspace, thin cool-gray borders, 7px panel corners, Segoe UI typography, green ring trace and blue Pitot trace.
- Settings use compact white dialogs with grey headers, aligned control rows, section dividers and a fixed footer. Done, X, backdrop dismissal and Escape restore focus. Advanced settings opens the full connection, calibration, recording and diagnostic tools; Back to settings returns to the simple view. Display controls apply immediately, while device and calibration operations retain explicit action buttons. Menus contain no graph previews: the Sting raw-history switch shows its graph beside the force graph; pressure graph switches show or hide the corresponding on-page cards; DAQ’s sensor display button opens a dedicated raw sensor viewer with channel selection in its own settings.
- Warnings appear as bottom-center rectangles, fade/slide down, and are retained in diagnostics. Different connection failure causes have different recovery text.

## Home geometry and states

- Use compact desktop sizing: 64px header, 48px tabs, 12px workspace inset/gap, 220px control column and flexible chart. Flex/grid min-height zero keeps desktop Home inside the viewport at browser zoom as well as standard sizes. Only non-Home views and popup content scroll, using themed slim scrollbars.
- Controls: gray title band, target numeric input with inline unit, pill slider, endpoint labels, green Apply wind speed button when a valid edited target differs from the last applied target (otherwise gray), motor status and a full-width bordered settings button anchored at the bottom. Emergency stop sits directly below Apply in the same input section, at 63px tall (1.5× the 42px Apply button), red while output is nonzero or applying and gray at zero. The recording icon has an outer ring and a filled inner red circle.
- Slider and numeric edits are always drafts. Apply wind speed sends one explicit target and waits for acknowledgment. The numeric field immediately clamps to 70 mph (59% in backup mode). Emergency stop cancels pending targets, clears the draft and requests zero, including during an in-flight apply; there is no Start tunnel mode. No PID. Preserve the commissioned curve and 59% ceiling.
- Chart: title band with 30s/1m/5m segmented selection, two live values, large gridded graph with time labels and unit sized by ResizeObserver in CSS pixels (equal horizontal/vertical scale, no stretched SVG text), footer with actual requested sample rate and Record data.
- Disconnected: unavailable values are dashes, empty chart says DAQ disconnected, Apply/stop/record disabled, reconnect remains green/clickable.
- Home settings: sliding mph/percentage switch, speed units, pressure sources, temperature/acquisition, wind-curve maintenance, calibration and recording files. Pitot movement is only on Pitot.

## Compatibility and verification

Automatic connection uses exactly one previously authorized 2E8A:F00F DAQ, never an arbitrary serial device. No prompt is opened on load. A first-time user grants permission only in DAQ Settings → Advanced; the reconnect button always refreshes authorized-device metadata and never opens the chooser; multiple boards require advanced selection. Reconnect verifies zero and never resumes previous motor output. Browser permission prompts cannot be bypassed.

Preserve raw data, calibration versions, force axis selection/tare/sampling, all pressure plots and 24-tap array, Pitot limits/homing, software fault command block, recording/export/finalization and multi-tab USB ownership. Verify the three Home states against the references using an isolated fixture browser, without operating physical hardware.

The anemometer has no separate tab. Home Settings → Advanced settings → Calibration contains its listener controls, CSV download and optional graph switch. The switch is off for a fresh browser profile; choosing a visibility state saves it locally, while connecting remains an explicit action. The enabled Home readout is centered and purple; its third trace shares the Home units and time window. Neither visibility nor listener connection changes fan output, DAQ calibration or recording contents.
