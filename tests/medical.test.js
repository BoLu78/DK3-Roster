import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRoster } from '../src/parser.js';
import { contractMonth, isMedicalDay } from '../src/contract.js';
import { monthSummary, contractualRest } from '../src/stats.js';
import { analyze } from '../src/ftl.js';
import { buildIcs } from '../src/ics.js';
import { buildFamilyIcs } from '../src/family.js';

// Pagina sintetica con le coordinate di un Individual duty plan in ora locale:
// giorno OFF, visita medica RAD con riga di luogo, giorno di ferie.
function syntheticPages() {
  const it = (x, y, s) => ({ x, y, s });
  const items = [
    it(31, 20, 'MXPNOS/CREW/XXX/no crew box'),
    it(31, 34, 'Individual duty plan'), it(150, 34, 'for'), it(170, 34, 'XXX'), it(200, 34, 'TEST, CREW'),
    it(31, 48, 'Period:'), it(80, 48, '07Feb28 -'), it(145, 48, '09Feb28'), it(200, 48, 'contract:'), it(260, 48, '100'),
    it(31, 60, 'Local times at event airport.'),
    // striscia riepilogativa: numero, tipo, inizio, fine
    it(116, 75, '07'), it(110, 83, 'Off'),
    it(136, 75, '08'), it(130, 83, 'Abs'), it(130, 89, '0800'), it(130, 95, '0900'),
    it(156, 75, '09'), it(150, 83, 'Vac'),
    // corpo, colonna sinistra (origine x=31)
    it(31, 150, 'Mon07'), it(93, 150, 'OFF'), it(188, 150, 'MXP'), it(221, 150, '0000'), it(250, 150, '0000'),
    it(31, 170, 'Tue08'), it(93, 170, 'RAD'), it(188, 170, 'MXP'), it(221, 170, '0800'), it(250, 170, '0900'),
    it(183, 178, 'MED-MXP'),
    it(31, 190, 'Wed09'), it(93, 190, 'HOL'), it(188, 190, 'MXP'), it(221, 190, '0000'), it(250, 190, '0000'),
    it(31, 220, 'Airport Information'),
    it(31, 235, 'MXP'), it(100, 235, 'ITALY'), it(170, 235, 'MILAN MALPENSA APT'),
  ];
  return [{ number: 1, width: 842, height: 595, items }];
}

const day = (date, kind, extra = {}) => ({
  date, dow: 'Fri', kind, code: null, airport: null, window: null, pickup: null,
  checkIn: null, checkOut: null, legs: [], seq: [], hotel: null,
  ft: null, dt: null, simFt: null, flags: [], notes: [], strip: null, ...extra,
});

test('parser: RAD (Abs) è visita medica con orari, non codice sconosciuto', () => {
  const r = parseRoster(syntheticPages());
  const d = r.days.find((x) => x.date === '2028-02-08');
  assert.equal(d.kind, 'medical');
  assert.equal(d.code, 'RAD');
  assert.equal(d.airport, 'MXP');
  // 08:00-09:00 locali a MXP in gennaio = 07:00-08:00 UTC
  assert.deepEqual(d.window, { start: '0700', end: '0800' });
  assert.deepEqual(d.notes, ['MED-MXP']);
  assert.deepEqual(d.unknownCodes, []);
  assert.ok(!r.warnings.some((w) => /RAD|senza tipo/.test(w)), r.warnings.join(' | '));
  assert.equal(r.days.find((x) => x.date === '2028-02-07').kind, 'off');
  assert.equal(r.days.find((x) => x.date === '2028-02-09').kind, 'vacation');
});

test('contratto: 9 ferie abbassano la soglia a 35:00, RAD/DH/terra/stand-by fuori', () => {
  const days = [
    day('2028-02-04', 'rest', { ft: '38:10', dt: '40:00' }),
    day('2028-02-08', 'medical', { code: 'RAD', airport: 'MXP', window: { start: '0700', end: '0800' } }),
    day('2028-02-09', 'transport', {
      ft: '00:00', dt: '04:00',
      legs: [{ kind: 'transport', code: 'DH XX 1234', dep: 'AAA', arr: 'BBB', depTime: '0600', arrTime: '0745' }],
    }),
    day('2028-02-17', 'standby', { code: 'STAND-BY', airport: 'MXP', window: { start: '0500', end: '1700' }, ft: '00:00', dt: '00:00' }),
    day('2028-02-20', 'flight', {
      ft: '00:00', dt: '02:30',
      legs: [{ kind: 'transport', code: 'AAA-CCC', dep: 'AAA', arr: 'CCC', depTime: '0900', arrTime: '1130' }],
    }),
    ...Array.from({ length: 9 }, (_, i) => day(`2028-02-${21 + i}`, 'vacation', { code: 'HOL' })),
  ];
  const c = contractMonth(days, { base: 'MXP' });
  assert.equal(c.vacation, 9);
  assert.equal(c.medical, 1);
  assert.equal(c.absent, 9); // la visita medica non riduce la soglia
  assert.equal(c.targetMin, 35 * 60); // 50:00 - 9 x 1:40
  assert.equal(c.ftMin, 38 * 60 + 10);
  assert.equal(c.diffMin, 190); // 3:10 oltre la soglia
  assert.equal(c.posMin, 105);
  assert.equal(c.posPaidMin, 52.5); // DH 1:45 al 50%, fuori soglia
  assert.ok(isMedicalDay(days[1]));
  const s = monthSummary(days);
  assert.equal(s.medicalDays, 1);
  assert.equal(s.blankDays, 0);
  assert.equal(s.vacDays, 9);
});

test('visita medica: non è giorno libero né riposo contrattuale, niente duty cumulativo', () => {
  const days = [
    day('2028-02-07', 'off', { code: 'OFF', airport: 'MXP' }),
    day('2028-02-08', 'medical', { code: 'RAD', airport: 'MXP', window: { start: '0700', end: '0800' } }),
    day('2028-02-09', 'off', { code: 'OFF', airport: 'MXP' }),
  ];
  const a = analyze(days, { base: 'MXP', airports: {}, role: 'pilot' });
  assert.equal(a.freeByMonth['2028-02'].free, 2); // il giorno della visita non è libero
  assert.ok(!a.issues.some((i) => /visita medica/i.test(i.text)), 'giorno prima OFF: nessun avviso');
  assert.equal(contractualRest(days, 0).free, 2);
  // giorno prima non libero -> avviso contrattuale
  const b = analyze([day('2028-02-07', 'standby', { code: 'STAND-BY', airport: 'MXP', window: { start: '0500', end: '1700' } }), days[1]], { base: 'MXP', airports: {}, role: 'pilot' });
  assert.ok(b.issues.some((i) => /giorno prima non è un giorno locale libero/.test(i.text)));
});

test('export: visita medica in calendario completo e famiglia, non "a casa"', () => {
  const days = [day('2028-02-08', 'medical', { code: 'RAD', airport: 'MXP', window: { start: '0700', end: '0800' }, notes: ['MED-MXP'] })];
  const airports = { MXP: { name: 'MILAN MALPENSA APT', country: 'ITALY' } };
  const ics = buildIcs(days, airports, { scope: 'all' }, Date.UTC(2028, 1, 1)).text;
  assert.match(ics, /SUMMARY:Visita medica/);
  assert.match(ics, /DTSTART:20280208T070000Z/);
  assert.match(ics, /DTEND:20280208T080000Z/);
  const fam = buildFamilyIcs(days, airports, { base: 'MXP' }, Date.UTC(2028, 1, 1)).text;
  assert.match(fam, /Visita medica 08:00–09:00/);
  assert.doesNotMatch(fam, /A casa/);
});
