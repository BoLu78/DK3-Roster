import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractualRest, offBalance, returnDeadline } from '../src/stats.js';

const offs = (n) => Array.from({ length: n }, () => ({ kind: 'off' }));

test('riposi spettanti: 10 meno 1 ogni 3 giorni di assenza, anche sotto 7', () => {
  assert.equal(contractualRest(offs(10), 3).due, 9);
  assert.equal(contractualRest(offs(8), 8).due, 8);
  const r = contractualRest(offs(5), 15);
  assert.equal(r.due, 5);
  assert.equal(r.min, 2);
  assert.equal(r.belowMin, false);
  assert.equal(contractualRest(offs(6), 0).belowMin, true);
});

test('scadenza restituzione: fine del quadrimestre successivo', () => {
  assert.equal(returnDeadline('2026-01'), '2026-08');
  assert.equal(returnDeadline('2026-04'), '2026-08');
  assert.equal(returnDeadline('2026-05'), '2026-12');
  assert.equal(returnDeadline('2026-12'), '2027-04');
});

test('saldo riposi: numeri del PDF se ci sono, progressivo e saldo iniziale', () => {
  const months = [
    { key: '2026-11', free: 10, due: 9, printed: { offDays: 10, offClaim: 9 }, complete: true },
    { key: '2026-12', free: 7, due: 10, printed: null, complete: true },
    { key: '2027-01', free: 3, due: 10, printed: null, complete: false },
  ];
  let b = offBalance(months);
  assert.deepEqual(b.rows.map((r) => [r.key, r.credit, r.running, r.source]), [['2026-11', -1, -1, 'pdf'], ['2026-12', 3, 2, 'calc']]);
  assert.equal(b.rows[1].returnBy, '2027-04');
  assert.deepEqual(b.all.map((r) => [r.key, r.status]), [['2026-11', 'ok'], ['2026-12', 'ok'], ['2027-01', 'incomplete']]);
  b = offBalance(months, { month: '2026-12', credit: 1 });
  assert.equal(b.rows.length, 1);
  assert.equal(b.total, 4);
  assert.equal(b.all[0].status, 'beforeStart');
});
