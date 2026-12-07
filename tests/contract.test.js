import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractMonth, isSickDay } from '../src/contract.js';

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
