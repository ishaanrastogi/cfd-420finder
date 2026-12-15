// =============================================================================
//  Frame -> message reassembly.
//  Firmware emits raw frames: CAN frames include the ISO-TP PCI byte; legacy
//  (J1850 / ISO 9141 / KWP2000) frames are header + data with checksum removed.
// =============================================================================
import { hexToBytes } from '../core/emitter.js';

/** Source-ECU key for a header. */
export function ecuKey(header, family) {
  if (family === 'CAN11') return header.toUpperCase();
  if (family === 'CAN29') return header.toUpperCase();        // 18DAF110
  // legacy 3-byte header: priority/format, target, source
  return header.slice(-2).toUpperCase();
}

const ECU_NAMES = {
  '7E8': 'Engine control module (ECM)', '7E9': 'Transmission control module (TCM)',
  '7EA': 'Control module #3', '7EB': 'Control module #4', '7EC': 'Control module #5 (often hybrid)',
  '7ED': 'Control module #6', '7EE': 'Control module #7', '7EF': 'Control module #8',
};
export function ecuName(key, family) {
  if (family === 'CAN11') return ECU_NAMES[key] ?? `Module ${key}`;
  const src = key.slice(-2);
  if (src === '10') return 'Engine control module (ECM)';
  if (src === '18') return 'Transmission control module (TCM)';
  if (src === '28') return 'Brake/ABS module';
  return `Module 0x${src}`;
}

/**
 * @param {{header:string, data:string}[]} frames
 * @param {'CAN11'|'CAN29'|'LEGACY'} family
 * @returns {Map<string, number[][]>} ECU key -> list of complete messages
 */
export function assemble(frames, family) {
  const out = new Map();
  const push = (k, m) => { if (!out.has(k)) out.set(k, []); out.get(k).push(m); };

  if (family === 'LEGACY') {
    for (const f of frames) push(ecuKey(f.header, family), hexToBytes(f.data));
    return out;
  }

  const partial = new Map(); // ecu -> {len, buf, next}
  for (const f of frames) {
    const k = ecuKey(f.header, family);
    const b = hexToBytes(f.data);
    if (!b.length) continue;
    const type = b[0] >> 4;
    if (type === 0) {
      const len = b[0] & 0x0f;
      if (len >= 1 && len <= b.length - 1) push(k, b.slice(1, 1 + len));
    } else if (type === 1) {
      const len = ((b[0] & 0x0f) << 8) | b[1];
      partial.set(k, { len, buf: b.slice(2), next: 1 });
      const p = partial.get(k);
      if (p.buf.length >= len) { push(k, p.buf.slice(0, len)); partial.delete(k); }
    } else if (type === 2) {
      const p = partial.get(k);
      if (!p) continue;
      if ((b[0] & 0x0f) !== (p.next & 0x0f)) { partial.delete(k); continue; } // sequence error: drop
      p.next++;
      p.buf.push(...b.slice(1));
      if (p.buf.length >= p.len) { push(k, p.buf.slice(0, p.len)); partial.delete(k); }
    }
    // type 3 (flow control) is never expected from an ECU response; ignore
  }
  return out;
}
