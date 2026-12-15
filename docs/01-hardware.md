# 1 · Hardware: components, wiring and pin connections

![Wiring diagram](wiring-diagram.svg)

CFD-420Finder supports two hardware builds. Both use the **same web app** and the
**same USB protocol**; you choose the backend in `firmware/CFD420Finder/config.h`.

| | **Build A: recommended** | **Build B: lowest cost** |
|---|---|---|
| Vehicle protocols | **All OBD-II**: ISO 15765-4 CAN (11/29-bit, 250/500k), ISO 14230-4 KWP2000, ISO 9141-2, SAE J1850 PWM & VPW | ISO 15765-4 CAN only |
| Typical coverage | Practically every OBD-II/EOBD petrol car (US 1996+, EU petrol 2001+, EU diesel 2004+) | US 2008+, most EU 2006+ (many earlier) |
| Interface | STN1110 or STN2120 interpreter (e.g. **SparkFun OBD-II UART**, WIG-09555) | MCP2515 CAN controller + TJA1050 / MCP2562 transceiver module |
| Arduino | **Arduino Mega 2560** (spare hardware UART Serial1) | Arduino Uno / Nano (or Mega) |
| Firmware backend | `BACKEND_ELM` | `BACKEND_CAN` |
| Approx. cost | ~US$60–90 | ~US$20–30 |

> **Why an interpreter chip for legacy protocols?** K-line and J1850 need precise
> 5-baud/fast-init timing, 10.4 kbaud bit-level framing and bus-specific
> physical layers (L9637D, J1850 transceivers). STN11xx/21xx chips have this
> built in, so the build is far more reliable. CAN is simple enough that an
> MCP2515 plus our own ISO-TP code does the job, which is why Build B exists.

## 1.1 Bill of materials

### Build A: all protocols
| # | Part | Notes |
|---|---|---|
| 1 | Arduino **Mega 2560** R3 (genuine or clone with CH340) | Needs Serial1. Leonardo/Micro/Due also have Serial1. |
| 2 | **SparkFun OBD-II UART** (STN1110), or any STN2120 breakout | Has its own 12 V→5 V regulator, protocol transceivers and DB9 |
| 3 | **OBD-II to DB9 cable** (SparkFun CAB-10087) | Matches the SparkFun DB9 pinout. Check the pinout for other boards |
| 4 | 3 × jumper wires (TX, RX, GND) | |
| 5 | 1 kΩ + 2 kΩ resistors (level shift, only if your board's RX is 3.3 V-only) | Check your board's documentation |
| 6 | USB A–B cable, **USB isolator** (ADuM3160/ADuM4160 based), *recommended* | Breaks ground loops between car and laptop |
| 7 | Enclosure, strain relief, fuse already inside the cable/board | |

### Build B: CAN only
| # | Part | Notes |
|---|---|---|
| 1 | Arduino **Uno R3 / Nano** (or Mega) | |
| 2 | **MCP2515 + TJA1050** "blue" CAN module (8 MHz crystal) or MCP2515 + **MCP2562** | Set `MCP_CLOCK` to the crystal on your module (8 or 16 MHz) |
| 3 | **OBD-II (J1962) male pigtail cable** with loose wires | Use pins 4, 5, 6, 14, 16 only |
| 4 | 1 A blade/glass fuse + holder (pin 16 line) | Only needed if you use pin 16 |
| 5 | Voltage sense: 100 kΩ, 15 kΩ, 5V1 zener, 100 nF | Battery voltage on A0 |
| 6 | Optional standalone power: SS34 Schottky, SMBJ24A TVS, 470 µF/35 V, 6–36 V→5 V buck (e.g. Pololu D36V6F5) | Only if you will not power from USB |
| 7 | USB isolator (recommended) | |

## 1.2 OBD-II connector (SAE J1962, female in the car)

```
   ┌───────────────────────────────────────┐
    \  1   2   3   4   5   6   7   8      /     2  J1850 Bus+         10 J1850 Bus−
     \  9  10  11  12  13  14  15  16    /      4  Chassis ground     14 CAN-L
      └─────────────────────────────────┘       5  Signal ground      15 ISO 9141 L-line
   (looking into the car's socket)              6  CAN-H              16 +12 V battery (always live)
                                                7  ISO 9141/14230 K-line
```

## 1.3 Pin connections

### Build A: Arduino Mega ↔ STN interpreter board
| Interpreter board pin | Arduino Mega pin | Notes |
|---|---|---|
| TX (UART out) | **D19 / RX1** | 3.3–5 V logic. Mega reads 3.3 V as HIGH |
| RX (UART in) | **D18 / TX1** | Add a 1 kΩ (series) / 2 kΩ (to GND) divider if the board's RX is not 5 V tolerant |
| GND | **GND** | Mandatory common ground |
| DB9 | OBD-II cable → car | Board takes power from OBD pin 16 |
| (5 V/VCC) | *not connected* | Arduino stays USB-powered |

Settings: `CFD_BACKEND BACKEND_ELM`, `ELM_USE_SOFTSERIAL 0`, `ELM_BAUD 9600`
(SparkFun default; STN chips can go faster with `STSBR`, but 9600 is adequate
because the interpreter handles bus timing internally).

*Uno/Nano with an interpreter board:* set `ELM_USE_SOFTSERIAL 1` and wire
board TX → D8, board RX ← D9. SoftwareSerial is reliable at 9600 baud only.

### Build B: Arduino ↔ MCP2515 module ↔ OBD-II
| MCP2515 module | Arduino Uno/Nano | Arduino Mega | OBD-II |
|---|---|---|---|
| VCC | 5 V | 5 V | |
| GND | GND | GND | **pin 5** (signal ground) |
| CS | D10 | D10 (or D53, set `MCP_CS_PIN`) | |
| SO (MISO) | D12 | D50 | |
| SI (MOSI) | D11 | D51 | |
| SCK | D13 | D52 | |
| INT | D2 | D2 | |
| CANH | | | **pin 6** |
| CANL | | | **pin 14** |

⚠️ **Remove the 120 Ω termination jumper (J1) on the MCP2515 module.** The car's
bus is already terminated (≈60 Ω between pins 6 and 14 with ignition off). An
extra terminator loads the bus.

Use a twisted pair for CANH/CANL and keep it under about 1 m.

### Battery voltage sense (Build B; Build A uses the interpreter's `ATRV`)
```
OBD pin 16 ──[1 A fuse]──┬──[100 kΩ]──┬── A0
                         │            ├──[15 kΩ]── GND
                         │            ├──[5V1 zener]── GND   (clamp)
                         │            └──[100 nF]── GND      (filter)
```
`V_batt = V_A0 × (100k + 15k) / 15k`: 12.6 V gives 1.64 V on A0, and a 30 V transient gives 3.9 V.

## 1.4 Vehicle power protection

Car electrical systems see reverse polarity (jump-start mistakes), **load dump
up to ~40 V for hundreds of milliseconds**, cranking dips to 6 V, and lots of
ignition noise. Follow these rules:

1. **Default: power the Arduino from USB only.** Only the interpreter board
   (Build A) touches 12 V, and it has its own protected regulator. This is the
   safest configuration.
2. If you *must* run from the car (stand-alone logger), build the protection
   chain: **1 A fuse → SS34 Schottky (reverse polarity) → SMBJ24A TVS to ground
   (load dump clamp) → 470 µF/35 V + 100 nF → 6–36 V buck converter → 5 V pin**.
   Do **not** feed 12 V into the Arduino barrel jack/VIN for long periods: the
   linear regulator overheats and cannot absorb transients.
3. **Never connect pin 16 to anything that is not fused.**
4. Connect the Arduino ground to **OBD pin 5 (signal ground)**; pin 4 (chassis)
   is acceptable.
5. **USB isolator recommended**: if the laptop is charging from an inverter or
   12 V charger, the USB ground and the car ground can differ by volts. An
   ADuM3160/4160 isolator (full-speed 12 Mbit/s is plenty) removes ground loops
   and protects the laptop.
6. Unplug the adapter when the car will be parked. Interpreters draw about
   10–50 mA, and some stay awake.

## 1.5 Additional hardware you may need

| Need | Extra hardware |
|---|---|
| Very old K-line car where the interpreter can't init | Usually the cable. Check pin 7 continuity. Some pre-2001 EU cars are not OBD compliant at all |
| Ford MS-CAN / GM SW-CAN (comfort buses) | **STN2120** (has MS-CAN & SW-CAN). Not used by generic OBD |
| Heavy-duty trucks (J1939, 9-pin Deutsch) | Not covered by OBD-II. Needs a J1939 build |
| Reading airbag/ABS/body modules | Manufacturer protocols. Outside the generic scope (see limitations) |
| Bench testing without a car | Arduino + `BACKEND_SIM`, or the web app's built-in simulator |
