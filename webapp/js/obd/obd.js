// =============================================================================
//  OBD service: turns raw link requests into meaningful vehicle data.
//  All reads only. Every value carries its source module and a timestamp.
// =============================================================================
import { decodeSupportBitmap, parseMode01, decodePid, PIDS } from './pids.js';
import { parseDtcMessage, describeDtc } from './dtc.js';
import { decodeMonitorStatus } from './readiness.js';
import { ecuName } from '../protocol/isotp.js';

const ascii = (bytes) => String.fromCharCode(...bytes.filter((b) => b >= 0x20 && b < 0x7f)).trim();

export class ObdService {
  /** @param {import('../protocol/link.js').LinkClient} link */
  constructor(link) {
    this.link = link;
    this.reset();
  }

  reset() {
    this.supported = new Map();   // ecu -> Set(pid)
    this.allSupported = new Set();
    this.primaryEcu = null;
    this.ecus = [];
    this.mode09Supported = new Map();
  }

  get family() { return this.link.link.family; }
  get multiPid() { return this.family === 'CAN11' || this.family === 'CAN29'; }

  async _req(bytes, opts) {
    try { return await this.link.request(bytes, opts); }
    catch (e) { if (e.code === 'NODATA') return new Map(); throw e; }
  }

  /** Discover modules and the PIDs each supports (01 00, 01 20, ...). */
  async discover() {
    this.reset();
    let base = 0x00;
    let anyContinue = true;
    while (anyContinue && base <= 0xE0) {
      const res = await this._req([0x01, base]);
      anyContinue = false;
      for (const [ecu, msgs] of res) {
        for (const m of msgs) {
          if (m[0] !== 0x41 || m[1] !== base || m.length < 6) continue;
          const pids = decodeSupportBitmap(base, m.slice(2, 6));
          if (!this.supported.has(ecu)) this.supported.set(ecu, new Set());
          pids.forEach((p) => this.supported.get(ecu).add(p));
          if (pids.includes(base + 0x20)) anyContinue = true;
        }
      }
      base += 0x20;
    }
    for (const set of this.supported.values()) set.forEach((p) => { if (p % 0x20) this.allSupported.add(p); });
    // primary ECU = the one supporting most PIDs (normally the engine ECU)
    this.ecus = [...this.supported.entries()]
      .map(([key, set]) => ({ key, name: ecuName(key, this.family), pidCount: [...set].filter((p) => p % 0x20).length }))
      .sort((a, b) => b.pidCount - a.pidCount);
    this.primaryEcu = this.ecus[0]?.key ?? null;
    return { ecus: this.ecus, supported: [...this.allSupported].sort((a, b) => a - b) };
  }

  isSupported(pid) { return this.allSupported.has(pid); }

  /**
   * Read a list of PIDs (batched up to 6 per request on CAN).
   * @returns {Map<number, {ecu, data, channels}>}
   */
  async readPids(pids) {
    const out = new Map();
    const list = pids.filter((p) => this.isSupported(p) && PIDS[p]);
    const batch = this.multiPid ? 6 : 1;
    for (let i = 0; i < list.length; i += batch) {
      const chunk = list.slice(i, i + batch);
      const res = await this._req([0x01, ...chunk]);
      for (const [ecu, msgs] of res) {
        for (const m of msgs) {
          if (m[0] !== 0x41) continue;
          for (const [pid, data] of parseMode01(m.slice(1))) {
            // prefer primary ECU when several modules answer the same PID
            if (out.has(pid) && ecu !== this.primaryEcu) continue;
            out.set(pid, { ecu, data, channels: decodePid(pid, data) });
          }
        }
      }
    }
    return out;
  }

  async readMonitorStatus() {
    if (!this.isSupported(0x01)) return null;
    const res = await this._req([0x01, 0x01]);
    const perEcu = [];
    for (const [ecu, msgs] of res) {
      for (const m of msgs) if (m[0] === 0x41 && m[1] === 0x01 && m.length >= 6) perEcu.push({ ecu, ...decodeMonitorStatus(m.slice(2, 6)) });
    }
    if (!perEcu.length) return null;
    const primary = perEcu.find((p) => p.ecu === this.primaryEcu) ?? perEcu[0];
    return { ...primary, mil: perEcu.some((p) => p.mil), perEcu };
  }

  /** mode: 0x03 stored, 0x07 pending, 0x0A permanent */
  async readDtcs(mode) {
    const kind = { 0x03: 'stored', 0x07: 'pending', 0x0A: 'permanent' }[mode];
    let res;
    try { res = await this.link.request([mode]); }
    catch (e) {
      if (e.code === 'NODATA') return { kind, supported: true, codes: [] };
      if (mode === 0x0A && (e.code === 'BADREQ' || e.code === 'TIMEOUT')) return { kind, supported: false, codes: [] };
      throw e;
    }
    const codes = [];
    for (const [ecu, msgs] of res) {
      for (const m of msgs) {
        if (m[0] === 0x7F) { if (mode === 0x0A) return { kind, supported: false, codes: [] }; continue; }
        if (m[0] !== mode + 0x40) continue;
        for (const c of parseDtcMessage(m, this.family)) {
          if (!codes.some((x) => x.code === c && x.ecu === ecu)) codes.push({ ...describeDtc(c), kind, ecu, ecuName: ecuName(ecu, this.family) });
        }
      }
    }
    return { kind, supported: true, codes };
  }

  /** Freeze frame (mode 02) for the PIDs that matter most. */
  async readFreezeFrame() {
    const res = await this._req([0x02, 0x02, 0x00]);
    let dtc = null;
    for (const [, msgs] of res) for (const m of msgs) if (m[0] === 0x42 && m[1] === 0x02 && m.length >= 5) {
      const a = m[3], b = m[4];
      if (a || b) dtc = parseDtcMessage([0x43, a, b], 'LEGACY')[0];
    }
    if (!dtc) return null;
    const pids = [0x04, 0x05, 0x06, 0x07, 0x0B, 0x0C, 0x0D, 0x0F, 0x11, 0x03].filter((p) => this.isSupported(p));
    const values = [];
    for (const pid of pids) {
      const r = await this._req([0x02, pid, 0x00]);
      for (const [, msgs] of r) for (const m of msgs) if (m[0] === 0x42 && m[1] === pid) values.push(...decodePid(pid, m.slice(3)));
    }
    return { dtc, values };
  }

  // ---------------------------------------------------------------- mode 09
  async _mode09(pid) {
    const res = await this._req([0x09, pid]);
    const per = new Map();
    for (const [ecu, msgs] of res) {
      const parts = [];
      for (const m of msgs) {
        if (m[0] !== 0x49 || m[1] !== pid) continue;
        if (this.multiPid) parts.push(...m.slice(3));       // [49 pid count data...]
        else parts.push(...m.slice(3));                      // legacy: [49 pid msgIndex data(4)]
      }
      if (parts.length) per.set(ecu, parts);
    }
    return per;
  }

  async readVehicleInfo() {
    const info = { vin: null, vinByEcu: {}, calIds: [], cvns: [], ecuNames: {}, iupr: null };
    const vin = await this._mode09(0x02);
    for (const [ecu, bytes] of vin) {
      const v = ascii(bytes).replace(/[^A-Z0-9]/gi, '').toUpperCase();
      if (v.length >= 17) { info.vinByEcu[ecu] = v.slice(-17); info.vin ??= v.slice(-17); }
    }
    const cal = await this._mode09(0x04);
    for (const [ecu, bytes] of cal) {
      for (let i = 0; i + 16 <= bytes.length; i += 16) {
        const s = ascii(bytes.slice(i, i + 16));
        if (s) info.calIds.push({ ecu, id: s });
      }
    }
    const cvn = await this._mode09(0x06);
    for (const [ecu, bytes] of cvn) {
      for (let i = 0; i + 4 <= bytes.length; i += 4) info.cvns.push({ ecu, cvn: bytes.slice(i, i + 4).map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase() });
    }
    const names = await this._mode09(0x0A);
    for (const [ecu, bytes] of names) info.ecuNames[ecu] = ascii(bytes).replace(/\u0000/g, '');
    info.iupr = await this.readIupr();
    return info;
  }

  /** In-use performance tracking (mode 09 PID 08 spark / 0B compression). */
  async readIupr() {
    for (const pid of [0x08, 0x0B]) {
      const res = await this._mode09(pid);
      for (const [ecu, bytes] of res) {
        if (bytes.length < 4) continue;
        const counters = [];
        for (let i = 0; i + 1 < bytes.length; i += 2) counters.push((bytes[i] << 8) | bytes[i + 1]);
        return { ecu, type: pid === 0x08 ? 'spark' : 'compression', obdCond: counters[0], ignitionCycles: counters[1], counters };
      }
    }
    return null;
  }

  /** Mileage-related standard PIDs (each may be unsupported). */
  async readMileageData() {
    const pids = [0x21, 0x30, 0x31, 0x4D, 0x4E, 0x7F, 0xA6, 0x1F];
    const res = await this.readPids(pids);
    const out = {};
    for (const pid of pids) {
      const r = res.get(pid);
      out[pid] = r ? { supported: true, ecu: r.ecu, channels: r.channels } : { supported: this.isSupported(pid), channels: [] };
    }
    return out;
  }

  /**
   * Manufacturer-specific UDS ReadDataByIdentifier (service 0x22) - read only.
   * @param {{tx:number, rx?:number, did:number}} q
   */
  async readDid({ tx, rx, did }) {
    const res = await this.link.request([0x22, (did >> 8) & 0xff, did & 0xff], { tx, rx, timeoutMs: 8000 });
    for (const [, msgs] of res) {
      for (const m of msgs) {
        if (m[0] === 0x62 && ((m[1] << 8) | m[2]) === did) return { ok: true, data: m.slice(3) };
        if (m[0] === 0x7F) return { ok: false, nrc: m[2] };
      }
    }
    return { ok: false, nrc: null };
  }
}

export const NRC_TEXT = {
  0x10: 'General reject', 0x11: 'Service not supported', 0x12: 'Sub-function not supported', 0x13: 'Incorrect message length',
  0x22: 'Conditions not correct', 0x31: 'Request out of range (identifier not supported)', 0x33: 'Security access denied',
  0x7E: 'Not supported in active session', 0x7F: 'Service not supported in active session',
};
