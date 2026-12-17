<p align="center"><img src="webapp/assets/cfd-logo.png" width="160" alt="CFD CREW"></p>

<h1 align="center">CFD-420Finder</h1>
<p align="center"><b>CFD CREW · read-only OBD-II vehicle inspection, live diagnostics and meter rollback analysis</b><br>
Car OBD-II port → Arduino gateway → USB → Chrome web app (Web Serial API)</p>

<p align="center"><a href="https://ishaanrastogi.github.io/cfd-420finder/"><b>▶ Open the web app</b></a> (passphrase protected; needs the Arduino adapter, there is no simulator or demo data)</p>

---

## What it does
* **Automatic connection:** detects the USB adapter, then the vehicle and its protocol (CAN 11/29-bit, KWP2000, ISO 9141-2, J1850). Recovers by itself when the ignition or cable drops.
* **Live dashboard:** gauges and live graphs for RPM, speed, coolant, intake air, throttle, load, MAF/MAP, fuel-system status, fuel trims, O2 sensors, control-module voltage, plus a table of **every** supported parameter. Unsupported sensors are listed as *Not supported*; values are never invented.
* **Trouble codes:** stored, pending and permanent DTCs with a plain-language explanation, affected system, severity, recommended checks and freeze-frame data. Fault history per vehicle. **No "clear codes"**, by design.
* **Potential issues before a code sets:** overheating, stuck thermostat, lean/rich trims, bank imbalance, lazy O2 sensor, catalyst efficiency hint, unstable idle, charging faults…
* **Vehicle health report** covering engine, transmission, emissions and readiness monitors, sensors, electrical, ECU communication.
* **Meter Rollback Detection:** combines ECU odometer (PID A6), module odometer copies (manufacturer reads), distance/time counters, ignition-cycle counters, engine hours, VIN consistency, service history and wear observations into a transparent **suspicion score with data coverage**. Every check shows its evidence, and every source is labelled *verified / unverified / reported / unavailable*.
* **Vehicle profiles** (make, model, year, fuel, engine, transmission, registration, VIN), **historical logs** (record, replay, CSV export) and **downloadable inspection reports** (HTML / PDF / JSON) with the CFD CREW logo.
* **Read-only safety:** two independent allow-list firewalls (firmware + app). Write, clear, actuate, reset and security-access services are blocked.

## Repository layout
```
firmware/CFD420Finder/   Main Arduino firmware: config.h, host.cpp (USB protocol), safety.h (firewall),
                         backend_elm.cpp (STN1110/ELM327, all protocols), backend_can.cpp (MCP2515, CAN)
firmware/SerialLinkTest/ Stand-alone USB link test sketch (step 1 of the bring-up, no vehicle path)
tools/serial_link_test.py  PC test tool (pyserial): link, firewall, DIAG and read-only vehicle tests
webapp/                  Chrome web app (static, deployed to GitHub Pages)
  js/transport/          Web Serial (the only transport)
  js/protocol/           USB line protocol, ISO-TP reassembly, read-only firewall
  js/obd/                PIDs, DTC decoding + database, readiness, OBD service
  js/analysis/           live rules, health report, rollback analysis
  js/report/             inspection report generator
docs/                    schematics, pin mapping, components, safety, architecture, limitations, flashing
tests/run-tests.mjs      web app unit tests on recorded byte vectors (node tests/run-tests.mjs)
tests/firmware/          native unit test of the firmware read-only firewall
```

## Documentation
1. [Hardware: schematics, OBD-II pin mapping, pin connections, component specs, libraries, power protection](docs/01-hardware.md)
2. [Safety precautions](docs/02-safety.md)
3. [Communication architecture & USB protocol](docs/03-architecture.md)
4. [Limitations by feature, manufacturer and model year](docs/04-limitations.md)
5. [Build, deploy and test: step by step](docs/05-deployment.md)
6. [Installation, flashing and staged hardware testing](docs/06-flashing-and-testing.md)

## Quick start (real hardware, in stages)
```bash
pip install pyserial
# 1. USB link: flash firmware/SerialLinkTest, then
python3 tools/serial_link_test.py --port /dev/ttyACM0        # COM5 on Windows
# 2. flash firmware/CFD420Finder (backend in config.h), wire the OBD interface, run the same command (DIAG)
# 3. in the car, ignition ON:
python3 tools/serial_link_test.py --port /dev/ttyACM0 --vehicle
# 4. open the web app in Chrome and press "Connect adapter"
```
Full instructions: [docs/06-flashing-and-testing.md](docs/06-flashing-and-testing.md).

## Disclaimer
CFD-420Finder reads standard diagnostic data. It does not replace a qualified technician or dealer-level tools. Rollback analysis reports a suspicion level based on the data available. It cannot prove that mileage is genuine or tampered with.

## Licence
MIT © CFD CREW
