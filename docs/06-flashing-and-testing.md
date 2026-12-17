# 6 · Installation, flashing and staged hardware testing

The hardware is brought up in **four stages**. Each stage tests one link of
the chain with real hardware, and you only move on when it passes. Nothing is
simulated: when something isn't connected, the firmware says so.

| Stage | What is connected | Firmware | Proves |
|---|---|---|---|
| **1. USB link** | Arduino + USB cable only | `firmware/SerialLinkTest` | Computer ↔ Arduino serial link: latency, integrity, throughput, error handling |
| **2. Adapter self-test** | Arduino + OBD interface, **not** in the car (Build B) or in the car with ignition off (Build A) | `firmware/CFD420Finder` | Arduino ↔ interface wiring (UART or SPI), interface chip alive |
| **3. Vehicle, command line** | Everything, in the car, ignition ON | `firmware/CFD420Finder` | Arduino ↔ ECU: protocol detected, supported PIDs, VIN (read-only) |
| **4. Web app** | Everything | `firmware/CFD420Finder` | Full system in Chrome |

---

## 6.1 Install the tools

### Arduino IDE (graphical)
1. Download **Arduino IDE 2.3 or newer** from arduino.cc/en/software and install it.
2. *Tools → Board → Boards Manager*: install **Arduino AVR Boards** (1.8.6 or newer).
3. Build B only: *Tools → Manage Libraries*, search **mcp_can**, install
   **mcp_can by coryjfowler, version 1.5.1**.

### arduino-cli (command line, same result)
```bash
# Linux/macOS: see arduino.github.io/arduino-cli/latest/installation/ for Windows
curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | sh
arduino-cli core update-index
arduino-cli core install arduino:avr
arduino-cli lib install "mcp_can@1.5.1"        # Build B only
```

### USB driver (clone boards only)
| Chip on the board (near the USB socket) | Driver |
|---|---|
| ATmega16U2 (genuine Uno/Mega) | none needed |
| **CH340 / CH341** | WCH CH34x driver (Windows; macOS < 11) |
| **CP2102** | Silicon Labs CP210x VCP driver |
| FT232 | FTDI VCP driver (usually automatic) |

Linux: add yourself to the serial group once, then log out and in:
`sudo usermod -aG dialout $USER` (Arch/Fedora: `uucp`).

### Python test tool
```bash
python3 -m pip install pyserial
python3 tools/serial_link_test.py --list      # shows the ports, e.g. COM5 or /dev/ttyACM0
```

### Finding the port
| OS | Typical name |
|---|---|
| Windows | `COM3`, `COM5`… (Device Manager → Ports) |
| macOS | `/dev/cu.usbmodem14101` (genuine) or `/dev/cu.usbserial-1420` / `/dev/cu.wchusbserial…` (CH340) |
| Linux | `/dev/ttyACM0` (genuine) or `/dev/ttyUSB0` (CH340/CP210x) |

---

## 6.2 Stage 1: USB link test (Arduino alone)

Nothing but the Arduino and the USB cable. **Disconnect any OBD interface.**

### Flash
**IDE:** *File → Open* `firmware/SerialLinkTest/SerialLinkTest.ino`. *Tools →
Board*: your board (e.g. **Arduino Mega or Mega 2560**, or **Arduino Uno**;
Nano clones usually need *Processor → ATmega328P (Old Bootloader)*). *Tools →
Port*: your port. Press **Upload** (→). Wait for *Done uploading*.

**CLI:**
```bash
arduino-cli compile --fqbn arduino:avr:mega firmware/SerialLinkTest
arduino-cli upload  --fqbn arduino:avr:mega -p /dev/ttyACM0 firmware/SerialLinkTest
#   Uno:  arduino:avr:uno       Nano (clone): arduino:avr:nano:cpu=atmega328old
#   Leonardo: arduino:avr:leonardo
```

### Quick manual check (Serial Monitor)
*Tools → Serial Monitor*, **115200 baud**, line ending **Newline**. You should see
`READY CFD420 1.1.0 LINKTEST`. Type these commands:

| You type | Expected reply |
|---|---|
| `HELLO` | `HELLO CFD420 1.1.0 LINKTEST 1` |
| `PING` | `PONG <milliseconds since reset>` |
| `ECHO hello` | `ECHO hello` |
| `BURST 3` | three `B <i> <crc> <32 hex>` lines, then `BURST_END 3 <ms>` |
| `STATS` | `STATS rx_lines=… rx_bytes=… overflows=0 bad=0 …` |
| `Q 1 0100` | `E 1 NOLINK` (this sketch has no vehicle path, by design) |

**Close the Serial Monitor** afterwards: only one program can own the port.

### Automated test
```bash
python3 tools/serial_link_test.py --port /dev/ttyACM0      # or --port COM5
```
Expected output (values vary by board and cable):
```
2) Identification
  [PASS] HELLO answered: HELLO CFD420 1.1.0 LINKTEST 1
3) Latency (PING)
  [PASS] PING round trips: 50/50 replies, min 1.9 ms, avg 2.4 ms …
4) Data integrity (ECHO)
  [PASS] ECHO strings returned intact: 100/100 intact
5) Throughput (BURST)
  [PASS] BURST lines complete, in order, CRC valid: 500/500 lines, 0 errors, … KiB/s
6) Robustness
  [PASS] Over-long line rejected / Recovers after over-long line / Unknown command rejected
7) Read-only firewall
  [PASS] Write/clear/actuate requests refused
8) Adapter self-test (DIAG)
  [PASS] DIAG completed
ALL TESTS PASSED
```
The exit code is 0 only if every test passed. `--json report.json` saves the
results; `-v` prints every line sent and received.

At 115200 baud the throughput ceiling is about 11.2 KiB/s. Expect 8–11 KiB/s
on a genuine board. A much lower figure or CRC errors point at a bad cable, a
USB hub or a driver problem: fix that first.

### Same test from Chrome
Open the web app → **Connect adapter** → pick the port. The app recognises the
link-test firmware (badge *LINK-TEST FIRMWARE*), does not try to reach a car
and opens *Connection*. Press **Run link test**: it runs PING, ECHO, BURST
with CRC, error handling and the firewall check over Web Serial, so it proves
the **browser** side of the link as well.

---

## 6.3 Stage 2: flash the main firmware and run the adapter self-test

### Configure `firmware/CFD420Finder/config.h`
| Setting | Build A (STN1110) | Build B (MCP2515) |
|---|---|---|
| `CFD_BACKEND` | `BACKEND_ELM` | `BACKEND_CAN` |
| `ELM_BAUD` | `9600` (SparkFun default) | — |
| `ELM_USE_SOFTSERIAL` | `0` (Uno/Nano switch to D8/D9 automatically) | — |
| `MCP_CLOCK` | — | `MCP_8MHZ` or `MCP_16MHZ` (read the crystal) |
| `MCP_CS_PIN` / `MCP_INT_PIN` | — | `10` / `2` |
| `VBAT_ENABLED` | ignored (uses `ATRV`) | `1` with the divider fitted, else `0` |

There is no other backend: the firmware refuses to compile unless one of
these two is selected.

### Flash
**IDE:** open `firmware/CFD420Finder/CFD420Finder.ino` (the IDE opens every
file in the folder), select board and port, **Upload**.

**CLI:**
```bash
arduino-cli compile --fqbn arduino:avr:mega firmware/CFD420Finder
arduino-cli upload  --fqbn arduino:avr:mega -p /dev/ttyACM0 firmware/CFD420Finder
```
Measured sizes: Mega + Build A ≈ 13.7 KB flash / 1.8 KB RAM; Uno + Build B ≈
13.8 KB / 0.8 KB; Uno + Build A ≈ 13.8 KB / 1.5 KB.

### Self-test
Wire the interface as in [01-hardware.md](01-hardware.md).
* **Build A:** plug the SparkFun board into the car with the ignition **off**
  (it is powered from pin 16; nothing is sent to the ECUs during DIAG).
* **Build B:** the module is powered by the Arduino; the car is optional.

Run the link test again, now against the main firmware:
```bash
python3 tools/serial_link_test.py --port /dev/ttyACM0
```
Stages 1–7 must pass exactly as before (the firewall now answers
`BLOCKED_SERVICE`). Section 8 lists the hardware checks:

| DIAG line | Meaning | If it says FAIL |
|---|---|---|
| `DIAG UART OK ELM327 v1.4b` (or similar) | Arduino ↔ STN1110 talk | TX/RX swapped, no common GND, wrong `ELM_BAUD`, board not powered (not plugged into the car), open-drain TX needs a 4.7 kΩ pull-up |
| `DIAG STN_ID OK STN1110 v…` | It is a genuine STN chip | `not_an_STN_chip`: an ELM327 clone; may work, unsupported |
| `DIAG VBAT OK 12.4V` | Battery seen through pin 16 | Not plugged in, car's accessory/cigarette-lighter fuse blown |
| `DIAG PROTOCOL_SETTING OK AUTO` | Interpreter set to auto-detect | — |
| `DIAG SPI OK mcp2515_reset_and_configured` | Arduino ↔ MCP2515 talk | CS/SO/SI/SCK wiring, VCC, wrong `MCP_CS_PIN` |
| `DIAG LOOPBACK OK frame_returned_intact` | MCP2515 sends/receives internally | INT wire (D2), damaged module |
| `DIAG BUS_500K OK frames=… errors=0` | Listen-only: traffic on the car bus | Normal **FAIL with no car or ignition off**. In the car with ignition on: CANH/CANL swapped, wrong `MCP_CLOCK`, non-CAN car (try 250K) |
| `DIAG VBAT OK 12480_mV` | Divider reads the battery | Divider wiring, `VBAT_ENABLED 0`, fuse |

DIAG is passive: the STN commands only query the interpreter itself, and the
MCP2515 bus checks run in **listen-only mode** (the controller cannot transmit
or acknowledge in that mode).

---

## 6.4 Stage 3: first vehicle connection from the command line

1. Engine **off**. Plug the cable into the car's OBD-II port, then turn the
   ignition **ON** (engine may stay off).
2. Run:
   ```bash
   python3 tools/serial_link_test.py --port /dev/ttyACM0 --vehicle
   ```
3. Section 9 sends only read-only requests: `VBAT`, `INIT`, `Q 0100`
   (supported PIDs), `Q 010C` (RPM), `Q 0902` (VIN), then `CLOSE`. Expected:
   ```
   9) Vehicle (read-only): ignition must be ON
        battery: V 12480
     [PASS] Vehicle link established: LINK UP CAN11 ISO15765-4-11/500
        0100 (supported PIDs 01-20): 1 frame(s), end=D 1 1
           F 1 7E8 064100BE3FA81355
     [PASS] Request 0100 answered: D 1 1
        010C (engine RPM): 1 frame(s), end=D 2 1
     [PASS] Request 010C answered: D 2 1
        0902 (VIN): 3 frame(s), end=D 3 3
     [PASS] Request 0902 answered: D 3 3
   ```
   The frames are the car's raw answers (the example values above are
   illustrative; yours will differ). The web app decodes them; the tool only
   checks that the ECU answered.
4. If `INIT` returns `LINK DOWN`: check the ignition, the pin-16 fuse, and for
   Build B whether the car uses CAN at all (§1.2). K-line cars can take up to
   10 s to initialise.

---

## 6.5 Stage 4: the web app

1. Open **https://ishaanrastogi.github.io/cfd-420finder/** in desktop **Chrome or Edge** and enter the passphrase.
2. Press **Connect adapter** and pick the Arduino port (only the first time;
   later the app reconnects by itself).
3. The top bar shows *Adapter STN-ELM v1.1.0* (or *MCP2515*), then *Waiting
   for vehicle* with the battery voltage, then *Vehicle connected* and the
   protocol. Live values appear within a few seconds of ignition ON.
4. Unplug the USB cable: the app shows *Adapter unplugged*. Plug it back in and
   it reconnects without a click.
5. *Connection* → **Adapter self-test** runs DIAG from the browser;
   **Run link test** repeats the Stage 1 checks.

---

## 6.6 Troubleshooting

| Symptom | Fix |
|---|---|
| Upload: `avrdude: stk500_getsync() not in sync` | Wrong board/processor (Nano clones: *ATmega328P (Old Bootloader)*), wrong port, Serial Monitor still open, or something connected to D0/D1 |
| Upload on Leonardo hangs | Press reset twice quickly to enter the bootloader, then upload within 8 s |
| No port appears | Charge-only USB cable; missing CH340/CP210x driver; Linux `dialout` group |
| `HELLO answered` FAIL | Wrong firmware, another program (Serial Monitor, Chrome tab) holds the port |
| BURST CRC errors | Bad cable or hub; try a direct port and a short cable |
| Chrome "Connect adapter" does nothing | Use desktop Chrome/Edge; the page must be HTTPS or localhost; close other programs using the port |
| Stays at *Waiting for vehicle* | Ignition on? Pin-16 fuse; Build B on a non-CAN car; DIAG results |
| Frequent *link lost* | Loose connector, missing ground, electrical noise: add the USB isolator, shorten cables |
| Values look implausible | Build B: check `MCP_CLOCK`. Compare with the car's own gauges |

---

## 6.7 What has and hasn't been verified

* Both sketches **compile with zero warnings** with the real AVR toolchain for
  Uno, Nano, Mega 2560 and Leonardo, and GitHub Actions rebuilds them on every push
  (`.github/workflows/firmware.yml`).
* The firmware's read-only firewall is unit-tested against all 256 service bytes
  (`tests/firmware/test_safety.cpp`).
* The compiled `.elf` files were run on the **simavr** ATmega328P instruction-set
  emulator with `tools/serial_link_test.py` attached to the emulated UART:
  SerialLinkTest passed every check, and the main firmware answered every
  protocol command, refused all write/clear/actuate requests, and correctly
  reported `DIAG UART FAIL` and `LINK DOWN` because no interface chip was attached.
* **Not yet verified on a physical board in a car.** Stages 1–4 above are the
  procedure for that. Please keep the `--json` report of each stage.
