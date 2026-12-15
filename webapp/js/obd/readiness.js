// =============================================================================
//  Readiness monitors (Mode 01 PID 01 and PID 41).
// =============================================================================
const CONTINUOUS = ['Misfire', 'Fuel system', 'Comprehensive components'];
const SPARK = ['Catalyst', 'Heated catalyst', 'Evaporative system', 'Secondary air system', 'A/C refrigerant', 'Oxygen sensor', 'Oxygen sensor heater', 'EGR / VVT system'];
const DIESEL = ['NMHC catalyst', 'NOx / SCR aftertreatment', null, 'Boost pressure', null, 'Exhaust gas sensor', 'Particulate filter (DPF)', 'EGR / VVT system'];

/**
 * @param {number[]} d 4 data bytes of PID 01
 * @returns {{mil:boolean, dtcCount:number, ignition:'spark'|'compression', monitors:{name, type, available, complete}[]}}
 */
export function decodeMonitorStatus(d) {
  const [A, B, C, D] = d;
  const compression = !!(B & 0x08);
  const monitors = [];
  CONTINUOUS.forEach((name, i) => {
    const available = !!(B & (1 << i));
    if (available) monitors.push({ name, type: 'continuous', available, complete: !(B & (1 << (i + 4))) });
  });
  (compression ? DIESEL : SPARK).forEach((name, i) => {
    if (!name) return;
    const available = !!(C & (1 << i));
    if (available) monitors.push({ name, type: 'non-continuous', available, complete: !(D & (1 << i)) });
  });
  return { mil: !!(A & 0x80), dtcCount: A & 0x7f, ignition: compression ? 'compression' : 'spark', monitors };
}

/** Plain-language summary of readiness. */
export function readinessSummary(status) {
  if (!status) return { level: 'unknown', text: 'Readiness data not available from this vehicle.' };
  const incomplete = status.monitors.filter((m) => !m.complete);
  if (!status.monitors.length) return { level: 'unknown', text: 'The ECU reports no supported monitors.' };
  if (!incomplete.length) return { level: 'good', text: 'All supported emission monitors have completed their self-tests.' };
  const nonCat = incomplete.filter((m) => m.type === 'non-continuous').length;
  return {
    level: incomplete.length > 1 ? 'warn' : 'attention',
    text: `${incomplete.length} monitor(s) not ready: ${incomplete.map((m) => m.name).join(', ')}. ` +
      (nonCat > 1
        ? 'Several incomplete monitors usually mean fault codes were cleared or the battery was disconnected recently. That is common after repairs, but it can also hide faults before a sale.'
        : 'One incomplete monitor is often normal (e.g. EVAP needs specific conditions).'),
  };
}
