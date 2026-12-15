# 5 · Build, deploy and test: step by step

## Step 0: Try the app with no hardware (2 minutes)
1. Open the hosted app: **https://ishaanrastogi.github.io/cfd-420finder/** in Chrome or Edge.
2. Enter the CFD CREW passphrase.
3. In the top bar choose **Simulator… → Simulate: Faulty 2014 petrol saloon**.
4. Explore the dashboard, then *Faults & codes*, *Health report* and *Rollback analysis*.
   The red **SIMULATION** badge and the report watermark make clear the data is synthetic.

## Step 1: Assemble the hardware
Follow [01-hardware.md](01-hardware.md) and the [wiring diagram](wiring-diagram.svg).
Check before you power up:
- [ ] Common ground between Arduino and interface board / OBD pin 5
- [ ] TX↔RX crossed (Build A), SPI pins correct (Build B)
- [ ] 120 Ω terminator removed (Build B)
- [ ] Nothing connected to the Arduino 5 V pin from the car side

## Step 2: Flash the firmware
1. Install **Arduino IDE 2.x** (arduino.cc) or `arduino-cli`.
2. Open `firmware/CFD420Finder/CFD420Finder.ino` (the IDE opens all files in that folder).
3. Edit `config.h`:
   * `#define CFD_BACKEND BACKEND_ELM` for Build A, `BACKEND_CAN` for Build B,
     `BACKEND_SIM` for a bench test with no car.
   * Build A on Uno/Nano: `ELM_USE_SOFTSERIAL 1`.
   * Build B: `MCP_CLOCK` = `MCP_8MHZ` or `MCP_16MHZ` (read the crystal on the module), `MCP_CS_PIN`.
4. Build B only: *Library Manager* → install **mcp_can** (by coryjfowler).
5. *Tools → Board*: Arduino Mega or Mega 2560 (or Uno/Nano); select the port; **Upload**.
6. Open *Serial Monitor* at **115200**, line ending **Newline**, type `HELLO`.
   Expected: `HELLO CFD420 1.0.0 STN-ELM 1` (or `MCP2515` / `SIM`). **Close the
   Serial Monitor afterwards**: only one program can own the port.

With arduino-cli:
```bash
arduino-cli core install arduino:avr
arduino-cli lib install mcp_can                       # Build B only
arduino-cli compile --fqbn arduino:avr:mega firmware/CFD420Finder
arduino-cli upload  --fqbn arduino:avr:mega -p /dev/ttyACM0 firmware/CFD420Finder   # COM3 on Windows
```

## Step 3: Bench test (no car)
1. Flash with `BACKEND_SIM`.
2. In the web app press **Connect adapter**, pick the Arduino port.
3. Expect: *Adapter SIM v1.0.0* → *Vehicle connected* → live values within ~2 s.
4. Unplug the USB cable: the app shows *Adapter unplugged*. Plug it back in:
   it reconnects by itself (the port was granted before).

## Step 4: First vehicle test
1. Flash the real backend. Engine **off**, ignition **off**.
2. Plug into the OBD-II port, connect USB, open the app → *Connect adapter*.
3. The app shows *Waiting for vehicle: ignition ON?* and the battery voltage
   (12.2–12.8 V with engine off).
4. Ignition **on** (engine off): the protocol appears (CAN within ~1 s, K-line/J1850 up to ~10 s).
   The app reads supported PIDs, VIN, calibration IDs and does a first fault scan.
5. Start the engine: RPM, coolant, trims, O2 sensors and voltage (13.5–14.8 V) update live.
6. Use *Faults & codes → Scan* any time; *Health report → Refresh*.
7. Rollback: enter the dashboard reading and the service-history entries, tick
   any wear observations, press **Run analysis**.
8. *Inspection reports → Download* (HTML) or *Print / PDF*.

Troubleshooting:

| Symptom | Fix |
|---|---|
| "Connect adapter" does nothing | Use desktop Chrome/Edge; the site must be HTTPS or localhost |
| Port list empty | Install the CH340/CP210x driver for clone boards; try another cable (charge-only cables have no data lines) |
| "device did not answer" | Wrong firmware or baud; close Arduino Serial Monitor |
| Stays at "Waiting for vehicle" | Ignition on? Check pin 16 fuse (cigarette-lighter fuse), Build B on a non-CAN car, wiring of pins 6/14 or 7 |
| Frequent "link lost" | Loose connector, missing ground, or electrical noise. Add the USB isolator, shorten cables |
| Values look wrong | Check `MCP_CLOCK` (Build B). Compare with the car's own gauges |

## Step 5: Run the web app locally (development)
```bash
cd webapp
python3 -m http.server 8000        # or: npx http-server -p 8000
# open http://localhost:8000 in Chrome (localhost counts as a secure context)
```
Run the test suite (Node 18+; no dependencies):
```bash
node tests/run-tests.mjs
```

## Step 6: Deploy to GitHub Pages (already configured)
* Every push to `main` runs `.github/workflows/pages.yml`: it runs the tests,
  then publishes the `webapp/` folder to GitHub Pages.
* Repository → *Settings → Pages* → Source must be **GitHub Actions** (done).
* Site URL: `https://<user>.github.io/cfd-420finder/`.
* Change the passphrase: see `webapp/js/config.js` (store only the SHA-256 hash).

## Step 7: Extending
* **More DTC descriptions:** add entries to `webapp/js/obd/dtc-db.js` (`add(code, title, system, severity, explanation, checks)`); tests validate the format.
* **More PIDs:** add to `PIDS` in `webapp/js/obd/pids.js` with byte length and decode function.
* **Live rules:** add to `webapp/js/analysis/live-rules.js`. Always include `evidence`.
* **Manufacturer odometer profiles:** *Settings → Manufacturer profiles* (JSON):
  ```json
  [{ "name": "Cluster odometer", "module": "Cluster", "tx": "714", "rx": "77E",
     "did": "2203", "bytes": 3, "scale": 1, "unit": "km" }]
  ```
  Only use identifiers verified for that exact vehicle. Values stay marked *unverified*.
* **New hardware backend:** implement the six functions in `backend.h` in a new `backend_x.cpp` guarded by `#if CFD_BACKEND == BACKEND_X`.
