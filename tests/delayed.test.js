// Delayed reporting (OMA 7.2.2) con turni inventati.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/ftl.js';
import { delayRule, evaluateDelay, findDelay, guessDay, NOTICE_MIN } from '../src/delayed.js';

const AIRPORTS = { MXP: { country: 'ITALY' }, RMF: { country: 'EGYPT' } };
const m = (h, min = 0) => h * 60 + min;
// ottobre 2026: Italia UTC+2. at('10:00') = le 10:00 di MXP del 5 ottobre
const at = (hhmm, dd = 5) => Date.parse(`2026-10-0${dd}T${hhmm}:00Z`) - 2 * 3600000;
const flight = (n, dep, arr, d, a) => ({ kind: 'flight', airline: 'NO', number: n, dep, arr, depTime: d, arrTime: a, ac: 'B738' });
const duty = (over = {}, options = {}) => {
  // check-in 10:00 locali, 2 settori, block-in 18:00 locali
  const legs = [flight('1', 'MXP', 'RMF', '0900', '1200'), flight('2', 'RMF', 'MXP', '1300', '1600')];
  const day = { date: '2026-10-05', dow: 'Mon', kind: 'flight', code: null, window: null, pickup: null, flags: [], notes: [], hotel: null, ft: '06:00', dt: '08:30', simFt: '0:00', checkIn: { label: 'C/I', airport: 'MXP', time: '0800' }, checkOut: { label: 'C/O', airport: 'MXP', time: '1630' }, legs, ...over };
  return analyze([day], { base: 'MXP', airports: AIRPORTS, ...options }).duties[0];
};
const orig = at('10:00');
const run = (notice, neu, more = {}, d = duty()) => evaluateDelay(d, { origMs: orig, noticeMs: notice, newMs: neu, depMs: d.fdp.firstDepMs, ...more });

test('delayed reporting: ritardo sotto 4 h', () => {
  const r = run(at('08:00'), at('12:00'));
  assert.equal(r.kind, 'delayed');
  assert.equal(r.fdpStartMs, at('12:00'));
  assert.equal(r.maxMin, m(13));
  assert.equal(r.latestMs, at('01:00', 6));
  assert.equal(r.blockInMs, at('20:00'));
  assert.equal(r.marginMin, m(5));
});

test('delayed reporting: 4 h o più, massimo più restrittivo', () => {
  const r = run(at('08:00'), at('15:00'));
  assert.equal(r.maxMin, m(12));
  assert.equal(r.latestMs, at('03:00', 6));
  assert.equal(run(at('08:00'), at('13:59')).maxRule, 'original');
  assert.equal(run(at('08:00'), at('14:00')).maxRule, 'limiting'); // 4 h esatte
  // check-in originale presto: il massimo originale è il più basso
  const early = delayRule({ origMs: at('05:00'), noticeMs: at('03:00'), newMs: at('09:30') });
  assert.equal(early.maxRule, 'limiting');
});

test('preavviso: 90 minuti esatti sì, 89 no, dopo il check-in no', () => {
  assert.equal(NOTICE_MIN, 90);
  assert.equal(run(at('08:30'), at('12:00')).kind, 'delayed');
  assert.equal(run(at('08:31'), at('12:00')).kind, 'unchanged');
  const r = run(at('09:00'), at('12:00'));
  assert.equal(r.fdpStartMs, orig);
  assert.equal(r.latestMs, at('23:00'));
  assert.equal(r.blockInMs, at('20:00'));
  assert.equal(r.fdpMin, m(10)); // l'attesa conta
  assert.equal(run(at('10:00'), at('12:00')).kind, 'after');
});

test('preavviso oltre 10 h: roster change; 10 h esatte no', () => {
  assert.equal(run(at('00:00'), at('12:00')).kind, 'delayed');
  const r = run(at('23:59', 4), at('15:00'));
  assert.equal(r.kind, 'roster');
  assert.equal(r.latestMs, undefined); // nessun calcolo: vale il turno nuovo
});

test('seconda modifica: 1 h dopo il secondo avviso o al primo check-in ritardato', () => {
  const a = run(at('08:00'), at('12:00'), { notice2Ms: at('10:15'), new2Ms: at('13:00') });
  assert.equal(a.fdpStartMs, at('11:15'));
  assert.equal(a.blockInMs, at('21:00'));
  const b = run(at('08:00'), at('12:00'), { notice2Ms: at('11:30'), new2Ms: at('13:00') });
  assert.equal(b.fdpStartMs, at('12:00'));
  assert.equal(run(at('08:00'), at('12:00'), { notice2Ms: at('11:30'), new2Ms: at('14:30') }).maxRule, 'limiting');
  assert.equal(run(at('08:00'), at('12:00'), { notice2Ms: at('07:00'), new2Ms: at('13:00') }).error, 'notice2');
});

test('ritardo di 10 h o più: riposo se non disturbati', () => {
  assert.equal(run(at('08:00'), at('20:00')).restIfUndisturbed, true);
  assert.equal(run(at('08:00'), at('19:59')).restIfUndisturbed, false);
  assert.equal(run(at('08:00'), at('09:00')).error, 'new');
});

test('Extension e riposo in volo seguono la stessa regola', () => {
  const ext = duty({ flags: ['E_FDP'] });
  assert.equal(run(at('08:00'), at('12:00'), {}, ext).maxMin, m(14));
  assert.equal(run(at('08:00'), at('15:00'), {}, ext).maxMin, m(13));
  const three = duty({}, { crewByDuty: { [orig]: 3 } });
  assert.equal(run(at('08:00'), at('12:00'), {}, three).maxMin, duty({}, { crewByDuty: { [orig]: 3 } }).limits.used);
});

test('nuovo PDF con gli orari già ritardati: ritardo ritrovato e voli non spostati due volte', () => {
  const before = duty();
  const entry = { origMs: orig, noticeMs: at('08:00'), newMs: at('12:00'), depMs: before.fdp.firstDepMs };
  const after = duty({ checkIn: { label: 'C/I', airport: 'MXP', time: '1000' }, checkOut: { label: 'C/O', airport: 'MXP', time: '1830' }, legs: [flight('1', 'MXP', 'RMF', '1100', '1400'), flight('2', 'RMF', 'MXP', '1500', '1800')] });
  const found = findDelay({ [orig]: entry }, after.startMs);
  assert.equal(found.key, String(orig));
  const r = evaluateDelay(after, found.entry);
  assert.equal(r.blockInMs, at('20:00'));
  assert.equal(r.latestMs, at('01:00', 6));
  assert.equal(findDelay({ [orig]: entry }, at('07:00')), null);
});

test('giorno proposto per l’ora scritta', () => {
  const days = ['2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06', '2026-10-07'];
  const toMs = (iso, t) => Date.parse(`${iso}T${t}:00Z`) - 2 * 3600000;
  assert.equal(guessDay(days, '08:00', orig, 'notice', toMs), '2026-10-05');
  assert.equal(guessDay(days, '22:00', orig, 'notice', toMs), '2026-10-04');
  assert.equal(guessDay(days, '01:00', orig, 'new', toMs), '2026-10-06');
});
