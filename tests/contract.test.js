import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractMonth, isSickDay, dhSplit } from '../src/contract.js';

const day = (date, kind, ft = null, code = null, simFt = null) => ({ date, kind, ft, simFt, code, legs: [], notes: [] });

test('senza ferie la soglia è 50 h', () => {
  const r = contractMonth([day('2026-12-01', 'flight', '20:00'), day('2026-12-02', 'flight', '25:30')]);
  assert.equal(r.targetMin, 3000);
  assert.equal(r.ftMin, 2730);
  assert.equal(r.diffMin, -270);
});

test('esempio del contratto: 5 giorni di ferie → 41,667 h (41:40)', () => {
  const days = [1, 2, 3, 4, 5].map((n) => day(`2026-12-0${n}`, 'vacation', null, 'HOL'));
  const r = contractMonth(days);
  assert.equal(r.vacation, 5);
  assert.equal(r.targetMin, 41 * 60 + 40);
});

test('il simulatore conta, la malattia riduce la soglia (PDF e a mano)', () => {
  assert.ok(isSickDay(day('2026-12-01', 'standby', null, 'SICK')));
  assert.ok(!isSickDay(day('2026-12-01', 'standby', null, 'STAND-BY')));
  const r = contractMonth([day('2026-11-01', 'standby', null, 'SICK'), day('2026-11-03', 'sim', null, null, '04:00')], { extraSick: 2 });
  assert.equal(r.absent, 3);
  assert.equal(r.targetMin, 3000 - 300);
  assert.equal(r.ftMin, 240);
});

test('ore fatte fino a oggi', () => {
  const r = contractMonth([day('2026-12-01', 'flight', '05:00'), day('2026-12-10', 'flight', '06:00')], { todayIso: '2026-12-06' });
  assert.equal(r.doneMin, 300);
  assert.equal(r.ftMin, 660);
});

test('giro macchina in base conta nella soglia, gli altri DH no (50%, a parte)', () => {
  const fl = (dep, arr, a, b) => ({ kind: 'flight', dep, arr, depTime: a, arrTime: b });
  const dh = (code, dep, arr, a, b) => ({ kind: 'transport', code, dep, arr, depTime: a, arrTime: b });
  const days = [
    { date: '2026-12-10', kind: 'flight', ft: '04:00', legs: [fl('MXP', 'AHO', '0800', '1200'), dh('DH NO 4164', 'AHO', 'BLQ', '1251', '1406')], notes: [] },
    { date: '2026-12-12', kind: 'flight', ft: '03:00', legs: [fl('MXP', 'SSH', '0800', '1100'), dh('DH NO 1755', 'SSH', 'MXP', '1200', '1530')], notes: [] },
    { date: '2026-12-14', kind: 'transport', ft: null, legs: [dh('DH FR 2770', 'MXP', 'BRI', '0715', '0855'), { kind: 'transport', code: 'MEZZO PRO', dep: 'BRI', arr: 'BRI', depTime: '0900', arrTime: '0910' }], notes: [] },
  ];
  const s = dhSplit(days, 'MXP');
  assert.deepEqual(s.giro.map((g) => g.code), ['DH NO 1755']);
  assert.deepEqual(s.positioning.map((g) => g.code), ['DH NO 4164', 'DH FR 2770']);
  const r = contractMonth(days);
  assert.equal(r.giroMin, 210);
  assert.equal(r.ftMin, 7 * 60 + 210);
  assert.equal(r.posMin, 75 + 100);
  assert.equal(r.posPaidMin, 87.5); // 175 min al 50%, mezzo minuto esatto
});
