import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduledFlights } from '../src/scheduled.js';
import { contractMonth } from '../src/contract.js';

const leg = (dep, arr, d, a) => ({ kind: 'flight', airline: 'NO', number: '1', dep, arr, depTime: d, arrTime: a });
const day = (date, legs, ft) => ({ date, kind: 'flight', legs, checkIn: { time: '0600', airport: legs[0].dep }, checkOut: { time: '2000', airport: legs.at(-1).arr }, ft, dt: '10:00', notes: [], flags: [] });
const imp = (id, printedAt, days) => ({ id, roster: { meta: { printedAt }, days } });

test('ore schedulate: vale l’ultimo PDF stampato prima della partenza', () => {
  const plan1 = day('2026-12-10', [leg('MXP', 'SSH', '0700', '1130')], '04:30'); // primo roster
  const plan2 = day('2026-12-10', [leg('MXP', 'SSH', '0800', '1215')], '04:15'); // cambio orario prima del volo
  const act = day('2026-12-10', [leg('MXP', 'SSH', '0815', '1210')], '03:55'); // dopo il volo: effettivo
  const imports = [imp(1, '2026-12-01T10:00', [plan1]), imp(2, '2026-12-09T18:00', [plan2]), imp(3, '2026-12-11T09:00', [act])];
  const r = scheduledFlights([act], imports);
  assert.equal(r.flights[0].schedMin, 255);
  assert.equal(r.flights[0].actMin, 235);
  assert.equal(r.deltaMin, 20);
  assert.equal(r.missing.length, 0);
  const c = contractMonth([act], { schedDeltaByDate: r.deltaByDate });
  assert.equal(c.flightMin, 255);
  assert.equal(c.flightActMin, 235);
  // senza PDF prima del volo: si usa l'effettivo e lo si segnala
  const r2 = scheduledFlights([act], [imports[2]]);
  assert.equal(r2.missing.length, 1);
  assert.equal(r2.deltaMin, 0);
});
