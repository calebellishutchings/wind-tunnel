# Wind tunnel static-pressure comparison

Measure how much of the ring–Pitot pressure gap comes from the difference in static pressure between the wall ring near the test-section entrance and the Pitot roughly four feet downstream. Use an unused channel from the 24-channel backpack array.

## Hose connections

| Reading | High port | Low port | Signed differential |
| --- | --- | --- | --- |
| Main-board wall ring (app default `press2`) | Room air inside the vented DAQ box | Shared wall-ring manifold | Room minus wall-ring static |
| Main-board Pitot (app default `press1`) | Pitot tip facing upstream | Pitot side-hole static line | Pitot total minus Pitot static |
| Spare backpack channel | Tee from the Pitot side-hole static line | Existing shared wall-ring manifold | Pitot static minus wall-ring static |

~~~text
Pitot side-hole static line ──┬── main-board Pitot LOW
                              └── spare backpack HIGH

Wall-ring manifold ──────────┬── main-board wall-ring LOW
                              └── all 24 backpack LOW ports
~~~

With the fan stopped, pick an unused backpack channel, record its number, and connect the tee to its high port. Leave the existing Pitot static hose connected through the tee. Keep the forward-facing tip line on the main-board Pitot high port and the ring sensor's high port open to room air. Check the tee and fittings for leaks or kinks before running.

## Collect the readings

1. Start with an empty test section and the Pitot aligned with the flow at a fixed position near the centerline. Record the traverse coordinates or the physical location.
2. With the fan stopped and air settled, verify the channel labels and tare the three channels. Record any residual fan-off baseline. Use signed differential pressure in **Pa** from the pressure channels.
3. Hold a low, medium, and upper operating point in turn. Let the pressures settle and average the three channels over the same steady interval at each point. Keep the probe fixed and record the fan setting with each row. A repeated middle point and a final fan-off reading help reveal drift or poor repeatability.
4. Restore the spare channel's original tubing with the fan stopped.

| Fan setting | Ring, Pa | Pitot, Pa | Spare, Pa | Ring − Pitot, Pa | Ring − Pitot − spare, Pa |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fan off | | | | | |
| Low | | | | | |
| Medium | | | | | |
| Upper | | | | | |
| Medium repeat | | | | | |
| Fan off | | | | | |

## Read the result

**Ring − Pitot = (room pressure − Pitot total pressure) + (Pitot static − wall-ring static).**

- **Ring − Pitot** is the pressure gap you started with.
- **Spare** isolates the static-pressure difference between the two sampling locations. A positive value means static pressure at the Pitot side holes is higher than at the ring. A negative value means it is lower.
- **Ring − Pitot − spare** estimates room pressure minus Pitot total pressure. Use the signs as recorded. If the results repeat and the probe and tubing check out, a positive residual is consistent with inlet and flow-conditioning losses in a draw-through tunnel.

For example, if the ring reads **260 Pa**, the Pitot reads **180 Pa**, and the spare reads **+70 Pa**, the spare explains **70 Pa of the 80 Pa gap**. The residual is **+10 Pa**. If the spare reads close to zero, focus on the room-to-Pitot total-pressure term and check the Pitot orientation and tubing before attributing the full gap to tunnel losses.

The Pitot is the reference for **local speed at its probe position**. The wall ring can serve as a speed reference after calibration against the Pitot over a range of steady fan settings. A traverse maps speed across the section at the Pitot station. If the UNI-T UT363BT is available, use it as a separate local check at the same position and below its 30 m/s (about 67 mph) range limit. At 40 mph its stated accuracy is about ±3 mph. [UNI-T specifications](https://meters.uni-trend.com/product/ut363-ut363bt/)

See the [tunnel photos and board notes](README.md) for the ring location and Rev. 2 hardware.
