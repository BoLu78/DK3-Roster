// Raggruppamento trasferimenti (positioning) nella lista turni: campioni sintetici.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupPositioningLegs, transferWaits, isPositioningLeg } from '../src/transfer.js';

const MIN = 60000;
const ev = (kind, dep, arr, depMin, arrMin, code = null) => ({
  t: 'leg',
  leg: { kind, dep, arr, code },
  depMs: depMin * MIN,
  arrMs: arrMin * MIN,
});
const ground = (dep, arr, a, b) => ev('transport', dep, arr, a, b, `${dep}-${arr}`);
const dh = (dep, arr, a, b) => ev('transport', dep, arr, a, b, 'DH/XX 1234');
const flight = (dep, arr, a, b) => ev('flight', dep, arr, a, b);

test('terra + DH di fila = un solo gruppo', () => {
  const parts = groupPositioningLegs([ground('AAA', 'BBB', 0, 75), dh('BBB', 'CCC', 195, 300)]);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].group, true);
  assert.equal(parts[0].items.length, 2);
  assert.deepEqual(transferWaits(parts[0].items), [null, 120]);
});

test('DH + DH di fila = un solo gruppo, anche con attesa lunga', () => {
  const parts = groupPositioningLegs([dh('AAA', 'BBB', 0, 60), dh('BBB', 'CCC', 600, 700), ground('CCC', 'DDD', 730, 760)]);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].items.length, 3);
  assert.deepEqual(transferWaits(parts[0].items), [null, 540, 30]);
});

test('voli operativi mai raggruppati; servizio misto: positioning raggruppato a parte', () => {
  const parts = groupPositioningLegs([
    flight('AAA', 'BBB', 0, 60),
    flight('BBB', 'CCC', 120, 180),
    dh('CCC', 'DDD', 240, 300),
    ground('DDD', 'AAA', 330, 360),
  ]);
  assert.equal(parts.length, 3);
  assert.equal(parts[0].group, undefined);
  assert.equal(parts[1].group, undefined);
  assert.equal(parts[2].group, true);
  assert.equal(parts[2].items.length, 2);
});

test('trasferimento singolo = gruppo di uno; catena spezzata = gruppi separati', () => {
  const single = groupPositioningLegs([dh('AAA', 'BBB', 0, 60)]);
  assert.equal(single.length, 1);
  assert.equal(single[0].items.length, 1);
  // l'arrivo di una tratta non è la partenza della successiva: non si uniscono
  const split = groupPositioningLegs([ground('AAA', 'BBB', 0, 60), dh('CCC', 'DDD', 120, 180)]);
  assert.equal(split.length, 2);
  assert.ok(split.every((p) => p.group && p.items.length === 1));
});

test('attività a terra e voli non sono positioning', () => {
  assert.equal(isPositioningLeg({ kind: 'transport' }), true);
  assert.equal(isPositioningLeg({ kind: 'flight' }), false);
  assert.equal(isPositioningLeg({ kind: 'ground' }), false);
  const parts = groupPositioningLegs([ev('ground', 'AAA', 'AAA', 0, 120, 'SIM'), dh('AAA', 'BBB', 180, 240)]);
  assert.equal(parts.length, 2);
  assert.equal(parts[0].group, undefined);
});
