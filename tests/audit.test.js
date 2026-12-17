// Test sintetici delle correzioni audit/OMA/CQPN: nessun dato reale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeImports, importGuard, importDiagnostic } from '../src/merge.js';
import { standbyReductionMin, standbyDutyFactor, delayedReportingBasic, postRotationLocalNights, acclimatisationState, analyze } from '../src/ftl.js';
import { annualSummary, contractualRest } from '../src/stats.js';
import { contractMonth, dhSplit, isInjuryDay } from '../src/contract.js';
import { recurrentForRole } from '../src/recurrent.js';

const roster = (printedAt, code = 'AAA', date = '2026-12-01', kind = 'off') => ({
  meta: { printedAt, pilotCode: code, periodStart: '2026-12-01', periodEnd: '2026-12-31' },
  days: [{ date, kind, legs: [], notes: [] }], airports: {}, recurrent: [], warnings: [],
});

test('merge: vince la stampa più recente, non l’import più recente', () => {
  const newerPrint = { id: 1, importedAt: '2026-12-01T00:00:00Z', roster: roster('2026-12-10T00:00:00Z', 'AAA', '2026-12-01', 'flight') };
  const olderPrintImportedLater = { id: 2, importedAt: '2026-12-20T00:00:00Z', roster: roster('2026-12-05T00:00:00Z', 'AAA', '2026-12-01', 'off') };
  const merged = mergeImports([olderPrintImportedLater, newerPrint]);
  assert.equal(merged.days.get('2026-12-01').kind, 'flight');
});

test('guardie import: altra persona e PDF più vecchio', () => {
  const existing = [{ id: 1, importedAt: '2026-12-10T00:00:00Z', roster: roster('2026-12-10T00:00:00Z', 'AAA') }];
  assert.deepEqual(importGuard(existing, roster('2026-12-11T00:00:00Z', 'BBB')).map((w) => w.kind), ['different-person']);
  assert.deepEqual(importGuard(existing, roster('2026-12-01T00:00:00Z', 'AAA')).map((w) => w.kind), ['older-print']);
  const diag = importDiagnostic({ version: '1.21.0', roster: roster('2026-12-10T00:00:00Z', 'SECRET') });
  assert.ok(!diag.includes('SECRET'));
});

test('standby OMA 7.1.11: fattori e riduzioni FDP', () => {
  assert.equal(standbyDutyFactor('airport'), 1);
  assert.equal(standbyDutyFactor('other'), 0.25);
  assert.equal(standbyReductionMin('airport', 300), 60);
  assert.equal(standbyReductionMin('other', 420), 60);
  assert.equal(standbyReductionMin('other', 420, { inflight: true }), 0);
  assert.equal(standbyReductionMin('other', 600, { protectedMin: 240 }), 0);
});

test('acclimatazione Δ=4 h usa la riga ≤6; delayed reporting; notti post-rotazione', () => {
  assert.equal(acclimatisationState(4, 60), 'X');
  assert.equal(acclimatisationState(3.9, 60), 'D');
  assert.equal(delayedReportingBasic(780, 720, 120), 780);
  assert.equal(delayedReportingBasic(780, 720, 300), 720);
  assert.equal(postRotationLocalNights(4, 30), 2);
  assert.equal(postRotationLocalNights(8, 80), 3);
  assert.equal(postRotationLocalNights(12, 100), 5);
  assert.equal(postRotationLocalNights(3, 100), 0);
});

test('limiti annuali e riposi contrattuali con dati parziali dichiarati', () => {
  const days = [
    { date: '2026-01-01', kind: 'off', ft: null, dt: null, legs: [] },
    { date: '2026-01-02', kind: 'flight', ft: '10:00', dt: '12:00', legs: [] },
    { date: '2026-02-01', kind: 'vacation', ft: null, dt: null, legs: [] },
  ];
  const a = annualSummary(days, 2026);
  assert.equal(a.ft, 600);
  assert.equal(a.complete, false);
  assert.equal(contractualRest(days, 6).due, 8); // 10 - 2 assorbiti
});

test('DH reinforced distinti a tariffa piena; infortunio non riduce la soglia', () => {
  const days = [{
    date: '2026-12-01', kind: 'transport', ft: null, simFt: null, notes: [],
    legs: [{ kind: 'transport', code: 'DH NO 100', dep: 'SSH', arr: 'MXP', depTime: '1000', arrTime: '1400', reinforced: true }],
  }, { date: '2026-12-02', kind: 'other', code: 'INJURY', ft: null, simFt: null, legs: [], notes: [] }];
  const split = dhSplit(days, 'MXP');
  assert.equal(split.reinforced.length, 1);
  assert.equal(split.giro.length, 0);
  const r = contractMonth(days);
  assert.equal(r.reinforcedPaidMin, 240);
  assert.equal(r.ftMin, 0); // conteggio soglia non chiaro nel contratto: escluso e dichiarato in UI
  assert.equal(r.injuryPdf, 1);
  assert.equal(r.targetMin, 3000);
  assert.ok(isInjuryDay(days[1]));
});

test('recurrent filtrati per ruolo senza nascondere gli sconosciuti', () => {
  const items = [{ code: 'OPC73' }, { code: 'MED_PIL' }, { code: 'MED_CAB' }, { code: 'CRM_RT' }, { code: 'XYZ' }];
  assert.deepEqual(recurrentForRole(items, 'cabin').map((i) => i.code), ['MED_CAB', 'CRM_RT', 'XYZ']);
  assert.deepEqual(recurrentForRole(items, 'pilot').map((i) => i.code), ['OPC73', 'MED_PIL', 'CRM_RT', 'XYZ']);
});

test('standby aeroportuale conta duty pieno e oltre 10 h è segnalato', () => {
  const sby = { date: '2026-10-02', dow: 'Fri', kind: 'standby', code: 'STAND-BY', standbyType: 'airport', airport: 'MXP', window: { start: '0000', end: '1100' }, legs: [], flags: [], notes: [], ft: '00:00', dt: '00:00' };
  const r = analyze([sby], { base: 'MXP', airports: { MXP: { country: 'ITALY' } } });
  assert.ok(r.issues.some((i) => i.severity === 'bad' && /aeroportuale/.test(i.text)));
});

import { validateBackup, makeBackup } from '../src/backup.js';
test('backup v2 validato prima del ripristino', () => {
  const good = makeBackup([{ importedAt: '2026-12-01T00:00:00Z', roster: roster('2026-12-01T00:00:00Z') }], { role: 'cabin', crewNames: { AAA: 'Nome locale' } });
  assert.equal(validateBackup(good).ok, true);
  assert.equal(validateBackup({ app: 'dk3-roster', version: 2, imports: [{ roster: { meta: {}, days: [] } }] }).ok, false);
  assert.equal(validateBackup({ app: 'altro', version: 2, imports: [] }).ok, false);
  // backup 1.22.0 con equipaggi importati: campo ignorato, ripristino ok
  assert.equal(validateBackup({ ...good, crewLegs: [{ key: 'x', crew: [] }] }).ok, true);
  assert.equal('crewLegs' in good, false);
});
