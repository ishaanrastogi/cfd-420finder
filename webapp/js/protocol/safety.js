// =============================================================================
//  Read-only request firewall (mirror of firmware/CFD420Finder/safety.h).
//  The firmware enforces the same list, so this is defence in depth: the web
//  app refuses to even send anything that is not a read.
// =============================================================================
export const ALLOWED_SERVICES = Object.freeze({
  0x01: { name: 'Current data', len: [2, 7] },
  0x02: { name: 'Freeze-frame data', len: [2, 3] },
  0x03: { name: 'Stored DTCs', len: [1, 1] },
  0x06: { name: 'On-board monitor results', len: [2, 2] },
  0x07: { name: 'Pending DTCs', len: [1, 1] },
  0x09: { name: 'Vehicle information', len: [2, 2] },
  0x0A: { name: 'Permanent DTCs', len: [1, 1] },
  0x22: { name: 'Read data by identifier (UDS)', len: [3, 3] },
});

export const FORBIDDEN_EXAMPLES = Object.freeze({
  0x04: 'Clear DTCs / reset emission monitors',
  0x08: 'Control of on-board system / component',
  0x10: 'Diagnostic session control',
  0x11: 'ECU reset',
  0x14: 'Clear diagnostic information',
  0x27: 'Security access',
  0x28: 'Communication control',
  0x2E: 'Write data by identifier',
  0x2F: 'Input/output control (actuation)',
  0x31: 'Routine control',
  0x34: 'Request download (flashing)',
  0x3B: 'Write data by local identifier',
  0x3D: 'Write memory by address',
  0x85: 'Control DTC setting',
});

/** @returns {{ok: true} | {ok: false, reason: string}} */
export function checkRequest(bytes) {
  if (!Array.isArray(bytes) || bytes.length < 1 || bytes.length > 7) {
    return { ok: false, reason: 'Request length must be 1-7 bytes' };
  }
  if (bytes.some((b) => !Number.isInteger(b) || b < 0 || b > 255)) {
    return { ok: false, reason: 'Request bytes must be 0-255' };
  }
  const svc = ALLOWED_SERVICES[bytes[0]];
  if (!svc) {
    const why = FORBIDDEN_EXAMPLES[bytes[0]];
    return { ok: false, reason: `Service 0x${bytes[0].toString(16).toUpperCase()} is not a read-only service${why ? ` (${why})` : ''}` };
  }
  const [lo, hi] = svc.len;
  if (bytes.length < lo || bytes.length > hi) {
    return { ok: false, reason: `Malformed ${svc.name} request` };
  }
  return { ok: true };
}
