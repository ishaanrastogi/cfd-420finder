// =============================================================================
//  CFD-420Finder web app - orchestrator
//  boot → passphrase gate → UI; connection manager (auto-detect adapter and
//  vehicle, graceful reconnects); polling; analysis; views.
// =============================================================================
import { PASSPHRASE_SHA256, PASSPHRASE_SALT, APP_VERSION, DOCS_URL, REPO_URL } from './config.js';
import { sleep } from './core/emitter.js';
import { WebSerialTransport, webSerialSupported } from './transport/webserial.js';
import { LinkClient } from './protocol/link.js';
import { ObdService, NRC_TEXT } from './obd/obd.js';
import { PIDS, FAST_PIDS } from './obd/pids.js';
import { SEVERITY_LABEL, DTC_KIND_LABEL, SEVERITY_RANK } from './obd/dtc.js';
import { readinessSummary } from './obd/readiness.js';
import { evaluateLiveRules } from './analysis/live-rules.js';
import { buildHealthReport, GRADE_LABEL } from './analysis/health.js';
import { analyseRollback, OBSERVATIONS, LEVEL_LABEL, MI_TO_KM } from './analysis/rollback.js';
import { store, SessionRecorder, listSessions, loadSession, deleteSession } from './data/store.js';
import { Gauge, LineChart } from './ui/widgets.js';
import { buildReportHtml, downloadText, printHtml } from './report/report.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hexPid = (p) => p.toString(16).toUpperCase().padStart(2, '0');
const fmtTime = (t) => new Date(t).toLocaleString();

// ---------------------------------------------------------------------------
//  State
// ---------------------------------------------------------------------------
const S = {
  transport: null, link: null, obd: null, adapter: null,
  phase: 'idle',            // idle | adapter | probing | linked | lost
  runId: 0,                 // increments to cancel loops
  latest: {}, hist: {}, liveFindings: [],
  supportedPids: [], ecus: [], vehicleInfo: null,
  dtcs: null, monitorStatus: null, freezeFrame: null,
  health: null, rollback: null, voltage: null, mfrReadings: [], mileage: null,
  recorder: null, sampleTimes: [],
  gauges: {}, charts: {}, consoleLines: [],
};

// ---------------------------------------------------------------------------
//  Boot: loader → gate → app
// ---------------------------------------------------------------------------
async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function boot() {
  const bar = $('#loaderBar'), txt = $('#loaderText');
  const steps = ['Loading diagnostic engine…', 'Loading trouble-code database…', 'Preparing gauges…', 'Checking Web Serial support…'];
  for (let i = 0; i < steps.length; i++) { txt.textContent = steps[i]; bar.style.width = `${((i + 1) / steps.length) * 100}%`; await sleep(320); }
  const ok = localStorage.getItem('cfd420.unlock') === PASSPHRASE_SHA256 || sessionStorage.getItem('cfd420.unlock') === PASSPHRASE_SHA256;
  $('#loader').classList.add('fade');
  setTimeout(() => $('#loader').classList.add('hidden'), 500);
  if (ok) startApp(); else showGate();
}

function showGate() {
  $('#gate').classList.remove('hidden');
  $('#gatePass').focus();
  $('#gateForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const h = await sha256(PASSPHRASE_SALT + $('#gatePass').value.trim());
    if (h === PASSPHRASE_SHA256) {
      sessionStorage.setItem('cfd420.unlock', h);
      if ($('#gateRemember').checked) localStorage.setItem('cfd420.unlock', h);
      $('#gate').classList.add('hidden');
      startApp();
    } else {
      $('#gateError').textContent = 'Incorrect passphrase.';
      $('.gate-card').classList.remove('shake'); void $('.gate-card').offsetWidth; $('.gate-card').classList.add('shake');
    }
  });
}

function startApp() {
  $('#app').classList.remove('hidden');
  initNav();
  initTopbar();
  initDashboard();
  initVehicleView();
  initFaultsView();
  initRollbackView();
  initReportsView();
  initSettings();
  initHelp();
  initConnectionView();
  renderAll();
  autoDetectAdapter();
}

// ---------------------------------------------------------------------------
//  Navigation & toasts
// ---------------------------------------------------------------------------
function initNav() {
  const show = () => {
    const v = (location.hash || '#dashboard').slice(1);
    $$('section[data-view]').forEach((s) => s.classList.toggle('hidden', s.dataset.view !== v));
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === v));
    if (v === 'logs') renderLogs();
    if (v === 'reports') renderReportChecklist();
    if (v === 'dashboard') Object.values(S.charts).forEach((c) => c.draw());
    if (v === 'connection') renderConnection();
    if (v === 'health') refreshHealth();
  };
  window.addEventListener('hashchange', show);
  show();
}

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), 5200);
}

function log(line, kind = 'info') {
  S.consoleLines.push(`${new Date().toLocaleTimeString()}  ${kind === 'tx' ? '→' : kind === 'rx' ? '←' : '•'} ${line}`);
  if (S.consoleLines.length > 600) S.consoleLines.splice(0, 200);
  const c = $('#console');
  if (c && !$('section[data-view=connection]').classList.contains('hidden')) {
    c.textContent = S.consoleLines.join('\n');
    c.scrollTop = c.scrollHeight;
  }
}

// ---------------------------------------------------------------------------
//  Top bar / connection controls
// ---------------------------------------------------------------------------
function initTopbar() {
  $('#btnConnect').addEventListener('click', connectSerialInteractive);
  $('#btnDisconnect').addEventListener('click', () => disconnect('Disconnected by user'));
  if (!webSerialSupported()) {
    $('#btnConnect').title = 'Web Serial needs desktop Chrome or Edge (version 89+) over HTTPS.';
  }
}

function setStatus() {
  const a = $('#dotAdapter'), v = $('#dotVehicle');
  const linktest = S.adapter?.backend === 'LINKTEST';
  a.className = 'dot ' + (S.transport?.isOpen ? 'good' : '');
  $('#txtAdapter').textContent = S.transport?.isOpen ? (S.adapter ? `Adapter ${S.adapter.backend} v${S.adapter.fw}` : 'Adapter: identifying…') : 'No adapter';
  const vt = { idle: ['', 'Vehicle not connected'], adapter: ['busy', 'Checking adapter…'], probing: ['warn', 'Waiting for vehicle: ignition ON?'], linked: ['good', 'Vehicle connected'], lost: ['bad', 'Vehicle link lost: retrying'] }[S.phase];
  v.className = `dot ${vt[0]}`;
  $('#txtVehicle').textContent = vt[1];
  $('#txtProto').textContent = S.link?.link?.protocol ? S.link.link.protocol : 'Protocol —';
  $('#txtVolt').textContent = S.voltage != null ? `${S.voltage.toFixed(1)} V` : '— V';
  $('#linktestBadge').classList.toggle('hidden', !linktest);
  $('#btnDisconnect').classList.toggle('hidden', !S.transport);
  $('#btnConnect').classList.toggle('hidden', !!S.transport);
  const linked = S.phase === 'linked';
  $('#btnScan').disabled = !linked;
  $('#btnRecord').disabled = !linked;
  $('#btnLinkTest').disabled = !S.adapter;
  $('#btnDiag').disabled = !S.adapter;
  $('#btnMfrRead').disabled = !linked || !(S.link?.link.family || '').startsWith('CAN');
  const sub = {
    idle: 'Plug the CFD-420Finder adapter into USB, press Connect adapter, then switch the ignition on.',
    adapter: 'Talking to the adapter…',
    probing: 'Adapter ready. Plug into the OBD-II port and turn the ignition ON (engine running for live data). Searching protocols…',
    linked: `Reading ${S.supportedPids.length} supported parameters from ${S.ecus.map((e) => e.name).join(', ') || 'the vehicle'}.`,
    lost: 'Connection to the vehicle was interrupted. Values are frozen; reconnecting automatically…',
  }[S.phase];
  $('#dashSub').textContent = sub;
}

async function connectSerialInteractive() {
  if (!webSerialSupported()) {
    toast('Web Serial is not available in this browser. Use desktop Chrome or Edge, opened over HTTPS (this site) or localhost.', 'bad');
    return;
  }
  try {
    const port = await new WebSerialTransport().requestPort({ anyDevice: true });
    await openSerial(port);
  } catch (e) {
    if (e.name !== 'NotFoundError') toast(`Could not open port: ${e.message}`, 'bad');
  }
}

/** Auto-detect: reopen a previously authorised adapter without a click. */
async function autoDetectAdapter() {
  if (!webSerialSupported()) return;
  const t = new WebSerialTransport();
  const ports = await t.grantedPorts();
  if (ports.length === 1) { log('Found previously authorised adapter, connecting automatically'); openSerial(ports[0]).catch(() => {}); }
  navigator.serial.addEventListener('connect', async (e) => {
    if (S.transport) return;
    log('USB adapter plugged in, connecting automatically');
    toast('Adapter detected, connecting…');
    await sleep(800);
    openSerial(e.target).catch((err) => log(`Auto-connect failed: ${err.message}`));
  });
}

async function openSerial(port) {
  await disconnect();
  const t = new WebSerialTransport();
  S.phase = 'adapter'; setStatus();
  await t.open(port);
  await attachTransport(t);
}

async function attachTransport(t) {
  S.transport = t;
  S.link = new LinkClient(t);
  S.obd = new ObdService(S.link);
  S.link.on('rx', (l) => { if (l[0] !== 'F' || $('#chkRaw')?.checked) log(l, 'rx'); });
  S.link.on('log', (l) => log(l));
  S.link.on('link', (l) => { log(`Vehicle link ${l.up ? 'UP' : 'DOWN'} ${l.protocol ?? l.reason ?? ''}`); });
  t.on('close', (reason) => {
    if (S.transport !== t) return;
    log(`Adapter closed (${reason})`);
    toast(reason === 'unplugged' ? 'Adapter unplugged. Plug it back in to reconnect automatically.' : 'Adapter disconnected.', 'bad');
    teardown();
  });
  const origWrite = t.write.bind(t);
  t.write = (line) => { if (!line.startsWith('Q ') || $('#chkRaw')?.checked) log(line, 'tx'); return origWrite(line); };

  // Arduino boards reset on port open: wait for READY or retry HELLO
  S.phase = 'adapter'; setStatus();
  let hello = null;
  for (let i = 0; i < 5 && !hello; i++) {
    try { hello = await S.link.hello(); } catch (e) { if (e.code === 'NOT_CFD') { toast(e.message, 'bad'); await disconnect(); return; } await sleep(600); }
  }
  if (!hello) { toast('The device did not answer. Is the CFD-420Finder firmware flashed and the baud rate 115200?', 'bad'); await disconnect(); return; }
  S.adapter = hello;
  log(`Adapter: CFD420 firmware ${hello.fw}, backend ${hello.backend}, protocol v${hello.proto}`);
  if (hello.backend === 'LINKTEST') {
    setStatus();
    toast('SerialLinkTest firmware detected: USB link only, no vehicle interface. Open Connection → Run link test.', 'good');
    location.hash = '#connection';
    return;
  }
  vehicleLoop(++S.runId);
}

function teardown() {
  S.runId++;
  stopRecording();
  S.link?.dispose();
  S.transport = null; S.link = null; S.obd = null; S.adapter = null;
  S.phase = 'idle'; S.voltage = null;
  setStatus();
  markGaugesWaiting();
}

async function disconnect(reason) {
  if (!S.transport) return;
  const t = S.transport;
  S.runId++;
  try { if (S.link?.link.up) await S.link.closeVehicle(); } catch { /* ignore */ }
  teardown();
  await t.close().catch(() => {});
  if (reason) toast(reason);
}

// ---------------------------------------------------------------------------
//  Vehicle loop: probe → link → discover → poll; recover on loss
// ---------------------------------------------------------------------------
async function vehicleLoop(run) {
  const alive = () => run === S.runId && S.transport?.isOpen;
  while (alive()) {
    // ---- probe for a vehicle
    S.phase = S.phase === 'lost' ? 'lost' : 'probing'; setStatus();
    try { S.voltage = await S.link.readVoltage(); setStatus(); } catch { /* optional */ }
    let link;
    try { link = await S.link.initVehicle(); } catch (e) { log(`INIT failed: ${e.message}`); }
    if (!alive()) return;
    if (!link?.up) { await sleep(3500); continue; }

    // ---- linked: discover modules and supported PIDs
    S.phase = 'linked'; setStatus();
    toast(`Vehicle connected (${link.protocol}).`, 'good');
    try {
      const d = await S.obd.discover();
      S.supportedPids = d.supported; S.ecus = d.ecus;
      log(`Modules: ${d.ecus.map((e) => `${e.key} ${e.name} (${e.pidCount} PIDs)`).join(', ')}`);
      setupLiveForVehicle();
      setStatus();
      // one-off reads
      S.vehicleInfo = await S.obd.readVehicleInfo().catch(() => null);
      S.mileage = await S.obd.readMileageData().catch(() => null);
      S.monitorStatus = await S.obd.readMonitorStatus().catch(() => null);
      onVehicleInfo();
      // first fault scan automatically, so faults are visible right away
      await scanFaults(true);
    } catch (e) { log(`Discovery error: ${e.message}`); }

    // ---- poll until the link drops
    await pollLoop(run);
    if (!alive()) return;
    S.phase = 'lost'; setStatus();
    toast('Vehicle link lost. Values frozen; reconnecting automatically.', 'bad');
    stopRecording();
    await sleep(1500);
  }
}

function buildPollPlan() {
  const sup = new Set(S.supportedPids);
  const legacy = S.link.link.family === 'LEGACY';
  const fast = FAST_PIDS.filter((p) => sup.has(p)).slice(0, legacy ? 5 : 9);
  const slow = S.supportedPids.filter((p) => PIDS[p] && !PIDS[p].special && !fast.includes(p));
  return { fast, slow };
}

async function pollLoop(run) {
  const plan = buildPollPlan();
  let slowIdx = 0, fails = 0, cycle = 0, lastVolt = 0, lastRules = 0;
  while (run === S.runId && S.link?.link.up) {
    const batch = [...plan.fast];
    const slowN = S.link.link.family === 'LEGACY' ? 1 : 6;
    for (let i = 0; i < slowN && plan.slow.length; i++) batch.push(plan.slow[(slowIdx++) % plan.slow.length]);
    try {
      const res = await S.obd.readPids(batch);
      fails = 0;
      const now = Date.now();
      const sample = {};
      for (const [pid, r] of res) {
        for (const ch of r.channels) {
          const c = { ...ch, ecu: r.ecu, pid, t: now };
          S.latest[ch.key] = c;
          sample[ch.key] = c;
          if (typeof ch.value === 'number') {
            (S.hist[ch.key] ??= []).push({ t: now, v: ch.value });
            if (S.hist[ch.key].length > 1500) S.hist[ch.key].splice(0, 300);
          }
        }
      }
      S.sampleTimes.push(now); while (S.sampleTimes.length && S.sampleTimes[0] < now - 5000) S.sampleTimes.shift();
      if (S.recorder) S.recorder.add(now, sample);
      renderLive();
      if (now - lastRules > 2000) { lastRules = now; S.liveFindings = evaluateLiveRules(S.hist, { ...S.latest, vbat: S.voltage != null ? { value: S.voltage } : undefined }); renderFindings(); }
      if (now - lastVolt > 5000) { lastVolt = now; S.voltage = await S.link.readVoltage().catch(() => S.voltage); setStatus(); }
    } catch (e) {
      fails++;
      log(`Poll error (${fails}): ${e.message}`);
      if (e.code === 'LINKLOST' || e.code === 'NOLINK' || e.code === 'CLOSED' || fails >= 3) {
        if (S.link) S.link.link.up = false;
        break;
      }
    }
    cycle++;
    const pause = Number(store.settings.pollMs ?? 250);
    if (pause) await sleep(pause);
  }
}

// ---------------------------------------------------------------------------
//  Dashboard
// ---------------------------------------------------------------------------
const GAUGES = [
  { key: 'rpm', pid: 0x0C, label: 'Engine speed', unit: 'rpm', min: 0, max: 7000, warn: 5500, crit: 6500 },
  { key: 'speed', pid: 0x0D, label: 'Vehicle speed', unit: 'km/h', min: 0, max: 220 },
  { key: 'ect', pid: 0x05, label: 'Coolant', unit: '°C', min: -20, max: 130, warn: 105, crit: 112 },
  { key: 'load', pid: 0x04, label: 'Engine load', unit: '%', min: 0, max: 100 },
  { key: 'tps', pid: 0x11, label: 'Throttle', unit: '%', min: 0, max: 100 },
  { key: 'iat', pid: 0x0F, label: 'Intake air', unit: '°C', min: -20, max: 80, warn: 60 },
  { key: 'ecu_v', pid: 0x42, label: 'Module voltage', unit: 'V', min: 10, max: 16, warn: 15, low: 12.2, decimals: 1 },
  { key: 'maf', pid: 0x10, label: 'Air flow (MAF)', unit: 'g/s', min: 0, max: 150, decimals: 1 },
];
const CHART_PID = { rpm: 0x0C, speed: 0x0D, ect: 0x05, stft1: 0x06, ltft1: 0x07, stft2: 0x08, ltft2: 0x09, o2v_B1S1: 0x14, o2v_B1S2: 0x15, load: 0x04, ecu_v: 0x42, maf: 0x10, tps: 0x11, iat: 0x0F, map: 0x0B };
const DEFAULT_CHARTS = ['rpm', 'speed', 'ect', 'stft1', 'ltft1', 'o2v_B1S1', 'load', 'ecu_v'];

function initDashboard() {
  const g = $('#gauges');
  for (const def of GAUGES) {
    g.insertAdjacentHTML('beforeend', `<div class="gauge"><canvas id="g_${def.key}" aria-label="${def.label}"></canvas></div>`);
    S.gauges[def.key] = new Gauge($(`#g_${def.key}`), def);
  }
  for (const k of store.settings.charts ?? DEFAULT_CHARTS) addChart(k, false);
  $('#selAddChart').addEventListener('change', (e) => { if (e.target.value) addChart(e.target.value, true); e.target.value = ''; });
  $('#btnRecord').addEventListener('click', () => (S.recorder ? stopRecording() : startRecording()));
  window.addEventListener('resize', () => { Object.values(S.gauges).forEach((x) => x.draw()); Object.values(S.charts).forEach((x) => x.draw()); });
}

function chartMeta(key) {
  const c = S.latest[key];
  if (c) return { label: c.label, unit: c.unit };
  const known = { rpm: ['Engine RPM', 'rpm'], speed: ['Vehicle speed', 'km/h'], ect: ['Coolant temp', '°C'], stft1: ['STFT bank 1', '%'], ltft1: ['LTFT bank 1', '%'], o2v_B1S1: ['O2 B1S1 voltage', 'V'], load: ['Engine load', '%'], ecu_v: ['Control module voltage', 'V'] }[key];
  return known ? { label: known[0], unit: known[1] } : { label: key, unit: '' };
}

function addChart(key, persist) {
  if (S.charts[key]) return;
  const m = chartMeta(key);
  const el = document.createElement('div');
  el.className = 'chart';
  el.innerHTML = `<canvas></canvas><button class="x" title="Remove graph">×</button>`;
  $('#charts').appendChild(el);
  const ch = new LineChart(el.querySelector('canvas'), { label: m.label, unit: m.unit, decimals: ['rpm', 'speed', 'ect'].includes(key) ? 0 : (key.startsWith('o2') ? 3 : 1) });
  ch.key = key; ch.el = el;
  for (const p of S.hist[key] ?? []) ch.push(p.t, p.v);
  S.charts[key] = ch;
  el.querySelector('.x').addEventListener('click', () => { el.remove(); delete S.charts[key]; saveCharts(); });
  ch.draw();
  if (persist) saveCharts();
}
const saveCharts = () => store.setSetting('charts', Object.keys(S.charts));

function setupLiveForVehicle() {
  S.latest = {}; S.hist = {}; S.liveFindings = [];
  const sup = new Set(S.supportedPids);
  for (const def of GAUGES) sup.has(def.pid) ? S.gauges[def.key].waiting() : S.gauges[def.key].unsupported();
  Object.values(S.charts).forEach((c) => { c.data = []; c.setUnsupported(CHART_PID[c.key] != null && !sup.has(CHART_PID[c.key])); });
  const unsupported = Object.keys(PIDS).map(Number).filter((p) => !sup.has(p));
  $('#unsupportedList').textContent = unsupported.map((p) => `${PIDS[p].name} (01 ${hexPid(p)})`).join(' · ') || 'None: every parameter in the database is supported.';
}

function markGaugesWaiting() { Object.values(S.gauges).forEach((g) => g.waiting()); }

let liveRenderPending = false;
function renderLive() {
  if (liveRenderPending) return;
  liveRenderPending = true;
  requestAnimationFrame(() => {
    liveRenderPending = false;
    for (const def of GAUGES) { const c = S.latest[def.key]; if (c) S.gauges[def.key].set(c.value); }
    for (const [key, ch] of Object.entries(S.charts)) {
      const h = S.hist[key];
      if (h?.length && (!ch.data.length || ch.data.at(-1).t !== h.at(-1).t)) {
        if (ch.o.label === key) { const m = chartMeta(key); ch.o.label = m.label; ch.o.unit = m.unit; }
        ch.push(h.at(-1).t, h.at(-1).v);
      }
      if (!$('section[data-view=dashboard]').classList.contains('hidden')) ch.draw();
    }
    const rows = Object.values(S.latest).sort((a, b) => a.pid - b.pid || a.label.localeCompare(b.label));
    $('#paramTable').innerHTML = rows.map((c) => `<tr><td>${esc(c.label)}</td><td class="num">${esc(c.text ?? c.value)}</td><td>${esc(c.text ? '' : c.unit)}</td><td class="mono">${esc(c.ecu)}</td><td class="mono">01 ${hexPid(c.pid)}</td></tr>`).join('');
    $('#paramCount').textContent = `${rows.length} live values from ${S.supportedPids.length} supported PIDs`;
    $('#txtRate').textContent = `${(S.sampleTimes.length / 5).toFixed(1)} Hz`;
    // add-graph menu
    const sel = $('#selAddChart');
    const keys = rows.filter((c) => typeof c.value === 'number' && !c.text && !S.charts[c.key]).map((c) => c.key);
    if (sel.options.length - 1 !== keys.length) sel.innerHTML = '<option value="">+ Add graph…</option>' + keys.map((k) => `<option value="${k}">${esc(S.latest[k].label)}</option>`).join('');
    renderStatusList();
  });
}

function renderStatusList() {
  const items = [];
  for (const k of ['fuelsys1', 'fuelsys2', 'obdstd', 'fueltype', 'o2present', 'o2present4', 'secair']) if (S.latest[k]) items.push([S.latest[k].label, S.latest[k].text]);
  if (S.monitorStatus) items.push(['Check-engine light (MIL)', S.monitorStatus.mil ? '🔴 ON' : 'Off']);
  if (S.latest.runtime) items.push(['Run time since start', `${Math.floor(S.latest.runtime.value / 60)} min ${S.latest.runtime.value % 60} s`]);
  $('#statusList').innerHTML = items.length ? `<table class="data">${items.map(([a, b]) => `<tr><td class="muted">${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>` : '<div class="empty">Waiting for vehicle…</div>';
}

function renderFindings() {
  const f = [...S.liveFindings].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
  $('#liveFindings').innerHTML = f.length
    ? f.map((x) => `<div class="finding"><span class="status s-${x.severity}">${esc(x.severity)}</span><b>${esc(x.title)}</b><span class="ev">${esc(x.evidence)}</span><span style="grid-column:2" class="muted">${esc(x.detail)}</span></div>`).join('')
    : `<div class="empty">No potential issues in the last readings.${S.phase === 'linked' ? '' : ' (Needs a live connection.)'}</div>`;
}

function startRecording() {
  const v = store.vehicle();
  S.recorder = new SessionRecorder({ vehicleId: v?.id ?? null, vehicleName: vehicleName(v), protocol: S.link?.link.protocol });
  $('#btnRecord').textContent = '■ Stop recording';
  toast('Recording live data to the historical log.');
}
async function stopRecording() {
  if (!S.recorder) return;
  const r = S.recorder; S.recorder = null;
  await r.stop();
  $('#btnRecord').textContent = '● Record log';
  toast(`Log saved (${r.meta.samples} samples).`, 'good');
}

// ---------------------------------------------------------------------------
//  Vehicle profile
// ---------------------------------------------------------------------------
const vehicleName = (v) => (v ? [v.registration, [v.make, v.model].filter(Boolean).join(' '), v.year].filter(Boolean).join(' · ') || (v.ecuVin ? `VIN ${v.ecuVin}` : 'Unnamed vehicle') : 'No profile');

function ensureVehicle() {
  let v = store.vehicle();
  if (!v) { v = store.upsertVehicle({}); store.setActive(v.id); }
  return v;
}

function initVehicleView() {
  $('#btnSaveVehicle').addEventListener('click', () => {
    const data = Object.fromEntries(new FormData($('#vehicleForm')).entries());
    if (data.vin) data.vin = data.vin.toUpperCase().trim();
    const v = store.upsertVehicle({ ...ensureVehicle(), ...data });
    store.setActive(v.id);
    toast('Vehicle profile saved.', 'good');
    renderVehicle();
  });
  $('#btnNewVehicle').addEventListener('click', () => { const v = store.upsertVehicle({}); store.setActive(v.id); renderAll(); toast('New vehicle profile created.'); });
  $('#btnDeleteVehicle').addEventListener('click', () => {
    const v = store.vehicle(); if (!v) return;
    if (!confirm(`Delete the profile "${vehicleName(v)}" and its service records and fault history from this browser?`)) return;
    store.deleteVehicle(v.id); renderAll();
  });
  $('#selVehicle').addEventListener('change', (e) => { store.setActive(e.target.value); renderAll(); });
}

function renderVehicle() {
  const list = store.vehicles();
  const active = store.vehicle();
  $('#selVehicle').innerHTML = list.length ? list.map((v) => `<option value="${v.id}" ${v.id === active?.id ? 'selected' : ''}>${esc(vehicleName(v))}</option>`).join('') : '<option>No profiles yet</option>';
  const f = $('#vehicleForm');
  for (const el of f.elements) if (el.name) el.value = active?.[el.name] ?? '';
  const vi = S.vehicleInfo;
  if (!vi) return;
  const rows = [
    ['VIN reported by ECU', vi.vin ?? 'Not reported (Mode 09 PID 02 unsupported – common before ~2005)'],
    ...Object.entries(vi.vinByEcu).map(([e, vin]) => [`VIN from module ${e}`, vin]),
    ...vi.calIds.map((c) => [`Calibration ID (${c.ecu})`, c.id]),
    ...vi.cvns.map((c) => [`Calibration verification no. (${c.ecu})`, c.cvn]),
    ...Object.entries(vi.ecuNames).map(([e, n]) => [`Module name (${e})`, n]),
    ['Ignition-cycle counter (IUPR)', vi.iupr ? `${vi.iupr.ignitionCycles} cycles (${vi.iupr.ecu})` : 'Not supported'],
  ];
  const docVin = active?.vin;
  const warn = docVin && vi.vin && docVin !== vi.vin ? `<div class="notice bad" style="margin-bottom:10px"><b>VIN mismatch:</b> documents say ${esc(docVin)}, the engine ECU reports ${esc(vi.vin)}.</div>` : '';
  $('#ecuInfo').innerHTML = warn + `<table class="data">${rows.map(([a, b]) => `<tr><td class="muted">${esc(a)}</td><td class="mono">${esc(b)}</td></tr>`).join('')}</table>`;
}

function onVehicleInfo() {
  const vin = S.vehicleInfo?.vin;
  if (vin) {
    const match = store.byVin(vin);
    if (match) { store.setActive(match.id); toast(`Recognised vehicle: ${vehicleName(match)}`, 'good'); }
    else {
      const v = store.vehicle();
      if (v && !v.vin && !v.ecuVin && !v.registration && !v.make) store.upsertVehicle({ ...v, ecuVin: vin });
      else { const nv = store.upsertVehicle({ ecuVin: vin }); store.setActive(nv.id); toast('New vehicle detected: profile created from its VIN. Add the details in Vehicle profile.'); }
    }
  } else ensureVehicle();
  renderAll();
}

// ---------------------------------------------------------------------------
//  Faults
// ---------------------------------------------------------------------------
function initFaultsView() {
  $('#btnScan').addEventListener('click', () => scanFaults(false));
  $('#btnHealth').addEventListener('click', () => { refreshHealth(); toast('Health report updated.'); });
}

function refreshHealth() {
  if (S.dtcs || Object.keys(S.latest).length) { S.health = buildHealthReport(snapshot()); renderHealth(); }
}

async function scanFaults(auto) {
  if (!S.obd || S.phase !== 'linked') return;
  $('#btnScan').disabled = true; $('#btnScan').textContent = 'Scanning…';
  try {
    const stored = await S.obd.readDtcs(0x03);
    const pending = await S.obd.readDtcs(0x07);
    const permanent = await S.obd.readDtcs(0x0A).catch(() => ({ kind: 'permanent', supported: false, codes: [] }));
    S.dtcs = { stored, pending, permanent };
    S.monitorStatus = await S.obd.readMonitorStatus().catch(() => S.monitorStatus);
    S.freezeFrame = stored.codes.length ? await S.obd.readFreezeFrame().catch(() => null) : null;
    const v = ensureVehicle();
    store.recordFaults(v.id, [...stored.codes, ...pending.codes, ...permanent.codes]);
    const n = stored.codes.length + pending.codes.length + permanent.codes.length;
    if (!auto || n) toast(n ? `${n} trouble code(s) found. See Faults & codes.` : 'No trouble codes stored.', n ? 'bad' : 'good');
    S.health = buildHealthReport(snapshot());
  } catch (e) { toast(`Scan failed: ${e.message}`, 'bad'); }
  $('#btnScan').textContent = 'Scan for faults';
  setStatus();
  renderFaults(); renderHealth();
}

function renderFaults() {
  const d = S.dtcs;
  const total = d ? d.stored.codes.length + d.pending.codes.length + d.permanent.codes.length : 0;
  $('#navFaultCount').textContent = total; $('#navFaultCount').classList.toggle('hidden', !total);
  if (d) {
    const card = (k) => {
      const b = d[k];
      const val = !b.supported ? '<span class="muted">Not supported</span>' : `<span style="font-size:26px;font-weight:700">${b.codes.length}</span>`;
      return `<div class="card"><div class="muted">${esc(DTC_KIND_LABEL[k])}</div>${val}</div>`;
    };
    $('#dtcSummary').innerHTML = card('stored') + card('pending') + card('permanent');
    const merged = new Map();
    for (const c of [...d.stored.codes, ...d.pending.codes, ...d.permanent.codes]) {
      const k = `${c.code}|${c.ecu}`;
      if (merged.has(k)) merged.get(k).kinds.push(c.kind); else merged.set(k, { ...c, kinds: [c.kind] });
    }
    const all = [...merged.values()].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
    $('#dtcList').innerHTML = all.length ? all.map(dtcCard).join('') + (S.freezeFrame ? `<div class="card"><h3>Freeze frame: conditions when ${esc(S.freezeFrame.dtc)} was stored</h3><table class="data">${S.freezeFrame.values.map((c) => `<tr><td class="muted">${esc(c.label)}</td><td class="mono">${esc(c.text ?? c.value)} ${esc(c.text ? '' : c.unit)}</td></tr>`).join('')}</table></div>` : '')
      : '<div class="card empty"><img src="assets/cfd-logo.png" alt="">No trouble codes reported by any module.</div>';
  }
  const ms = S.monitorStatus;
  if (ms) {
    const sum = readinessSummary(ms);
    $('#readiness').innerHTML = `<p><span class="status s-${sum.level === 'good' ? 'good' : 'attention'}">${sum.level === 'good' ? 'Ready' : 'Not all ready'}</span> &nbsp; ${esc(sum.text)}</p>
      <p class="muted">MIL: <b>${ms.mil ? 'ON' : 'off'}</b> · ECU-reported confirmed codes: ${ms.dtcCount} · Engine type: ${ms.ignition === 'compression' ? 'diesel (compression ignition)' : 'spark ignition'}</p>
      <table class="data"><thead><tr><th>Monitor</th><th>Type</th><th>Status</th></tr></thead><tbody>${ms.monitors.map((m) => `<tr><td>${esc(m.name)}</td><td class="muted">${m.type}</td><td>${m.complete ? '<span class="status s-good">Complete</span>' : '<span class="status s-attention">Not ready</span>'}</td></tr>`).join('')}</tbody></table>`;
  }
  const v = store.vehicle();
  const hist = Object.values(v?.faults ?? {}).sort((a, b) => b.lastSeen - a.lastSeen);
  $('#faultHistory').innerHTML = hist.length ? hist.map((f) => `<tr><td class="mono"><b>${esc(f.code)}</b></td><td>${esc(f.kind)}</td><td>${esc(f.title)}</td><td class="mono">${esc(f.ecu)}</td><td>${fmtTime(f.firstSeen)}</td><td>${fmtTime(f.lastSeen)}</td><td>${f.active ? '<span class="status s-fault">Present</span>' : `<span class="status s-good">Gone since ${new Date(f.goneSince).toLocaleDateString()}</span>`}</td></tr>`).join('')
    : '<tr><td colspan="7" class="muted">No faults recorded for this vehicle yet.</td></tr>';
}

function dtcCard(d) {
  return `<div class="dtc sev-${d.severity}">
    <div class="head"><span class="code">${esc(d.code)}</span><b>${esc(d.title)}</b><span class="status s-${d.severity}">${esc(SEVERITY_LABEL[d.severity])}</span></div>
    <div class="meta">${(d.kinds ?? [d.kind]).map((k) => `<span class="tag">${esc(DTC_KIND_LABEL[k])}</span>`).join(' ')} <span class="tag">${esc(d.system)}</span> <span class="tag">${esc(d.ecuName)} · ${esc(d.ecu)}</span> ${d.scope === 'manufacturer' ? '<span class="tag">manufacturer-specific</span>' : ''}</div>
    <div>${esc(d.explanation)}</div>
    <div style="margin-top:8px"><b>Recommended checks</b><ul>${d.checks.map((c) => `<li>${esc(c)}</li>`).join('')}</ul></div>
  </div>`;
}

// ---------------------------------------------------------------------------
//  Health
// ---------------------------------------------------------------------------
function snapshot() {
  return {
    link: S.link?.link ?? null, adapter: S.adapter, ecus: S.ecus, supportedPids: S.supportedPids,
    unsupportedPids: S.supportedPids.length ? Object.keys(PIDS).map(Number).filter((p) => !S.supportedPids.includes(p)) : [],
    dtcs: S.dtcs, monitorStatus: S.monitorStatus, freezeFrame: S.freezeFrame, liveFindings: S.liveFindings,
    latest: S.latest, voltage: S.voltage, vehicleInfo: S.vehicleInfo, stats: S.link?.stats, health: S.health,
    rollback: S.rollback, vehicle: store.vehicle(), mileage: S.mileage,
  };
}

function renderHealth() {
  const h = S.health;
  if (!h) return;
  const order = ['engine', 'transmission', 'emissions', 'sensors', 'electrical', 'ecu', 'chassis'];
  $('#healthOut').innerHTML = `
    <div class="card"><div class="score"><img src="assets/cfd-logo.png" style="width:90px;height:90px" alt="">
      <div><div class="muted">Overall condition</div><div class="lvl"><span class="status s-${h.overall}" style="font-size:18px">${esc(GRADE_LABEL[h.overall])}</span></div>
      <div class="muted" style="margin-top:6px">${h.counts.dtcs} trouble code(s) · ${h.counts.live} live finding(s) · ${h.counts.critical} critical · generated ${fmtTime(h.generatedAt)}</div></div></div></div>
    <div class="grid g2" style="margin-top:14px">${order.map((k) => {
      const s = h.sections[k];
      return `<div class="card"><div class="view-head" style="margin:0 0 6px"><h3>${esc(s.title)}</h3><span class="status s-${s.grade}">${esc(GRADE_LABEL[s.grade])}</span></div>
        ${s.items.length ? `<ul style="margin:0 0 0 18px;padding:0">${s.items.map((i) => `<li class="${i.grade === 'good' ? '' : ''}">${esc(i.text)}</li>`).join('')}</ul>` : '<p class="muted">The vehicle provided no data for this system through generic OBD-II.</p>'}</div>`;
    }).join('')}</div>`;
}

// ---------------------------------------------------------------------------
//  Rollback
// ---------------------------------------------------------------------------
function initRollbackView() {
  $('#obsList').innerHTML = OBSERVATIONS.map((o) => `<label style="display:flex;gap:8px;margin:5px 0"><input type="checkbox" value="${o.id}"> ${esc(o.label)}</label>`).join('');
  $('#obsList').addEventListener('change', () => { const v = ensureVehicle(); store.upsertVehicle({ ...v, observations: $$('#obsList input:checked').map((i) => i.value) }); });
  const saveDash = () => {
    const v = ensureVehicle();
    const raw = Number($('#dashKm').value);
    const km = raw > 0 ? Math.round($('#dashUnit').value === 'mi' ? raw * MI_TO_KM : raw) : null;
    store.upsertVehicle({ ...v, dashboard: km ? { km, raw, unit: $('#dashUnit').value, date: new Date().toISOString().slice(0, 10) } : null });
  };
  $('#dashKm').addEventListener('change', saveDash);
  $('#dashUnit').addEventListener('change', saveDash);
  $('#btnAddRec').addEventListener('click', () => {
    const date = $('#recDate').value, raw = Number($('#recKm').value);
    if (!date || !(raw > 0)) { toast('Enter a date and odometer value.', 'bad'); return; }
    const v = ensureVehicle();
    const km = Math.round($('#dashUnit').value === 'mi' ? raw * MI_TO_KM : raw);
    store.upsertVehicle({ ...v, records: [...(v.records ?? []), { id: Math.random().toString(36).slice(2), date, km, source: $('#recSrc').value }] });
    $('#recKm').value = '';
    renderRollbackInputs();
  });
  $('#recTable').addEventListener('click', (e) => {
    const id = e.target.dataset.del; if (!id) return;
    const v = store.vehicle(); store.upsertVehicle({ ...v, records: v.records.filter((r) => r.id !== id) }); renderRollbackInputs();
  });
  $('#btnRollback').addEventListener('click', runRollback);
  $('#btnMfrRead').addEventListener('click', readManufacturer);
}

function renderRollbackInputs() {
  const v = store.vehicle();
  $('#dashKm').value = v?.dashboard?.raw ?? '';
  $('#dashUnit').value = v?.dashboard?.unit ?? 'km';
  $$('#obsList input').forEach((i) => { i.checked = (v?.observations ?? []).includes(i.value); });
  const recs = [...(v?.records ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  $('#recTable').innerHTML = recs.length ? recs.map((r) => `<tr><td>${esc(r.date)}</td><td class="num">${Number(r.km).toLocaleString('en-GB')}</td><td>${esc(r.source)}</td><td><button class="btn sm" data-del="${r.id}">Remove</button></td></tr>`).join('')
    : '<tr><td colspan="4" class="muted">No records yet. Each dated record makes the analysis stronger.</td></tr>';
}

async function readManufacturer() {
  const profiles = store.mfrProfiles;
  if (!profiles.length) { toast('No manufacturer profiles configured (Settings).', 'bad'); return; }
  S.mfrReadings = [];
  const out = [];
  for (const p of profiles) {
    try {
      const r = await S.obd.readDid({ tx: parseInt(p.tx, 16), rx: p.rx ? parseInt(p.rx, 16) : undefined, did: parseInt(p.did, 16) });
      if (r.ok) {
        const bytes = r.data.slice(0, p.bytes ?? r.data.length);
        const raw = bytes.reduce((a, b) => a * 256 + b, 0);
        const km = Math.round(raw * (p.scale ?? 1) * (p.unit === 'mi' ? MI_TO_KM : 1));
        S.mfrReadings.push({ module: `${p.module} ${p.tx}`, label: p.name, km, mapping: p.verified ? 'verified' : 'user' });
        out.push(`<tr><td>${esc(p.name)}</td><td class="mono">${esc(p.tx)} / DID ${esc(p.did)}</td><td class="num">${km.toLocaleString('en-GB')} km</td><td class="src-unverified">unverified mapping</td></tr>`);
      } else out.push(`<tr><td>${esc(p.name)}</td><td class="mono">${esc(p.tx)} / DID ${esc(p.did)}</td><td colspan="2" class="muted">Not available${r.nrc ? `: ${esc(NRC_TEXT[r.nrc] ?? `NRC 0x${r.nrc.toString(16)}`)}` : ''}</td></tr>`);
    } catch (e) { out.push(`<tr><td>${esc(p.name)}</td><td class="mono">${esc(p.tx)}</td><td colspan="2" class="muted">${esc(e.message)}</td></tr>`); }
  }
  $('#mfrOut').innerHTML = `<table class="data"><thead><tr><th>Reading</th><th>Address</th><th>Value</th><th>Source</th></tr></thead><tbody>${out.join('')}</tbody></table>`;
}

function runRollback() {
  const v = ensureVehicle();
  const m = S.mileage ?? {};
  const val = (pid, key) => m[pid]?.channels?.find((c) => c.key === key)?.value;
  const odo = S.latest.odometer?.value ?? val(0xA6, 'odometer');
  S.rollback = analyseRollback({
    dashboard: v.dashboard,
    ecuOdometer: { supported: odo != null, km: odo },
    manufacturer: S.mfrReadings,
    records: v.records ?? [],
    vehicle: { year: Number(v.year) || undefined, firstRegistration: v.firstRegistration || undefined },
    pids: { distSinceClear: S.latest.dist_clr?.value ?? val(0x31, 'dist_clr'), distMil: S.latest.dist_mil?.value ?? val(0x21, 'dist_mil'), warmups: S.latest.warmups?.value ?? val(0x30, 'warmups'), engineHours: val(0x7F, 'eng_hours') },
    iupr: S.vehicleInfo?.iupr ?? null,
    vin: { ecu: S.vehicleInfo?.vin, user: v.vin, byEcu: S.vehicleInfo?.vinByEcu },
    observations: v.observations ?? [],
  });
  renderRollback();
}

function renderRollback() {
  const r = S.rollback; if (!r) return;
  const color = { none: 'var(--status-good)', low: 'var(--status-warning)', elevated: 'var(--status-serious)', high: 'var(--status-critical)', insufficient: 'var(--text-secondary)' }[r.level];
  const deg = Math.round(r.score * 3.6);
  $('#rollbackOut').innerHTML = `
    <div class="card"><div class="score">
      <div class="ring" style="border-radius:50%;background:conic-gradient(${color} ${deg}deg, var(--track) 0);display:grid;place-items:center">
        <div style="width:104px;height:104px;border-radius:50%;background:var(--panel);display:grid;place-items:center;text-align:center"><div><div style="font-size:28px;font-weight:750">${r.score}</div><div class="muted" style="font-size:11px">of 100</div></div></div></div>
      <div style="flex:1;min-width:260px"><div class="lvl" style="color:${color}">${esc(LEVEL_LABEL[r.level])}</div><p>${esc(r.summary)}</p>
        <div class="muted" style="display:flex;align-items:center;gap:10px">Data coverage <div class="meter"><div style="width:${r.coverage}%"></div></div> ${r.coverage}%</div>
        <p class="muted" style="font-size:12px">${esc(r.formula)}</p></div></div></div>
    <div class="grid g2" style="margin-top:14px">
      <div class="card"><h3>Mileage sources</h3><table class="data"><thead><tr><th>Source</th><th>Status</th><th>Value</th></tr></thead><tbody>${r.sources.map((s) => `<tr><td>${esc(s.name)}</td><td class="src-${s.status}"><b>${esc(s.status)}</b></td><td class="mono">${esc(s.value)}</td></tr>`).join('')}</tbody></table>
      <p class="muted" style="font-size:12px"><span class="src-verified">verified</span> = read from the car through a standard · <span class="src-unverified">unverified</span> = manufacturer read with a user-supplied mapping · <span class="src-reported">reported</span> = typed in from documents · unavailable = not provided by this vehicle</p></div>
      <div class="card"><h3>Checks</h3>${r.checks.map((c) => `<div class="finding"><span class="status st-${c.status}">${esc(c.status)}</span><b>${esc(c.title)} ${c.points ? `<span class="tag">+${c.points}</span>` : ''}</b><span class="ev">${esc(c.evidence)}</span><span style="grid-column:2" class="muted">${esc(c.explanation)}</span></div>`).join('')}</div>
    </div>`;
}

// ---------------------------------------------------------------------------
//  Logs
// ---------------------------------------------------------------------------
async function renderLogs() {
  const list = await listSessions().catch(() => []);
  $('#sessionTable').innerHTML = list.length ? list.map((s) => `<tr><td>${fmtTime(s.started)}</td><td>${esc(s.vehicleName)}</td><td>${s.ended ? Math.round((s.ended - s.started) / 1000) + ' s' : '—'}</td><td class="num">${s.samples}</td><td class="mono">${esc(s.protocol)}</td>
    <td style="white-space:nowrap"><button class="btn sm" data-open="${s.id}">View</button> <button class="btn sm" data-csv="${s.id}">CSV</button> <button class="btn sm danger" data-del="${s.id}">Delete</button></td></tr>`).join('')
    : '<tr><td colspan="6" class="muted">No recordings yet. Press "Record log" on the dashboard while connected.</td></tr>';
  $('#sessionTable').onclick = async (e) => {
    const { open, csv, del } = e.target.dataset;
    const meta = list.find((s) => s.id === (open || csv || del));
    if (open) viewSession(meta);
    if (csv) {
      const rows = await loadSession(csv);
      const keys = Object.keys(meta.channels ?? {});
      const lines = [['time', ...keys.map((k) => `${meta.channels[k].label} (${meta.channels[k].unit})`)].join(',')];
      for (const r of rows) lines.push([new Date(r.t).toISOString(), ...keys.map((k) => r[k] ?? '')].join(','));
      downloadText(`cfd420-log-${new Date(meta.started).toISOString().slice(0, 19).replace(/:/g, '')}.csv`, lines.join('\n'), 'text/csv');
    }
    if (del && confirm('Delete this recording?')) { await deleteSession(del); renderLogs(); $('#sessionView').innerHTML = ''; }
  };
}

async function viewSession(meta) {
  const rows = await loadSession(meta.id);
  const keys = Object.keys(meta.channels ?? {}).filter((k) => rows.some((r) => r[k] != null));
  const pref = ['rpm', 'speed', 'ect', 'load', 'stft1', 'ltft1', 'o2v_B1S1', 'ecu_v', 'maf', 'tps'];
  const show = [...pref.filter((k) => keys.includes(k)), ...keys.filter((k) => !pref.includes(k))].slice(0, 8);
  $('#sessionView').innerHTML = `<div class="card"><h3>${esc(meta.vehicleName)} · ${fmtTime(meta.started)} · ${rows.length} samples</h3><p class="muted">Hover a graph to read exact values.</p><div class="charts" id="replay"></div></div>`;
  for (const k of show) {
    const el = document.createElement('div'); el.className = 'chart'; el.innerHTML = '<canvas></canvas>';
    $('#replay').appendChild(el);
    const ch = new LineChart(el.querySelector('canvas'), { label: meta.channels[k].label, unit: meta.channels[k].unit, decimals: k.startsWith('o2') ? 3 : 1 });
    ch.setData(rows.filter((r) => r[k] != null).map((r) => ({ t: r.t, v: r[k] })));
  }
}

// ---------------------------------------------------------------------------
//  Reports
// ---------------------------------------------------------------------------
function initReportsView() {
  const prepare = () => { if (S.dtcs || S.latest.rpm) S.health = buildHealthReport(snapshot()); if (!S.rollback) runRollback(); return snapshot(); };
  const fname = (ext) => { const v = store.vehicle(); return `CFD-420Finder_${(v?.registration || v?.vin || 'vehicle').replace(/\W+/g, '')}_${new Date().toISOString().slice(0, 10)}.${ext}`; };
  $('#btnReportHtml').addEventListener('click', async () => downloadText(fname('html'), await buildReportHtml(prepare()), 'text/html'));
  $('#btnReportPdf').addEventListener('click', async () => { if (!printHtml(await buildReportHtml(prepare()))) toast('Allow pop-ups for this site to print the report.', 'bad'); });
  $('#btnReportJson').addEventListener('click', () => downloadText(fname('json'), JSON.stringify({ app: `CFD-420Finder ${APP_VERSION}`, exported: new Date().toISOString(), ...prepare(), hist: undefined }, null, 2), 'application/json'));
}

function renderReportChecklist() {
  const v = store.vehicle();
  const items = [
    [!!(v?.make && v?.model), 'Vehicle make and model entered'],
    [!!v?.registration, 'Registration number entered'],
    [!!(S.vehicleInfo?.vin || v?.vin), 'VIN known (from ECU or documents)'],
    [!!S.dtcs, 'Fault scan completed (stored, pending, permanent)'],
    [!!S.monitorStatus, 'Readiness monitors read'],
    [Object.keys(S.latest).length > 5, 'Live data captured (engine running)'],
    [!!v?.dashboard, 'Dashboard odometer entered'],
    [(v?.records ?? []).length >= 2, 'At least two service records entered'],
    [!!S.rollback, 'Rollback analysis run'],
  ];
  $('#reportChecklist').innerHTML = items.map(([ok, t]) => `<div style="margin:6px 0">${ok ? '✅' : '⬜'} ${esc(t)}</div>`).join('');
}

// ---------------------------------------------------------------------------
//  Settings / connection / help
// ---------------------------------------------------------------------------
function initSettings() {
  $('#setPoll').value = String(store.settings.pollMs ?? 250);
  $('#setPoll').addEventListener('change', (e) => store.setSetting('pollMs', Number(e.target.value)));
  $('#mfrJson').value = JSON.stringify(store.mfrProfiles, null, 2);
  $('#btnSaveMfr').addEventListener('click', () => {
    try {
      const p = JSON.parse($('#mfrJson').value || '[]');
      if (!Array.isArray(p)) throw new Error('Must be a JSON array');
      for (const e of p) if (!e.tx || !e.did || !e.name) throw new Error('Each entry needs name, tx and did');
      store.setMfrProfiles(p); toast('Manufacturer profiles saved.', 'good');
    } catch (e) { toast(`Invalid JSON: ${e.message}`, 'bad'); }
  });
  $('#btnExportAll').addEventListener('click', () => downloadText(`cfd420-backup-${new Date().toISOString().slice(0, 10)}.json`, store.exportAll(), 'application/json'));
  $('#fileImport').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { store.importAll(await f.text()); toast('Data imported.', 'good'); renderAll(); } catch (err) { toast(`Import failed: ${err.message}`, 'bad'); }
  });
  $('#btnLock').addEventListener('click', () => { localStorage.removeItem('cfd420.unlock'); sessionStorage.removeItem('cfd420.unlock'); location.reload(); });
}

function initConnectionView() {
  $('#btnLinkTest').addEventListener('click', runLinkTest);
  $('#btnDiag').addEventListener('click', runDiag);
  setInterval(() => { if (!$('section[data-view=connection]').classList.contains('hidden')) renderConnection(); }, 2000);
}

// ---------------------------------------------------------------------------
//  USB link test (real adapter; identical checks to tools/serial_link_test.py)
// ---------------------------------------------------------------------------
function crc8(bytes) {
  let c = 0;
  for (const b of bytes) { c ^= b; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff; }
  return c;
}

async function runLinkTest() {
  if (!S.link) return;
  const out = $('#linkTestOut');
  const rows = [];
  const show = () => { out.innerHTML = `<table class="data"><thead><tr><th>Test</th><th>Result</th><th>Details</th></tr></thead><tbody>${rows.map(([n, ok, d]) => `<tr><td>${esc(n)}</td><td>${ok === null ? '<span class="status s-unavailable">running</span>' : ok ? '<span class="status s-good">pass</span>' : '<span class="status s-critical">fail</span>'}</td><td class="mono">${esc(d)}</td></tr>`).join('')}</tbody></table>`; };
  const check = (n, ok, d) => { rows.push([n, ok, d]); show(); };
  $('#btnLinkTest').disabled = true;
  const wasRunning = S.phase === 'linked' || S.phase === 'probing' || S.phase === 'lost';
  S.runId++;                       // pause vehicle polling during the test
  await sleep(300);
  try {
    // 1 latency
    const lat = [];
    for (let i = 0; i < 30; i++) {
      const t0 = performance.now();
      try { await S.link.command('PING', { done: (l) => l.startsWith('PONG'), timeoutMs: 1000 }); lat.push(performance.now() - t0); } catch { /* counted */ }
    }
    lat.sort((a, b) => a - b);
    check('PING round trips', lat.length === 30 && lat.at(-1) < 200, lat.length ? `${lat.length}/30 · min ${lat[0].toFixed(1)} ms · avg ${(lat.reduce((a, b) => a + b, 0) / lat.length).toFixed(1)} ms · max ${lat.at(-1).toFixed(1)} ms` : 'no replies');
    // 2 integrity
    let bad = 0;
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_:.';
    for (let i = 0; i < 50; i++) {
      const len = 1 + Math.floor(Math.random() * 80);
      const txt = Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
      try {
        const r = await S.link.command(`ECHO ${txt}`, { done: (l) => l.startsWith('ECHO'), timeoutMs: 1000 });
        if (r.at(-1) !== `ECHO ${txt}`) bad++;
      } catch { bad++; }
    }
    check('ECHO data integrity', bad === 0, `${50 - bad}/50 strings returned intact`);
    // 3 throughput
    const N = 400;
    const t0 = performance.now();
    const lines = await S.link.command(`BURST ${N}`, { done: (l) => l.startsWith('BURST_END') || l.startsWith('E 0'), timeoutMs: 15000 });
    const dt = (performance.now() - t0) / 1000;
    let ok = 0, err = 0, bytes = 0, expect = 0;
    for (const l of lines) {
      if (!l.startsWith('B ')) continue;
      bytes += l.length + 1;
      const [, idx, crc, hex] = l.split(' ');
      const payload = hex.match(/../g).map((h) => parseInt(h, 16));
      const want = Array.from({ length: 16 }, (_, k) => (Number(idx) * 31 + k * 7) & 0xff);
      if (Number(idx) === expect && parseInt(crc, 16) === crc8(payload) && payload.every((b, k) => b === want[k])) ok++; else err++;
      expect++;
    }
    check('BURST throughput + CRC', ok === N && err === 0, `${ok}/${N} lines valid · ${err} errors · ${(bytes / dt / 1024).toFixed(1)} KiB/s`);
    // 4 robustness
    const longR = await S.link.command('X'.repeat(150), { done: (l) => l.startsWith('E 0'), timeoutMs: 1000 }).catch(() => []);
    check('Over-long line rejected', longR.some((l) => l.includes('LINE_TOO_LONG')), longR.at(-1) ?? 'no reply');
    const unk = await S.link.command('NOT_A_COMMAND', { done: (l) => l.startsWith('E 0'), timeoutMs: 1000 }).catch(() => []);
    check('Unknown command rejected', unk.some((l) => l.includes('UNKNOWN_CMD')), unk.at(-1) ?? 'no reply');
    // 5 firewall on the Arduino itself (bypasses the app firewall on purpose: sends raw lines)
    const fw = [];
    for (const req of ['04', '14', '2E1234AA', '2F', '1101']) {
      const rr = await new Promise((resolve) => {
        const timer = setTimeout(() => { S.link.tap = null; resolve('timeout'); }, 1500);
        S.link.tap = (l) => { if (l.startsWith('E 77')) { clearTimeout(timer); S.link.tap = null; resolve(l); } return l.startsWith('E 77'); };
        S.transport.write(`Q 77 ${req}`);
      });
      fw.push(`${req}→${rr.replace('E 77 ', '')}`);
    }
    const linktest = S.adapter?.backend === 'LINKTEST';
    check('Firmware refuses write/clear/actuate', fw.every((x) => x.includes(linktest ? 'NOLINK' : 'BLOCKED')), fw.join(' · '));
    const st = await S.link.command('STATS', { done: (l) => l.startsWith('STATS'), timeoutMs: 1000 }).catch(() => []);
    check('Adapter statistics', st.length > 0, st.at(-1) ?? 'no reply');
    const allOk = rows.every((r) => r[1]);
    toast(allOk ? 'USB link test passed.' : 'USB link test found problems. See the table.', allOk ? 'good' : 'bad');
  } catch (e) {
    check('Link test aborted', false, e.message);
  }
  $('#btnLinkTest').disabled = false;
  if (wasRunning && S.transport?.isOpen && S.adapter?.backend !== 'LINKTEST') { S.phase = 'probing'; vehicleLoop(++S.runId); }
}

async function runDiag() {
  if (!S.link) return;
  $('#btnDiag').disabled = true;
  const wasRunning = S.adapter?.backend !== 'LINKTEST';
  S.runId++;
  await sleep(300);
  try {
    const lines = await S.link.command('DIAG', { done: (l) => l === 'DIAG END', timeoutMs: 20000 });
    const items = lines.filter((l) => l.startsWith('DIAG ') && l !== 'DIAG END').map((l) => l.split(' '));
    $('#linkTestOut').innerHTML = `<h3 style="margin:6px 0">Adapter self-test</h3><table class="data"><thead><tr><th>Item</th><th>Result</th><th>Details</th></tr></thead><tbody>${items.map(([, item, res, ...rest]) => `<tr><td>${esc(item)}</td><td>${res === 'OK' ? '<span class="status s-good">ok</span>' : '<span class="status s-critical">fail</span>'}</td><td class="mono">${esc(rest.join(' ').replace(/_/g, ' '))}</td></tr>`).join('')}</tbody></table>
      <p class="muted">The self-test only checks the Arduino ↔ interface wiring and the supply voltage. Bus checks are receive-only; no request is sent to the vehicle.</p>`;
  } catch (e) { toast(`Self-test failed: ${e.message}`, 'bad'); }
  $('#btnDiag').disabled = false;
  S.link.link.up = false;
  if (wasRunning && S.transport?.isOpen) { S.phase = 'probing'; setStatus(); vehicleLoop(++S.runId); }
}

function renderConnection() {
  const st = S.link?.stats;
  const cards = [
    ['Adapter', S.adapter ? `CFD420 firmware ${S.adapter.fw}<br>Backend: ${esc(S.adapter.backend)}<br>Line protocol v${S.adapter.proto}` : 'Not connected'],
    ['Vehicle link', S.link?.link.up ? `${esc(S.link.link.protocol)}<br>Family: ${esc(S.link.link.family)}<br>Modules: ${S.ecus.map((e) => esc(e.key)).join(', ')}` : 'No link'],
    ['Statistics', st ? `Requests: ${st.requests}<br>OK: ${st.ok} · no data: ${st.nodata} · errors: ${st.errors}<br>Last latency: ${st.lastLatencyMs} ms` : '—'],
  ];
  $('#connCards').innerHTML = cards.map(([t, b]) => `<div class="card"><h3>${t}</h3><div class="muted">${b}</div></div>`).join('');
  const c = $('#console'); c.textContent = S.consoleLines.join('\n'); c.scrollTop = c.scrollHeight;
}

function initHelp() {
  $('#lnkDocs').href = DOCS_URL;
  const cards = [
    ['What you need', `<ul><li>Arduino Mega 2560 (or Uno/Nano for CAN-only)</li><li>OBD interface: STN1110/STN2120 board (e.g. SparkFun OBD-II UART) for all protocols, <i>or</i> MCP2515 + TJA1050/MCP2562 CAN module for CAN-only</li><li>OBD-II (J1962) male cable / DB9 cable</li><li>1 A fuse, TVS diode, buck converter (if powering from the car)</li><li>USB cable to a computer with Chrome/Edge</li></ul>`],
    ['First connection (in stages)', `<ol><li><b>USB link:</b> flash <span class="mono">firmware/SerialLinkTest</span>, then <b>Connect adapter</b> → <i>Connection</i> → <b>Run link test</b> (or <span class="mono">tools/serial_link_test.py</span>)</li><li><b>Adapter:</b> flash <span class="mono">firmware/CFD420Finder</span> with your backend in <span class="mono">config.h</span>, wire the OBD interface, run <b>Adapter self-test</b></li><li><b>Vehicle:</b> plug into the OBD-II port, ignition ON. The app detects the protocol and starts reading</li></ol><a href="${REPO_URL}/blob/main/docs/06-flashing-and-testing.md" target="_blank" rel="noopener">Flashing &amp; testing guide</a> · <a href="${REPO_URL}/blob/main/docs/01-hardware.md" target="_blank" rel="noopener">Schematics &amp; pin mapping</a>`],
    ['Safety', `<ul><li>Read-only: clearing codes, actuator tests and writes are blocked in both the firmware and the app</li><li>Never operate the app while driving. Use a passenger or a data logger session</li><li>Keep cables clear of pedals and the steering column</li><li>Unplug when parked for long periods (the adapter draws battery current)</li></ul>`],
    ['Limitations', `<ul><li>Generic OBD-II covers mainly engine & emissions. ABS, airbag, body and many gearbox faults need manufacturer protocols</li><li>Which parameters exist depends on the car; unsupported ones are shown as such</li><li>No universal odometer in OBD-II (PID A6 only on some newer cars)</li><li>Rollback analysis gives a suspicion level, never proof</li></ul>`],
    ['Browser requirements', `Web Serial works in desktop <b>Chrome / Edge 89+</b> on Windows, macOS, Linux and ChromeOS, over HTTPS or localhost. Not in Firefox/Safari or mobile browsers.`],
    ['Source & documentation', `Firmware, wiring diagram, BOM and guides: <a href="${REPO_URL}" target="_blank" rel="noopener">${REPO_URL.replace('https://', '')}</a><br><span class="muted">App version ${APP_VERSION}</span>`],
  ];
  $('#helpCards').innerHTML = cards.map(([t, b]) => `<div class="card"><h3>${t}</h3>${b}</div>`).join('');
}

function renderAll() {
  renderVehicle(); renderFaults(); renderHealth(); renderRollbackInputs(); renderRollback(); renderFindings(); setStatus();
}

window.addEventListener('beforeunload', () => { S.recorder?.flush(); });
boot();
