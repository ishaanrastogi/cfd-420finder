# 3 · Communication architecture

```
┌──────────────────────── Chrome / Edge (desktop) ─────────────────────────┐
│  CFD-420Finder web app (static files, GitHub Pages, HTTPS)               │
│                                                                          │
│  UI views ── app.js (orchestrator: auto-detect, polling, reconnect)      │
│     │                                                                    │
│  analysis/   health.js · live-rules.js · rollback.js                     │
│  obd/        obd.js (modes 01/02/03/07/09/0A/22) · pids.js · dtc.js ·    │
│              dtc-db.js · readiness.js                                    │
│  protocol/   link.js (line protocol, queue, timeouts) · isotp.js ·       │
│              safety.js (read-only firewall #1)                           │
│  transport/  webserial.js (navigator.serial, the only transport)         │
│  data/       store.js (localStorage + IndexedDB logs)                    │
└────────────────────────────┬─────────────────────────────────────────────┘
                             │ USB CDC serial, 115200 8N1, text lines
┌────────────────────────────┴─────────────────────────────────────────────┐
│  Arduino firmware (CFD420Finder.ino → host.cpp)                          │
│   host line parser → safety.h (read-only firewall #2) → backend          │
│   backend_elm.cpp  (STN1110/STN2120/ELM327 over UART)  ← Build A         │
│   backend_can.cpp  (MCP2515 over SPI, ISO-TP flow ctrl) ← Build B        │
└────────────────────────────┬─────────────────────────────────────────────┘
                             │ CAN / K-line / J1850 via OBD-II pins
                        Vehicle ECUs (engine, transmission, …)
```

**Design principle:** the firmware is a *thin, safe gateway* that moves raw
frames. All decoding, interpretation and UI live in the web app, where they
are easy to update (push to GitHub = new version) and to unit-test (the same
modules run in Node for `tests/run-tests.mjs`).

## 3.1 Why Web Serial

* Native in Chrome/Edge 89+ on Windows, macOS, Linux and ChromeOS. No driver,
  extension or native helper app (CH340 clones may need the WCH driver on
  older Windows).
* Requires a secure context (HTTPS or `localhost`), which GitHub Pages provides.
* The user grants a port once; afterwards `navigator.serial.getPorts()` lets
  the app **re-open the adapter automatically** on page load and on the USB
  `connect` event.

## 3.2 USB line protocol (version 1)

ASCII lines terminated by `\n` (CR ignored). Hex is upper-case.

### Host → adapter
| Command | Meaning | Reply |
|---|---|---|
| `HELLO` | Identify | `HELLO CFD420 <fw> <backend> <protoVersion>` |
| `INIT` | Detect and open the vehicle link | `LINK UP <family> <protocol>` or `LINK DOWN <reason>` |
| `CLOSE` | Passively drop the vehicle link | `LINK DOWN closed` |
| `Q <seq> <hex> [tx[:rx]]` | One read-only request, optional physical CAN address | `F…` lines then `D`, or `E` |
| `VBAT` | Battery voltage | `V <millivolts>` or `V NA` |
| `PING` | Liveness | `PONG <uptime-ms>` |
| `ECHO <text>` | Link test: data integrity | the same line back |
| `BURST <n>` | Link test: throughput, 1–2000 lines | `B <i> <crc8> <32 hex>` × n, then `BURST_END <n> <ms>`. Byte k of line i = (i·31 + k·7) & 0xFF; CRC-8 poly 0x07 over the 16 bytes |
| `STATS` | Link test: receive counters | `STATS rx_lines=… rx_bytes=… overflows=… bad=… uptime_ms=… link=up/down` |
| `DIAG` | Adapter hardware self-test (never addresses an ECU) | `DIAG <item> OK <detail>` or `DIAG <item> FAIL <detail>` lines, then `DIAG END` |

`firmware/SerialLinkTest` implements the same protocol with backend
`LINKTEST` and no vehicle path at all (`INIT` → `LINK DOWN …`, `Q` → `E <seq> NOLINK`),
so the computer ↔ Arduino link can be verified on its own (see
[06-flashing-and-testing.md](06-flashing-and-testing.md)).

### Adapter → host
| Line | Meaning |
|---|---|
| `READY CFD420 <fw> <backend>` | Sent after reset (Arduinos reset when the port opens) |
| `F <seq> <header> <data>` | One raw frame. CAN: header = 3 or 8 hex digits, data = 8 bytes *including* the ISO-TP PCI byte. Legacy: header = 3 bytes (priority/format, target, source), data without checksum |
| `D <seq> <frames>` | Request complete |
| `E <seq> <code>` | `NODATA` · `TIMEOUT` · `NOLINK` · `LINKLOST` · `BADREQ` · `BLOCKED_SERVICE` · `BLOCKED_LENGTH` · `UNSUPPORTED_TARGET` · `OVERFLOW` · `STOPPED` |
| `I <text>` | Informational log (e.g. `vehicle_not_responding_check_ignition`) |

`family` is `CAN11`, `CAN29` or `LEGACY`; it tells the app how to reassemble frames.

### Example: VIN on a CAN car
```
→ Q 17 0902
← F 17 7E8 1014490201574457
← F 17 7E8 2130313233343536
← F 17 7E8 2237383930313233
← D 17 3
```
`isotp.js` joins the first frame and two consecutive frames into
`49 02 01 'W' 'D' 'W' …` and `obd.js` extracts the 17-character VIN.

## 3.3 Connection life-cycle (auto-detect and graceful recovery)

```
 no adapter ──(USB plug / granted port / user click)──► adapter: HELLO (5 tries, waits for reset)
     ▲                                                     │
     │ unplug / port error                                 ▼
     └──────────── teardown ◄─────────────── probing: VBAT + INIT every ~4 s
                                                           │ LINK UP
                                                           ▼
                        lost ◄── 3 failures / LINKLOST ── linked: discover → info → auto fault scan → poll
                          │                                     ▲
                          └────────── INIT again ───────────────┘
```
* **Probing** shows "Waiting for vehicle: ignition ON?" with the measured
  voltage, so the user knows whether the adapter sees 12 V.
* **Discovery** reads `01 00/20/40/…` bitmaps from every module and builds
  the supported-PID set. Parameters outside it are shown as *Not supported*;
  values are never synthesised.
* **Polling** reads a fast set (RPM, speed, load, throttle, coolant, MAF, MAP,
  trims) every cycle and rotates through all other supported PIDs. On CAN up
  to 6 PIDs share one request; legacy buses use one PID per request.
* **Loss**: after 3 consecutive failures or an explicit `LINKLOST` the
  dashboard freezes the last values, marks the link *lost*, stops any
  recording and returns to probing. When the ignition comes back the app
  re-links without user action.

## 3.4 Firmware backends

| | ELM/STN (`backend_elm.cpp`) | MCP2515 (`backend_can.cpp`) |
|---|---|---|
| Init | `ATZ ATE0 ATL0 ATS1 ATH1 ATCAF1 ATAT1 ATSP0`, then `0100` to trigger auto-search, `ATDPN` for the protocol | Listen-only 150 ms at each rate (detects busy buses without transmitting), then ISO 15765-4 order 500/11 → 500/29 → 250/11 → 250/29 with `01 00` |
| ISO-TP | Interpreter does flow control; firmware forwards frames | Firmware sends FC `30 00 00` on First Frame; handles NRC `0x78` (response pending) |
| Physical addressing (`Q … tx:rx`) | `ATSH`/`ATCRA`/`ATFCSH`/`ATFCSM1`, restored afterwards | Direct CAN IDs |
| Voltage | `ATRV` | ADC divider on A0 |

## 3.5 Data model in the app

* `latest[key]`: last value of every channel `{label, value, unit, text?, ecu, pid, t}`
* `hist[key]`: rolling time series for graphs and live rules
* IndexedDB `sessions` + `chunks`: recorded logs (5-second chunks)
* localStorage: vehicle profiles (with service records, wear observations,
  fault history keyed by code/type/module), settings, manufacturer profiles

## 3.6 Diagnostic interpretation engine

| Module | Input | Output |
|---|---|---|
| `dtc.js` + `dtc-db.js` | Mode 03/07/0A bytes | Code, title, affected system, severity (critical/high/medium/low), plain-language explanation, recommended checks. Manufacturer codes get category-level explanation only |
| `readiness.js` | PID 01 | MIL, DTC count, monitor availability/completion (spark vs. compression sets) |
| `live-rules.js` | live history | Potential issues before a DTC sets: overheating, thermostat, lean/rich trims, bank imbalance, lazy O2, catalyst efficiency hint, idle instability, charging, catalyst over-temperature, high idle load. Each finding lists its evidence |
| `health.js` | everything above | Graded sections (engine, transmission, emissions, sensors, electrical, ECU communication, chassis/body) with *Not available* where there is no data |
| `rollback.js` | mileage sources | Suspicion score, coverage, per-check evidence (see [04-limitations.md](04-limitations.md#meter-rollback-detection)) |
