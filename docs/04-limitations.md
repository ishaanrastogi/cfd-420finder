# 4 · Limitations by feature, manufacturer and model year

CFD-420Finder uses **generic OBD-II / EOBD diagnostics** (SAE J1979 / ISO 15031),
which were designed for *emissions-related* systems. Everything below follows
from that.

## Vehicle coverage

| Region | OBD-II / EOBD mandatory from | Notes |
|---|---|---|
| USA | MY1996 (all light vehicles) | CAN (ISO 15765) mandatory from MY2008 |
| EU petrol | 2001 (M1), 2002 some LCV | EOBD |
| EU diesel | 2004 (new types 2003) | Earlier diesels often answer nothing |
| Australia | 2006 petrol / 2007 diesel | |
| India | BS-IV OBD-I 2010–2017, OBD-II (BS-VI) from 2020 | Earlier Indian cars may have the connector but limited data |
| Japan (JOBD) | ~2000–2002 | Some JDM imports use non-standard pins |
| Electric vehicles | Not required to support OBD-II | Most EVs answer little or nothing generically |

* **Build B (CAN-only)** will not talk to pre-CAN cars (most pre-2008 US,
  many pre-2006 EU/Asian cars). Use Build A for those.
* A missing response on a compliant car is usually a wiring/fuse issue
  (the cigarette-lighter fuse often feeds pin 16).

## Live data

| Feature | Limitation |
|---|---|
| Supported parameters | Each car supports a different subset. The app reads the support bitmaps and labels the rest *Not supported*. Nothing is estimated |
| Update rate | CAN: about 10–25 PIDs/s via multi-PID requests. K-line/J1850: about 3–8 PIDs/s. More graphs do not make it faster |
| Oil temperature, fuel rate, gear, odometer | Newer PIDs (5C, 5E, A4, A6) are rare before about 2015–2019 |
| Battery voltage | PID 42 is control-module voltage (most cars since ~2005). The adapter also measures OBD pin 16 (`ATRV`/ADC), which can read 0.1–0.3 V low |
| Transmission | Generic OBD only shows transmission codes that affect emissions, plus PID A4 gear on newer cars. Fluid temperature, adaptation values and clutch data are manufacturer-specific |
| Hybrids | Hybrid battery % (5B) only. Cell voltages and inverter data need manufacturer protocols |

## Trouble codes

| Feature | Limitation |
|---|---|
| Modules | Generic OBD queries emissions-related modules (ECM/PCM, sometimes TCM). **ABS, airbag (SRS), body, climate and cluster faults are usually invisible** generically. B/C/U codes appear only when an emissions module stores them |
| Permanent codes (Mode 0A) | US MY2010+ and some EU cars. Older cars answer "not supported" |
| Manufacturer codes (P1xxx, P3xxx, B1xxx, C1xxx, U1xxx…) | The meaning differs by brand. The app gives the system category and says so; it does not invent a description |
| Offline database | Covers about 200 common generic codes with severity and checks. Other generic codes get category-level explanation |
| Severity | A general guide. The real urgency depends on symptoms (e.g. a flashing MIL with misfire is more urgent than the stored code alone) |
| Freeze frame | Only for the code that triggered it, and only the PIDs the ECU stored |

## Readiness monitors

* Shows *since codes were cleared*. Incomplete monitors after a battery
  disconnect are normal for 1–2 drive cycles (50–200 km).
* Diesel monitor sets (NMHC, NOx/SCR, PM filter) depend on the emissions standard.

## Meter rollback detection

**There is no universal odometer in OBD-II.** What exists:

| Source | Availability | Reliability |
|---|---|---|
| PID A6 odometer | Added to J1979 around 2019. Some 2019+ vehicles (notably EU, many US 2021+). Most older cars: **unsupported** | Read from the ECU; strong when present |
| PID 21 / 4D (distance and time with MIL on) | Most 2005+ cars | Only grows while the MIL is on |
| PID 31 / 4E / 30 (since codes cleared) | Most 2005+ cars | Resets on code clearing or battery disconnect; caps at 65,535 km |
| PID 7F (total engine run time) | Mainly diesel / heavy-duty / some hybrids | Strong when present |
| Mode 09 IUPR ignition-cycle counter | US 2005+ and many EU cars | Resets only on ECU reflash/replacement, caps at 65,535 |
| Cluster / ECM / TCM / ABS / BCM stored mileage | **Manufacturer-specific** UDS identifiers, often different per model year and ECU supplier. Some need an extended session or security access, which CFD-420Finder deliberately does not use | Strong *if* the identifier is right. Marked *unverified* because the mapping is user-supplied |
| Service book, invoices, MOT/inspection records, history reports | User-entered | As good as the documents |

What the analysis therefore **can** do: flag *inconsistencies* between
independent sources (module copy higher than the dashboard, mileage going
backwards in records, distance counters that exceed the odometer, implausible
ratios of starts or engine hours to distance) and weight them transparently.

What it **cannot** do:
* Prove that mileage is genuine. A professional rollback that also rewrites
  module copies, combined with forged paperwork, leaves no trace in this data.
* Prove tampering on its own. Instrument cluster replacements, ECU swaps,
  long storage, and data entry errors all produce similar patterns. Every
  finding lists the innocent explanations to check.
* Read protected data. Many brands keep odometer copies behind security access.
  Use dealer tools (ODIS, ISTA, Xentry, Techstream, IDS/FDRS…) for a definitive read.

The **coverage %** shows how much of the strongest evidence could be evaluated. A
score of 0 with low coverage is reported as *Insufficient data*, never as "OK".

## Manufacturer notes (generic behaviour)

| Group | Typical behaviour |
|---|---|
| VW/Audi/Skoda/Seat | EOBD complete. Cluster/ECU mileage via UDS on 2008+, often in a protected session. TCM often answers generic OBD |
| BMW/Mini | Generic OBD via gateway. Mileage is stored in several modules; reads usually need BMW tools |
| Mercedes | Good generic engine data. Modules behind the gateway need Xentry |
| Ford | MS-CAN comfort bus not on pins 6/14 (STN2120 needed for MS-CAN). Generic engine data good |
| GM | SW-CAN on pin 1 (STN2120). Older GM uses J1850 VPW (Build A) |
| Toyota/Lexus | Good generic data including hybrid SoC. Pre-2008 US models often ISO 9141/KWP |
| Honda | Pre-2006 many ISO 9141. Some models slow to answer multi-PID requests |
| Hyundai/Kia | Good generic data. Some odometer PIDs (A6) on recent models |
| Indian market (Maruti, Tata, Mahindra…) | BS-VI (2020+) cars generally CAN with EOBD-like data. Pre-2017 cars may only partially implement OBD |
| JDM imports | May use KWP or proprietary pins. Some answer nothing generically |

## Platform

* Web Serial: desktop Chrome/Edge/Opera only (no Firefox, Safari, iOS or
  Android Chrome). The app needs the real adapter; there is no simulator.
* Data lives per browser profile; clearing site data deletes it (export first).
* The passphrase gate on GitHub Pages is a convenience lock, not server-side
  security; the repository is public.
