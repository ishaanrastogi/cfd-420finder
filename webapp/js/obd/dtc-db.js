// =============================================================================
//  Diagnostic Trouble Code knowledge base (generic SAE J2012 codes).
//
//  Severity scale:
//    critical - stop driving / risk of engine damage or safety issue
//    high     - repair soon; may damage catalyst or cause breakdown
//    medium   - repair at next opportunity; drivability/emissions impact
//    low      - minor / monitoring; little immediate impact
//
//  Manufacturer-specific codes (P1xxx, P3xxx, B/C/U 1xxx-3xxx...) are NOT
//  in this table: they are explained by category only and flagged as needing
//  the manufacturer's service information. Nothing is invented for them.
// =============================================================================

/** @typedef {{t:string, sys:string, sev:'critical'|'high'|'medium'|'low', ex:string, checks:string[]}} DtcInfo */

/** @type {Record<string, DtcInfo>} */
export const DTC_DB = {};
const add = (code, t, sys, sev, ex, checks) => { DTC_DB[code] = { t, sys, sev, ex, checks }; };

// ---------------------------------------------------------------- fuel & air
add('P0010', 'Camshaft position actuator circuit (bank 1, intake)', 'Engine – valve timing', 'medium',
  'The engine computer cannot properly drive the variable valve timing solenoid on bank 1.',
  ['Check VVT solenoid connector and wiring', 'Measure solenoid resistance against spec', 'Check oil level and condition (VVT relies on clean oil)']);
add('P0011', 'Camshaft timing over-advanced or system performance (bank 1, intake)', 'Engine – valve timing', 'medium',
  'The intake camshaft is not where the computer commanded it to be.',
  ['Check engine oil level, grade and condition', 'Inspect VVT solenoid screen for debris', 'Check timing chain stretch / timing marks']);
add('P0012', 'Camshaft timing over-retarded (bank 1, intake)', 'Engine – valve timing', 'medium',
  'The intake camshaft is lagging behind its commanded position.',
  ['Check oil level/pressure', 'Inspect VVT solenoid and phaser', 'Check timing chain wear']);
add('P0014', 'Camshaft timing over-advanced (bank 1, exhaust)', 'Engine – valve timing', 'medium',
  'The exhaust camshaft is not following the commanded timing.',
  ['Check oil level and condition', 'Test exhaust VVT solenoid', 'Check timing chain']);
add('P0016', 'Crankshaft/camshaft position correlation (bank 1, sensor A)', 'Engine – valve timing', 'high',
  'The crank and cam sensor signals do not line up as expected. Often a stretched timing chain or jumped belt.',
  ['Check timing chain/belt alignment', 'Inspect cam and crank sensors and reluctor rings', 'Check oil condition and VVT operation']);
add('P0017', 'Crankshaft/camshaft position correlation (bank 1, sensor B)', 'Engine – valve timing', 'high',
  'Crank and exhaust cam signals disagree.', ['Check timing chain/belt', 'Inspect cam sensor B', 'Check VVT system']);
add('P0030', 'O2 sensor heater control circuit (bank 1 sensor 1)', 'Emissions – O2 sensor', 'medium',
  'The heater inside the upstream oxygen sensor is not working, so the sensor is slow to become active.',
  ['Check O2 sensor heater fuse', 'Measure heater resistance', 'Inspect connector and wiring']);
add('P0036', 'O2 sensor heater control circuit (bank 1 sensor 2)', 'Emissions – O2 sensor', 'low',
  'Downstream oxygen sensor heater circuit fault.', ['Check heater fuse', 'Measure heater resistance', 'Inspect wiring near exhaust']);
add('P0068', 'MAP/MAF – throttle position correlation', 'Air intake', 'medium',
  'Measured airflow does not match what the throttle opening suggests. Often a vacuum leak or dirty sensor.',
  ['Check for intake/vacuum leaks', 'Clean or test MAF sensor', 'Inspect throttle body']);
add('P0087', 'Fuel rail/system pressure too low', 'Fuel system', 'high',
  'Fuel pressure is below what the engine needs. Can cause stalling or power loss.',
  ['Check fuel filter (especially diesel)', 'Test fuel pump and pressure regulator', 'Check for fuel leaks and fuel level']);
add('P0088', 'Fuel rail/system pressure too high', 'Fuel system', 'high',
  'Fuel pressure is above the allowed range.', ['Check pressure regulator / metering valve', 'Check rail pressure sensor', 'Check return line']);
add('P0089', 'Fuel pressure regulator performance', 'Fuel system', 'medium',
  'Fuel pressure is not following the regulator command.', ['Test pressure regulator', 'Check fuel pressure sensor', 'Check filter']);
add('P0093', 'Fuel system leak detected – large leak', 'Fuel system', 'critical',
  'A large fuel pressure drop was detected. Fuel leaks are a fire risk.',
  ['STOP: inspect for fuel leaks before running the engine', 'Check high-pressure lines and injectors', 'Check rail pressure sensor']);
add('P0100', 'Mass air flow (MAF) circuit malfunction', 'Air intake', 'medium',
  'The air-flow sensor signal is missing or invalid.', ['Inspect MAF connector', 'Check MAF power/ground', 'Test or replace MAF']);
add('P0101', 'Mass air flow (MAF) range/performance', 'Air intake', 'medium',
  'Air-flow reading is implausible for the engine conditions.', ['Check air filter and intake ducts for leaks', 'Clean MAF with MAF cleaner', 'Compare MAF g/s at idle to expected value']);
add('P0102', 'Mass air flow (MAF) circuit low input', 'Air intake', 'medium',
  'MAF signal voltage is too low.', ['Check connector and wiring for open circuit', 'Check 5 V/12 V supply', 'Test MAF']);
add('P0103', 'Mass air flow (MAF) circuit high input', 'Air intake', 'medium',
  'MAF signal voltage is too high.', ['Check for short to voltage', 'Test MAF']);
add('P0106', 'MAP sensor range/performance', 'Air intake', 'medium',
  'Manifold pressure reading is implausible.', ['Check vacuum hose to MAP sensor', 'Compare MAP to baro with key on/engine off', 'Check for vacuum leaks']);
add('P0107', 'MAP sensor circuit low', 'Air intake', 'medium', 'MAP signal too low.', ['Check 5 V reference and wiring', 'Test MAP sensor']);
add('P0108', 'MAP sensor circuit high', 'Air intake', 'medium', 'MAP signal too high.', ['Check wiring for short to voltage', 'Test MAP sensor']);
add('P0110', 'Intake air temperature circuit malfunction', 'Air intake', 'low', 'IAT sensor signal invalid.', ['Inspect IAT connector', 'Measure sensor resistance vs temperature']);
add('P0112', 'Intake air temperature circuit low', 'Air intake', 'low', 'IAT reads implausibly hot (short).', ['Check for shorted wiring', 'Test IAT sensor']);
add('P0113', 'Intake air temperature circuit high', 'Air intake', 'low', 'IAT reads implausibly cold (open circuit).', ['Check connector is seated', 'Test IAT sensor']);
add('P0115', 'Engine coolant temperature circuit malfunction', 'Engine – cooling', 'medium',
  'The coolant temperature sensor signal is invalid. Fan and fuelling may misbehave.', ['Inspect ECT connector', 'Test ECT sensor resistance']);
add('P0116', 'Engine coolant temperature range/performance', 'Engine – cooling', 'medium',
  'Coolant temperature reading is implausible.', ['Compare ECT with an IR thermometer', 'Check thermostat', 'Test ECT sensor']);
add('P0117', 'Engine coolant temperature circuit low', 'Engine – cooling', 'medium', 'ECT reads too hot (short).', ['Check wiring', 'Test ECT sensor']);
add('P0118', 'Engine coolant temperature circuit high', 'Engine – cooling', 'medium', 'ECT reads too cold (open).', ['Check connector', 'Test ECT sensor']);
add('P0120', 'Throttle position sensor A circuit', 'Engine – throttle', 'high',
  'Throttle position signal fault. The car may enter limp mode.', ['Inspect throttle body connector', 'Check TPS signal sweep', 'Check 5 V reference']);
add('P0121', 'Throttle position sensor A range/performance', 'Engine – throttle', 'high', 'TPS signal implausible.', ['Check throttle body', 'Check TPS wiring']);
add('P0122', 'Throttle position sensor A circuit low', 'Engine – throttle', 'high', 'TPS signal too low.', ['Check wiring for open/short to ground']);
add('P0123', 'Throttle position sensor A circuit high', 'Engine – throttle', 'high', 'TPS signal too high.', ['Check wiring for short to voltage']);
add('P0125', 'Insufficient coolant temperature for closed-loop fuel control', 'Engine – cooling', 'low',
  'The engine takes too long to warm up. Usually a thermostat stuck open.', ['Check thermostat', 'Check coolant level', 'Test ECT sensor']);
add('P0128', 'Coolant thermostat (coolant temp below regulating temperature)', 'Engine – cooling', 'low',
  'Engine does not reach normal operating temperature in time. Most often a thermostat stuck open.',
  ['Replace/inspect thermostat', 'Check coolant level', 'Verify ECT reading']);
add('P0171', 'System too lean (bank 1)', 'Fuel system', 'medium',
  'The engine is getting too much air or too little fuel on bank 1, and the computer has reached its correction limit.',
  ['Check for vacuum/intake leaks after the MAF', 'Clean/test MAF sensor', 'Check fuel pressure and filter', 'Check for exhaust leaks before the O2 sensor']);
add('P0172', 'System too rich (bank 1)', 'Fuel system', 'medium',
  'Too much fuel or too little air on bank 1.', ['Check for leaking injectors', 'Check fuel pressure regulator', 'Check MAF and air filter', 'Check purge valve stuck open']);
add('P0174', 'System too lean (bank 2)', 'Fuel system', 'medium',
  'Lean condition on bank 2.', ['Check for vacuum leaks', 'Clean/test MAF', 'Check fuel pressure']);
add('P0175', 'System too rich (bank 2)', 'Fuel system', 'medium', 'Rich condition on bank 2.', ['Check injectors', 'Check fuel pressure', 'Check MAF']);
add('P0190', 'Fuel rail pressure sensor circuit', 'Fuel system', 'high', 'Fuel rail pressure sensor signal fault.', ['Inspect sensor connector', 'Check 5 V reference', 'Test sensor']);
add('P0217', 'Engine overheat condition', 'Engine – cooling', 'critical',
  'The engine has overheated. Continued driving can warp the cylinder head or destroy the engine.',
  ['STOP the engine and let it cool', 'Check coolant level (only when cold)', 'Check cooling fan, water pump, radiator and thermostat', 'Check for head gasket failure (white smoke, coolant loss)']);
add('P0218', 'Transmission fluid over-temperature', 'Transmission', 'high', 'Transmission is too hot.', ['Check transmission fluid level/condition', 'Check transmission cooler', 'Avoid towing/heavy load']);
add('P0219', 'Engine over-speed condition', 'Engine', 'high', 'Engine exceeded its maximum RPM.', ['Check for mis-shifts', 'Review driving history']);
add('P0230', 'Fuel pump primary circuit', 'Fuel system', 'high', 'Fuel pump control circuit fault. May cause no-start.', ['Check fuel pump relay and fuse', 'Check pump wiring']);
add('P0234', 'Turbo/supercharger overboost', 'Air intake – boost', 'high', 'Boost pressure exceeded the limit.', ['Check wastegate/actuator', 'Check boost control solenoid', 'Check boost pressure sensor']);
add('P0299', 'Turbo/supercharger underboost', 'Air intake – boost', 'medium',
  'The turbo is not producing the expected boost.', ['Check for boost leaks (hoses, intercooler)', 'Check wastegate/VGT actuator', 'Inspect turbo for shaft play']);

// injector circuits P0201-P0212
for (let c = 1; c <= 12; c++) {
  add(`P02${String(c).padStart(2, '0')}`, `Injector circuit malfunction – cylinder ${c}`, 'Fuel system – injectors', 'high',
    `The engine computer detected an electrical fault in the fuel injector circuit for cylinder ${c}. That cylinder may misfire.`,
    [`Inspect injector ${c} connector and wiring`, 'Measure injector resistance', 'Swap injector with another cylinder to see if the fault follows']);
}

// ---------------------------------------------------------------- ignition / misfire
add('P0300', 'Random/multiple cylinder misfire detected', 'Engine – ignition', 'high',
  'Several cylinders are misfiring. Unburnt fuel can overheat and destroy the catalytic converter. If the MIL is flashing, reduce load immediately.',
  ['Check spark plugs and ignition coils', 'Check for vacuum leaks', 'Check fuel pressure and injector operation', 'Do a compression test']);
for (let c = 1; c <= 12; c++) {
  add(`P03${String(c).padStart(2, '0')}`, `Cylinder ${c} misfire detected`, 'Engine – ignition', 'high',
    `Cylinder ${c} is not firing properly. A misfiring cylinder wastes fuel and can damage the catalytic converter.`,
    [`Swap the ignition coil of cylinder ${c} with a neighbour and see if the misfire moves`, `Inspect the spark plug of cylinder ${c}`, `Check injector ${c}`, 'Compression/leak-down test if coil and plug are fine']);
}
add('P0325', 'Knock sensor 1 circuit (bank 1)', 'Engine – ignition', 'medium', 'Knock sensor signal fault; the engine may retard timing and lose power.', ['Inspect knock sensor wiring', 'Check sensor torque', 'Test sensor']);
add('P0327', 'Knock sensor 1 circuit low (bank 1)', 'Engine – ignition', 'medium', 'Knock sensor signal low.', ['Check wiring', 'Test sensor']);
add('P0335', 'Crankshaft position sensor A circuit', 'Engine – ignition', 'critical',
  'The crankshaft position signal is missing. The engine may stall or not start.', ['Inspect crank sensor connector and wiring', 'Check reluctor ring', 'Test/replace crank sensor']);
add('P0336', 'Crankshaft position sensor A range/performance', 'Engine – ignition', 'high', 'Crank signal is erratic.', ['Check sensor gap and reluctor ring', 'Check wiring for chafing']);
add('P0340', 'Camshaft position sensor A circuit (bank 1)', 'Engine – ignition', 'high', 'Camshaft position signal missing.', ['Inspect cam sensor and wiring', 'Check timing']);
add('P0341', 'Camshaft position sensor A range/performance (bank 1)', 'Engine – ignition', 'high', 'Cam signal erratic.', ['Check sensor', 'Check timing chain/belt']);
for (let c = 1; c <= 12; c++) {
  add(`P03${50 + c}`, `Ignition coil ${String.fromCharCode(64 + c)} primary/secondary circuit`, 'Engine – ignition', 'high',
    `Electrical fault in ignition coil ${String.fromCharCode(64 + c)} (usually cylinder ${c}).`,
    ['Inspect coil connector', 'Swap coil with another cylinder', 'Check coil supply and driver circuit']);
}
add('P0380', 'Glow plug/heater circuit A', 'Engine – diesel starting', 'medium', 'Glow plug circuit fault; hard cold starts.', ['Test glow plugs', 'Check glow plug relay/module']);

// ---------------------------------------------------------------- emissions
add('P0400', 'Exhaust gas recirculation (EGR) flow malfunction', 'Emissions – EGR', 'medium', 'EGR flow is not as expected.', ['Check EGR valve for carbon build-up', 'Check EGR passages', 'Test EGR valve operation']);
add('P0401', 'EGR flow insufficient', 'Emissions – EGR', 'medium', 'Too little exhaust gas is being recirculated, often due to carbon clogging.', ['Clean EGR valve and passages', 'Check EGR vacuum/solenoid', 'Check DPFE/position sensor']);
add('P0402', 'EGR flow excessive', 'Emissions – EGR', 'medium', 'EGR valve may be stuck open (rough idle).', ['Check EGR valve stuck open', 'Check control solenoid']);
add('P0403', 'EGR control circuit', 'Emissions – EGR', 'medium', 'EGR solenoid circuit fault.', ['Check EGR wiring and connector']);
add('P0404', 'EGR circuit range/performance', 'Emissions – EGR', 'medium', 'EGR valve position not matching command.', ['Check EGR valve', 'Check position sensor']);
add('P0410', 'Secondary air injection system', 'Emissions – secondary air', 'low', 'Secondary air system fault (cold-start emissions).', ['Check air pump and fuse', 'Check check-valve and hoses']);
add('P0420', 'Catalyst system efficiency below threshold (bank 1)', 'Emissions – catalyst', 'medium',
  'The catalytic converter on bank 1 is not cleaning the exhaust well enough. Often an aged converter, but O2 sensors or exhaust leaks can also cause it.',
  ['Check for exhaust leaks', 'Check upstream and downstream O2 sensor operation', 'Fix any misfire or fuel-trim faults first', 'Test catalyst (temperature difference / back-pressure)']);
add('P0430', 'Catalyst system efficiency below threshold (bank 2)', 'Emissions – catalyst', 'medium',
  'The catalytic converter on bank 2 is not cleaning the exhaust well enough.', ['Check exhaust leaks', 'Check O2 sensors', 'Test catalyst']);
add('P0440', 'Evaporative emission (EVAP) system malfunction', 'Emissions – EVAP', 'low', 'A fault in the fuel-vapour recovery system.', ['Check fuel cap', 'Check EVAP hoses', 'Smoke-test EVAP system']);
add('P0441', 'EVAP incorrect purge flow', 'Emissions – EVAP', 'low', 'Purge flow is not as expected.', ['Test purge valve', 'Check EVAP lines']);
add('P0442', 'EVAP system small leak detected', 'Emissions – EVAP', 'low', 'A small fuel-vapour leak was found.', ['Check/replace fuel cap seal', 'Smoke-test EVAP system']);
add('P0446', 'EVAP vent control circuit', 'Emissions – EVAP', 'low', 'Vent valve circuit fault.', ['Check vent valve and wiring', 'Check for blocked vent filter']);
add('P0455', 'EVAP system large leak detected', 'Emissions – EVAP', 'low', 'A large fuel-vapour leak, often a loose fuel cap.', ['Check fuel cap is tight', 'Inspect EVAP hoses', 'Smoke test']);
add('P0456', 'EVAP system very small leak detected', 'Emissions – EVAP', 'low', 'A very small vapour leak.', ['Check fuel cap', 'Smoke test']);
add('P0496', 'EVAP high purge flow', 'Emissions – EVAP', 'medium', 'Purge valve may be stuck open (hard starting after refuel).', ['Test purge valve for leak-through']);

// O2 sensors P0130-P0167 (SAE numbering is decimal: B1S1 130-135, B1S2 136-141, ...)
const O2_SENSORS = [[130, 'bank 1 sensor 1', 'upstream'], [136, 'bank 1 sensor 2', 'downstream'], [142, 'bank 1 sensor 3', 'downstream'],
  [150, 'bank 2 sensor 1', 'upstream'], [156, 'bank 2 sensor 2', 'downstream'], [162, 'bank 2 sensor 3', 'downstream']];
const O2_TYPES = ['circuit malfunction', 'circuit low voltage', 'circuit high voltage', 'slow response', 'no activity detected', 'heater circuit'];
for (const [base, loc, pos] of O2_SENSORS) {
  O2_TYPES.forEach((type, i) => {
    add(`P0${base + i}`, `O2 sensor ${type} (${loc})`, 'Emissions – O2 sensor', pos === 'upstream' ? 'medium' : 'low',
      `The ${pos} oxygen sensor (${loc}) reports a ${type}. ${pos === 'upstream' ? 'This sensor controls fuel mixture, so fuel economy and emissions suffer.' : 'This sensor monitors the catalytic converter.'}`,
      ['Inspect sensor connector and wiring (heat damage near exhaust)', 'Check for exhaust leaks near the sensor', 'Watch the sensor live data: a warm narrow-band sensor should switch between about 0.1 and 0.9 V', 'Replace the sensor if it is slow or dead']);
  });
}

// ---------------------------------------------------------------- speed / idle
add('P0500', 'Vehicle speed sensor malfunction', 'Vehicle speed', 'medium', 'Vehicle speed signal missing. Can affect speedometer, shifting and ABS.', ['Check VSS / wheel speed sensor wiring', 'Check ABS module data']);
add('P0505', 'Idle air control system malfunction', 'Engine – idle', 'medium', 'Idle speed control not working as commanded.', ['Clean throttle body/IAC', 'Check for vacuum leaks']);
add('P0506', 'Idle control system RPM lower than expected', 'Engine – idle', 'low', 'Idle is too low.', ['Clean throttle body', 'Check for restrictions']);
add('P0507', 'Idle control system RPM higher than expected', 'Engine – idle', 'low', 'Idle is too high; usually a vacuum leak.', ['Check for vacuum leaks', 'Clean throttle body']);
add('P0520', 'Engine oil pressure sensor/switch circuit', 'Engine – lubrication', 'high', 'Oil pressure sensor circuit fault. Verify real oil pressure before driving.', ['Check oil level', 'Check sensor wiring', 'Verify oil pressure with a mechanical gauge']);
add('P0521', 'Engine oil pressure sensor range/performance', 'Engine – lubrication', 'high', 'Oil pressure reading implausible.', ['Verify oil pressure mechanically', 'Check oil level/grade']);
add('P0522', 'Engine oil pressure sensor low voltage', 'Engine – lubrication', 'high', 'Oil pressure sensor signal low.', ['Check oil level', 'Verify oil pressure mechanically', 'Check sensor wiring']);
add('P0524', 'Engine oil pressure too low', 'Engine – lubrication', 'critical',
  'The engine has low oil pressure. Running the engine can destroy bearings within minutes.', ['STOP the engine', 'Check oil level', 'Verify oil pressure with a mechanical gauge before driving']);
add('P0562', 'System voltage low', 'Electrical – charging', 'medium', 'Supply voltage to the computer is too low.', ['Test battery', 'Test alternator output (13.5–14.8 V running)', 'Check battery terminals and grounds']);
add('P0563', 'System voltage high', 'Electrical – charging', 'medium', 'Supply voltage too high; can damage electronics.', ['Test alternator/regulator', 'Check battery']);

// ---------------------------------------------------------------- computer / outputs
add('P0600', 'Serial communication link malfunction', 'ECU communication', 'medium', 'Internal communication fault in the engine computer.', ['Check ECU power/grounds', 'Check for related U-codes']);
add('P0601', 'Internal control module memory checksum error', 'ECU', 'high', 'The engine computer found corrupted memory. The ECU may need reprogramming or replacement.', ['Check battery voltage stability', 'Consult dealer for reprogramming']);
add('P0603', 'Internal control module keep-alive memory error', 'ECU', 'low', 'ECU lost its learned memory (often after battery disconnect).', ['Check battery and ECU fuse', 'Clear only after repair; re-check']);
add('P0606', 'Control module processor fault', 'ECU', 'high', 'The engine computer reports an internal processor fault.', ['Check ECU power and grounds', 'Check for software updates', 'ECU replacement may be needed']);
add('P0627', 'Fuel pump control circuit open', 'Fuel system', 'high', 'Fuel pump control circuit is open.', ['Check fuel pump module/wiring', 'Check fuses']);
add('P0641', 'Sensor reference voltage A circuit open', 'ECU', 'high', 'A shared 5 V sensor supply is faulty; several sensors may read wrong.', ['Look for a shorted sensor on the shared 5 V circuit', 'Check wiring harness']);
add('P0650', 'Malfunction indicator lamp (MIL) control circuit', 'ECU', 'low', 'The check-engine lamp circuit itself is faulty.', ['Check cluster lamp circuit']);
add('P0670', 'Glow plug module control circuit', 'Engine – diesel starting', 'medium', 'Glow plug module circuit fault.', ['Check glow plug module and wiring']);

// ---------------------------------------------------------------- transmission
add('P0700', 'Transmission control system malfunction', 'Transmission', 'medium',
  'The transmission computer has stored its own fault. Read the TCM codes for details.', ['Read codes from the transmission module', 'Check transmission fluid level/condition']);
add('P0705', 'Transmission range sensor circuit (PRNDL)', 'Transmission', 'medium', 'Gear selector position signal fault.', ['Check range sensor adjustment and wiring']);
add('P0715', 'Input/turbine speed sensor circuit', 'Transmission', 'medium', 'Input speed sensor fault; harsh shifts possible.', ['Check sensor and wiring', 'Check fluid']);
add('P0720', 'Output speed sensor circuit', 'Transmission', 'medium', 'Output speed sensor fault.', ['Check sensor and wiring']);
add('P0730', 'Incorrect gear ratio', 'Transmission', 'high', 'The transmission is slipping or in the wrong gear.', ['Check fluid level and condition', 'Check solenoids', 'Transmission specialist inspection']);
add('P0740', 'Torque converter clutch circuit', 'Transmission', 'medium', 'Torque converter clutch circuit fault.', ['Check TCC solenoid and wiring', 'Check fluid']);
add('P0741', 'Torque converter clutch stuck off', 'Transmission', 'medium', 'Torque converter clutch is not locking.', ['Check fluid', 'Test TCC solenoid']);
add('P0750', 'Shift solenoid A malfunction', 'Transmission', 'medium', 'Shift solenoid A fault; shifting problems likely.', ['Check solenoid and wiring', 'Check fluid']);
add('P0755', 'Shift solenoid B malfunction', 'Transmission', 'medium', 'Shift solenoid B fault.', ['Check solenoid and wiring']);
add('P0776', 'Pressure control solenoid B performance / stuck off', 'Transmission', 'high', 'Line pressure control problem; slipping possible.', ['Check fluid level/condition', 'Test pressure control solenoid']);
add('P0841', 'Transmission fluid pressure sensor/switch A range', 'Transmission', 'medium', 'Fluid pressure switch reading implausible.', ['Check fluid level', 'Check pressure switch']);
add('P0868', 'Transmission fluid pressure low', 'Transmission', 'high', 'Transmission line pressure too low.', ['Check fluid level', 'Check pump/filter']);

// ---------------------------------------------------------------- diesel aftertreatment / P2 generic
add('P2002', 'Diesel particulate filter efficiency below threshold (bank 1)', 'Emissions – DPF', 'medium', 'The DPF is not trapping soot properly (possibly cracked or removed).', ['Inspect DPF', 'Check DPF differential pressure sensor']);
add('P2004', 'Intake manifold runner control stuck open (bank 1)', 'Air intake', 'low', 'Intake runner/swirl flap stuck open.', ['Check runner actuator and linkage']);
add('P2096', 'Post-catalyst fuel trim system too lean (bank 1)', 'Fuel system', 'medium', 'The downstream O2 sensor sees a lean mixture after the catalyst.', ['Check exhaust leaks', 'Check upstream O2 sensor', 'Check fuel trims']);
add('P2097', 'Post-catalyst fuel trim system too rich (bank 1)', 'Fuel system', 'medium', 'The downstream sensor sees a rich mixture.', ['Check upstream O2 sensor', 'Check injectors']);
add('P2101', 'Throttle actuator control motor circuit range/performance', 'Engine – throttle', 'high', 'Electronic throttle motor not responding properly; limp mode likely.', ['Clean throttle body', 'Check throttle motor wiring']);
add('P2135', 'Throttle/pedal position sensor A/B voltage correlation', 'Engine – throttle', 'high', 'The two throttle position signals disagree. The car will limit power for safety.', ['Check throttle body connector', 'Replace throttle body if signals diverge']);
add('P2138', 'Accelerator pedal position sensor D/E voltage correlation', 'Engine – throttle', 'high', 'The two pedal sensor signals disagree.', ['Check pedal connector', 'Replace pedal assembly if needed']);
add('P2187', 'System too lean at idle (bank 1)', 'Fuel system', 'medium', 'Lean mixture at idle; typical of a vacuum leak.', ['Check PCV and vacuum hoses', 'Check intake gaskets']);
add('P2188', 'System too rich at idle (bank 1)', 'Fuel system', 'medium', 'Rich mixture at idle.', ['Check purge valve', 'Check injectors']);
add('P2195', 'O2 sensor signal stuck lean (bank 1 sensor 1)', 'Emissions – O2 sensor', 'medium', 'Upstream O2/AFR sensor stuck lean.', ['Check exhaust leaks', 'Check vacuum leaks', 'Test sensor']);
add('P2196', 'O2 sensor signal stuck rich (bank 1 sensor 1)', 'Emissions – O2 sensor', 'medium', 'Upstream O2/AFR sensor stuck rich.', ['Check fuel pressure', 'Test sensor']);
add('P2263', 'Turbo/supercharger boost system performance', 'Air intake – boost', 'medium', 'Boost not tracking the command.', ['Check boost hoses', 'Check actuator', 'Check turbo']);
add('P242F', 'Diesel particulate filter restriction – ash accumulation', 'Emissions – DPF', 'high', 'The DPF is filled with ash that regeneration cannot burn off.', ['DPF cleaning or replacement', 'Check oil consumption']);
add('P2463', 'Diesel particulate filter restriction – soot accumulation', 'Emissions – DPF', 'high', 'Soot load too high; regeneration needed.', ['Perform a sustained motorway drive or workshop regeneration', 'Check DPF pressure sensor']);

// ---------------------------------------------------------------- network (U) generic
add('U0001', 'High-speed CAN communication bus', 'ECU communication', 'high', 'Fault on the main CAN bus.', ['Check CAN wiring and terminating resistors (~60 Ω across pins 6–14)', 'Check for a module pulling the bus down']);
add('U0073', 'Control module communication bus A off', 'ECU communication', 'high', 'A module went "bus off" (stopped communicating) on bus A.', ['Check CAN wiring', 'Check module power/grounds']);
add('U0100', 'Lost communication with engine control module (ECM/PCM)', 'ECU communication', 'high', 'Another module could not hear the engine computer.', ['Check ECM power, ground and fuses', 'Check CAN wiring to ECM']);
add('U0101', 'Lost communication with transmission control module (TCM)', 'ECU communication', 'high', 'The transmission computer stopped communicating.', ['Check TCM power/ground', 'Check CAN wiring']);
add('U0121', 'Lost communication with ABS control module', 'ECU communication', 'high', 'The ABS module stopped communicating; ABS/ESP may be disabled.', ['Check ABS fuse and connector', 'Check CAN wiring']);
add('U0140', 'Lost communication with body control module (BCM)', 'ECU communication', 'medium', 'The body control module is not communicating.', ['Check BCM power/ground', 'Check CAN wiring']);
add('U0151', 'Lost communication with restraints control module (airbag)', 'ECU communication', 'high', 'Airbag module not communicating; airbags may not deploy.', ['Check airbag module fuse/connector (follow SRS safety procedure)']);
add('U0155', 'Lost communication with instrument panel cluster (IPC)', 'ECU communication', 'medium', 'The instrument cluster is not communicating. (Relevant to odometer data.)', ['Check cluster power/ground', 'Check CAN wiring behind the dash']);
add('U0401', 'Invalid data received from ECM/PCM', 'ECU communication', 'medium', 'A module received implausible data from the engine computer.', ['Check ECM codes first', 'Check software levels']);

// ---------------------------------------------------------------- chassis (C) & body (B) generic examples
add('C0035', 'Left front wheel speed sensor circuit', 'Chassis – ABS', 'high', 'Left front wheel speed signal fault; ABS/traction control disabled.', ['Inspect sensor and wiring', 'Check tone ring']);
add('C0040', 'Right front wheel speed sensor circuit', 'Chassis – ABS', 'high', 'Right front wheel speed signal fault.', ['Inspect sensor and wiring', 'Check tone ring']);
add('C0045', 'Left rear wheel speed sensor circuit', 'Chassis – ABS', 'high', 'Left rear wheel speed signal fault.', ['Inspect sensor and wiring']);
add('C0050', 'Right rear wheel speed sensor circuit', 'Chassis – ABS', 'high', 'Right rear wheel speed signal fault.', ['Inspect sensor and wiring']);
add('B0001', 'Driver frontal stage 1 deployment control', 'Body – airbag (SRS)', 'critical', 'Driver airbag circuit fault; the airbag may not deploy.', ['Have the SRS system inspected by a qualified technician', 'Do NOT probe airbag circuits with a multimeter']);
add('B0100', 'Electronic frontal sensor 1', 'Body – airbag (SRS)', 'critical', 'Crash sensor fault; airbags may not deploy correctly.', ['Qualified SRS inspection']);

// ---------------------------------------------------------------- subsystem categories (fallback)
export const SUBSYSTEMS = {
  P: {
    '0': 'Fuel and air metering, auxiliary emission controls', '1': 'Fuel and air metering', '2': 'Fuel and air metering (injector circuit)',
    '3': 'Ignition system or misfire', '4': 'Auxiliary emission controls', '5': 'Vehicle speed, idle control and auxiliary inputs',
    '6': 'Computer and auxiliary outputs', '7': 'Transmission', '8': 'Transmission', '9': 'Transmission',
    'A': 'Hybrid propulsion', 'B': 'Hybrid propulsion', 'C': 'Hybrid propulsion', 'D': 'Reserved', 'E': 'Reserved', 'F': 'Reserved',
  },
  C: { _: 'Chassis (brakes, ABS, steering, suspension)' },
  B: { _: 'Body (airbags, climate, lighting, seats, comfort)' },
  U: { _: 'Network / module communication' },
};
