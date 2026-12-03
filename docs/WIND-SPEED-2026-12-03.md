# Pitot wind-speed commissioning — December 3, 2026

The physical RP2350 DAQ (USB 2E8A:F00F, COM10, 115200 8N1) supplied the measurements below. The source was Pitot differential pressure `press1`, the existing Bernoulli estimator, measured atmospheric pressure with its bounded two-second hold, and manually specified room temperature of 22 °C. No sensor calibration, DAQ firmware, Pitot motion or EEPROM was changed. The traverse USB controller was not opened.

The six-point coarse sweep was followed by an initial 0–70 mph pass every 2 mph, then a second full pass checking the locally corrected curve. Each accepted point averaged eight seconds of distinct fresh samples after at least five seconds of settling. Unstable windows repeated at the same output. There was no PID controller.

## Coarse measurements

| Fan output (%) | Mean Pitot speed (mph) | Standard deviation (mph) | Samples |
| -------------: | ---------------------: | -----------------------: | ------: |
|            0.0 |                  0.000 |                    0.000 |      67 |
|           11.8 |                 10.976 |                    0.135 |      66 |
|           23.6 |                 28.118 |                    0.144 |      67 |
|           35.4 |                 42.724 |                    0.171 |      68 |
|           47.2 |                 57.365 |                    0.384 |      67 |
|           59.0 |                 71.730 |                    0.497 |      67 |

The ceiling of 59% reached 71.730 mph, covering the requested 70 mph maximum. The initial line was `mph = 1.240190 × percent − 1.441064`; the commissioned map retains the measured local bends instead of requiring that line to hold everywhere.

## Independent confirmation of the fixed curve

For Stop and supported running targets **4–70 mph**, the second pass had maximum absolute averaged error **0.646 mph** and RMS error **0.204 mph**. These are measurements from this pass, not a guarantee against subsequent flow variation.

**2 mph was not achieved:** both attempts read zero, including the corrected request at 5.267% output. The published running range is therefore 4–70 mph, with 0 mph reserved for Stop. Requests between 0 and 4 mph are unavailable; no successful 2 mph result is inferred from interpolation. The operator identified low-speed friction as a likely explanation; the observations alone do not isolate the motor, drive or sensor contribution.

| Target mph | Applied output % | Mean mph |   Error mph | SD mph | Samples |
| ---------: | ---------------: | -------: | ----------: | -----: | ------: |
|          0 |            0.000 |    0.000 |      +0.000 |  0.000 |      67 |
|          2 |            5.267 |    0.000 | Unavailable |  0.000 |      67 |
|          4 |            6.200 |    4.155 |      +0.155 |  0.082 |      68 |
|          6 |            7.500 |    5.946 |      -0.054 |  0.059 |      68 |
|          8 |            9.033 |    7.911 |      -0.089 |  0.086 |      67 |
|         10 |           10.667 |    9.846 |      -0.154 |  0.122 |      67 |
|         12 |           12.500 |   12.187 |      +0.187 |  0.121 |      67 |
|         14 |           13.667 |   13.869 |      -0.131 |  0.085 |      67 |
|         16 |           14.933 |   15.853 |      -0.147 |  0.141 |      66 |
|         18 |           16.233 |   17.922 |      -0.078 |  0.296 |      68 |
|         20 |           17.567 |   19.885 |      -0.115 |  0.131 |      67 |
|         22 |           19.000 |   21.956 |      -0.044 |  0.149 |      67 |
|         24 |           20.433 |   23.756 |      -0.244 |  0.157 |      67 |
|         26 |           21.933 |   25.763 |      -0.237 |  0.119 |      67 |
|         28 |           23.500 |   27.825 |      -0.175 |  0.139 |      67 |
|         30 |           25.033 |   29.964 |      -0.036 |  0.153 |      67 |
|         32 |           26.867 |   32.076 |      +0.076 |  0.113 |      67 |
|         34 |           28.633 |   34.115 |      +0.115 |  0.132 |      67 |
|         36 |           30.133 |   35.945 |      -0.055 |  0.143 |      67 |
|         38 |           31.800 |   38.233 |      +0.233 |  0.188 |      67 |
|         40 |           33.267 |   39.634 |      -0.366 |  0.160 |      67 |
|         42 |           34.900 |   41.710 |      -0.290 |  0.213 |      67 |
|         44 |           36.633 |   43.906 |      -0.094 |  0.162 |      68 |
|         46 |           38.200 |   45.815 |      -0.185 |  0.305 |      67 |
|         48 |           39.700 |   47.768 |      -0.232 |  0.192 |      67 |
|         50 |           41.333 |   49.856 |      -0.144 |  0.161 |      67 |
|         52 |           42.900 |   51.821 |      -0.179 |  0.287 |      67 |
|         54 |           44.767 |   54.142 |      +0.142 |  0.201 |      68 |
|         56 |           46.133 |   55.717 |      -0.283 |  0.225 |      67 |
|         58 |           47.833 |   57.981 |      -0.019 |  0.258 |      67 |
|         60 |           49.467 |   59.997 |      -0.003 |  0.277 |      68 |
|         62 |           51.067 |   61.780 |      -0.220 |  0.328 |      67 |
|         64 |           52.900 |   63.713 |      -0.287 |  0.290 |      67 |
|         66 |           54.633 |   65.902 |      -0.098 |  0.342 |      67 |
|         68 |           56.267 |   67.787 |      -0.213 |  0.327 |      68 |
|         70 |           57.667 |   69.354 |      -0.646 |  0.304 |      67 |

## Published values and persistence

The complete averaged observations and fixed fitted knots are versioned in [the website calibration](../src/config/wind-speed.json). `fitPass: 0` deliberately freezes the first corrected curve that the second pass independently checked. Confirmation measurements remain available as evidence and do not silently refit the curve. Both mph and percentage commands are capped at 59%.

The website bundles these values, so normal reloads, cleared browser storage, new browser profiles and offline use after caching retain the same mapping. Ordinary changes to the room-temperature input do not erase or alter it. A newer explicit complete recalibration may override it locally; a partial, stale or corrupt local run falls back to the published curve. Verification alone leaves the fitted values unchanged. Recalibration is an explicit response to changed hardware/tunnel configuration or consistent measured drift.

## Capture audit and shutdown

Full raw RX/TX and channel logs remain locally under `.analysis/commissioning/`. Only the averaged commissioning profile is bundled/published. Independent scans of both raw logs confirm the DAC ceiling and final shutdown sequence:

| Capture folder             | Channel samples | Highest DAC mV | Last DAC acknowledgment  | Last command            |
| -------------------------- | --------------: | -------------: | ------------------------ | ----------------------- |
| `2026-12-03T20-19-24.320Z` |         175,171 |           1770 | `DAC output set to 0 mV` | `00` (acquisition stop) |
| `2026-12-03T20-34-22.083Z` |         146,829 |           1730 | `DAC output set to 0 mV` | `00` (acquisition stop) |

Raw log SHA-256 values:

- `2026-12-03T20-19-24.320Z/hardware.jsonl`: `e05288e4b1230caef837eb226fffa322803d2c703c287101576fc45c329d19c0` (49,870,534 bytes).
- `2026-12-03T20-34-22.083Z/hardware.jsonl`: `77d9af18b3eb06e077b7602630de9d7361619b22ffab99076d30c30784f846b8` (41,772,395 bytes).

The service then closed the serial port and finalized recording. A DAC acknowledgment establishes accepted zero reference, not independent motor-speed feedback.
