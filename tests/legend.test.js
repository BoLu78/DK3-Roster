import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legendKind } from '../src/parser.js';

test('legenda del PDF: classe del codice dalla descrizione', () => {
  assert.equal(legendKind('OFF REQUEST'), 'off');
  assert.equal(legendKind('OFF'), 'off');
  assert.equal(legendKind('HOLIDAY'), 'hol');
  assert.equal(legendKind('SICK LEAVE'), 'sick');
  assert.equal(legendKind('AIRPORT STAND-BY'), 'standby');
  assert.equal(legendKind('RESERVE'), 'reserve');
  assert.equal(legendKind('DG INTERMEDIATE CBT'), 'ground');
  assert.equal(legendKind('GRT B 787'), 'ground');
  assert.equal(legendKind(undefined), null);
});
