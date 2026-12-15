// =============================================================================
//  Inspection report generator: a self-contained, printable HTML document
//  (open it in any browser, or "Print → Save as PDF").
// =============================================================================
import { GRADE_LABEL } from '../analysis/health.js';
import { LEVEL_LABEL } from '../analysis/rollback.js';
import { SEVERITY_LABEL, DTC_KIND_LABEL } from '../obd/dtc.js';
import { PIDS } from '../obd/pids.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hexPid = (p) => p.toString(16).toUpperCase().padStart(2, '0');

async function logoDataUrl() {
  try {
    const blob = await (await fetch('assets/cfd-logo.png')).blob();
    return await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
  } catch { return ''; }
}

/** @param {object} s full snapshot from app.buildSnapshot() */
export async function buildReportHtml(s) {
  const logo = await logoDataUrl();
  const v = s.vehicle ?? {};
  const id = `CFD-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const h = s.health;
  const rb = s.rollback;
  const dtcs = [...(s.dtcs?.stored?.codes ?? []), ...(s.dtcs?.pending?.codes ?? []), ...(s.dtcs?.permanent?.codes ?? [])];
  const latestRows = Object.values(s.latest ?? {}).filter((c) => c.label);
  const unsupported = s.unsupportedPids ?? [];

  const gradeChip = (g) => `<span class="chip g-${g}">${esc(GRADE_LABEL[g] ?? g)}</span>`;
  const row = (k, val) => `<tr><th>${esc(k)}</th><td>${val ? esc(val) : '<span class="na">Not recorded</span>'}</td></tr>`;

  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${id} – CFD-420Finder inspection report</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root{--ink:#16181d;--muted:#5b6270;--line:#dfe2e8;--good:#0a8a1f;--warn:#b37400;--serious:#c4581f;--crit:#c0282a}
  *{box-sizing:border-box} body{font:14px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);margin:0;background:#f3f4f6}
  .page{max-width:900px;margin:24px auto;background:#fff;padding:36px 44px;border-radius:10px;box-shadow:0 1px 4px #0001}
  header{display:flex;gap:18px;align-items:center;border-bottom:3px solid var(--ink);padding-bottom:16px;margin-bottom:22px}
  header img{width:84px;height:84px} header h1{margin:0;font-size:24px;letter-spacing:.02em} header p{margin:2px 0;color:var(--muted)}
  h2{font-size:17px;margin:28px 0 10px;padding-bottom:4px;border-bottom:1px solid var(--line)}
  table{width:100%;border-collapse:collapse;margin:6px 0} th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top} th{width:34%;color:var(--muted);font-weight:500}
  table.grid th{width:auto;background:#f7f8fa;color:var(--ink);font-weight:600}
  .chip{display:inline-block;white-space:nowrap;padding:1px 9px;border-radius:999px;font-size:12px;font-weight:600;border:1px solid currentColor}
  .g-good{color:var(--good)} .g-attention{color:var(--warn)} .g-fault{color:var(--serious)} .g-critical{color:var(--crit)} .g-unavailable{color:var(--muted)}
  .sev-critical{color:var(--crit)} .sev-high{color:var(--serious)} .sev-medium{color:var(--warn)} .sev-low{color:var(--muted)}
  .st-inconsistent{color:var(--crit);font-weight:600} .st-warning{color:var(--warn);font-weight:600} .st-consistent{color:var(--good)} .st-unavailable,.st-info{color:var(--muted)}
  .src-verified{color:var(--good)} .src-unverified{color:var(--warn)} .src-reported{color:#2a5bd7} .src-unavailable{color:var(--muted)}
  .na{color:var(--muted);font-style:italic} .box{border:1px solid var(--line);border-radius:8px;padding:12px 14px;margin:8px 0}
  .big{font-size:20px;font-weight:700} .muted{color:var(--muted)} ul{margin:4px 0 4px 18px;padding:0} small{color:var(--muted)}
  .dtc{border-left:4px solid var(--line);padding:6px 12px;margin:10px 0}
  .dtc.sev-critical{border-color:var(--crit)} .dtc.sev-high{border-color:var(--serious)} .dtc.sev-medium{border-color:var(--warn)}
  .dtc h3{margin:0;font-size:15px;color:var(--ink)} footer{margin-top:30px;font-size:12px;color:var(--muted);border-top:1px solid var(--line);padding-top:12px}
  @media print{body{background:#fff}.page{box-shadow:none;margin:0;padding:0 8px;max-width:none}h2{break-after:avoid}.dtc,.box{break-inside:avoid}}
</style></head><body><div class="page">
<header>${logo ? `<img src="${logo}" alt="CFD CREW">` : ''}<div>
  <h1>Vehicle Inspection Report</h1>
  <p><b>CFD CREW · CFD-420Finder</b> &nbsp;|&nbsp; Report ${id}</p>
  <p>Generated ${esc(new Date().toLocaleString())}${s.simulated ? ' &nbsp;|&nbsp; <b style="color:#c0282a">SIMULATED DATA (no real vehicle)</b>' : ''}</p>
</div></header>

<h2>Vehicle</h2>
<table>
${row('Registration', v.registration)}${row('Make / model', [v.make, v.model].filter(Boolean).join(' '))}${row('Year', v.year)}
${row('Fuel type', v.fuel)}${row('Engine', v.engine)}${row('Transmission', v.transmission)}
${row('VIN (documents)', v.vin)}${row('VIN (reported by ECU)', s.vehicleInfo?.vin)}
${row('Dashboard odometer (inspector reading)', v.dashboard?.km ? `${Number(v.dashboard.km).toLocaleString('en-GB')} km` : '')}
${row('Owner / notes', v.notes)}
</table>

<h2>Connection</h2>
<table>
${row('Protocol', s.link?.protocol)}${row('Adapter', s.adapter ? `${s.adapter.backend} firmware ${s.adapter.fw}` : '')}
${row('Modules responding', (s.ecus ?? []).map((e) => `${e.name} [${e.key}]`).join(', '))}
${row('OBD standard', s.latest?.obdstd?.text)}${row('Supported parameters', String((s.supportedPids ?? []).length))}
${row('Calibration IDs', (s.vehicleInfo?.calIds ?? []).map((c) => c.id).join(', '))}
</table>

<h2>Overall health</h2>
<div class="box"><span class="big">${gradeChip(h?.overall ?? 'unavailable')}</span>
 <span class="muted">&nbsp; ${h?.counts?.dtcs ?? 0} trouble code(s), ${h?.counts?.live ?? 0} live finding(s)</span></div>
<table class="grid"><tr><th>System</th><th>Status</th><th>Findings</th></tr>
${Object.values(h?.sections ?? {}).map((sec) => `<tr><td><b>${esc(sec.title)}</b></td><td>${gradeChip(sec.grade)}</td><td>${sec.items.length ? `<ul>${sec.items.map((i) => `<li>${esc(i.text)}</li>`).join('')}</ul>` : '<span class="na">No data from vehicle</span>'}</td></tr>`).join('')}
</table>

<h2>Diagnostic trouble codes</h2>
${['stored', 'pending', 'permanent'].map((k) => {
    const block = s.dtcs?.[k];
    if (!block) return `<p><b>${DTC_KIND_LABEL[k]}:</b> <span class="na">not read</span></p>`;
    if (!block.supported) return `<p><b>${DTC_KIND_LABEL[k]}:</b> <span class="na">not supported by this vehicle</span></p>`;
    return `<p><b>${DTC_KIND_LABEL[k]}:</b> ${block.codes.length ? block.codes.length : 'none'}</p>`;
  }).join('')}
${dtcs.map((d) => `<div class="dtc sev-${d.severity}"><h3>${esc(d.code)} – ${esc(d.title)}</h3>
<small>${esc(DTC_KIND_LABEL[d.kind])} · ${esc(d.ecuName)} · ${esc(d.system)} · <span class="sev-${d.severity}">${esc(SEVERITY_LABEL[d.severity])}</span>${d.known ? '' : ' · definition not in offline database'}</small>
<p>${esc(d.explanation)}</p><b>Suggested checks</b><ul>${d.checks.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>`).join('') || '<p class="muted">No trouble codes reported.</p>'}
${s.freezeFrame ? `<div class="box"><b>Freeze frame for ${esc(s.freezeFrame.dtc)}</b> (engine conditions when it was stored)<table>${s.freezeFrame.values.map((c) => row(c.label, `${c.text ?? c.value} ${c.unit}`)).join('')}</table></div>` : ''}

<h2>Readiness monitors</h2>
${s.monitorStatus ? `<p>MIL (check-engine light): <b>${s.monitorStatus.mil ? 'ON' : 'off'}</b> · Ignition type: ${esc(s.monitorStatus.ignition)}</p>
<table class="grid"><tr><th>Monitor</th><th>Type</th><th>Status</th></tr>${s.monitorStatus.monitors.map((m) => `<tr><td>${esc(m.name)}</td><td>${m.type}</td><td>${m.complete ? '<span class="g-good">Complete</span>' : '<span class="g-attention">Not ready</span>'}</td></tr>`).join('')}</table>`
    : '<p class="na">Readiness data not available.</p>'}

<h2>Live data snapshot</h2>
<table class="grid"><tr><th>Parameter</th><th>Value</th><th>Module</th></tr>
${latestRows.map((c) => `<tr><td>${esc(c.label)}</td><td>${esc(c.text ?? `${c.value} ${c.unit}`)}</td><td>${esc(c.ecu ?? '')}</td></tr>`).join('') || '<tr><td colspan="3" class="na">No live data captured</td></tr>'}
</table>
${unsupported.length ? `<p class="muted"><b>Not supported by this vehicle</b> (shown as unavailable, never estimated): ${unsupported.map((p) => `${esc(PIDS[p]?.name ?? 'PID')} (01 ${hexPid(p)})`).join(', ')}</p>` : ''}

<h2>Meter rollback analysis</h2>
${rb ? `<div class="box"><span class="big">${esc(LEVEL_LABEL[rb.level])}</span> &nbsp; <span class="muted">Suspicion score ${rb.score}/100 · data coverage ${rb.coverage}%</span><p>${esc(rb.summary)}</p><small>${esc(rb.formula)}</small></div>
<table class="grid"><tr><th>Mileage source</th><th>Status</th><th>Value</th></tr>${rb.sources.map((x) => `<tr><td>${esc(x.name)}</td><td class="src-${x.status}">${esc(x.status)}</td><td>${esc(x.value)}</td></tr>`).join('')}</table>
<table class="grid"><tr><th>Check</th><th>Result</th><th>Points</th><th>Evidence & meaning</th></tr>${rb.checks.map((c) => `<tr><td>${esc(c.title)}</td><td class="st-${c.status}">${esc(c.status)}</td><td>${c.points || 0}</td><td>${esc(c.evidence)}<br><small>${esc(c.explanation)}</small></td></tr>`).join('')}</table>
${(v.records ?? []).length ? `<p><b>Service history used</b></p><table class="grid"><tr><th>Date</th><th>Odometer</th><th>Source</th></tr>${[...v.records].sort((a, b) => a.date.localeCompare(b.date)).map((r) => `<tr><td>${esc(r.date)}</td><td>${Number(r.km).toLocaleString('en-GB')} km</td><td>${esc(r.source)}</td></tr>`).join('')}</table>` : ''}`
    : '<p class="na">Rollback analysis not run.</p>'}

<footer>
<b>How to read this report.</b> CFD-420Finder is a read-only tool: it never clears codes, changes settings or activates components.
Values come from the vehicle's standard OBD-II diagnostics (SAE J1979 / ISO 15031) and, where configured, manufacturer data reads.
Parameters the vehicle does not report are listed as not supported and are never estimated. Generic OBD-II does not cover every module
(airbag, ABS, body, many transmissions) or every fault. The rollback analysis reports a suspicion level based on the data available.
It cannot prove that mileage is genuine or tampered with. Have a qualified technician confirm findings before making safety-critical or purchase decisions.
</footer></div></body></html>`;
}

export function downloadText(filename, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function printHtml(html) {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.open(); w.document.write(html); w.document.close();
  w.onload = () => setTimeout(() => w.print(), 300);
  return true;
}
