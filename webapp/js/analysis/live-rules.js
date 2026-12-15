// =============================================================================
//  Live engine-health rules: detect *potential* issues from live data before
//  they set a trouble code. Each finding explains which values triggered it,
//  so nothing is a black box. Rules only run when their inputs are supported.
// =============================================================================

const mean = (a) => a.reduce((s, v) => s + v, 0) / (a.length || 1);
const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); };

/**
 * @param {Record<string, {t:number, v:number}[]>} hist  channel key -> recent samples (oldest first)
 * @param {Record<string, any>} latest                  channel key -> latest channel object
 * @returns {{id, severity, title, detail, evidence, system}[]}
 */
export function evaluateLiveRules(hist, latest) {
  const f = [];
  const v = (k) => latest[k]?.value;
  const has = (k) => latest[k] !== undefined && latest[k].value !== undefined;
  const recent = (k, ms = 30000) => {
    const h = hist[k] ?? [];
    const t0 = (h.at(-1)?.t ?? 0) - ms;
    return h.filter((s) => s.t >= t0).map((s) => s.v);
  };
  const running = has('rpm') && v('rpm') > 400;

  // ---- cooling
  if (has('ect')) {
    const ect = v('ect');
    if (ect >= 112) f.push({ id: 'overheat', severity: 'critical', system: 'Engine – cooling', title: 'Engine overheating',
      detail: 'Coolant temperature is in the overheating zone. Stop the engine safely and let it cool. Check coolant level only when cold.', evidence: `Coolant ${ect} °C (critical ≥ 112 °C)` });
    else if (ect >= 105) f.push({ id: 'hot', severity: 'high', system: 'Engine – cooling', title: 'Coolant running hot',
      detail: 'Coolant temperature is above the normal 85–105 °C band. Check coolant level, fans, radiator and thermostat.', evidence: `Coolant ${ect} °C` });
    const runtime = v('runtime');
    if (running && runtime > 900 && ect < 70) f.push({ id: 'thermostat', severity: 'medium', system: 'Engine – cooling', title: 'Engine not reaching operating temperature',
      detail: 'After 15 minutes of running the coolant is still cold. The thermostat may be stuck open (causes P0128, poor economy, weak heater).', evidence: `Coolant ${ect} °C after ${Math.round(runtime / 60)} min` });
  }
  if (has('oil_t') && v('oil_t') >= 135) f.push({ id: 'oilhot', severity: 'high', system: 'Engine – lubrication', title: 'Oil temperature very high',
    detail: 'Engine oil above ~135 °C loses protective viscosity. Reduce load.', evidence: `Oil ${v('oil_t')} °C` });

  // ---- fuel trims (closed loop, warm engine)
  const warm = !has('ect') || v('ect') >= 70;
  for (const bank of [1, 2]) {
    const s = recent(`stft${bank}`), l = recent(`ltft${bank}`);
    if (!s.length && !l.length) continue;
    const total = (s.length ? mean(s) : 0) + (l.length ? mean(l) : 0);
    if (!running || !warm) continue;
    if (total > 15) f.push({ id: `lean${bank}`, severity: total > 25 ? 'high' : 'medium', system: 'Fuel system', title: `Bank ${bank} running lean (fuel trims high)`,
      detail: 'The ECU is adding a lot of extra fuel. Typical causes: vacuum/intake leak, dirty or faulty MAF, weak fuel pump or clogged filter, exhaust leak before the O2 sensor.',
      evidence: `STFT+LTFT ≈ +${total.toFixed(1)} % (normal within ±10 %)` });
    else if (total < -15) f.push({ id: `rich${bank}`, severity: total < -25 ? 'high' : 'medium', system: 'Fuel system', title: `Bank ${bank} running rich (fuel trims low)`,
      detail: 'The ECU is removing a lot of fuel. Typical causes: leaking injector, high fuel pressure, stuck-open purge valve, faulty MAF or O2 sensor.',
      evidence: `STFT+LTFT ≈ ${total.toFixed(1)} %` });
    else if (l.length && Math.abs(mean(l)) > 10) f.push({ id: `ltft${bank}`, severity: 'low', system: 'Fuel system', title: `Bank ${bank} long-term fuel trim drifting`,
      detail: 'Long-term correction is outside ±10 %. Not yet a fault, but worth monitoring.', evidence: `LTFT ≈ ${mean(l).toFixed(1)} %` });
  }
  if (running && warm && recent('ltft1').length && recent('ltft2').length) {
    const d = Math.abs(mean(recent('ltft1')) - mean(recent('ltft2')));
    if (d > 10) f.push({ id: 'bankdiff', severity: 'medium', system: 'Fuel system', title: 'Fuel trims differ between banks',
      detail: 'A large difference between bank 1 and bank 2 points to a problem on one side only (leak, injector, O2 sensor).', evidence: `LTFT difference ${d.toFixed(1)} %` });
  }

  // ---- fuel system status
  for (const k of ['fuelsys1', 'fuelsys2']) {
    if (latest[k]?.value === 8 || latest[k]?.value === 16) f.push({ id: `fs_${k}`, severity: 'high', system: 'Fuel system', title: 'ECU reports a fuel-control fault',
      detail: latest[k].text, evidence: `Fuel system status code ${latest[k].value}` });
  }

  // ---- upstream narrow-band O2 activity (closed loop, >1200 rpm)
  for (const loc of ['B1S1', 'B2S1']) {
    const o2 = recent(`o2v_${loc}`, 20000);
    const closed = latest.fuelsys1?.value === 2;
    if (o2.length >= 10 && closed && running && v('rpm') > 1200) {
      const range = Math.max(...o2) - Math.min(...o2);
      if (range < 0.3) f.push({ id: `o2lazy_${loc}`, severity: 'medium', system: 'Emissions – O2 sensor', title: `O2 sensor ${loc} not switching`,
        detail: 'A healthy warm upstream narrow-band sensor swings between ~0.1 V and ~0.9 V several times a second. A flat signal suggests a slow or failed sensor or a mixture problem.',
        evidence: `Voltage range ${range.toFixed(2)} V over ${o2.length} samples` });
    }
  }
  // ---- downstream sensor mirroring upstream (catalyst efficiency)
  const up = recent('o2v_B1S1', 20000), down = recent('o2v_B1S2', 20000);
  if (up.length >= 10 && down.length >= 10 && running && warm) {
    const ru = Math.max(...up) - Math.min(...up), rd = Math.max(...down) - Math.min(...down);
    if (ru > 0.5 && rd > 0.6 * ru) f.push({ id: 'cat_eff', severity: 'medium', system: 'Emissions – catalyst', title: 'Catalyst may be losing efficiency',
      detail: 'The downstream O2 sensor is switching almost as much as the upstream one. A good catalyst stores oxygen, so the downstream signal should be steady. Not conclusive on its own. Confirm with P0420/P0430 or a workshop test.',
      evidence: `Upstream range ${ru.toFixed(2)} V, downstream ${rd.toFixed(2)} V` });
  }

  // ---- idle stability
  const spd = recent('speed', 15000), rpm = recent('rpm', 15000);
  if (rpm.length >= 10 && spd.length && Math.max(...spd) === 0 && mean(rpm) < 1100 && running) {
    const sd = std(rpm);
    if (sd > 80) f.push({ id: 'idle', severity: sd > 150 ? 'medium' : 'low', system: 'Engine – idle', title: 'Unstable idle',
      detail: 'Engine speed is fluctuating at idle. Possible misfire, vacuum leak, dirty throttle body or engine mounts.', evidence: `Idle RPM σ = ${sd.toFixed(0)} rpm` });
  }

  // ---- charging system
  const volts = has('ecu_v') ? v('ecu_v') : (has('vbat') ? v('vbat') : undefined);
  if (volts !== undefined) {
    if (running && volts < 13.0) f.push({ id: 'charge_low', severity: volts < 12.4 ? 'high' : 'medium', system: 'Electrical – charging', title: 'Charging voltage low',
      detail: 'With the engine running, system voltage should be 13.5–14.8 V. Check alternator, drive belt and battery terminals. (Some smart-charging cars drop to ~12.8 V on purpose.)', evidence: `${volts.toFixed(2)} V with engine running` });
    if (running && volts > 15.0) f.push({ id: 'charge_high', severity: 'high', system: 'Electrical – charging', title: 'Charging voltage too high',
      detail: 'Over-voltage can damage the battery and electronics. Check the alternator regulator.', evidence: `${volts.toFixed(2)} V` });
    if (!running && volts < 12.2 && volts > 5) f.push({ id: 'batt_low', severity: 'medium', system: 'Electrical – battery', title: 'Battery state of charge low',
      detail: 'A resting battery below ~12.2 V is less than about half charged. Charge and load-test it.', evidence: `${volts.toFixed(2)} V engine off` });
  }

  // ---- catalyst temperature
  for (const k of ['cat_B1S1', 'cat_B2S1']) if (has(k) && v(k) > 900) f.push({ id: `cathot_${k}`, severity: 'high', system: 'Emissions – catalyst', title: 'Catalyst over-temperature',
    detail: 'Very high catalyst temperature is usually caused by misfire or rich running and can melt the catalyst.', evidence: `${v(k)} °C` });

  // ---- load at idle
  const idleLoad = recent('load', 10000);
  if (running && idleLoad.length >= 5 && rpm.length && mean(rpm) < 1000 && spd.length && Math.max(...spd) === 0 && v('speed') === 0 && mean(idleLoad) > 45) {
    f.push({ id: 'idle_load', severity: 'low', system: 'Engine', title: 'High engine load at idle',
      detail: 'Idle load is higher than typical (20–40 %). A/C, electrical load or a dragging accessory can cause this; so can a vacuum leak on speed-density engines.', evidence: `Average load ${mean(idleLoad).toFixed(0)} % at idle` });
  }
  return f;
}
