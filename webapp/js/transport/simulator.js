// =============================================================================
//  Built-in vehicle simulator.
//  Speaks exactly the same USB line protocol as the real firmware, so the
//  whole stack (link client, ISO-TP reassembly, decoding, analysis, UI) is
//  exercised without hardware. Every value is synthetic and the UI shows a
//  "SIMULATION" badge whenever this transport is active.
// =============================================================================
import { Emitter, hex2 } from '../core/emitter.js';
import { checkRequest } from '../protocol/safety.js';

export const SCENARIOS = {
  healthy: {
    label: 'Healthy 2019 petrol hatchback (CAN 11-bit)', family: 'CAN11', protocol: 'SIM-ISO15765-4-11/500',
    vin: 'SMCFD0HEALTHY0019', year: 2019, fuel: 1, odometerKm: 48210, ignitionCycles: 4100, obdCond: 1650,
    distSinceClear: 21500, warmups: 255, timeSinceClear: 31000, stored: [], pending: [], permanent: [],
    monitorsIncomplete: 0, mil: false, trims: [1.5, 2.3], coolantMax: 92, o2Healthy: true, catHealthy: true, banks: 1,
  },
  faults: {
    label: 'Faulty 2014 petrol saloon: misfire, lean (CAN 11-bit)', family: 'CAN11', protocol: 'SIM-ISO15765-4-11/500',
    vin: 'SMCFD0FAULTS00014', year: 2014, fuel: 1, odometerKm: null, ignitionCycles: 9800, obdCond: 3100,
    distSinceClear: 1840, warmups: 41, timeSinceClear: 2300, stored: ['P0302', 'P0171'], pending: ['P0420'], permanent: ['P0302'],
    monitorsIncomplete: 0x21, mil: true, trims: [9.5, 14.8], coolantMax: 107, o2Healthy: false, catHealthy: false, banks: 2,
  },
  rollback: {
    label: 'Used 2016 diesel estate: mileage inconsistencies (CAN 11-bit)', family: 'CAN11', protocol: 'SIM-ISO15765-4-11/500',
    vin: 'SMCFD0RLLBACK0016', year: 2016, fuel: 4, odometerKm: null, ignitionCycles: 21400, obdCond: 7200,
    distSinceClear: 96, warmups: 4, timeSinceClear: 140, stored: [], pending: [], permanent: [],
    monitorsIncomplete: 0x43, mil: false, trims: [0.8, -1.6], coolantMax: 88, o2Healthy: true, catHealthy: true, banks: 1,
    engineHours: 4920, diesel: true,
    // demo manufacturer data (simulator only): cluster at 714/77E, ECM at 7E0/7E8, TCM at 7E1/7E9
    dids: { '714:2203': 61980, '7E0:F40D': 187450, '7E1:F40D': 187300 },
  },
  legacy: {
    label: '2004 petrol coupé, ISO 9141-2 K-line (legacy)', family: 'LEGACY', protocol: 'SIM-ISO9141-2',
    vin: 'SMCFD0LEGACY00004', year: 2004, fuel: 1, odometerKm: null, ignitionCycles: null,
    distSinceClear: 8100, warmups: 160, timeSinceClear: null, stored: ['P0420'], pending: [], permanent: null,
    monitorsIncomplete: 0, mil: true, trims: [3.1, 6.3], coolantMax: 93, o2Healthy: true, catHealthy: false, banks: 1,
  },
};

const PID_SETS = {
  modern: [0x01, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0B, 0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x11, 0x13, 0x14, 0x15, 0x1C, 0x1F, 0x20,
    0x21, 0x2E, 0x2F, 0x30, 0x31, 0x33, 0x3C, 0x40, 0x41, 0x42, 0x43, 0x44, 0x45, 0x46, 0x47, 0x49, 0x4A, 0x4C, 0x4D, 0x4E, 0x51, 0x5C, 0x60, 0x80, 0xA0, 0xA6],
  diesel: [0x01, 0x04, 0x05, 0x0B, 0x0C, 0x0D, 0x0F, 0x10, 0x11, 0x1C, 0x1F, 0x20, 0x21, 0x23, 0x2C, 0x2D, 0x2F, 0x30, 0x31, 0x33, 0x40,
    0x41, 0x42, 0x46, 0x49, 0x4D, 0x4E, 0x51, 0x5C, 0x5E, 0x60, 0x7F],
  legacy: [0x01, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x11, 0x13, 0x14, 0x15, 0x1C, 0x20, 0x21],
};

const u16 = (v) => [(v >> 8) & 0xff, v & 0xff];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dtcBytes = (code) => {
  const L = { P: 0, C: 1, B: 2, U: 3 }[code[0]];
  const a = (L << 6) | (parseInt(code[1], 16) << 4) | parseInt(code[2], 16);
  const b = parseInt(code.slice(3), 16);
  return [a, b];
};

export class SimulatorTransport extends Emitter {
  constructor(scenario = 'healthy') {
    super();
    this.kind = 'simulator';
    this.setScenario(scenario);
    this.open_ = false;
    this.linkUp = false;
    this.ignition = true;
    this.t0 = performance.now();
  }

  setScenario(key) {
    this.scenarioKey = key;
    this.s = SCENARIOS[key];
    this.t0 = performance.now();
    this.linkUp = false;
  }

  get isOpen() { return this.open_; }
  async open() { this.open_ = true; this.emit('open', { simulator: true }); setTimeout(() => this._out('READY CFD420 1.0.0 SIM-WEB'), 30); }
  async close() { this.open_ = false; this.linkUp = false; this.emit('close', 'closed'); }

  /** Test helpers for the "Simulate" menu */
  setIgnition(on) { this.ignition = on; if (!on) this.linkUp = false; else this.t0 = performance.now(); }
  unplug() { this.open_ = false; this.linkUp = false; this.emit('close', 'unplugged'); }

  _out(line) { if (this.open_) this.emit('line', line); }

  async write(line) {
    if (!this.open_) throw new Error('Simulator closed');
    const delay = this.s.family === 'LEGACY' ? 60 + Math.random() * 40 : 12 + Math.random() * 20;
    setTimeout(() => this._handle(line.trim()), delay);
  }

  _handle(line) {
    if (line === 'HELLO') return this._out('HELLO CFD420 1.0.0 SIM-WEB 1');
    if (line === 'PING') return this._out(`PONG ${Math.round(performance.now())}`);
    if (line === 'VBAT') return this._out(`V ${Math.round(this._volts() * 1000)}`);
    if (line === 'CLOSE') { this.linkUp = false; return this._out('LINK DOWN closed'); }
    if (line === 'INIT') {
      setTimeout(() => {
        if (!this.ignition) { this._out('I vehicle_not_responding_check_ignition'); return this._out('LINK DOWN no_response'); }
        this.linkUp = true;
        this._out(`LINK UP ${this.s.family} ${this.s.protocol}`);
      }, this.s.family === 'LEGACY' ? 1800 : 400);
      return;
    }
    if (line.startsWith('Q ')) {
      const [, seqS, hex, addr] = line.split(' ');
      const seq = Number(seqS);
      const bytes = hex.match(/../g).map((h) => parseInt(h, 16));
      if (!checkRequest(bytes).ok) return this._out(`E ${seq} BLOCKED_SERVICE`);
      if (!this.ignition || !this.linkUp) return this._out(`E ${seq} ${this.linkUp ? 'LINKLOST' : 'NOLINK'}`);
      let tx = 0, rx = 0;
      if (addr) { const [a, b] = addr.split(':'); tx = parseInt(a, 16); rx = b ? parseInt(b, 16) : tx + 8; }
      const replies = this._answer(bytes, tx);
      if (!replies.length) return this._out(`E ${seq} NODATA`);
      let frames = 0;
      for (const [ecu, payload] of replies) {
        const hdr = tx ? rx.toString(16).toUpperCase() : ecu;
        for (const f of this._frames(hdr, payload)) { this._out(`F ${seq} ${f}`); frames++; }
      }
      return this._out(`D ${seq} ${frames}`);
    }
    this._out('E 0 UNKNOWN_CMD');
  }

  // ---------------------------------------------------------------- framing
  _frames(ecu, p) {
    const out = [];
    const H = (b) => b.map(hex2).join('');
    if (this.s.family === 'LEGACY') {
      // header 48 6B <src>, data <= 7 bytes per message (multi-message mode 09 handled in _answer)
      const src = ecu === '7E9' ? '18' : '10';
      for (const msg of (Array.isArray(p[0]) ? p : [p])) out.push(`486B${src} ${H(msg)}`);
      return out;
    }
    if (p.length <= 7) { out.push(`${ecu} ${H([p.length, ...p, ...Array(7 - p.length).fill(0x55)])}`); return out; }
    out.push(`${ecu} ${H([0x10 | (p.length >> 8), p.length & 0xff, ...p.slice(0, 6)])}`);
    let idx = 1;
    for (let o = 6; o < p.length; o += 7, idx++) {
      const chunk = p.slice(o, o + 7);
      out.push(`${ecu} ${H([0x20 | (idx & 0x0f), ...chunk, ...Array(7 - chunk.length).fill(0x55)])}`);
    }
    return out;
  }

  // ---------------------------------------------------------------- model
  _phase() {
    // 60 s cycle: 0-12 idle, 12-22 accelerate, 22-40 cruise, 40-50 decel, 50-60 idle
    const t = ((performance.now() - this.t0) / 1000) % 60;
    if (t < 12) return { rpm: 780, speed: 0, load: 24, tps: 12 };
    if (t < 22) { const k = (t - 12) / 10; return { rpm: 1200 + 2600 * k, speed: 90 * k, load: 55 + 25 * k, tps: 30 + 35 * k }; }
    if (t < 40) return { rpm: 2300, speed: 90, load: 38, tps: 22 };
    if (t < 50) { const k = (t - 40) / 10; return { rpm: 2300 - 1500 * k, speed: 90 * (1 - k), load: 12, tps: 11 }; }
    return { rpm: 790, speed: 0, load: 25, tps: 12 };
  }
  _elapsed() { return (performance.now() - this.t0) / 1000; }
  _coolant() { return clamp(20 + this._elapsed() * 1.5, 20, this.s.coolantMax); }
  _volts() { return this.ignition ? (this._phase().rpm > 400 ? 14.1 + Math.sin(this._elapsed()) * 0.08 : 12.5) : 12.4; }
  _noise(a) { return (Math.random() - 0.5) * 2 * a; }

  _pidValue(pid) {
    const s = this.s, ph = this._phase();
    const rpm = ph.rpm + this._noise(this.scenarioKey === 'faults' ? 70 : 15) + (this.scenarioKey === 'faults' && ph.speed === 0 ? this._noise(120) : 0);
    const trimByte = (pct) => clamp(Math.round(pct * 1.28 + 128), 0, 255);
    const ect = this._coolant();
    const closed = ect > 60;
    switch (pid) {
      case 0x01: {
        const nDtc = s.stored.length;
        const A = (s.mil ? 0x80 : 0) | nDtc;
        const B = s.diesel ? 0x0F : 0x07;          // continuous monitors available (+ diesel flag)
        const C = s.diesel ? 0xE3 : 0x65;          // supported non-continuous monitors
        const D = s.monitorsIncomplete & C;
        return [A, B, C, D];
      }
      case 0x03: return [closed ? 2 : 1, s.banks > 1 ? (closed ? 2 : 1) : 0];
      case 0x04: return [Math.round(ph.load * 2.55)];
      case 0x05: return [Math.round(ect + 40)];
      case 0x06: return [trimByte(closed ? s.trims[0] + this._noise(3) : 0)];
      case 0x07: return [trimByte(closed ? s.trims[1] : 0)];
      case 0x0B: return [Math.round(30 + ph.load * 0.7)];
      case 0x0C: return u16(Math.round(rpm * 4));
      case 0x0D: return [Math.round(ph.speed)];
      case 0x0E: return [Math.round((12 + ph.rpm / 400 + 64) * 2)];
      case 0x0F: return [Math.round(28 + 40)];
      case 0x10: return u16(Math.round((rpm / 60) * ph.load * 0.12 * 100 / 10));
      case 0x11: return [Math.round(ph.tps * 2.55)];
      case 0x13: return [s.banks > 1 ? 0x33 : 0x03];
      case 0x14: {
        const t = performance.now() / 1000;
        let v = s.o2Healthy ? 0.45 + 0.4 * Math.sign(Math.sin(t * 6.3)) * (closed ? 1 : 0) : 0.18 + this._noise(0.04);
        if (!closed) v = 0.45;
        return [clamp(Math.round(v * 200), 0, 255), trimByte(s.trims[0])];
      }
      case 0x15: {
        const t = performance.now() / 1000;
        const v = s.catHealthy ? 0.68 + this._noise(0.02) : 0.45 + 0.35 * Math.sign(Math.sin(t * 5.1));
        return [clamp(Math.round(v * 200), 0, 255), 0xFF];
      }
      case 0x1C: return [this.scenarioKey === 'legacy' ? 1 : 6];
      case 0x1F: return u16(Math.round(this._elapsed()));
      case 0x21: return u16(s.mil ? 310 : 0);
      case 0x23: return u16(Math.round(ph.load * 120 + 2500));
      case 0x2C: return [Math.round(ph.load < 40 ? 70 : 10)];
      case 0x2D: return [128 + Math.round(this._noise(4))];
      case 0x2E: return [Math.round(30 * 2.55)];
      case 0x2F: return [Math.round(62 * 2.55)];
      case 0x30: return [s.warmups];
      case 0x31: return u16(s.distSinceClear);
      case 0x33: return [101];
      case 0x3C: return u16(Math.round((Math.min(650, ect * 6 + ph.load * 3) + 40) * 10));
      case 0x41: return [0, 0x07, 0x65, 0x00];
      case 0x42: return u16(Math.round(this._volts() * 1000));
      case 0x43: return u16(Math.round(ph.load * 2.55 * 1.1));
      case 0x44: return u16(Math.round(32768 * (closed ? 1 : 0.95)));
      case 0x45: return [Math.round(ph.tps * 0.9 * 2.55)];
      case 0x46: return [Math.round(18 + 40)];
      case 0x47: return [Math.round((ph.tps + 8) * 2.55)];
      case 0x49: return [Math.round((ph.tps + 5) * 2.55)];
      case 0x4A: return [Math.round((ph.tps / 2 + 3) * 2.55)];
      case 0x4C: return [Math.round(ph.tps * 2.55)];
      case 0x4D: return u16(s.mil ? 95 : 0);
      case 0x4E: return u16(s.timeSinceClear ?? 0);
      case 0x51: return [s.fuel];
      case 0x5C: return [Math.round(clamp(ect - 4, 20, 115) + 40)];
      case 0x5E: return u16(Math.round((0.8 + ph.load * 0.12) * 20));
      case 0x7F: { const sec = s.engineHours * 3600; return [0x01, (sec >>> 24) & 255, (sec >> 16) & 255, (sec >> 8) & 255, sec & 255, 0, 0, 0, 0, 0, 0, 0, 0]; }
      case 0xA6: { const v = Math.round((s.odometerKm + this._elapsed() / 60) * 10); return [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255]; }
      default: return null;
    }
  }

  _supported() {
    const s = this.s;
    let set = this.scenarioKey === 'legacy' ? PID_SETS.legacy : s.diesel ? PID_SETS.diesel : PID_SETS.modern;
    if (s.odometerKm == null) set = set.filter((p) => p !== 0xA6);
    return new Set(set);
  }

  _bitmap(base) {
    const sup = this._supported();
    const b = [0, 0, 0, 0];
    for (let i = 0; i < 32; i++) if (sup.has(base + i + 1)) b[i >> 3] |= 0x80 >> (i & 7);
    return b;
  }

  _answer(req, tx) {
    const s = this.s;
    const legacy = s.family === 'LEGACY';
    const ecmOnly = (p) => [['7E8', p]];
    const svc = req[0];

    if (tx) {
      if (svc !== 0x22 || !s.dids) return [['7E8', [0x7F, svc, 0x11]]];
      const did = ((req[1] << 8) | req[2]).toString(16).toUpperCase().padStart(4, '0');
      const key = `${tx.toString(16).toUpperCase()}:${did}`;
      const km = s.dids[key];
      if (km == null) return [['7E8', [0x7F, 0x22, 0x31]]];
      return [['7E8', [0x62, req[1], req[2], (km >> 16) & 255, (km >> 8) & 255, km & 255]]];
    }

    if (svc === 0x01) {
      const sup = this._supported();
      const body = [0x41];
      for (const pid of req.slice(1)) {
        if (pid % 0x20 === 0) {
          if (pid === 0 || sup.has(pid)) body.push(pid, ...this._bitmap(pid));
          continue;
        }
        if (!sup.has(pid)) continue;
        const v = this._pidValue(pid);
        if (v) body.push(pid, ...v);
      }
      const replies = body.length > 1 ? [['7E8', body]] : [];
      // transmission module answers 0100 too (modern scenarios)
      if (!legacy && req.length === 2 && req[1] === 0x00) replies.push(['7E9', [0x41, 0x00, 0x80, 0x00, 0x00, 0x01]]);
      if (!legacy && req.length === 2 && req[1] === 0x01) replies.push(['7E9', [0x41, 0x01, 0x00, 0x00, 0x00, 0x00]]);
      return replies;
    }
    if (svc === 0x02) {
      if (!s.stored.length) return [];
      if (req[1] === 0x02) return ecmOnly([0x42, 0x02, 0x00, ...dtcBytes(s.stored[0])]);
      const v = this._pidValue(req[1]);
      return v ? ecmOnly([0x42, req[1], 0x00, ...v]) : [];
    }
    if (svc === 0x03 || svc === 0x07 || svc === 0x0A) {
      const list = svc === 0x03 ? s.stored : svc === 0x07 ? s.pending : s.permanent;
      if (list == null) return legacy ? [] : ecmOnly([0x7F, svc, 0x11]);
      if (legacy) {
        if (!list.length) return ecmOnly([svc + 0x40, 0, 0, 0, 0, 0, 0]);
        const msgs = [];
        for (let i = 0; i < list.length; i += 3) {
          const m = [svc + 0x40];
          for (let j = 0; j < 3; j++) m.push(...(list[i + j] ? dtcBytes(list[i + j]) : [0, 0]));
          msgs.push(m);
        }
        return [['7E8', msgs]];
      }
      return ecmOnly([svc + 0x40, list.length, ...list.flatMap(dtcBytes)]);
    }
    if (svc === 0x09) {
      const pid = req[1];
      const asc = (str, len) => [...str.padEnd(len, '\0').slice(0, len)].map((c) => c.charCodeAt(0));
      let data = null;
      if (pid === 0x00) data = [0x55, 0x40, 0x00, 0x00];
      if (pid === 0x02) data = asc(s.vin, 17);
      if (pid === 0x04) data = asc(`CFDSIM${s.year}CAL01`, 16);
      if (pid === 0x06) data = [0x1A, 0x2B, 0x3C, 0x4D];
      if (pid === 0x0A) data = asc('ECM-EngineControl', 20);
      if (pid === 0x08 && s.ignitionCycles != null && !s.diesel) data = [...u16(s.obdCond), ...u16(s.ignitionCycles), ...Array(28).fill(0).map((_, i) => (i % 4 === 1 ? 40 : i % 4 === 3 ? 60 : 0))];
      if (pid === 0x0B && s.ignitionCycles != null && s.diesel) data = [...u16(s.obdCond), ...u16(s.ignitionCycles), ...Array(28).fill(0).map((_, i) => (i % 4 === 1 ? 30 : i % 4 === 3 ? 50 : 0))];
      if (!data) return [];
      if (legacy) {
        if (pid === 0x00) return ecmOnly([0x49, 0x00, 0x01, ...data]);
        const padded = [...Array((4 - (data.length % 4)) % 4).fill(0), ...data];
        const msgs = [];
        for (let i = 0; i < padded.length; i += 4) msgs.push([0x49, pid, i / 4 + 1, ...padded.slice(i, i + 4)]);
        return [['7E8', msgs]];
      }
      const count = pid === 0x02 || pid === 0x04 || pid === 0x06 || pid === 0x0A ? 1 : pid === 0x00 ? null : 16;
      return ecmOnly(count == null ? [0x49, 0x00, ...data] : [0x49, pid, count, ...data]);
    }
    return [];
  }
}
