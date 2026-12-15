// Minimal event emitter used across modules.
export class Emitter {
  constructor() { this._h = new Map(); }
  on(evt, fn) {
    if (!this._h.has(evt)) this._h.set(evt, new Set());
    this._h.get(evt).add(fn);
    return () => this._h.get(evt)?.delete(fn);
  }
  emit(evt, ...args) {
    for (const fn of this._h.get(evt) ?? []) {
      try { fn(...args); } catch (e) { console.error(`[emitter] ${evt} handler failed`, e); }
    }
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
export const bytesToHex = (b) => Array.from(b, hex2).join('');
export function hexToBytes(h) {
  const out = [];
  for (let i = 0; i + 1 < h.length; i += 2) out.push(parseInt(h.slice(i, i + 2), 16));
  return out;
}
