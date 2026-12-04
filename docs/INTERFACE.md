# Interface reference map

The three supplied references show connected/stopped, connected/running and disconnected Home states. Follow their horizontal top navigation (confirmed by the operator).

## Shared shell

- Rounded application frame; charcoal (#30363f) header, white eight-blade turbine emblem and Wind Tunnel title.
- Upper-right DAQ group: red disconnect icon when connected; green reconnect icon when disconnected; gear opens DAQ Settings.
- Five equal gray tabs: Home, Pitot, Sting, Pressure Graphs, Pressure Array. Active tab has pale background, blue text and blue bottom border.
- Gray workspace, thin cool-gray borders, 7px panel corners, Segoe UI typography, green ring trace and blue Pitot trace.
- Settings use modal dialogs with an X, backdrop dismissal, Escape and focus restoration. DAQ contains connection, acquisition, raw monitor and advanced baud/port setup. Each tab has its own settings, calibration and recording access; no original capability is removed.
- Warnings appear as bottom-center rectangles, fade/slide down, and are retained in diagnostics. Different connection failure causes have different recovery text.

## Home geometry and states

- At roughly 1050×1040: 102px header, 72px tab strip, 16px content inset/gap, approximately 250px controls column and flexible chart column.
- Controls: gray title band, target numeric input with inline unit, pill slider, endpoint labels, green Start/red Stop, gear below, motor status anchored at bottom.
- Starting explicitly enables output; slider/input edits while stopped are previews. While enabled, changes send the latest target, one acknowledgment at a time. Stop cancels unsent updates and requests zero. No PID. Preserve the commissioned curve and 59% ceiling.
- Chart: title band with 30s/1m/5m segmented selection, two live values, large gridded graph with time labels and unit, footer with actual requested sample rate and Record data.
- Disconnected: unavailable values are dashes, empty chart says DAQ disconnected, Start/record disabled, reconnect remains green/clickable.
- Home settings: sliding mph/percentage switch, speed units, pressure sources, temperature/acquisition, wind-curve maintenance, calibration and recording files. Pitot movement is only on Pitot.

## Compatibility and verification

Automatic connection uses exactly one previously authorized 2E8A:F00F DAQ, never an arbitrary serial device. No prompt is opened on load. A first-time user grants permission through the reconnect button; multiple boards require advanced selection. Reconnect verifies zero and never resumes previous motor output. Browser permission prompts cannot be bypassed.

Preserve raw data, calibration versions, force axis selection/tare/sampling, all pressure plots and 24-tap array, Pitot limits/homing, emergency command block, recording/export/finalization and multi-tab USB ownership. Verify the three Home states against the references using an isolated fixture browser, without operating physical hardware.
