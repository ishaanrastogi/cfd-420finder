# 2 · Safety precautions

## 2.1 Read-only by design

CFD-420Finder **never** sends a command that can change the vehicle. This is
enforced in **two independent places**:

| Layer | File | What it does |
|---|---|---|
| Firmware firewall | `firmware/CFD420Finder/safety.h` | Allow-list checked on **every** request before it reaches the car. Anything not listed is refused with `E <seq> BLOCKED_SERVICE` |
| Web app firewall | `webapp/js/protocol/safety.js` | Same allow-list. The app refuses to even transmit a non-read request |

**Allowed services (all reads):** `01` current data · `02` freeze frame · `03`
stored DTCs · `06` monitor test results · `07` pending DTCs · `09` vehicle info ·
`0A` permanent DTCs · `22` UDS ReadDataByIdentifier (one identifier per request,
can be disabled with `ALLOW_UDS_READ_DID 0`).

**Always blocked**, among others: `04` clear DTCs / reset monitors · `08` on-board
control · `10` session control · `11` ECU reset · `14` clear diagnostic info ·
`27` security access · `28` communication control · `2E` write data · `2F`
actuator control · `31` routine control · `34–37` download/upload (flashing) ·
`3B/3D` write memory · `85` DTC setting control. Raw interpreter (`AT`/`ST`)
commands from the host are impossible: the host can only send hex OBD requests,
and the firmware builds the few interpreter-configuration commands itself.

Additional design rules:
* The firmware never opens an extended diagnostic session (`10 03`) and never
  sends "tester present". Manufacturer reads therefore work only for data
  that the ECU exposes in its default session.
* Mode 22 requests are limited to exactly one 2-byte identifier.
* ISO-TP Flow Control frames (`30 00 00`) are sent by the CAN backend because
  they are part of *receiving* a long answer. They change nothing in the ECU.
* There is no "clear codes" button anywhere. Clearing codes before a sale hides
  faults; CFD-420Finder instead reports *when* codes were last cleared.

## 2.2 Working on a vehicle

1. **Never use the app while driving.** For road tests, have a passenger operate
   the laptop, or press *Record log* and look at it afterwards.
2. Route the cable so it cannot catch on the pedals, the steering column or the
   handbrake. Do not trap it in a door.
3. Run engines **outdoors or with extraction**. Exhaust gas kills.
4. Keep clear of fans, belts and hot exhaust parts when the engine runs.
5. Make sure the car is in Park/Neutral with the parking brake applied.
6. A *critical* severity in the app (e.g. overheating, low oil pressure, fuel
   leak) means **stop the engine and inspect before continuing**.
7. Do not probe airbag (SRS) circuits with meters or test lamps.

## 2.3 Electrical

* OBD pin 16 is **permanently live** battery voltage. Fuse it (1 A) and never
  short it to ground.
* Prefer USB power for the Arduino; see the protection chain in
  [01-hardware.md](01-hardware.md#14-vehicle-power-protection) if you power from the car.
* Use a USB isolator if the laptop is charging from the car's 12 V socket or an
  inverter.
* Remove the 120 Ω terminator on cheap MCP2515 modules.
* Disconnect the adapter during jump-starting or battery charging (load-dump risk).
* Do not leave the adapter plugged in for days: it drains the battery.

## 2.4 Data and privacy

* All data (profiles, VINs, logs, reports) stays in the browser that recorded
  it (localStorage/IndexedDB). Nothing is uploaded.
* The passphrase screen is an access gate for the hosted site. It is not
  encryption. Do not store customer data on shared computers; use *Settings →
  Export all data* and clear the browser if needed.

## 2.5 Interpreting results responsibly

* Generic OBD-II does not see every module or every fault.
* Rollback analysis produces a **suspicion level**, never a verdict. Do not
  accuse a seller or make legal claims on its basis alone; confirm with
  documents and dealer-level tools.
