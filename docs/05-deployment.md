# 5 · Build, deploy and test: step by step

## Step 1: Build the hardware
Follow [01-hardware.md](01-hardware.md): the schematics, the OBD-II pin mapping
and the pin-connection tables. Check before you power up:
- [ ] Common ground between Arduino and interface board / OBD pin 5
- [ ] TX↔RX crossed (Build A), SPI pins correct (Build B)
- [ ] 120 Ω terminator removed (Build B)
- [ ] Nothing from the car side connected to the Arduino 5V pin

## Step 2: Install, flash and test in stages
Follow [06-flashing-and-testing.md](06-flashing-and-testing.md):
1. **USB link alone:** flash `firmware/SerialLinkTest`, run
   `python3 tools/serial_link_test.py --port <PORT>` (or *Connection → Run link test* in the app).
2. **Adapter self-test:** flash `firmware/CFD420Finder` with your backend, run the same tool and read the `DIAG` lines.
3. **Vehicle from the command line:** ignition ON, `--vehicle`.
4. **Web app** (Step 3 below).

## Step 3: Use the web app with the car
1. Open **https://ishaanrastogi.github.io/cfd-420finder/** in desktop Chrome or Edge and enter the CFD CREW passphrase.
2. Engine off, ignition off. Plug into the OBD-II port, connect USB, press **Connect adapter** and pick the Arduino port.
3. The app shows *Waiting for vehicle: ignition ON?* and the battery voltage (12.2–12.8 V with the engine off).
4. Ignition **on**: the protocol appears (CAN within about 1 s, K-line/J1850 up to about 10 s).
   The app reads supported PIDs, VIN and calibration IDs and runs a first fault scan.
5. Start the engine: RPM, coolant, trims, O2 sensors and voltage (13.5–14.8 V) update live.
6. *Faults & codes → Scan* any time; *Health report → Refresh*.
7. Rollback: enter the dashboard reading and the service-history entries, tick
   any wear observations, press **Run analysis**.
8. *Inspection reports → Download* (HTML) or *Print / PDF*.
9. Unplug the USB cable: the app shows *Adapter unplugged*. Plug it back in and it reconnects by itself.

Troubleshooting: see [06-flashing-and-testing.md §6.6](06-flashing-and-testing.md#66-troubleshooting).

## Step 4: Continuous integration
* `.github/workflows/firmware.yml` runs on every push: the native unit test of
  the firmware firewall (`tests/firmware/test_safety.cpp`), then `arduino-cli`
  compiles SerialLinkTest and CFD420Finder (both backends) for Uno, Nano, Mega and Leonardo.
* `.github/workflows/pages.yml` runs the web app unit tests and publishes `webapp/`.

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
