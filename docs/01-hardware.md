# 1 · Hardware: components, circuits, wiring and pin mapping

The Arduino is the **physical bridge** between the car's ECUs and the computer:

```
 Vehicle ECUs ══ OBD-II bus (CAN / K-line / J1850) ══ OBD interface ══ Arduino ══ USB (115200 8N1) ══ Chrome (Web Serial)
                 SAE J1962 connector                   STN1110 or       firmware
                                                       MCP2515+TJA1050  CFD420Finder
```

There is **no simulated adapter and no mock vehicle data** anywhere in this
project. Every value the web app shows came from a real ECU through this
hardware. To check the computer ↔ Arduino link before any car is involved,
flash `firmware/SerialLinkTest` (see [06-flashing-and-testing.md](06-flashing-and-testing.md)).

Two hardware builds are supported. Both use the same web app and the same USB
protocol; you pick the backend in `firmware/CFD420Finder/config.h`.

| | **Build A: recommended** | **Build B: lowest cost** |
|---|---|---|
| Vehicle protocols | **All OBD-II**: ISO 15765-4 CAN (11/29-bit, 250/500 kbit/s), ISO 14230-4 KWP2000, ISO 9141-2, SAE J1850 PWM and VPW | ISO 15765-4 CAN only |
| Typical coverage | Practically every OBD-II/EOBD car (US 1996+, EU petrol 2001+, EU diesel 2004+) | US 2008+, most EU 2006+ (many earlier) |
| OBD interface | STN1110 interpreter: **SparkFun OBD-II UART** (WIG-09555) | MCP2515 CAN controller + TJA1050 (or MCP2562) transceiver module |
| Arduino | **Arduino Mega 2560** (hardware UART Serial1) | Arduino Uno R3 / Nano (or Mega) |
| Firmware backend | `CFD_BACKEND BACKEND_ELM` | `CFD_BACKEND BACKEND_CAN` |
| Approx. cost | US$60–90 | US$20–30 |

> **Why an interpreter chip for the older protocols?** K-line and J1850 need
> precise 5-baud / fast-init timing, 10.4 kbaud bit framing and bus-specific
> physical layers. The STN1110 has all of that built in. CAN is simple enough
> that an MCP2515 plus our own ISO-TP code does the job, which is why Build B exists.

---

## 1.1 Circuit diagrams

| Diagram | What it shows |
|---|---|
| [schematic-build-a.svg](schematic-build-a.svg) | Build A: J1962 → CAB-10087 cable → SparkFun OBD-II UART → Arduino Mega, every conductor |
| [schematic-build-b.svg](schematic-build-b.svg) | Build B: J1962 → MCP2515/TJA1050 module → Arduino Uno/Nano, SPI, battery-voltage divider |
| [schematic-power.svg](schematic-power.svg) | Optional stand-alone power from the car with fuse, reverse-polarity and load-dump protection |
| [wiring-diagram.svg](wiring-diagram.svg) | Overview of both builds on one page |

![Build A schematic](schematic-build-a.svg)

![Build B schematic](schematic-build-b.svg)

![Power protection schematic](schematic-power.svg)

---

## 1.2 OBD-II pin mapping (SAE J1962 data link connector)

Looking into the car's **female** socket (usually under the dashboard, driver's side):

```
   ┌───────────────────────────────────────┐
    \  1   2   3   4   5   6   7   8      /
     \  9  10  11  12  13  14  15  16    /
      └─────────────────────────────────┘
```

| Pin | Signal | Used by protocol | Build A (via cable) | Build B |
|---|---|---|---|---|
| 1 | Manufacturer discretionary | (e.g. GM SW-CAN, VAG ignition) | not used | not used |
| **2** | **SAE J1850 Bus+** | J1850 PWM and VPW (Ford, GM, Chrysler pre-2008) | DB9-7 | — |
| 3 | Manufacturer discretionary | (e.g. Ford MS-CAN+) | not used | not used |
| **4** | **Chassis ground** | all | DB9-2 | GND (optional, tie to pin 5) |
| **5** | **Signal ground** | all | DB9-1 | **GND** |
| **6** | **CAN-High** (ISO 15765-4) | CAN | DB9-3 | **CANH** |
| **7** | **K-line** (ISO 9141-2 / ISO 14230-4) | KWP2000, ISO 9141 | DB9-4 | — |
| 8 | Manufacturer discretionary | (e.g. BMW ignition) | not used | not used |
| 9 | Manufacturer discretionary | | not used | not used |
| **10** | **SAE J1850 Bus−** | J1850 PWM only | DB9-6 | — |
| 11–13 | Manufacturer discretionary | (e.g. Ford MS-CAN−) | not used | not used |
| **14** | **CAN-Low** (ISO 15765-4) | CAN | DB9-5 | **CANL** |
| **15** | **L-line** (ISO 9141-2 / ISO 14230-4) | some K-line cars | DB9-8 | — |
| **16** | **+12 V battery, permanent** (fused in the car, typically 10–20 A) | power | DB9-9 | via **1 A fuse** to the voltage divider only |

**Which pins a car actually populates tells you its protocol:** pins 6+14 → CAN;
pin 7 (± 15) → ISO 9141 / KWP2000; pin 2 only → J1850 VPW; pins 2+10 → J1850 PWM.
Pins 4, 5 and 16 are always present.

### CAB-10087 OBD-II → DB9 cable (Build A)

Pin mapping of the SparkFun OBD-II-to-DB9 cable (from the
[SparkFun CAB-10087 drawing](https://mm.digikey.com/Volume0/opasdata/d220001/medias/docus/1137/CAB-10087_Web.pdf)).
It matches the DB9 on the SparkFun OBD-II UART board. **Generic "OBD to DB9"
cables use other pinouts** (several incompatible ones exist): check with a
multimeter before plugging in a cable that isn't CAB-10087.

| DB9 pin | OBD-II pin | Signal |
|---|---|---|
| 1 | 5 | Signal ground |
| 2 | 4 | Chassis ground |
| 3 | 6 | CAN-High |
| 4 | 7 | K-line |
| 5 | 14 | CAN-Low |
| 6 | 10 | J1850 Bus− |
| 7 | 2 | J1850 Bus+ |
| 8 | 15 | L-line |
| 9 | 16 | +12 V battery |

**Continuity check before first use** (cable unplugged from everything):
DB9-9 ↔ OBD-16, DB9-1 ↔ OBD-5, DB9-3 ↔ OBD-6, DB9-5 ↔ OBD-14 must each read
< 1 Ω; DB9-9 to any other pin must read open.

---

## 1.3 Pin connections

### Build A: Arduino Mega 2560 ↔ SparkFun OBD-II UART

| OBD-II UART board (6-pin FTDI header) | Arduino Mega 2560 | Notes |
|---|---|---|
| **TX-O** (STN1110 UART TX) | **D19 / RX1** | Crossed: interpreter TX goes to Arduino RX |
| **RX-I** (STN1110 UART RX) | **D18 / TX1** | STN1110 RX is 5 V tolerant (datasheet), no level shifter needed |
| **GND** | **GND** | Mandatory common ground |
| DTR, CTS, 5V/VCC | *not connected* | The board powers itself from OBD pin 16 through the DB9 |
| DB9 | CAB-10087 → car | |

* The STN1110 TX output is **open-drain** (it needs a pull-up). The firmware
  enables the Mega's internal pull-up on D19. If `DIAG` reports `UART FAIL`
  with correct wiring, add a **4.7 kΩ resistor from TX-O to the Arduino 5 V pin**.
* Firmware settings: `CFD_BACKEND BACKEND_ELM`, `ELM_BAUD 9600` (the SparkFun
  board's default, 8N1).
* **Arduino Leonardo / Micro** also have Serial1: TX-O → **D0 (RX1)**, RX-I → **D1 (TX1)**.
* **Uno / Nano** have no spare hardware UART. The firmware detects that and
  uses SoftwareSerial automatically: TX-O → **D8**, RX-I ← **D9**. Keep `ELM_BAUD 9600`.

### Build B: Arduino ↔ MCP2515 module ↔ OBD-II

| MCP2515 module pin | Arduino Uno / Nano | Arduino Mega 2560 | OBD-II |
|---|---|---|---|
| VCC | 5V | 5V | |
| GND | GND | GND | **pin 5** (and 4) |
| CS | **D10** | **D10** (`MCP_CS_PIN`) | |
| SO (MISO) | **D12** | **D50** | |
| SI (MOSI) | **D11** | **D51** | |
| SCK | **D13** | **D52** | |
| INT | **D2** | **D2** (`MCP_INT_PIN`) | |
| CANH (screw terminal) | | | **pin 6** |
| CANL (screw terminal) | | | **pin 14** |

* ⚠️ **Remove the 120 Ω termination jumper (J1) on the module.** The car's bus is
  already terminated (about 60 Ω between pins 6 and 14 with the ignition off).
  An extra terminator loads the bus.
* Use a twisted pair for CANH/CANL and keep it under 1 m.
* Read the crystal on the module: **8.000 MHz** (most blue modules) → `MCP_CLOCK MCP_8MHZ`;
  **16.000 MHz** → `MCP_16MHZ`. A wrong setting gives the wrong bit rate, and
  `DIAG` shows `BUS_500K FAIL`.

### Battery voltage sense (Build B only; Build A reads it with `ATRV`)

| From | Part | To |
|---|---|---|
| OBD pin 16 | F1 1 A fuse | R1 |
| R1 100 kΩ | | node **A0** |
| node A0 | R2 15 kΩ | GND |
| node A0 | D1 5V1 Zener (cathode to A0) | GND |
| node A0 | C1 100 nF | GND |

`V_batt = V_A0 × 115 / 15`. 12.6 V gives 1.64 V on A0, and 14.4 V gives 1.88 V.
D1 clamps transients. To leave pin 16 completely unconnected, set
`VBAT_ENABLED 0` (the app then shows battery voltage as *Not available*).

---

## 1.4 Component specifications

### Build A

| Ref | Part | Key specification | Why this part |
|---|---|---|---|
| U1 | **Arduino Mega 2560 R3** (ATmega2560, 16 MHz) | 5 V logic, 256 KB flash, 8 KB RAM, 4 hardware UARTs, USB via ATmega16U2 or CH340 (clones) | Serial1 free for the interpreter while Serial talks USB. Firmware uses ≈14 KB flash, ≈1.8 KB RAM |
| U2 | **SparkFun OBD-II UART** (WIG-09555), STN1110 | STN1110: 3.0–3.6 V core (board regulates from 12 V), 60 mA typ / 90 mA max, −40…+85 °C. UART RX 5 V tolerant, TX open-drain, default 9600 8N1. Protocols: ISO 15765-4, ISO 14230-4, ISO 9141-2, J1850 VPW/PWM | One chip covers every legislated OBD-II protocol, ELM327-compatible AT command set ([STN1110 datasheet](https://cdn.sparkfun.com/assets/6/4/9/f/6/stn1110-ds.pdf)) |
| W1 | **SparkFun CAB-10087** OBD-II → DB9 cable | Pinout in §1.2 | Matches U2's DB9 |
| W2 | 3 × female-male jumper wires | 22–26 AWG | TX, RX, GND |
| (R) | 4.7 kΩ ¼ W resistor (only if needed) | | Extra pull-up on TX-O |
| — | USB A–B cable (**data**, not charge-only) | | |
| (opt) | USB isolator, ADuM3160 / ADuM4160 based | Full speed 12 Mbit/s, ≥ 1.5 kV isolation | Removes laptop ↔ car ground loops |

An **STN2120**-based board can replace the STN1110 (same command set, adds
MS-CAN/SW-CAN). Genuine **ELM327 v1.4b+** chips also work; cheap "ELM327 v1.5"
Bluetooth clones are not supported (they are not wired for UART and often
implement the command set incorrectly).

### Build B

| Ref | Part | Key specification | Why this part |
|---|---|---|---|
| U1 | **Arduino Uno R3** or **Nano** (ATmega328P, 16 MHz) | 5 V logic, 32 KB flash, 2 KB RAM | Firmware uses ≈13.8 KB flash, ≈0.8 KB RAM with the CAN backend |
| U2 | **MCP2515 + TJA1050 CAN module** ("blue" module), 8 MHz crystal | MCP2515: CAN 2.0B, SPI ≤ 10 MHz, 3 RX buffers. TJA1050: ISO 11898, 5 V, up to 1 Mbit/s, bus pins rated −27…+40 V | Common, cheap, 5 V. An **MCP2562** transceiver is a better choice if you build your own board (bus pins ±58 V) |
| W1 | OBD-II (J1962) **male** pigtail cable with loose wires | ≥ 22 AWG, twisted pair for 6/14 | Only pins 4, 5, 6, 14, 16 are used |
| F1 | 1 A fast blade or glass fuse + inline holder | | Protects the pin 16 line |
| R1 | 100 kΩ 1 % ¼ W | | Divider top |
| R2 | 15 kΩ 1 % ¼ W | | Divider bottom |
| D1 | 5.1 V Zener, 500 mW (BZX55C5V1 / 1N4733A) | | Clamp on A0 |
| C1 | 100 nF ceramic, 50 V | | ADC filter |
| (opt) | USB isolator (as Build A) | | |

### Optional stand-alone power (both builds; see [schematic-power.svg](schematic-power.svg))

| Ref | Part | Specification |
|---|---|---|
| F1 | Fuse | 1 A fast |
| D1 | **SS34** Schottky | 3 A, 40 V: reverse-polarity protection |
| D2 | **SMBJ24A** TVS | 24 V stand-off, ≈ 39 V clamp at rated current, 600 W: load-dump clamp |
| C1 | Electrolytic | 470 µF, **35 V** or higher |
| C2 | Ceramic | 100 nF, 50 V |
| U3 | Buck regulator, e.g. **Pololu D36V6F5** | 5 V / 600 mA out, 4–50 V in |

---

## 1.5 Library and software requirements

| What | Version | Needed for | Install |
|---|---|---|---|
| **Arduino IDE** | 2.3.x or newer | flashing (GUI) | arduino.cc/en/software |
| or **arduino-cli** | 1.x | flashing (command line), CI | arduino.github.io/arduino-cli |
| **Arduino AVR Boards** core (`arduino:avr`) | 1.8.6 or newer | all boards used here | Boards Manager, or `arduino-cli core install arduino:avr` |
| **mcp_can** by coryjfowler | **1.5.1** | Build B only | Library Manager → "mcp_can", or `arduino-cli lib install "mcp_can@1.5.1"` |
| SoftwareSerial | bundled with the core | Build A on Uno/Nano | nothing to install |
| SPI | bundled with the core | Build B | nothing to install |
| USB-serial driver | CH340 (WCH) / CP210x (Silicon Labs) / FTDI | clone boards on Windows and older macOS | genuine Arduino boards need none |
| **Python 3.8+** and **pyserial** 3.5+ | | `tools/serial_link_test.py` | `pip install pyserial` |
| **Chrome or Edge 89+** (desktop) | | web app (Web Serial API) | |
| Node.js 18+ | | running `tests/` locally (optional) | |

Full installation and flashing steps: **[06-flashing-and-testing.md](06-flashing-and-testing.md)**.

---

## 1.6 Vehicle power protection rules

Car electrical systems see reverse polarity (jump-start mistakes), **load dump
up to about 40 V for hundreds of milliseconds**, cranking dips to 6 V and a lot of
ignition noise.

1. **Default: power the Arduino from USB only.** In Build A only the interpreter
   board touches 12 V, and it has its own protected regulator. In Build B only
   the fused voltage divider touches 12 V. This is the safest configuration.
2. If you must run from the car (stand-alone logger), build
   [schematic-power.svg](schematic-power.svg) and feed the Arduino **5V pin**.
   Do **not** feed 12 V into VIN/barrel jack for long periods: the linear
   regulator overheats and cannot absorb transients.
3. **Never connect pin 16 to anything that is not fused.**
4. Connect the Arduino ground to **OBD pin 5 (signal ground)**. Pin 4 (chassis)
   is acceptable as a second ground.
5. **USB isolator recommended**: if the laptop is charging from an inverter or a
   12 V charger, the USB ground and the car ground can differ by volts.
6. Never connect or disconnect wires on the Arduino while the cable is plugged into the car.
7. Unplug the adapter when the car will be parked. Interpreters draw 10–90 mA.

---

## 1.7 Hardware outside the scope of this build

| Need | Extra hardware |
|---|---|
| Very old K-line car where the interpreter can't initialise | Usually the cable: check pin 7 continuity. Some pre-2001 EU cars are not OBD compliant at all |
| Ford MS-CAN / GM SW-CAN (comfort buses) | STN2120 board. Not used by generic OBD |
| Heavy-duty trucks (J1939, 9-pin Deutsch) | Not OBD-II. Needs a J1939 build |
| Airbag / ABS / body modules | Manufacturer protocols, outside the generic scope (see [04-limitations.md](04-limitations.md)) |
