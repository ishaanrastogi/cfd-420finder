// =============================================================================
//  CFD-420Finder test suite (no dependencies): `node tests/run-tests.mjs`
//  Unit tests of the web app's decoding/analysis code using fixed byte
//  vectors from the SAE J1979 / ISO 15765 formats. These check the maths and
//  parsing only. They do not replace testing on real hardware: for that use
//  firmware/SerialLinkTest + tools/serial_link_test.py (docs/05-flashing.md).
// =============================================================================
import assert from 'node:assert/strict';
import { checkRequest } from '../webapp/js/protocol/safety.js';
import { assemble } from '../webapp/js/protocol/isotp.js';
import { decodeDtcBytes, parseDtcMessage, describeDtc, codeScope } from '../webapp/js/obd/dtc.js';
import { decodePid, parseMode01, decodeSupportBitmap } from '../webapp/js/obd/pids.js';
import { decodeMonitorStatus } from '../webapp/js/obd/readiness.js';
import { analyseRollback } from '../webapp/js/analysis/rollback.js';
import { buildHealthReport } from '../webapp/js/analysis/health.js';
import { evaluateLiveRules } from '../webapp/js/analysis/live-rules.js';
import { DTC_DB } from '../webapp/js/obd/dtc-db.js';

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.log(`  ✗ ${name}\n    ${e.message}\n    ${(e.stack.split('\n').find((l) => l.includes('run-tests')) ?? '').trim()}`); }
}

console.log('Safety firewall');
await test('allows read-only services', () => {
  for (const r of [[1, 0x0c], [3], [7], [0x0a], [9, 2], [2, 2, 0], [0x22, 0xf1, 0x90], [1, 1, 2, 3, 4, 5, 6]]) assert.equal(checkRequest(r).ok, true, JSON.stringify(r));
});
await test('blocks every write / clear / actuate service', () => {
  for (const s of [0x04, 0x08, 0x10, 0x11, 0x14, 0x27, 0x28, 0x2e, 0x2f, 0x31, 0x34, 0x3b, 0x3d, 0x85]) assert.equal(checkRequest([s, 0, 0]).ok, false, s.toString(16));
});
await test('blocks malformed lengths', () => {
  assert.equal(checkRequest([3, 0]).ok, false);
  assert.equal(checkRequest([0x22, 0xf1]).ok, false);
  assert.equal(checkRequest([1, 1, 2, 3, 4, 5, 6, 7]).ok, false);
  assert.equal(checkRequest([]).ok, false);
});

console.log('ISO-TP');
await test('single frame', () => {
  const m = assemble([{ header: '7E8', data: '04410C1AF8555555' }], 'CAN11');
  assert.deepEqual(m.get('7E8')[0], [0x41, 0x0c, 0x1a, 0xf8]);
});
await test('multi-frame VIN', () => {
  const frames = [
    { header: '7E8', data: '1014490201314434' }, { header: '7E8', data: '21475036354A3735' }, { header: '7E8', data: '2231343038393239' },
  ];
  const msg = assemble(frames, 'CAN11').get('7E8')[0];
  assert.equal(msg.length, 20);
  assert.equal(String.fromCharCode(...msg.slice(3)), '1D4GP65J751408929'.slice(0, 17));
});
await test('drops out-of-sequence consecutive frames', () => {
  const m = assemble([{ header: '7E8', data: '1014490201314434' }, { header: '7E8', data: '2231343038393239' }], 'CAN11');
  assert.equal(m.get('7E8'), undefined);
});

console.log('Decoders');
await test('DTC bytes', () => {
  assert.equal(decodeDtcBytes(0x03, 0x01), 'P0301');
  assert.equal(decodeDtcBytes(0x41, 0x23), 'C0123');
  assert.equal(decodeDtcBytes(0xc1, 0x00), 'U0100');
  assert.equal(decodeDtcBytes(0x00, 0x00), null);
  assert.deepEqual(parseDtcMessage([0x43, 0x02, 0x03, 0x02, 0x01, 0x71], 'CAN11'), ['P0302', 'P0171']);
  assert.deepEqual(parseDtcMessage([0x43, 0x04, 0x20, 0x00, 0x00, 0x00, 0x00], 'LEGACY'), ['P0420']);
});
await test('DTC database entries are well formed', () => {
  for (const [code, d] of Object.entries(DTC_DB)) {
    assert.match(code, /^[PCBU][0-3][0-9A-F]{3}$/, code);
    assert.ok(['critical', 'high', 'medium', 'low'].includes(d.sev), code);
    assert.ok(d.checks.length > 0 && d.ex.length > 10, code);
  }
  assert.ok(DTC_DB.P0136.t.includes('bank 1 sensor 2'));
  assert.ok(Object.keys(DTC_DB).length > 150);
});
await test('manufacturer codes are not given invented meanings', () => {
  const d = describeDtc('P1234');
  assert.equal(d.known, false);
  assert.equal(codeScope('P1234'), 'manufacturer');
  assert.match(d.explanation, /manufacturer/);
});
await test('PID formulas', () => {
  assert.equal(decodePid(0x0c, [0x1a, 0xf8])[0].value, 1726);
  assert.equal(decodePid(0x05, [0x7b])[0].value, 83);
  assert.equal(decodePid(0x06, [0x80])[0].value, 0);
  assert.equal(decodePid(0x42, [0x36, 0xb0])[0].value, 14);
  assert.equal(decodePid(0xa6, [0x00, 0x07, 0x5b, 0xcd])[0].value, 48225.3);  // 0x00075BCD / 10
  const multi = parseMode01([0x0c, 0x1a, 0xf8, 0x0d, 0x32, 0x05, 0x7b]);
  assert.deepEqual([...multi.keys()], [0x0c, 0x0d, 0x05]);
  assert.deepEqual(decodeSupportBitmap(0, [0xbe, 0x1f, 0xa8, 0x13]).slice(0, 5), [1, 3, 4, 5, 6]);
});
await test('readiness', () => {
  const r = decodeMonitorStatus([0x81, 0x07, 0x65, 0x21]);
  assert.equal(r.mil, true);
  assert.equal(r.dtcCount, 1);
  assert.equal(r.monitors.find((m) => m.name === 'Catalyst').complete, false);
  assert.equal(r.monitors.find((m) => m.name === 'Oxygen sensor').complete, false);
});

console.log('Analysis');
await test('rollback: consistent data -> none/low', () => {
  const r = analyseRollback({
    today: '2026-12-01', dashboard: { km: 48300 }, ecuOdometer: { supported: true, km: 48290 }, manufacturer: [],
    records: [{ date: '2021-03-01', km: 12000, source: 'Service' }, { date: '2023-03-01', km: 30000, source: 'Service' }, { date: '2025-03-01', km: 42000, source: 'MOT' }],
    vehicle: { year: 2019 }, pids: { distSinceClear: 21500, warmups: 255 }, iupr: { ignitionCycles: 4100 }, vin: {}, observations: [],
  });
  assert.equal(r.level, 'none');
  assert.ok(r.coverage >= 60);
});
await test('rollback: classic cluster rollback -> high', () => {
  const r = analyseRollback({
    today: '2026-12-01', dashboard: { km: 62000 }, ecuOdometer: { supported: false },
    manufacturer: [{ module: 'ECM 7E0', label: 'ECM stored distance', km: 187450, mapping: 'user' }],
    records: [{ date: '2019-05-01', km: 60000, source: 'Service' }, { date: '2021-05-01', km: 120000, source: 'Service' }, { date: '2023-05-01', km: 165000, source: 'MOT' }, { date: '2025-06-01', km: 55000, source: 'MOT' }],
    vehicle: { year: 2016 }, pids: { distSinceClear: 96, warmups: 4, engineHours: 4920 }, iupr: { ignitionCycles: 21400 }, vin: {}, observations: ['pedals'],
  });
  assert.equal(r.level, 'high');
  assert.ok(r.checks.find((c) => c.id === 'history_order').status === 'inconsistent');
  assert.ok(r.checks.find((c) => c.id === 'dash_vs_history').status === 'inconsistent');
  assert.ok(r.checks.find((c) => c.id === 'ign_ratio').status === 'warning');
});
await test('rollback: no data -> insufficient (never "genuine")', () => {
  const r = analyseRollback({ dashboard: null, ecuOdometer: { supported: false }, manufacturer: [], records: [], vehicle: {}, pids: {}, iupr: null, vin: {}, observations: [] });
  assert.equal(r.level, 'insufficient');
  assert.equal(r.score, 0);
});
await test('live rules: lean + overheat + low charge', () => {
  const now = Date.now();
  const mk = (vals) => vals.map((v, i) => ({ t: now - (vals.length - i) * 1000, v }));
  const hist = { stft1: mk([10, 11, 12]), ltft1: mk([12, 12, 12]), rpm: mk([2000, 2100, 2050]) };
  const latest = { rpm: { value: 2050 }, ect: { value: 113 }, ecu_v: { value: 12.6 }, stft1: { value: 12 }, ltft1: { value: 12 } };
  const ids = evaluateLiveRules(hist, latest).map((f) => f.id);
  assert.ok(ids.includes('lean1') && ids.includes('overheat') && ids.includes('charge_low'), ids.join(','));
});
await test('health report grades', () => {
  const rep = buildHealthReport({
    link: { up: true, protocol: 'X' }, ecus: [{ key: '7E8', name: 'Engine control module (ECM)' }],
    dtcs: { stored: { codes: [{ ...describeDtc('P0302'), kind: 'stored' }] }, pending: { codes: [] }, permanent: { supported: false, codes: [] } },
    monitorStatus: decodeMonitorStatus([0x81, 0x07, 0x65, 0x00]), liveFindings: [], latest: { rpm: { value: 800, label: 'RPM' } },
  });
  assert.equal(rep.sections.engine.grade, 'fault');
  assert.equal(rep.sections.emissions.grade, 'fault');
  assert.equal(rep.sections.transmission.grade, 'unavailable');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
