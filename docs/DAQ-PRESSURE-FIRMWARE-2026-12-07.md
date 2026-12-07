# ENS DAQ Rev. 2 pressure firmware

**Bench-validated on December 7, 2026** for the ENS RP2350B Rev. 2 main board and its three eight-channel pressure backpacks.

[Download the firmware UF2](https://calebellishutchings.github.io/wind-tunnel/firmware/ens-daq-rev2-pressure-fixes-2026-12-07.uf2)

- SHA-256 `e5f4bc7f9c8e212c817efab970de551bb1764381b3fc24c997448e7e538a2bf5`
- Built with Arduino-Pico 5.4.4 for the generic RP2350B Arm target, Pico SDK USB stack, and the original 2 MiB application flash layout.
- The DAQ keeps the website's existing USB identity and five-bank binary protocol. The website requires no configuration change for this firmware.

## What changed

### Backpack differential pressure

The SN74HCS595 shift and latch clocks are wired together, so each pulse exposes the previous shift-register state at the chip-select pins. The former sequence moved the active-low bit through several sensor outputs for each individual read. Exact-zero dropouts occurred across channels 2–8 in every group. The first channel in each group, channels 1, 9 and 17, stayed clean.

The new sequence sends one low bit per group. It advances the bit one position at a time and reads the selected sensor before advancing. A final pulse deselects channel 8. The sequence keeps channel order, the 100 kHz pressure SPI clock and the 200 µs waits around the HV120 transfers.

### Absolute pressure

The KP467 14-bit response places diagnosis in bit 15, pressure in bits 14–1 and odd parity in bit 0. The previous diagnosis check read bit 1, which is also the lowest pressure-data bit, so it discarded every odd pressure code as NaN. The driver now checks bit 15 and retains odd-parity validation and the existing conversion to kPa. [Infineon KP467 data sheet, Figure 14 and Table 30](https://www.infineon.com/assets/row/public/documents/30/49/infineon-kp467-datasheet-en.pdf#page=28)

## Verification on the DAQ

| Measurement                  | Before the corresponding fix | With the combined build |
| ---------------------------- | ---------------------------: | ----------------------: |
| Backpack exact-zero dropouts |        256 / 11,568 readings | **0 / 12,000 readings** |
| Absolute pressure NaNs       |           406 / 750 readings |    **0 / 500 readings** |

The combined build returned all 500 requested scans from each of the five binary banks and stopped on its own. All 24 backpack channels returned varying, finite values. The absolute-pressure readings ranged from 97.975 to 98.108 kPa, with a median of 98.042 kPa. The driver accepted 257 odd pressure codes. The bench test verified sample continuity. A comparison with a local station-pressure barometer is still needed to verify absolute accuracy.

The public build uses a generic path in a compiler diagnostic string. Its UF2 was checked byte for byte against the bench-tested build outside that diagnostic path.

## Updating and rollback

This is DAQ firmware for the ENS RP2350B Rev. 2 board. Before updating, stop the tunnel, disconnect the browser's DAQ connection and save the board's current flash image locally. The tested board entered BOOTSEL over USB and returned to its serial port after the write verified. The lab retains the verified original full-flash backup and the intermediate backpack-only UF2 for rollback.
