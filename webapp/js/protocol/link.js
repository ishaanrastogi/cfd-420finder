// =============================================================================
//  Link client: speaks the CFD-420Finder USB line protocol to the firmware
//
//  Transport contract: { open(), close(), write(line), on('line'|'close') }
// =============================================================================
import { Emitter, bytesToHex } from '../core/emitter.js';
import { checkRequest } from './safety.js';
import { assemble } from './isotp.js';

export class LinkError extends Error {
  constructor(code, message) { super(message ?? code); this.code = code; }
}

const ERROR_TEXT = {
  NODATA: 'No module answered this request (usually means "not supported").',
  TIMEOUT: 'The interface did not answer in time.',
  NOLINK: 'No vehicle link. Turn the ignition ON and wait for connection.',
  LINKLOST: 'Communication with the vehicle was lost.',
  BADREQ: 'The interface rejected the request format.',
  BLOCKED_SERVICE: 'Blocked by the firmware read-only firewall.',
  BLOCKED_LENGTH: 'Blocked by the firmware read-only firewall (length).',
  UNSUPPORTED_TARGET: 'Module-specific addressing is only available on CAN vehicles.',
  OVERFLOW: 'Interface buffer overflow.',
};

export class LinkClient extends Emitter {
  constructor(transport) {
    super();
    this.t = transport;
    this.seq = 1;
    this.pending = null;          // { seq, frames, resolve, reject, timer }
    this.queue = Promise.resolve();
    this.waiters = [];            // for single-line replies (HELLO, LINK, V, PONG)
    this.info = { fw: null, backend: null, proto: null };
    this.link = { up: false, family: null, protocol: null };
    this.stats = { requests: 0, ok: 0, nodata: 0, errors: 0, lastLatencyMs: 0 };
    this._offLine = transport.on('line', (l) => this._onLine(l));
    this._offClose = transport.on('close', () => this._onClose());
  }

  dispose() { this._offLine?.(); this._offClose?.(); }

  _onClose() {
    this.link = { up: false, family: null, protocol: null };
    if (this.pending) { clearTimeout(this.pending.timer); this.pending.reject(new LinkError('CLOSED', 'Adapter disconnected')); this.pending = null; }
    for (const w of this.waiters.splice(0)) { clearTimeout(w.timer); w.reject(new LinkError('CLOSED', 'Adapter disconnected')); }
    this.emit('closed');
  }

  _onLine(raw) {
    const line = raw.trim();
    if (!line) return;
    this.emit('rx', line);
    if (this.tap && this.tap(line)) return;   // raw command in progress (link test / DIAG)
    const sp = line.indexOf(' ');
    const tag = sp < 0 ? line : line.slice(0, sp);
    const rest = sp < 0 ? '' : line.slice(sp + 1);

    if (tag === 'F' || tag === 'D' || tag === 'E') {
      const parts = rest.split(' ');
      const seq = Number(parts[0]);
      const p = this.pending;
      if (tag === 'E' && seq === 0) { this.emit('log', `Firmware: ${rest}`); return; }
      if (!p || p.seq !== seq) return; // late reply to a timed-out request
      if (tag === 'F') { p.frames.push({ header: parts[1], data: parts[2] ?? '' }); return; }
      clearTimeout(p.timer);
      this.pending = null;
      if (tag === 'D') p.resolve(p.frames);
      else {
        const code = parts[1] ?? 'ERROR';
        if (code === 'LINKLOST') this._setLink(false, null, null, 'lost');
        p.reject(new LinkError(code, ERROR_TEXT[code] ?? code));
      }
      return;
    }
    if (tag === 'READY') { this.emit('log', `Adapter booted: ${rest}`); this.emit('ready', rest); return; }
    if (tag === 'I') { this.emit('log', `Adapter: ${rest.replace(/_/g, ' ')}`); return; }
    if (tag === 'LINK') {
      const [state, family, protocol] = rest.split(' ');
      if (state === 'UP') this._setLink(true, family, protocol);
      else this._setLink(false, null, null, family);
    }
    // resolve the first waiter whose tag matches
    const i = this.waiters.findIndex((w) => w.tags.includes(tag));
    if (i >= 0) {
      const [w] = this.waiters.splice(i, 1);
      clearTimeout(w.timer);
      w.resolve({ tag, rest });
    }
  }

  _setLink(up, family, protocol, reason) {
    const changed = up !== this.link.up || protocol !== this.link.protocol;
    this.link = { up, family, protocol };
    if (changed) this.emit('link', { ...this.link, reason });
  }

  _expect(tags, timeoutMs) {
    return new Promise((resolve, reject) => {
      const w = { tags, resolve, reject };
      w.timer = setTimeout(() => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new LinkError('TIMEOUT', `No ${tags.join('/')} reply from adapter`));
      }, timeoutMs);
      this.waiters.push(w);
    });
  }

  // Serialise everything: one command in flight at a time.
  _serial(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  /**
   * Send a raw adapter command (PING, ECHO, BURST, DIAG, STATS) and collect
   * reply lines until done(line) returns true. Never used for vehicle requests,
   * which always go through request() and the read-only check.
   */
  command(line, { done, timeoutMs = 3000 }) {
    if (/^Q\s/i.test(line)) return Promise.reject(new LinkError('USE_REQUEST', 'Vehicle requests must use request()'));
    return this._serial(() => new Promise((resolve, reject) => {
      const lines = [];
      const finish = (err) => { clearTimeout(timer); this.tap = null; err ? reject(err) : resolve(lines); };
      const timer = setTimeout(() => finish(new LinkError('TIMEOUT', `No complete reply to ${line.split(' ')[0]}`)), timeoutMs);
      this.tap = (l) => { lines.push(l); if (done(l)) finish(); return true; };
      this.t.write(line).catch((e) => finish(new LinkError('WRITE', e.message)));
    }));
  }

  hello() {
    return this._serial(async () => {
      const p = this._expect(['HELLO'], 2500);
      await this.t.write('HELLO');
      const { rest } = await p;
      const [name, fw, backend, proto] = rest.split(' ');
      if (name !== 'CFD420') throw new LinkError('NOT_CFD', 'This serial device is not a CFD-420Finder adapter');
      this.info = { fw, backend, proto: Number(proto) };
      return this.info;
    });
  }

  initVehicle() {
    return this._serial(async () => {
      const p = this._expect(['LINK'], 25000);
      await this.t.write('INIT');
      await p;
      return this.link;
    });
  }

  closeVehicle() {
    return this._serial(async () => {
      const p = this._expect(['LINK'], 3000);
      await this.t.write('CLOSE');
      await p.catch(() => {});
      this._setLink(false, null, null, 'closed');
    });
  }

  readVoltage() {
    return this._serial(async () => {
      const p = this._expect(['V'], 2500);
      await this.t.write('VBAT');
      const { rest } = await p;
      return rest === 'NA' ? null : Number(rest) / 1000;
    });
  }

  /**
   * Send a read-only request. Returns Map<ecuKey, number[][]> of complete messages.
   * @param {number[]} bytes   e.g. [0x01, 0x0C]
   * @param {{tx?: number, rx?: number, timeoutMs?: number}} opts
   */
  request(bytes, opts = {}) {
    const verdict = checkRequest(bytes);
    if (!verdict.ok) return Promise.reject(new LinkError('BLOCKED_CLIENT', verdict.reason));
    return this._serial(() => new Promise((resolve, reject) => {
      if (!this.link.up) { reject(new LinkError('NOLINK', ERROR_TEXT.NOLINK)); return; }
      const seq = this.seq = (this.seq % 65000) + 1;
      const started = performance.now();
      this.stats.requests++;
      const p = { seq, frames: [] };
      p.resolve = (frames) => {
        this.stats.ok++;
        this.stats.lastLatencyMs = Math.round(performance.now() - started);
        resolve(assemble(frames, this.link.family));
      };
      p.reject = (err) => {
        if (err.code === 'NODATA') this.stats.nodata++; else this.stats.errors++;
        reject(err);
      };
      p.timer = setTimeout(() => {
        if (this.pending === p) this.pending = null;
        p.reject(new LinkError('TIMEOUT', ERROR_TEXT.TIMEOUT));
      }, opts.timeoutMs ?? 9000);
      this.pending = p;
      let cmd = `Q ${seq} ${bytesToHex(bytes)}`;
      if (opts.tx) cmd += ` ${opts.tx.toString(16).toUpperCase()}${opts.rx ? ':' + opts.rx.toString(16).toUpperCase() : ''}`;
      this.t.write(cmd).catch((e) => { clearTimeout(p.timer); this.pending = null; p.reject(new LinkError('WRITE', e.message)); });
    }));
  }
}
