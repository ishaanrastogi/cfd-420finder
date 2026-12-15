// =============================================================================
//  Local persistence. Everything stays in this browser (no server, no cloud).
//   - localStorage: vehicle profiles, service records, fault history, settings
//   - IndexedDB:    recorded live-data sessions (historical logs)
// =============================================================================
const LS_KEY = 'cfd420.v1';

const blank = () => ({ vehicles: {}, activeVehicle: null, settings: { units: 'metric', pollMs: 250 }, mfrProfiles: [] });

export function uid() { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }

class LocalStore {
  constructor() {
    try { this.db = { ...blank(), ...JSON.parse(localStorage.getItem(LS_KEY) || '{}') }; }
    catch { this.db = blank(); }
  }
  save() { localStorage.setItem(LS_KEY, JSON.stringify(this.db)); }

  get settings() { return this.db.settings; }
  setSetting(k, v) { this.db.settings[k] = v; this.save(); }

  vehicles() { return Object.values(this.db.vehicles).sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0)); }
  vehicle(id = this.db.activeVehicle) { return id ? this.db.vehicles[id] ?? null : null; }
  activeId() { return this.db.activeVehicle; }
  setActive(id) { this.db.activeVehicle = id; this.save(); }

  upsertVehicle(v) {
    const id = v.id ?? uid();
    const prev = this.db.vehicles[id] ?? { records: [], faults: {}, scans: [], observations: [], dashboard: null };
    this.db.vehicles[id] = { ...prev, ...v, id, updated: Date.now() };
    this.save();
    return this.db.vehicles[id];
  }
  deleteVehicle(id) { delete this.db.vehicles[id]; if (this.db.activeVehicle === id) this.db.activeVehicle = null; this.save(); }

  /** find a vehicle profile by VIN (used for auto-matching on connect) */
  byVin(vin) { const V = vin?.toUpperCase(); return V ? this.vehicles().find((v) => v.vin?.toUpperCase() === V || v.ecuVin?.toUpperCase() === V) ?? null : null; }

  /** Merge a DTC scan into the vehicle's fault history. */
  recordFaults(vehicleId, codes) {
    const v = this.db.vehicles[vehicleId];
    if (!v) return;
    const now = Date.now();
    v.faults ??= {};
    const seen = new Set();
    for (const c of codes) {
      const k = `${c.code}|${c.kind}|${c.ecu}`;
      seen.add(k);
      const f = v.faults[k] ?? { code: c.code, kind: c.kind, ecu: c.ecu, ecuName: c.ecuName, title: c.title, severity: c.severity, system: c.system, firstSeen: now, count: 0 };
      f.lastSeen = now; f.count++; f.active = true; f.title = c.title;
      v.faults[k] = f;
    }
    for (const [k, f] of Object.entries(v.faults)) if (!seen.has(k) && f.active) { f.active = false; f.goneSince = now; }
    v.scans ??= [];
    v.scans.push({ t: now, codes: codes.map((c) => `${c.code}:${c.kind}`) });
    v.scans = v.scans.slice(-200);
    this.save();
  }

  get mfrProfiles() { return this.db.mfrProfiles ?? []; }
  setMfrProfiles(p) { this.db.mfrProfiles = p; this.save(); }

  exportAll() { return JSON.stringify(this.db, null, 2); }
  importAll(json) { const d = JSON.parse(json); this.db = { ...blank(), ...d }; this.save(); }
}
export const store = new LocalStore();

// ------------------------------------------------------------------ IndexedDB logs
const IDB_NAME = 'cfd420-logs';
let dbp = null;
function idb() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(IDB_NAME, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('sessions', { keyPath: 'id' });
      const c = d.createObjectStore('chunks', { keyPath: ['sessionId', 'idx'] });
      c.createIndex('bySession', 'sessionId');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
const tx = async (stores, mode, fn) => {
  const d = await idb();
  return new Promise((res, rej) => {
    const t = d.transaction(stores, mode);
    const out = fn(t);
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
  });
};

export class SessionRecorder {
  constructor(meta) {
    this.meta = { id: uid(), started: Date.now(), samples: 0, ...meta };
    this.buf = [];
    this.idx = 0;
    this.channels = {};
    this.timer = setInterval(() => this.flush(), 5000);
    tx(['sessions'], 'readwrite', (t) => t.objectStore('sessions').put(this.meta)).catch(() => {});
  }
  add(t, values) {
    for (const [k, ch] of Object.entries(values)) this.channels[k] ??= { label: ch.label, unit: ch.unit };
    const row = { t };
    for (const [k, ch] of Object.entries(values)) if (typeof ch.value === 'number') row[k] = ch.value;
    this.buf.push(row);
    this.meta.samples++;
  }
  async flush() {
    if (!this.buf.length) return;
    const rows = this.buf.splice(0);
    const idx = this.idx++;
    this.meta.ended = Date.now();
    this.meta.channels = this.channels;
    await tx(['sessions', 'chunks'], 'readwrite', (t) => {
      t.objectStore('chunks').put({ sessionId: this.meta.id, idx, rows });
      t.objectStore('sessions').put(this.meta);
    }).catch((e) => console.warn('log flush failed', e));
  }
  async stop() { clearInterval(this.timer); await this.flush(); }
}

export async function listSessions() {
  return (await tx(['sessions'], 'readonly', (t) => t.objectStore('sessions').getAll())).sort((a, b) => b.started - a.started);
}
export async function loadSession(id) {
  const chunks = await tx(['chunks'], 'readonly', (t) => t.objectStore('chunks').index('bySession').getAll(id));
  return chunks.sort((a, b) => a.idx - b.idx).flatMap((c) => c.rows);
}
export async function deleteSession(id) {
  const chunks = await tx(['chunks'], 'readonly', (t) => t.objectStore('chunks').index('bySession').getAllKeys(id));
  await tx(['sessions', 'chunks'], 'readwrite', (t) => {
    t.objectStore('sessions').delete(id);
    for (const k of chunks) t.objectStore('chunks').delete(k);
  });
}
