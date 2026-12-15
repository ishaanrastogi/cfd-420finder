// =============================================================================
//  Meter Rollback Detection - transparent evidence scoring.
//
//  PRINCIPLES
//  * Standard OBD-II has NO universal odometer. PID A6 exists only on some
//    newer vehicles (roughly 2019+ in some markets). Cluster/ECU odometer
//    copies need manufacturer-specific reads that differ by brand.
//  * The output is a SUSPICION level with every contributing check listed,
//    never a verdict. A score of 0 means "no inconsistency found in the data
//    available", not "mileage verified".
//  * Every data source is labelled: verified (read from the car via a
//    standard), unverified (manufacturer read using a user-supplied mapping),
//    reported (typed in by the user from documents), or unavailable.
// =============================================================================

export const MI_TO_KM = 1.609344;
const DAY = 86400000;
const fmtKm = (km) => `${Math.round(km).toLocaleString('en-GB')} km`;

export const OBSERVATIONS = [
  { id: 'pedals', label: 'Pedal rubbers worn smooth or replaced with new ones' },
  { id: 'wheel', label: 'Steering wheel shiny / worn leather or replaced' },
  { id: 'seat', label: "Driver's seat bolster heavily worn or torn" },
  { id: 'cluster', label: 'Instrument cluster screws/clips show tool marks, or cluster misaligned' },
  { id: 'sticker', label: 'Service sticker / oil-change label mileage higher than the dashboard' },
  { id: 'docs', label: 'Service book pages missing, or stamps look recent / same ink' },
  { id: 'gearknob', label: 'Gear knob or switchgear worn more than the mileage suggests' },
];

/**
 * @param {object} input
 * @param {{km:number, date:string}|null} input.dashboard      user reading of the cluster today
 * @param {{supported:boolean, km?:number}} input.ecuOdometer  PID A6
 * @param {{module:string, label:string, km:number, mapping:'verified'|'community'|'user'}[]} input.manufacturer
 * @param {{date:string, km:number, source:string}[]} input.records
 * @param {{year?:number, firstRegistration?:string}} input.vehicle
 * @param {{distSinceClear?:number, distMil?:number, warmups?:number, timeSinceClear?:number, engineHours?:number}} input.pids
 * @param {{ignitionCycles?:number}|null} input.iupr
 * @param {{ecu?:string, user?:string, byEcu?:Record<string,string>}} input.vin
 * @param {string[]} input.observations
 * @param {string} [input.today]
 */
export function analyseRollback(input) {
  const checks = [];
  const sources = [];
  const today = input.today ? new Date(input.today) : new Date();
  const dash = input.dashboard?.km > 0 ? input.dashboard.km : null;

  const add = (c) => { checks.push({ points: 0, ...c }); };

  // ------------------------------------------------------------ data sources
  sources.push(dash != null
    ? { name: 'Dashboard odometer (entered by inspector)', status: 'reported', value: fmtKm(dash) }
    : { name: 'Dashboard odometer (entered by inspector)', status: 'unavailable', value: 'Not entered' });
  if (input.ecuOdometer?.supported && input.ecuOdometer.km != null) sources.push({ name: 'ECU odometer – OBD PID A6', status: 'verified', value: fmtKm(input.ecuOdometer.km) });
  else sources.push({ name: 'ECU odometer – OBD PID A6', status: 'unavailable', value: 'Not supported by this vehicle (common before ~2019)' });
  for (const m of input.manufacturer ?? []) {
    sources.push({ name: `${m.label} (${m.module}) – manufacturer read`, status: 'unverified', value: fmtKm(m.km) });
  }
  if (!(input.manufacturer ?? []).length) sources.push({ name: 'Module odometer copies (cluster, ECM, TCM, ABS, BCM)', status: 'unavailable', value: 'No manufacturer profile configured' });
  const recs = (input.records ?? []).filter((r) => r.km > 0 && r.date).map((r) => ({ ...r, t: new Date(r.date).getTime() })).sort((a, b) => a.t - b.t);
  sources.push(recs.length
    ? { name: 'Service / inspection history', status: 'reported', value: `${recs.length} record(s)` }
    : { name: 'Service / inspection history', status: 'unavailable', value: 'None entered' });
  const p = input.pids ?? {};
  sources.push(p.distSinceClear != null ? { name: 'Distance since codes cleared – PID 31', status: 'verified', value: fmtKm(p.distSinceClear) } : { name: 'Distance since codes cleared – PID 31', status: 'unavailable', value: 'Not supported' });
  sources.push(input.iupr?.ignitionCycles != null ? { name: 'Ignition-cycle counter – Mode 09 IUPR', status: 'verified', value: `${input.iupr.ignitionCycles.toLocaleString('en-GB')} cycles` } : { name: 'Ignition-cycle counter – Mode 09 IUPR', status: 'unavailable', value: 'Not supported' });
  sources.push(p.engineHours != null ? { name: 'Total engine run time – PID 7F', status: 'verified', value: `${p.engineHours} h` } : { name: 'Total engine run time – PID 7F', status: 'unavailable', value: 'Not supported (mostly diesel/heavy-duty)' });

  // ------------------------------------------------------------ 1. ECU odometer vs dashboard
  if (input.ecuOdometer?.supported && input.ecuOdometer.km != null && dash != null) {
    const ecu = input.ecuOdometer.km;
    const diff = ecu - dash;
    const tol = Math.max(100, dash * 0.01);
    if (Math.abs(diff) <= tol) add({ id: 'ecu_vs_dash', title: 'ECU odometer matches dashboard', status: 'consistent', weight: 45, evidence: `ECU ${fmtKm(ecu)} vs dashboard ${fmtKm(dash)}`, explanation: 'The engine ECU’s own odometer value agrees with the instrument cluster within tolerance.' });
    else if (diff > 0) add({ id: 'ecu_vs_dash', title: 'ECU odometer is HIGHER than dashboard', status: 'inconsistent', weight: 45, points: 45, evidence: `ECU ${fmtKm(ecu)} vs dashboard ${fmtKm(dash)} (difference ${fmtKm(diff)})`, explanation: 'The ECU reports more distance than the cluster shows. That is the classic pattern after a cluster-only rollback. A legitimately replaced cluster can cause the same pattern, so ask for the replacement invoice.' });
    else add({ id: 'ecu_vs_dash', title: 'ECU odometer is LOWER than dashboard', status: 'inconsistent', weight: 25, points: 20, evidence: `ECU ${fmtKm(ecu)} vs dashboard ${fmtKm(dash)}`, explanation: 'The ECU reports less distance than the cluster. This usually points to a replaced/second-hand ECU rather than rollback, but it means the ECU cannot confirm the mileage.' });
  } else {
    add({ id: 'ecu_vs_dash', title: 'ECU odometer vs dashboard', status: 'unavailable', weight: 45, evidence: !input.ecuOdometer?.supported ? 'PID A6 not supported' : 'Dashboard reading not entered', explanation: 'Cannot compare. This is the strongest check, so its absence greatly limits the analysis.' });
  }

  // ------------------------------------------------------------ 2. manufacturer module copies
  const mods = (input.manufacturer ?? []).filter((m) => m.km > 0);
  if (mods.length && dash != null) {
    let pts = 0;
    const bad = mods.filter((m) => m.km - dash > Math.max(200, dash * 0.02));
    const low = mods.filter((m) => dash - m.km > Math.max(5000, dash * 0.1));
    if (bad.length) {
      pts = Math.min(45, bad.length * 30) * (bad.every((m) => m.mapping === 'verified') ? 1 : 0.7);
      add({ id: 'modules', title: 'Module(s) store a HIGHER mileage than the dashboard', status: 'inconsistent', weight: 45, points: Math.round(pts), evidence: bad.map((m) => `${m.label}: ${fmtKm(m.km)}`).join('; '), explanation: 'Some control modules keep their own record of distance. A copy that is higher than the cluster is a strong warning sign. The data identifiers used are manufacturer-specific, so the reading should be confirmed with dealer-level tools.' });
    } else add({ id: 'modules', title: 'Module odometer copies not higher than dashboard', status: 'consistent', weight: 45, evidence: mods.map((m) => `${m.label}: ${fmtKm(m.km)}`).join('; '), explanation: 'No stored module distance exceeds the dashboard reading.' });
    if (low.length) add({ id: 'modules_low', title: 'Some modules store much lower mileage', status: 'info', weight: 0, evidence: low.map((m) => `${m.label}: ${fmtKm(m.km)}`).join('; '), explanation: 'Modules often record distance only at specific events (e.g. at a fault), or were replaced. Lower values are not evidence of rollback.' });
  } else add({ id: 'modules', title: 'Module odometer copies', status: 'unavailable', weight: 45, evidence: 'No manufacturer data read', explanation: 'Reading cluster/ECU/TCM/ABS copies needs a manufacturer profile. See Settings → Manufacturer profiles.' });

  // ------------------------------------------------------------ 3. service history chronology
  if (recs.length >= 2) {
    const drops = [];
    for (let i = 1; i < recs.length; i++) if (recs[i].km + 50 < recs[i - 1].km) drops.push([recs[i - 1], recs[i]]);
    if (drops.length) add({ id: 'history_order', title: 'Mileage went DOWN between records', status: 'inconsistent', weight: 40, points: 40, evidence: drops.map(([a, b]) => `${a.date}: ${fmtKm(a.km)} → ${b.date}: ${fmtKm(b.km)}`).join('; '), explanation: 'A later record shows less distance than an earlier one. Check for a typing error in the record first; if the documents really show this, it is a strong rollback indicator.' });
    else add({ id: 'history_order', title: 'Service history mileage always increases', status: 'consistent', weight: 40, evidence: `${recs.length} records in order`, explanation: 'Every record has equal or higher mileage than the one before.' });
  } else add({ id: 'history_order', title: 'Service history chronology', status: 'unavailable', weight: 40, evidence: `${recs.length} record(s)`, explanation: 'At least two dated records are needed.' });

  // ------------------------------------------------------------ 4. dashboard vs last record
  if (recs.length && dash != null) {
    const last = recs.at(-1);
    const maxRec = recs.reduce((m, r) => (r.km > m.km ? r : m), recs[0]);
    if (dash + 50 < maxRec.km) add({ id: 'dash_vs_history', title: 'Dashboard is LOWER than a past record', status: 'inconsistent', weight: 45, points: 45, evidence: `Dashboard ${fmtKm(dash)} < ${maxRec.source || 'record'} ${maxRec.date}: ${fmtKm(maxRec.km)}`, explanation: 'The car shows less distance today than it was documented to have earlier. Unless the cluster was legitimately replaced (with paperwork), this is the strongest documentary sign of rollback.' });
    else add({ id: 'dash_vs_history', title: 'Dashboard is above the latest record', status: 'consistent', weight: 45, evidence: `Dashboard ${fmtKm(dash)} ≥ ${last.date}: ${fmtKm(last.km)}`, explanation: 'Current reading is consistent with the documented history.' });
  } else add({ id: 'dash_vs_history', title: 'Dashboard vs service history', status: 'unavailable', weight: 45, evidence: dash == null ? 'Dashboard not entered' : 'No records', explanation: 'Enter the dashboard reading and service records to enable this check.' });

  // ------------------------------------------------------------ 5. usage-rate plausibility
  const timeline = [...recs];
  if (dash != null) timeline.push({ date: today.toISOString().slice(0, 10), t: today.getTime(), km: dash, source: 'Dashboard today' });
  if (timeline.length >= 3) {
    const rates = [];
    for (let i = 1; i < timeline.length; i++) {
      const years = (timeline[i].t - timeline[i - 1].t) / (365.25 * DAY);
      if (years >= 0.75) rates.push({ from: timeline[i - 1], to: timeline[i], rate: (timeline[i].km - timeline[i - 1].km) / years });
    }
    const drops = [];
    for (let i = 1; i < rates.length; i++) if (rates[i - 1].rate > 8000 && rates[i].rate >= 0 && rates[i].rate < rates[i - 1].rate * 0.25) drops.push([rates[i - 1], rates[i]]);
    if (rates.some((r) => r.rate < 0)) add({ id: 'rate_drop', title: 'Yearly mileage pattern', status: 'info', weight: 0, evidence: rates.map((r) => `${Math.round(r.rate).toLocaleString('en-GB')} km/yr`).join(', '), explanation: 'Not evaluated because the mileage goes backwards between records (see the chronology check).' });
    else if (drops.length) add({ id: 'rate_drop', title: 'Sudden collapse in yearly mileage', status: 'warning', weight: 15, points: 15, evidence: drops.map(([a, b]) => `${Math.round(a.rate).toLocaleString('en-GB')} km/yr → ${Math.round(b.rate).toLocaleString('en-GB')} km/yr (from ${b.from.date})`).join('; '), explanation: 'Usage dropped to under a quarter of its earlier rate. That can be genuine (new owner, retirement, pandemic), but it is also what a rollback just before a record looks like.' });
    else if (rates.length >= 2) add({ id: 'rate_drop', title: 'Yearly mileage pattern', status: 'consistent', weight: 15, evidence: rates.map((r) => `${Math.round(r.rate).toLocaleString('en-GB')} km/yr`).join(', '), explanation: 'No abrupt drop in usage between records.' });
  }
  const regYear = input.vehicle?.firstRegistration ? new Date(input.vehicle.firstRegistration).getFullYear() : input.vehicle?.year;
  if (dash != null && regYear) {
    const ageYears = Math.max(0.5, (today.getTime() - new Date(`${regYear}-07-01`).getTime()) / (365.25 * DAY));
    const perYear = dash / ageYears;
    if (ageYears >= 5 && perYear < 3000) add({ id: 'low_avg', title: 'Very low average mileage for the vehicle age', status: 'warning', weight: 8, points: 8, evidence: `${fmtKm(dash)} over ~${ageYears.toFixed(1)} years ≈ ${Math.round(perYear).toLocaleString('en-GB')} km/yr`, explanation: 'Unusually low use is possible (second car, garage queen) but deserves documentary proof.' });
    else add({ id: 'low_avg', title: 'Average mileage for age', status: 'info', weight: 0, evidence: `≈ ${Math.round(perYear).toLocaleString('en-GB')} km/yr over ~${ageYears.toFixed(1)} years`, explanation: 'Typical private use is roughly 10,000–20,000 km/yr; this alone proves nothing.' });
  }

  // ------------------------------------------------------------ 6. impossible ECU counters
  if (dash != null && p.distSinceClear != null) {
    if (p.distSinceClear < 65535 && p.distSinceClear > dash + 100) add({ id: 'clr_gt_odo', title: 'Distance since codes cleared exceeds the odometer', status: 'inconsistent', weight: 40, points: 40, evidence: `PID 31 ${fmtKm(p.distSinceClear)} > dashboard ${fmtKm(dash)}`, explanation: 'The ECU has counted more kilometres since its memory was last cleared than the whole car supposedly has. That is physically impossible unless the ECU came from another car.' });
    else add({ id: 'clr_gt_odo', title: 'ECU distance counters plausible', status: 'consistent', weight: 40, evidence: `PID 31 ${fmtKm(p.distSinceClear)} ≤ dashboard ${fmtKm(dash)}${p.distSinceClear >= 65535 ? ' (counter saturated)' : ''}`, explanation: 'Distance since clear is not greater than the odometer.' });
  }
  if (dash != null && p.distMil != null && p.distMil > dash + 100 && p.distMil < 65535) add({ id: 'mil_gt_odo', title: 'Distance with MIL on exceeds odometer', status: 'inconsistent', weight: 30, points: 30, evidence: `PID 21 ${fmtKm(p.distMil)} > ${fmtKm(dash)}`, explanation: 'Impossible unless the ECU is from another vehicle.' });

  // ------------------------------------------------------------ 7. ignition-cycle ratio
  const cyc = input.iupr?.ignitionCycles;
  if (dash != null && cyc != null && cyc > 0) {
    if (cyc >= 65535) add({ id: 'ign_ratio', title: 'Ignition-cycle counter saturated', status: 'info', weight: 0, evidence: '65,535 (maximum)', explanation: 'The counter has maxed out, which already implies very heavy use; compare with the dashboard reading.' });
    else {
      const kmPer = dash / cyc;
      if (kmPer < 1.5) add({ id: 'ign_ratio', title: 'Too many engine starts for the mileage', status: 'warning', weight: 25, points: 25, evidence: `${cyc.toLocaleString('en-GB')} ignition cycles for ${fmtKm(dash)} ≈ ${kmPer.toFixed(1)} km per trip`, explanation: 'Typical use is roughly 5–25 km per ignition cycle. This counter lives in the ECU and only resets if the ECU is reflashed or replaced (which would make the ratio HIGHER, not lower). A very low ratio suggests the dashboard reading is low for the real usage, unless the car really did extremely short trips.' });
      else if (kmPer < 3) add({ id: 'ign_ratio', title: 'Many engine starts for the mileage', status: 'warning', weight: 25, points: 12, evidence: `≈ ${kmPer.toFixed(1)} km per ignition cycle (${cyc.toLocaleString('en-GB')} cycles)`, explanation: 'Below the usual range. Possible with short-trip city use, but worth questioning.' });
      else add({ id: 'ign_ratio', title: 'Ignition cycles consistent with mileage', status: 'consistent', weight: 25, evidence: `≈ ${kmPer.toFixed(1)} km per ignition cycle`, explanation: 'Usage per trip is within the normal range. (The counter may have been reset by a reflash, which can only make this check look better, not worse.)' });
    }
  } else add({ id: 'ign_ratio', title: 'Ignition cycles vs mileage', status: 'unavailable', weight: 25, evidence: cyc == null ? 'IUPR not supported' : 'Dashboard not entered', explanation: 'Needs Mode 09 in-use performance counters (common on 2005+ US and many EU vehicles).' });

  // ------------------------------------------------------------ 8. engine hours
  if (dash != null && p.engineHours > 50) {
    const avg = dash / p.engineHours;
    if (avg < 8) add({ id: 'hours', title: 'Engine hours too high for the mileage', status: 'warning', weight: 25, points: 25, evidence: `${fmtKm(dash)} / ${p.engineHours} h ≈ ${avg.toFixed(1)} km/h average`, explanation: 'Average road speed over the engine life is normally 20–60 km/h. A very low figure means many more hours than the distance shown would need, unless the vehicle idles a lot (taxi, police, PTO work).' });
    else if (avg < 15) add({ id: 'hours', title: 'Engine hours high for the mileage', status: 'warning', weight: 25, points: 12, evidence: `≈ ${avg.toFixed(1)} km/h average`, explanation: 'On the low side; plausible for heavy city/idle use.' });
    else add({ id: 'hours', title: 'Engine hours consistent with mileage', status: 'consistent', weight: 25, evidence: `≈ ${avg.toFixed(1)} km/h average`, explanation: 'Within the usual range.' });
  }

  // ------------------------------------------------------------ 9. VIN consistency
  const vins = new Set(Object.values(input.vin?.byEcu ?? {}).filter(Boolean));
  if (input.vin?.ecu && input.vin?.user) {
    if (input.vin.ecu.toUpperCase() !== input.vin.user.toUpperCase()) add({ id: 'vin', title: 'ECU VIN differs from registration documents', status: 'warning', weight: 10, points: 10, evidence: `ECU ${input.vin.ecu} vs documents ${input.vin.user}`, explanation: 'The engine ECU may come from another vehicle, so its counters cannot vouch for this car. It can also indicate identity problems. Verify the VIN on the chassis.' });
    else add({ id: 'vin', title: 'ECU VIN matches documents', status: 'consistent', weight: 10, evidence: input.vin.ecu, explanation: 'Engine ECU belongs to this vehicle.' });
  }
  if (vins.size > 1) add({ id: 'vin_multi', title: 'Modules report different VINs', status: 'warning', weight: 10, points: 10, evidence: [...vins].join(', '), explanation: 'At least one module came from another vehicle. Its stored mileage is not this car’s.' });

  // ------------------------------------------------------------ 10. recent memory clear (context)
  if ((p.warmups != null && p.warmups < 10) || (p.distSinceClear != null && p.distSinceClear < 150)) {
    add({ id: 'recent_clear', title: 'ECU memory was cleared recently', status: 'warning', weight: 5, points: 5, evidence: `${p.warmups ?? '?'} warm-ups / ${p.distSinceClear ?? '?'} km since clear`, explanation: 'Codes were cleared or the battery disconnected recently. Common after repairs and NOT evidence of rollback, but sellers sometimes clear faults before a sale. Ask why.' });
  }

  // ------------------------------------------------------------ 11. physical observations (subjective)
  const obs = (input.observations ?? []).map((id) => OBSERVATIONS.find((o) => o.id === id)).filter(Boolean);
  if (obs.length) add({ id: 'physical', title: 'Physical wear signs noted by inspector', status: 'warning', weight: 12, points: Math.min(12, obs.length * 4), evidence: obs.map((o) => o.label).join('; '), explanation: 'Subjective observations. Low weight on purpose, but useful together with data findings.' });

  // ------------------------------------------------------------ scoring
  const score = Math.min(100, Math.round(checks.reduce((s, c) => s + (c.points || 0), 0)));
  const strong = ['ecu_vs_dash', 'modules', 'history_order', 'dash_vs_history', 'clr_gt_odo', 'ign_ratio'];
  const evaluable = checks.filter((c) => strong.includes(c.id) && c.status !== 'unavailable');
  const coverageWeight = evaluable.reduce((s, c) => s + c.weight, 0);
  const totalWeight = 45 + 45 + 40 + 45 + 40 + 25;
  const coverage = Math.round((coverageWeight / totalWeight) * 100);

  let level, summary;
  if (score >= 60) { level = 'high'; summary = 'HIGH suspicion: several independent sources disagree with the displayed mileage. Do not rely on the odometer. Get dealer-level module reads and verify the paper history before buying.'; }
  else if (score >= 30) { level = 'elevated'; summary = 'ELEVATED suspicion: at least one significant inconsistency was found. Investigate the listed items before trusting the mileage.'; }
  else if (score >= 10) { level = 'low'; summary = 'LOW suspicion: only weak warning signs were found. Each has innocent explanations. Check them with documents.'; }
  else if (coverage < 30) { level = 'insufficient'; summary = 'INSUFFICIENT DATA: too few mileage sources were available to judge. Absence of evidence is not evidence of a genuine odometer. Add service records and a dashboard reading, or configure a manufacturer profile.'; }
  else { level = 'none'; summary = 'NO INCONSISTENCIES FOUND in the available data. This does not prove the mileage is genuine. A skilled rollback that also alters module copies and paperwork cannot be detected from this data.'; }

  return { score, level, coverage, summary, checks, sources, generatedAt: new Date().toISOString(),
    formula: 'Suspicion score = sum of points from each failed check (capped at 100). Coverage = share of the six strongest checks that could be evaluated.' };
}

export const LEVEL_LABEL = {
  none: 'No inconsistencies found', low: 'Low suspicion', elevated: 'Elevated suspicion', high: 'High suspicion', insufficient: 'Insufficient data',
};
