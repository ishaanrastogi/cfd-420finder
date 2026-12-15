// =============================================================================
//  DTC decoding and plain-language interpretation.
// =============================================================================
import { DTC_DB, SUBSYSTEMS } from './dtc-db.js';

const LETTER = ['P', 'C', 'B', 'U'];
const SYSTEM_NAME = { P: 'Powertrain (engine/transmission)', C: 'Chassis', B: 'Body', U: 'Network' };

/** Two raw bytes -> "P0301" (returns null for the 0000 padding entry). */
export function decodeDtcBytes(a, b) {
  if (a === 0 && b === 0) return null;
  const letter = LETTER[a >> 6];
  const d1 = (a >> 4) & 0x03;
  const d2 = (a & 0x0f).toString(16).toUpperCase();
  const d3 = (b >> 4).toString(16).toUpperCase();
  const d4 = (b & 0x0f).toString(16).toUpperCase();
  return `${letter}${d1}${d2}${d3}${d4}`;
}

/**
 * Parse a mode 03/07/0A response message (including the 0x43/0x47/0x4A byte).
 * CAN responses carry a count byte; legacy responses do not (3 DTCs per frame,
 * zero-padded).
 */
export function parseDtcMessage(msg, family) {
  const codes = [];
  let i = 1;
  if (family === 'CAN11' || family === 'CAN29') i = 2; // skip count byte
  for (; i + 1 < msg.length; i += 2) {
    const c = decodeDtcBytes(msg[i], msg[i + 1]);
    if (c) codes.push(c);
  }
  return codes;
}

/** Is this code defined by SAE (generic) or by the manufacturer? */
export function codeScope(code) {
  const letter = code[0];
  const d1 = code[1];
  if (letter === 'P') {
    if (d1 === '0' || d1 === '2') return 'generic';
    if (d1 === '3') return code[2] >= '4' ? 'generic' : 'manufacturer'; // P34xx-P39xx SAE reserved
    return 'manufacturer';
  }
  if (letter === 'U') return d1 === '0' || d1 === '3' ? 'generic' : 'manufacturer';
  return d1 === '0' || d1 === '3' ? 'generic' : 'manufacturer';
}

/**
 * Full interpretation of one DTC.
 * @returns {{code, title, system, severity, explanation, checks, scope, known}}
 */
export function describeDtc(code) {
  const known = DTC_DB[code];
  const letter = code[0];
  const scope = codeScope(code);
  const area = letter === 'P' ? SUBSYSTEMS.P[code[2]] : SUBSYSTEMS[letter]?._;
  if (known) {
    return {
      code, title: known.t, system: known.sys, severity: known.sev, explanation: known.ex,
      checks: known.checks, scope, known: true, area,
    };
  }
  const severity = letter === 'P' && code[2] === '3' ? 'high' : letter === 'U' ? 'medium' : 'medium';
  return {
    code,
    title: scope === 'manufacturer'
      ? `Manufacturer-specific code (${SYSTEM_NAME[letter]})`
      : `Generic ${SYSTEM_NAME[letter]} code`,
    system: area ? `${SYSTEM_NAME[letter]} – ${area}` : SYSTEM_NAME[letter],
    severity,
    explanation: scope === 'manufacturer'
      ? `This code is defined by the vehicle manufacturer, not by the OBD-II standard, so its exact meaning differs between brands. Its number places it in: ${area ?? SYSTEM_NAME[letter]}. Look it up in the manufacturer's service information for this exact make, model and year.`
      : `This is a standard code in the area "${area ?? SYSTEM_NAME[letter]}", but it is not in the CFD-420Finder offline database yet. The area is reliable; the exact wording is not shown to avoid guessing.`,
    checks: ['Look up the exact definition for this make/model/year', 'Check for related codes in the same system', 'Inspect wiring and connectors of components in this area'],
    scope,
    known: false,
    area,
  };
}

export const SEVERITY_RANK = { critical: 4, high: 3, medium: 2, low: 1, info: 0 };
export const SEVERITY_LABEL = {
  critical: 'Critical – stop and inspect', high: 'High – repair soon', medium: 'Medium – repair at next service', low: 'Low – monitor', info: 'Info',
};
export const DTC_KIND_LABEL = {
  stored: 'Stored (confirmed)',
  pending: 'Pending (detected once, not yet confirmed)',
  permanent: 'Permanent (only the ECU can erase it after verifying the repair)',
};
