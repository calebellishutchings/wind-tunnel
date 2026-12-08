# ENS wind tunnel hardware reference

These photos show the ENS 143 wind tunnel. They provide historical context for tracing the pressure tubing on the current installation.

See the [static-pressure comparison procedure](static-pressure-comparison.md) for the spare-backpack-channel test.

## Tunnel and wall-ring location

![Overview of the ENS wind tunnel and its clear test section](ens-wind-tunnel-overview.png)

![Annotated photo identifying the static ring at the left edge of the clear test section](ens-static-ring-location.png)

The annotation locates the wall static ring near the left edge of the clear test section, at the junction with the blue tunnel body. The Pitot traverse is mounted above the test section. The photos do not resolve the two Pitot pressure lines, the sensor ports, or the location of the room-air reference.

## Spring 2026 DAQ design

The [Spring 2026 Wind Tunnel Team design report](spring-2026-design-report.pdf) documents the Rev. 2 design for both the ENS and AEL tunnels. Table 1 lists four HV120 differential sensors on the main board. Figure 3 shows their board positions as Press 1 through Press 4, and Figure 4 shows the populated board rendering. Table 2 lists eight HV120s per backpack. The main-board bill of materials lists a separate KP467XTMA1 absolute pressure sensor.

The app defaults to Pitot on `press1` and wall ring on `press2`. Confirm the installed part markings, tubing and pressure polarity at the ENS board. See the [hardware commissioning notes](../HARDWARE-COMMISSIONING.md) and the [Superior Sensor Technology datasheet](https://superiorsensors.com/wp-content/uploads/DS-0001H.HV-Series.pdf).

[Ring-Pitot correction report (PDF)](ens-ring-pitot-correction-report.pdf) summarizes the 20% hose-swap results, three steady pressure pairs, and the proposed validation procedure.
