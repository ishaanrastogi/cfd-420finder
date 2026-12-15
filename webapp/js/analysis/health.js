// =============================================================================
//  Vehicle health report: groups every finding into systems and grades each.
//  Grades: good | attention | fault | critical | unavailable
//  "unavailable" is used whenever the vehicle does not give us the data - it
//  is never shown as "good".
// =============================================================================
import { SEVERITY_RANK } from '../obd/dtc.js';
import { readinessSummary } from '../obd/readiness.js';

const GRADE_ORDER = ['unavailable', 'good', 'attention', 'fault', 'critical'];
const worse = (a, b) => (GRADE_ORDER.indexOf(a) >= GRADE_ORDER.indexOf(b) ? a : b);
const sevToGrade = (s) => ({ critical: 'critical', high: 'fault', medium: 'attention', low: 'attention' }[s] ?? 'attention');

const SECTION_MATCH = {
  engine: (sys) => /^Engine|Fuel|Air intake/.test(sys),
  transmission: (sys) => /Transmission/.test(sys),
  emissions: (sys) => /Emissions/.test(sys),
  sensors: (sys) => /sensor|O2|throttle|Vehicle speed/i.test(sys),
  electrical: (sys) => /Electrical/.test(sys),
  ecu: (sys) => /ECU/.test(sys),
  chassis: (sys) => /Chassis|Body/.test(sys),
};

/**
 * @param {object} s scan snapshot (see app.js buildSnapshot)
 */
export function buildHealthReport(s) {
  const dtcs = [...(s.dtcs?.stored?.codes ?? []), ...(s.dtcs?.pending?.codes ?? []), ...(s.dtcs?.permanent?.codes ?? [])];
  const live = s.liveFindings ?? [];
  const sections = {
    engine: { title: 'Engine', grade: 'unavailable', items: [] },
    transmission: { title: 'Transmission', grade: 'unavailable', items: [] },
    emissions: { title: 'Emissions & readiness', grade: 'unavailable', items: [] },
    sensors: { title: 'Sensors', grade: 'unavailable', items: [] },
    electrical: { title: 'Electrical & charging', grade: 'unavailable', items: [] },
    ecu: { title: 'ECU communication', grade: 'unavailable', items: [] },
    chassis: { title: 'Chassis & body (generic codes only)', grade: 'unavailable', items: [] },
  };
  const put = (key, grade, text, kind = 'finding') => {
    const sec = sections[key];
    sec.grade = sec.grade === 'unavailable' ? grade : worse(sec.grade, grade);
    sec.items.push({ grade, text, kind });
  };

  // ---- ECU communication
  if (s.link?.up || s.ecus?.length) {
    put('ecu', 'good', `${s.ecus.length} module(s) answered via ${s.link?.protocol ?? 'unknown protocol'}: ${s.ecus.map((e) => e.name).join(', ')}.`, 'data');
    const st = s.stats;
    if (st && st.requests > 20) {
      const errRate = st.errors / st.requests;
      if (errRate > 0.1) put('ecu', 'attention', `${Math.round(errRate * 100)} % of requests failed. Check the connector fit and wiring, and look for electrical noise.`);
      else put('ecu', 'good', `Link quality good (${st.requests} requests, ${st.errors} errors).`, 'data');
    }
    if (s.vehicleInfo?.vinByEcu) {
      const vins = new Set(Object.values(s.vehicleInfo.vinByEcu));
      if (vins.size > 1) put('ecu', 'attention', `Modules report different VINs (${[...vins].join(', ')}). A module may have been replaced from another vehicle.`);
    }
  }

  // ---- DTCs into sections
  for (const d of dtcs) {
    const grade = d.kind === 'pending' ? (SEVERITY_RANK[d.severity] >= 4 ? 'fault' : 'attention') : sevToGrade(d.severity);
    const text = `${d.code} (${d.kind}): ${d.title}`;
    let placed = false;
    for (const [key, match] of Object.entries(SECTION_MATCH)) {
      if (match(d.system)) { put(key, grade, text, 'dtc'); placed = true; break; }
    }
    if (!placed) {
      const k = d.code[0] === 'U' ? 'ecu' : d.code[0] === 'P' ? (/^P0[789]/.test(d.code) ? 'transmission' : 'engine') : 'chassis';
      put(k, grade, text, 'dtc');
    }
  }

  // ---- live findings
  for (const f of live) {
    for (const [key, match] of Object.entries(SECTION_MATCH)) {
      if (match(f.system)) { put(key, sevToGrade(f.severity), `${f.title}: ${f.evidence}`, 'live'); break; }
    }
  }

  // ---- readiness / MIL
  const ms = s.monitorStatus;
  if (ms) {
    const r = readinessSummary(ms);
    put('emissions', r.level === 'good' ? 'good' : 'attention', r.text, 'data');
    if (ms.mil) put('emissions', 'fault', 'Check-engine light (MIL) is commanded ON.');
    else put('emissions', 'good', 'Check-engine light (MIL) is off.', 'data');
    if (ms.mil && !(s.dtcs?.stored?.codes?.length)) put('emissions', 'attention', 'MIL is on but no stored codes were returned. Some codes may be held in a module that does not report through generic OBD.');
  }
  if (s.dtcs?.permanent && !s.dtcs.permanent.supported) put('emissions', 'unavailable', 'Permanent DTCs (Mode 0A) not supported. This is normal before about 2010.', 'data');

  // ---- transmission data presence
  const tcm = s.ecus?.find((e) => /Transmission/.test(e.name));
  if (tcm) put('transmission', 'good', `Transmission module present (${tcm.key}) and answering generic OBD requests.`, 'data');
  else if (sections.transmission.grade === 'unavailable') {
    sections.transmission.items.push({ grade: 'unavailable', kind: 'data', text: 'No transmission module answered generic OBD. Many vehicles keep transmission data in manufacturer-specific diagnostics only.' });
  }

  // ---- sensors: positive evidence from live data
  const latest = s.latest ?? {};
  const sensorOk = ['ect', 'iat', 'maf', 'map', 'tps', 'o2v_B1S1', 'o2l_B1S1', 'speed'].filter((k) => latest[k]);
  if (sensorOk.length) put('sensors', 'good', `Reporting plausible values: ${sensorOk.map((k) => latest[k].label).join(', ')}.`, 'data');

  // ---- engine positive evidence
  if (latest.rpm) put('engine', 'good', `Engine data live (RPM ${latest.rpm.value}${latest.ect ? `, coolant ${latest.ect.value} °C` : ''}).`, 'data');

  // ---- electrical
  const volts = latest.ecu_v?.value ?? s.voltage;
  if (volts) {
    const running = latest.rpm?.value > 400;
    const ok = running ? volts >= 13.0 && volts <= 15.0 : volts >= 12.2;
    if (ok) put('electrical', 'good', `System voltage ${volts.toFixed(2)} V ${running ? '(engine running)' : '(engine off)'}.`, 'data');
  }

  // ---- overall
  let overall = 'good';
  let known = 0;
  for (const sec of Object.values(sections)) {
    if (sec.grade !== 'unavailable') { known++; overall = worse(overall, sec.grade); }
  }
  if (!known) overall = 'unavailable';
  const counts = {
    critical: dtcs.filter((d) => d.severity === 'critical').length + live.filter((f) => f.severity === 'critical').length,
    dtcs: dtcs.length,
    live: live.length,
  };
  return { overall, sections, counts, generatedAt: new Date().toISOString() };
}

export const GRADE_LABEL = {
  good: 'Good', attention: 'Needs attention', fault: 'Fault present', critical: 'Critical', unavailable: 'Not available',
};
