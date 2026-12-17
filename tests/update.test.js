import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, decideUpdate } from '../js/update.js';

test('compareVersions ordina le versioni', () => {
  assert.equal(compareVersions('1.21.3', '1.21.2'), 1);
  assert.equal(compareVersions('1.21.2', '1.21.3'), -1);
  assert.equal(compareVersions('1.21.3', '1.21.3'), 0);
  assert.equal(compareVersions('1.22.0', '1.21.9'), 1);
  assert.equal(compareVersions('2.0.0', '1.99.99'), 1);
});

test('compareVersions rifiuta versioni non leggibili', () => {
  assert.equal(compareVersions('1.21', '1.21.3'), null);
  assert.equal(compareVersions('', '1.21.3'), null);
  assert.equal(compareVersions(null, '1.21.3'), null);
  assert.equal(compareVersions('a.b.c', '1.21.3'), null);
});

test('decideUpdate: nuova solo se sul sito è maggiore', () => {
  assert.equal(decideUpdate('1.21.3', '1.21.2'), 'newer');
  assert.equal(decideUpdate('1.21.2', '1.21.2'), 'current');
  assert.equal(decideUpdate('1.21.1', '1.21.2'), 'current');
  assert.equal(decideUpdate('boh', '1.21.2'), 'unknown');
});
