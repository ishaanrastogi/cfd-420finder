// =============================================================================
//  SAE J1979 / ISO 15031-5 Mode 01 parameter definitions.
//  Each PID: bytes (response data length), name, and decode(d) -> channel list.
//  A channel is { key, label, value, unit, min?, max?, text? }.
//  Formulas follow the public J1979 definitions (see docs/04-limitations.md for
//  the caveats). Values are NEVER synthesised: if a module does not report a
//  PID it is shown as "not supported".
// =============================================================================

const u16 = (d, i = 0) => (d[i] << 8) | d[i + 1];
const pct = (a) => (a * 100) / 255;
const trim = (a) => (a - 128) * 100 / 128;
const temp = (a) => a - 40;
const r = (v, n = 1) => Math.round(v * 10 ** n) / 10 ** n;

const single = (key, label, unit, fn, min, max, decimals = 1) =>
  (d) => [{ key, label, unit, value: r(fn(d), decimals), min, max }];

const FUEL_STATUS = {
  0: 'Off / not reported', 1: 'Open loop: engine still warming up', 2: 'Closed loop: using O2 sensor feedback (normal)',
  4: 'Open loop: high load or deceleration (normal)', 8: 'Open loop: SYSTEM FAULT detected',
  16: 'Closed loop: FAULT in at least one O2 sensor',
};

const OBD_STANDARDS = {
  1: 'OBD-II (CARB)', 2: 'OBD (US EPA)', 3: 'OBD and OBD-II', 4: 'OBD-I', 5: 'Not OBD compliant', 6: 'EOBD (Europe)',
  7: 'EOBD and OBD-II', 8: 'EOBD and OBD', 9: 'EOBD, OBD and OBD-II', 10: 'JOBD (Japan)', 11: 'JOBD and OBD-II',
  12: 'JOBD and EOBD', 13: 'JOBD, EOBD and OBD-II', 17: 'EMD', 18: 'EMD+', 19: 'HD OBD-C', 20: 'HD OBD',
  21: 'WWH OBD', 23: 'HD EOBD-I', 24: 'HD EOBD-I N', 25: 'HD EOBD-II', 26: 'HD EOBD-II N', 28: 'OBDBr-1',
  29: 'OBDBr-2', 30: 'KOBD (Korea)', 31: 'IOBD I (India)', 32: 'IOBD II (India)', 33: 'HD EOBD-VI',
};

const FUEL_TYPES = {
  0: 'Not available', 1: 'Petrol/Gasoline', 2: 'Methanol', 3: 'Ethanol', 4: 'Diesel', 5: 'LPG', 6: 'CNG',
  7: 'Propane', 8: 'Electric', 9: 'Bifuel petrol', 10: 'Bifuel methanol', 11: 'Bifuel ethanol', 12: 'Bifuel LPG',
  13: 'Bifuel CNG', 14: 'Bifuel propane', 15: 'Bifuel electric', 16: 'Bifuel electric+combustion',
  17: 'Hybrid petrol', 18: 'Hybrid ethanol', 19: 'Hybrid diesel', 20: 'Hybrid electric',
  21: 'Hybrid electric+combustion', 22: 'Hybrid regenerative', 23: 'Bifuel diesel',
};

// O2 sensor location tables
const O2_LOC_13 = ['B1S1', 'B1S2', 'B1S3', 'B1S4', 'B2S1', 'B2S2', 'B2S3', 'B2S4'];
const O2_LOC_1D = ['B1S1', 'B1S2', 'B2S1', 'B2S2', 'B3S1', 'B3S2', 'B4S1', 'B4S2'];

function narrowO2(n) {
  const loc = O2_LOC_13[n];
  return {
    bytes: 2, cat: 'O2 sensors', name: `O2 sensor ${loc} (narrow-band)`,
    decode: (d) => {
      const ch = [{ key: `o2v_${loc}`, label: `O2 ${loc} voltage`, unit: 'V', value: r(d[0] / 200, 3), min: 0, max: 1.275 }];
      if (d[1] !== 0xFF) ch.push({ key: `o2t_${loc}`, label: `O2 ${loc} short-term trim`, unit: '%', value: r(trim(d[1])), min: -100, max: 99.2 });
      return ch;
    },
  };
}
function wideO2V(n) {
  const loc = O2_LOC_1D[n];
  return {
    bytes: 4, cat: 'O2 sensors', name: `O2 sensor ${loc} (wide-band, voltage)`,
    decode: (d) => [
      { key: `o2l_${loc}`, label: `O2 ${loc} lambda`, unit: 'λ', value: r((2 / 65536) * u16(d, 0), 3), min: 0, max: 2 },
      { key: `o2wv_${loc}`, label: `O2 ${loc} voltage`, unit: 'V', value: r((8 / 65536) * u16(d, 2), 3), min: 0, max: 8 },
    ],
  };
}
function wideO2C(n) {
  const loc = O2_LOC_1D[n];
  return {
    bytes: 4, cat: 'O2 sensors', name: `O2 sensor ${loc} (wide-band, current)`,
    decode: (d) => [
      { key: `o2l_${loc}`, label: `O2 ${loc} lambda`, unit: 'λ', value: r((2 / 65536) * u16(d, 0), 3), min: 0, max: 2 },
      { key: `o2c_${loc}`, label: `O2 ${loc} current`, unit: 'mA', value: r(u16(d, 2) / 256 - 128, 2), min: -128, max: 128 },
    ],
  };
}
const catTemp = (pid, loc) => ({
  bytes: 2, cat: 'Emissions', name: `Catalyst temperature ${loc}`,
  decode: single(`cat_${loc}`, `Catalyst temp ${loc}`, '°C', (d) => u16(d) / 10 - 40, -40, 1000),
});

/** @type {Record<number, {bytes:number, name:string, cat:string, decode:(d:number[])=>any[], live?:boolean, special?:boolean}>} */
export const PIDS = {
  0x01: { bytes: 4, cat: 'Status', name: 'Monitor status since DTCs cleared', special: true, decode: () => [] },
  0x02: { bytes: 2, cat: 'Status', name: 'DTC that caused freeze frame', special: true, decode: () => [] },
  0x03: {
    bytes: 2, cat: 'Fuel system', name: 'Fuel system status', live: true,
    decode: (d) => {
      const ch = [{ key: 'fuelsys1', label: 'Fuel system 1', unit: '', value: d[0], text: FUEL_STATUS[d[0]] ?? `Code ${d[0]}` }];
      if (d[1]) ch.push({ key: 'fuelsys2', label: 'Fuel system 2', unit: '', value: d[1], text: FUEL_STATUS[d[1]] ?? `Code ${d[1]}` });
      return ch;
    },
  },
  0x04: { bytes: 1, cat: 'Engine', name: 'Calculated engine load', live: true, decode: single('load', 'Engine load', '%', (d) => pct(d[0]), 0, 100) },
  0x05: { bytes: 1, cat: 'Engine', name: 'Engine coolant temperature', live: true, decode: single('ect', 'Coolant temp', '°C', (d) => temp(d[0]), -40, 215, 0) },
  0x06: { bytes: 1, cat: 'Fuel system', name: 'Short-term fuel trim, bank 1', live: true, decode: single('stft1', 'STFT bank 1', '%', (d) => trim(d[0]), -100, 99.2) },
  0x07: { bytes: 1, cat: 'Fuel system', name: 'Long-term fuel trim, bank 1', live: true, decode: single('ltft1', 'LTFT bank 1', '%', (d) => trim(d[0]), -100, 99.2) },
  0x08: { bytes: 1, cat: 'Fuel system', name: 'Short-term fuel trim, bank 2', live: true, decode: single('stft2', 'STFT bank 2', '%', (d) => trim(d[0]), -100, 99.2) },
  0x09: { bytes: 1, cat: 'Fuel system', name: 'Long-term fuel trim, bank 2', live: true, decode: single('ltft2', 'LTFT bank 2', '%', (d) => trim(d[0]), -100, 99.2) },
  0x0A: { bytes: 1, cat: 'Fuel system', name: 'Fuel pressure (gauge)', live: true, decode: single('fp', 'Fuel pressure', 'kPa', (d) => d[0] * 3, 0, 765, 0) },
  0x0B: { bytes: 1, cat: 'Air intake', name: 'Intake manifold absolute pressure', live: true, decode: single('map', 'Manifold pressure', 'kPa', (d) => d[0], 0, 255, 0) },
  0x0C: { bytes: 2, cat: 'Engine', name: 'Engine speed', live: true, decode: single('rpm', 'Engine RPM', 'rpm', (d) => u16(d) / 4, 0, 16383, 0) },
  0x0D: { bytes: 1, cat: 'Vehicle', name: 'Vehicle speed', live: true, decode: single('speed', 'Vehicle speed', 'km/h', (d) => d[0], 0, 255, 0) },
  0x0E: { bytes: 1, cat: 'Engine', name: 'Ignition timing advance', live: true, decode: single('timing', 'Timing advance', '° BTDC', (d) => d[0] / 2 - 64, -64, 63.5) },
  0x0F: { bytes: 1, cat: 'Air intake', name: 'Intake air temperature', live: true, decode: single('iat', 'Intake air temp', '°C', (d) => temp(d[0]), -40, 215, 0) },
  0x10: { bytes: 2, cat: 'Air intake', name: 'Mass air flow rate', live: true, decode: single('maf', 'MAF', 'g/s', (d) => u16(d) / 100, 0, 655.35, 2) },
  0x11: { bytes: 1, cat: 'Engine', name: 'Throttle position', live: true, decode: single('tps', 'Throttle position', '%', (d) => pct(d[0]), 0, 100) },
  0x12: {
    bytes: 1, cat: 'Emissions', name: 'Commanded secondary air status', live: true,
    decode: (d) => [{ key: 'secair', label: 'Secondary air', unit: '', value: d[0], text: { 1: 'Upstream', 2: 'Downstream of catalyst', 4: 'Outside atmosphere / off', 8: 'Pump commanded on for diagnostics' }[d[0]] ?? `Code ${d[0]}` }],
  },
  0x13: {
    bytes: 1, cat: 'O2 sensors', name: 'O2 sensors present (2 banks)',
    decode: (d) => [{ key: 'o2present', label: 'O2 sensors present', unit: '', value: d[0], text: O2_LOC_13.filter((_, i) => d[0] & (1 << i)).join(', ') || 'none' }],
  },
  0x14: narrowO2(0), 0x15: narrowO2(1), 0x16: narrowO2(2), 0x17: narrowO2(3),
  0x18: narrowO2(4), 0x19: narrowO2(5), 0x1A: narrowO2(6), 0x1B: narrowO2(7),
  0x1C: {
    bytes: 1, cat: 'Status', name: 'OBD standard this vehicle conforms to',
    decode: (d) => [{ key: 'obdstd', label: 'OBD standard', unit: '', value: d[0], text: OBD_STANDARDS[d[0]] ?? `Code ${d[0]}` }],
  },
  0x1D: {
    bytes: 1, cat: 'O2 sensors', name: 'O2 sensors present (4 banks)',
    decode: (d) => [{ key: 'o2present4', label: 'O2 sensors present', unit: '', value: d[0], text: O2_LOC_1D.filter((_, i) => d[0] & (1 << i)).join(', ') || 'none' }],
  },
  0x1E: { bytes: 1, cat: 'Vehicle', name: 'Auxiliary input status (PTO)', decode: (d) => [{ key: 'pto', label: 'Power take-off', unit: '', value: d[0] & 1, text: d[0] & 1 ? 'Active' : 'Inactive' }] },
  0x1F: { bytes: 2, cat: 'Engine', name: 'Run time since engine start', live: true, decode: single('runtime', 'Run time since start', 's', (d) => u16(d), 0, 65535, 0) },
  0x21: { bytes: 2, cat: 'Mileage', name: 'Distance travelled with MIL on', decode: single('dist_mil', 'Distance with MIL on', 'km', (d) => u16(d), 0, 65535, 0) },
  0x22: { bytes: 2, cat: 'Fuel system', name: 'Fuel rail pressure (relative to manifold)', live: true, decode: single('frp_rel', 'Fuel rail pressure (rel.)', 'kPa', (d) => u16(d) * 0.079, 0, 5177) },
  0x23: { bytes: 2, cat: 'Fuel system', name: 'Fuel rail gauge pressure (diesel / GDI)', live: true, decode: single('frp', 'Fuel rail pressure', 'kPa', (d) => u16(d) * 10, 0, 655350, 0) },
  0x24: wideO2V(0), 0x25: wideO2V(1), 0x26: wideO2V(2), 0x27: wideO2V(3),
  0x28: wideO2V(4), 0x29: wideO2V(5), 0x2A: wideO2V(6), 0x2B: wideO2V(7),
  0x2C: { bytes: 1, cat: 'Emissions', name: 'Commanded EGR', live: true, decode: single('egr_cmd', 'Commanded EGR', '%', (d) => pct(d[0]), 0, 100) },
  0x2D: { bytes: 1, cat: 'Emissions', name: 'EGR error', live: true, decode: single('egr_err', 'EGR error', '%', (d) => trim(d[0]), -100, 99.2) },
  0x2E: { bytes: 1, cat: 'Emissions', name: 'Commanded evaporative purge', live: true, decode: single('evap_purge', 'EVAP purge', '%', (d) => pct(d[0]), 0, 100) },
  0x2F: { bytes: 1, cat: 'Fuel system', name: 'Fuel tank level input', live: true, decode: single('fuel_level', 'Fuel level', '%', (d) => pct(d[0]), 0, 100) },
  0x30: { bytes: 1, cat: 'Mileage', name: 'Warm-ups since DTCs cleared', decode: single('warmups', 'Warm-ups since codes cleared', '', (d) => d[0], 0, 255, 0) },
  0x31: { bytes: 2, cat: 'Mileage', name: 'Distance travelled since DTCs cleared', decode: single('dist_clr', 'Distance since codes cleared', 'km', (d) => u16(d), 0, 65535, 0) },
  0x32: { bytes: 2, cat: 'Emissions', name: 'EVAP system vapour pressure', decode: single('evap_p', 'EVAP vapour pressure', 'Pa', (d) => ((u16(d) << 16) >> 16) / 4, -8192, 8192) },
  0x33: { bytes: 1, cat: 'Air intake', name: 'Absolute barometric pressure', live: true, decode: single('baro', 'Barometric pressure', 'kPa', (d) => d[0], 0, 255, 0) },
  0x34: wideO2C(0), 0x35: wideO2C(1), 0x36: wideO2C(2), 0x37: wideO2C(3),
  0x38: wideO2C(4), 0x39: wideO2C(5), 0x3A: wideO2C(6), 0x3B: wideO2C(7),
  0x3C: catTemp(0x3C, 'B1S1'), 0x3D: catTemp(0x3D, 'B2S1'), 0x3E: catTemp(0x3E, 'B1S2'), 0x3F: catTemp(0x3F, 'B2S2'),
  0x41: { bytes: 4, cat: 'Status', name: 'Monitor status this drive cycle', special: true, decode: () => [] },
  0x42: { bytes: 2, cat: 'Electrical', name: 'Control module voltage', live: true, decode: single('ecu_v', 'Control module voltage', 'V', (d) => u16(d) / 1000, 0, 65.535, 2) },
  0x43: { bytes: 2, cat: 'Engine', name: 'Absolute load value', live: true, decode: single('absload', 'Absolute load', '%', (d) => u16(d) * 100 / 255, 0, 25700) },
  0x44: { bytes: 2, cat: 'Fuel system', name: 'Commanded air-fuel equivalence ratio', live: true, decode: single('lambda_cmd', 'Commanded lambda', 'λ', (d) => u16(d) * 2 / 65536, 0, 2, 3) },
  0x45: { bytes: 1, cat: 'Engine', name: 'Relative throttle position', live: true, decode: single('tps_rel', 'Relative throttle', '%', (d) => pct(d[0]), 0, 100) },
  0x46: { bytes: 1, cat: 'Vehicle', name: 'Ambient air temperature', live: true, decode: single('ambient', 'Ambient temp', '°C', (d) => temp(d[0]), -40, 215, 0) },
  0x47: { bytes: 1, cat: 'Engine', name: 'Absolute throttle position B', live: true, decode: single('tps_b', 'Throttle B', '%', (d) => pct(d[0]), 0, 100) },
  0x48: { bytes: 1, cat: 'Engine', name: 'Absolute throttle position C', live: true, decode: single('tps_c', 'Throttle C', '%', (d) => pct(d[0]), 0, 100) },
  0x49: { bytes: 1, cat: 'Engine', name: 'Accelerator pedal position D', live: true, decode: single('app_d', 'Accelerator pedal D', '%', (d) => pct(d[0]), 0, 100) },
  0x4A: { bytes: 1, cat: 'Engine', name: 'Accelerator pedal position E', live: true, decode: single('app_e', 'Accelerator pedal E', '%', (d) => pct(d[0]), 0, 100) },
  0x4B: { bytes: 1, cat: 'Engine', name: 'Accelerator pedal position F', live: true, decode: single('app_f', 'Accelerator pedal F', '%', (d) => pct(d[0]), 0, 100) },
  0x4C: { bytes: 1, cat: 'Engine', name: 'Commanded throttle actuator', live: true, decode: single('tac', 'Commanded throttle', '%', (d) => pct(d[0]), 0, 100) },
  0x4D: { bytes: 2, cat: 'Mileage', name: 'Time run with MIL on', decode: single('time_mil', 'Time with MIL on', 'min', (d) => u16(d), 0, 65535, 0) },
  0x4E: { bytes: 2, cat: 'Mileage', name: 'Time since DTCs cleared', decode: single('time_clr', 'Time since codes cleared', 'min', (d) => u16(d), 0, 65535, 0) },
  0x51: { bytes: 1, cat: 'Vehicle', name: 'Fuel type', decode: (d) => [{ key: 'fueltype', label: 'Fuel type', unit: '', value: d[0], text: FUEL_TYPES[d[0]] ?? `Code ${d[0]}` }] },
  0x52: { bytes: 1, cat: 'Fuel system', name: 'Ethanol fuel %', live: true, decode: single('ethanol', 'Ethanol content', '%', (d) => pct(d[0]), 0, 100) },
  0x53: { bytes: 2, cat: 'Emissions', name: 'Absolute EVAP vapour pressure', decode: single('evap_abs', 'EVAP abs. pressure', 'kPa', (d) => u16(d) / 200, 0, 327.675, 2) },
  0x54: { bytes: 2, cat: 'Emissions', name: 'EVAP vapour pressure (wide)', decode: single('evap_w', 'EVAP pressure', 'Pa', (d) => u16(d) - 32767, -32767, 32768, 0) },
  0x55: { bytes: 2, cat: 'Fuel system', name: 'Short-term secondary O2 trim, bank 1/3', live: true, decode: single('stso2_1', 'Short-term sec. O2 trim B1', '%', (d) => trim(d[0]), -100, 99.2) },
  0x56: { bytes: 2, cat: 'Fuel system', name: 'Long-term secondary O2 trim, bank 1/3', live: true, decode: single('ltso2_1', 'Long-term sec. O2 trim B1', '%', (d) => trim(d[0]), -100, 99.2) },
  0x57: { bytes: 2, cat: 'Fuel system', name: 'Short-term secondary O2 trim, bank 2/4', live: true, decode: single('stso2_2', 'Short-term sec. O2 trim B2', '%', (d) => trim(d[0]), -100, 99.2) },
  0x58: { bytes: 2, cat: 'Fuel system', name: 'Long-term secondary O2 trim, bank 2/4', live: true, decode: single('ltso2_2', 'Long-term sec. O2 trim B2', '%', (d) => trim(d[0]), -100, 99.2) },
  0x59: { bytes: 2, cat: 'Fuel system', name: 'Fuel rail absolute pressure', live: true, decode: single('frp_abs', 'Fuel rail abs. pressure', 'kPa', (d) => u16(d) * 10, 0, 655350, 0) },
  0x5A: { bytes: 1, cat: 'Engine', name: 'Relative accelerator pedal position', live: true, decode: single('app_rel', 'Relative pedal', '%', (d) => pct(d[0]), 0, 100) },
  0x5B: { bytes: 1, cat: 'Electrical', name: 'Hybrid battery pack remaining life', live: true, decode: single('hv_soc', 'Hybrid battery remaining', '%', (d) => pct(d[0]), 0, 100) },
  0x5C: { bytes: 1, cat: 'Engine', name: 'Engine oil temperature', live: true, decode: single('oil_t', 'Oil temperature', '°C', (d) => temp(d[0]), -40, 210, 0) },
  0x5D: { bytes: 2, cat: 'Fuel system', name: 'Fuel injection timing', live: true, decode: single('inj_timing', 'Injection timing', '°', (d) => u16(d) / 128 - 210, -210, 301.992, 2) },
  0x5E: { bytes: 2, cat: 'Fuel system', name: 'Engine fuel rate', live: true, decode: single('fuel_rate', 'Fuel rate', 'L/h', (d) => u16(d) / 20, 0, 3276.75, 2) },
  0x5F: { bytes: 1, cat: 'Status', name: 'Emission requirements', decode: (d) => [{ key: 'emreq', label: 'Emission requirements', unit: '', value: d[0], text: `Code ${d[0]}` }] },
  0x61: { bytes: 1, cat: 'Engine', name: "Driver's demand engine torque", live: true, decode: single('tq_demand', 'Driver demand torque', '%', (d) => d[0] - 125, -125, 130, 0) },
  0x62: { bytes: 1, cat: 'Engine', name: 'Actual engine torque', live: true, decode: single('tq_actual', 'Actual engine torque', '%', (d) => d[0] - 125, -125, 130, 0) },
  0x63: { bytes: 2, cat: 'Engine', name: 'Engine reference torque', decode: single('tq_ref', 'Reference torque', 'Nm', (d) => u16(d), 0, 65535, 0) },
  0x67: {
    bytes: 3, cat: 'Engine', name: 'Engine coolant temperature sensors', live: true,
    decode: (d) => {
      const ch = [];
      if (d[0] & 1) ch.push({ key: 'ect_s1', label: 'Coolant sensor 1', unit: '°C', value: temp(d[1]), min: -40, max: 215 });
      if (d[0] & 2) ch.push({ key: 'ect_s2', label: 'Coolant sensor 2', unit: '°C', value: temp(d[2]), min: -40, max: 215 });
      return ch;
    },
  },
  0x68: {
    bytes: 3, cat: 'Air intake', name: 'Intake air temperature sensors', live: true,
    decode: (d) => {
      const ch = [];
      if (d[0] & 1) ch.push({ key: 'iat_s1', label: 'Intake air sensor 1', unit: '°C', value: temp(d[1]), min: -40, max: 215 });
      if (d[0] & 2) ch.push({ key: 'iat_s2', label: 'Intake air sensor 2', unit: '°C', value: temp(d[2]), min: -40, max: 215 });
      return ch;
    },
  },
  0x7F: {
    bytes: 13, cat: 'Mileage', name: 'Engine run time (total / idle / PTO)',
    decode: (d) => {
      const u32 = (i) => ((d[i] << 24) >>> 0) + (d[i + 1] << 16) + (d[i + 2] << 8) + d[i + 3];
      const ch = [];
      if (d[0] & 1) ch.push({ key: 'eng_hours', label: 'Total engine run time', unit: 'h', value: r(u32(1) / 3600, 1) });
      if (d[0] & 2) ch.push({ key: 'idle_hours', label: 'Total idle run time', unit: 'h', value: r(u32(5) / 3600, 1) });
      return ch;
    },
  },
  0xA2: { bytes: 2, cat: 'Fuel system', name: 'Cylinder fuel rate', live: true, decode: single('cyl_fuel', 'Cylinder fuel rate', 'mg/stroke', (d) => u16(d) / 32, 0, 2048, 2) },
  0xA4: {
    bytes: 4, cat: 'Transmission', name: 'Transmission actual gear', live: true,
    decode: (d) => {
      if (!(d[0] & 0x02)) return [];
      const gear = d[1] >> 4;
      const ch = [{ key: 'gear', label: 'Actual gear', unit: '', value: gear, text: gear === 0 ? 'Neutral/Park' : `Gear ${gear}` }];
      ch.push({ key: 'gear_ratio', label: 'Gear ratio', unit: ':1', value: r(u16(d, 2) / 1000, 3) });
      return ch;
    },
  },
  0xA6: {
    bytes: 4, cat: 'Mileage', name: 'Odometer (ECU-reported, J1979 PID A6)',
    decode: (d) => [{ key: 'odometer', label: 'Odometer (ECU)', unit: 'km', value: r((((d[0] << 24) >>> 0) + (d[1] << 16) + (d[2] << 8) + d[3]) / 10, 1) }],
  },
};

// PIDs that are polled continuously on the dashboard, in priority order.
export const FAST_PIDS = [0x0C, 0x0D, 0x04, 0x11, 0x05, 0x10, 0x0B, 0x06, 0x07];

/** Decode a supported-PID bitmap response (PIDs 00/20/40/...). */
export function decodeSupportBitmap(basePid, d) {
  const out = [];
  for (let i = 0; i < 32; i++) {
    const byte = d[i >> 3];
    if (byte & (0x80 >> (i & 7))) out.push(basePid + i + 1);
  }
  return out;
}

/** Parse a Mode 01 positive response body (after 0x41) that may hold several PIDs. */
export function parseMode01(body) {
  const out = new Map();
  let i = 0;
  while (i < body.length) {
    const pid = body[i];
    const def = PIDS[pid];
    const len = def?.bytes ?? (pid % 0x20 === 0 ? 4 : null);
    if (len == null || i + 1 + len > body.length) break;   // unknown length: stop safely
    out.set(pid, body.slice(i + 1, i + 1 + len));
    i += 1 + len;
  }
  return out;
}

export function decodePid(pid, data) {
  const def = PIDS[pid];
  if (!def || def.special) return [];
  try { return def.decode(data); } catch { return []; }
}

export { FUEL_STATUS, FUEL_TYPES, OBD_STANDARDS };
