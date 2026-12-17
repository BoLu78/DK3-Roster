// Logica pura equipaggi NetLine: validazione import, matching alle tratte,
// nomi e merge. Tutti i nomi e i voli sono inventati.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateCrewImport, legKeyOf, flightId, matchImportedCrew,
  displayName, sortCrew, crewDisplayName, mergeCrewRecords, pilotSummary,
} from '../src/crew.js';

const member = (name, crewId, rank, extra = {}) => ({
  name, crewId, rank, assignedRank: rank, homeBase: 'MXP', qualifications: [], deadhead: false, ...extra,
});
const rawLeg = (extra = {}) => ({
  key: '20261225-NO123-1-MXP', segmentType: 'FLD', flight: 'NO123', airline: 'NO', number: '123',
  seq: 1, operatingDateUtc: '2026-12-25', dep: 'MXP', arr: 'SSH',
  depTimeUtc: '0830', arrTimeUtc: '1430',
  crew: [member('MARIO ROSSI', 'AAA', 'CP'), member('LUCA BIANCHI', 'BBB', 'FO')],
  ...extra,
});
const envelope = (legs, extra = {}) => ({
  app: 'dk3-roster', kind: 'netline-crew', version: 1,
  exportedAt: '2026-12-20T10:00:00Z', period: '2026-12', legs, errors: [], ...extra,
});
const dkLeg = (extra = {}) => ({
  kind: 'flight', airline: 'NO', number: '123', code: null,
  dep: 'MXP', arr: 'SSH', depTime: '0830', arrTime: '1430', crew: null, ...extra,
});
const day = (date, legs, extra = {}) => ({ date, legs, ...extra });
// record già normalizzato, come lo restituisce validateCrewImport
const record = (extra = {}) => validateCrewImport(envelope([rawLeg(extra)])).legs[0];

// ------------------------------------------------------------ validazione

test('validazione ok: normalizza codici, orari, nomi e ricalcola la key', () => {
  const { ok, errors, legs } = validateCrewImport(envelope([rawLeg({
    key: 'chiave-sbagliata', flight: 'no 0123', airline: 'no', number: '0123',
    dep: ' mxp ', arr: 'ssh', depTimeUtc: '08:30', arrTimeUtc: '14:30:00',
    crew: [member('  MARIO   ROSSI ', 'aaa', 'cp', { qualifications: ['b737', 'B737', ' tre '], deadhead: 'true' })],
  })]));
  assert.equal(ok, true);
  assert.deepEqual(errors, []);
  assert.equal(legs.length, 1);
  const [leg] = legs;
  assert.equal(leg.flight, 'NO123');
  assert.equal(leg.number, '123');
  assert.equal(leg.dep, 'MXP');
  assert.equal(leg.arr, 'SSH');
  assert.equal(leg.depTimeUtc, '0830');
  assert.equal(leg.arrTimeUtc, '1430');
  assert.equal(leg.key, '20261225-NO123-1-MXP');
  assert.deepEqual(leg.crew[0], {
    name: 'MARIO ROSSI', crewId: 'AAA', rank: 'CP', assignedRank: 'CP',
    homeBase: 'MXP', qualifications: ['B737', 'TRE'], deadhead: true,
  });
});

test('validazione: volo ricavato da flight se airline/number mancano', () => {
  const { legs } = validateCrewImport(envelope([
    rawLeg({ flight: 'EJU 5066', airline: null, number: null }),
    rawLeg({ flight: 'W46403', airline: undefined, number: undefined, seq: 2 }),
  ]));
  assert.deepEqual(legs.map((l) => [l.airline, l.number, l.flight]), [['EJU', '5066', 'EJU5066'], ['W4', '6403', 'W46403']]);
});

test('validazione: busta sbagliata rifiutata', () => {
  for (const bad of [
    null, 'testo', [], envelope([rawLeg()], { app: 'altra-app' }),
    envelope([rawLeg()], { kind: 'altro' }), envelope([rawLeg()], { version: 2 }),
    envelope([rawLeg()], { legs: 'no' }), envelope([]),
  ]) {
    const { ok, errors, legs } = validateCrewImport(bad);
    assert.equal(ok, false);
    assert.equal(legs.length, 0);
    assert.ok(errors.length >= 1);
  }
});

test('validazione: record rotti scartati con errore, i buoni passano', () => {
  const { ok, errors, legs } = validateCrewImport(envelope([
    rawLeg(),
    rawLeg({ flight: null, airline: null, number: null, seq: 2 }),
    rawLeg({ dep: null, seq: 3 }),
    rawLeg({ operatingDateUtc: '2026-02-30', seq: 4 }),
    rawLeg({ crew: [], seq: 5 }),
    rawLeg({ crew: [{ name: '  ', crewId: null }], seq: 6 }),
  ], { errors: ['errore dal bookmarklet'] }));
  assert.equal(ok, true);
  assert.equal(legs.length, 1);
  assert.equal(errors[0], 'errore dal bookmarklet');
  assert.equal(errors.length, 6); // 1 dal bookmarklet + 5 scarti
});

test('validazione: dedupe per key tenendo ultimo, anche equipaggio deduplicato', () => {
  const { legs } = validateCrewImport(envelope([
    rawLeg(),
    rawLeg({ crew: [member('PAOLO VERDI', 'CCC', 'CP'), member('P. VERDI', 'CCC', 'CP')] }),
  ]));
  assert.equal(legs.length, 1);
  assert.deepEqual(legs[0].crew.map((m) => m.name), ['P. VERDI']);
});

test('flightId e legKeyOf normalizzati', () => {
  assert.equal(flightId('no', '0123'), 'NO123');
  assert.equal(flightId('EJU', 5066), 'EJU5066');
  assert.equal(flightId('NO', '0123A'), 'NO123A');
  assert.equal(flightId(null, '123'), null);
  assert.equal(flightId('NO', ''), null);
  assert.equal(legKeyOf({ operatingDateUtc: '2026-12-25', flight: 'NO 0123', seq: 2, dep: 'mxp' }), '20261225-NO123-2-MXP');
  assert.equal(legKeyOf({ operatingDateUtc: '2026-12-25', airline: 'NO', number: '123', dep: 'MXP' }), '20261225-NO123-0-MXP');
  assert.equal(legKeyOf({ flight: 'NO123', dep: 'MXP' }), null);
});

// ------------------------------------------------------------ matching

test('matching esatto: data UTC, volo (zeri leading) e partenza', () => {
  const rec = record();
  const days = [day('2026-12-25', [dkLeg({ number: '0123' })])];
  const { byLeg, matched, unmatched } = matchImportedCrew(days, [rec]);
  assert.equal(byLeg.get('2026-12-25|0'), rec);
  assert.deepEqual(matched, [rec]);
  assert.deepEqual(unmatched, []);
});

test('matching mezzanotte UTC: record del giorno prima sul giorno roster successivo', () => {
  // partenza 00:40 locale del 26 = 23:40 UTC del 25: il giorno roster è il 26
  // (utcBase 25), il record NetLine è datato 25 UTC
  const rec = record({ operatingDateUtc: '2026-12-25', depTimeUtc: '2340', arrTimeUtc: '0530' });
  const days = [day('2026-12-26', [dkLeg({ depTime: '2340', arrTime: '0530' })], { utcBase: '2026-12-25' })];
  const { byLeg, matched } = matchImportedCrew(days, [rec]);
  assert.equal(byLeg.get('2026-12-26|0'), rec);
  assert.deepEqual(matched, [rec]);
});

test('matching tolleranza ±1 giorno solo se volo+dep+arr coincidono', () => {
  const leg = dkLeg({ depTime: '2340', arrTime: '0530' });
  const days = [day('2026-12-26', [leg])]; // senza utcBase: depMs = 26/12 23:40 UTC
  const okRec = record({ operatingDateUtc: '2026-12-25', depTimeUtc: '2340', arrTimeUtc: '0530' });
  assert.equal(matchImportedCrew(days, [okRec]).byLeg.get('2026-12-26|0'), okRec);
  // arrivo diverso: niente tolleranza, il record resta fuori
  const badRec = record({ operatingDateUtc: '2026-12-25', arr: 'HRG', depTimeUtc: '2340', arrTimeUtc: '0530' });
  const res = matchImportedCrew(days, [badRec]);
  assert.equal(res.byLeg.size, 0);
  assert.deepEqual(res.unmatched, [badRec]);
});

test('matching disambiguazione: stesso volo due tratte stesso giorno', () => {
  const days = [day('2026-12-25', [
    dkLeg({ arr: 'SSH', depTime: '0600', arrTime: '1200' }),
    dkLeg({ arr: 'HRG', depTime: '1800', arrTime: '2300' }),
  ])];
  const rec1 = record({ seq: 1, arr: 'SSH', depTimeUtc: '0600', arrTimeUtc: '1200' });
  const rec2 = record({ seq: 2, arr: 'HRG', depTimeUtc: '1800', arrTimeUtc: '2300' });
  // ordine invertito in ingresso: decide il punteggio, non l'ordine
  const { byLeg, matched, unmatched } = matchImportedCrew(days, [rec2, rec1]);
  assert.equal(byLeg.get('2026-12-25|0'), rec1);
  assert.equal(byLeg.get('2026-12-25|1'), rec2);
  assert.equal(matched.length, 2);
  assert.deepEqual(unmatched, []);
});

test('matching uno-a-uno: due record per una tratta, vince il punteggio più alto', () => {
  const days = [day('2026-12-25', [dkLeg()])];
  const giusto = record();
  const sbagliato = record({ seq: 2, arr: 'HRG', depTimeUtc: '1800', arrTimeUtc: '2300' });
  const { byLeg, matched, unmatched } = matchImportedCrew(days, [sbagliato, giusto]);
  assert.equal(byLeg.get('2026-12-25|0'), giusto);
  assert.deepEqual(matched, [giusto]);
  assert.deepEqual(unmatched, [sbagliato]);
});

test('matching DH in volo (transport con compagnia) agganciato, terra no', () => {
  const rec = record({
    segmentType: 'FPR', flight: 'EJU5066', airline: 'EJU', number: '5066',
    dep: 'MXP', arr: 'LGW', depTimeUtc: '1000', arrTimeUtc: '1130',
  });
  const days = [day('2026-12-25', [
    dkLeg({ kind: 'transport', airline: null, number: null, code: 'MXP-BGY', dep: 'MXP', arr: 'BGY', depTime: '0700', arrTime: '0800' }),
    dkLeg({ kind: 'transport', airline: 'EJU', number: '5066', code: 'DH EJU 5066', dep: 'MXP', arr: 'LGW', depTime: '1000', arrTime: '1130' }),
    dkLeg({ kind: 'ground', airline: 'EJU', number: '5066', code: 'SIM', dep: 'MXP', arr: 'MXP', depTime: '1200', arrTime: '1600' }),
  ])];
  const { byLeg } = matchImportedCrew(days, [rec]);
  assert.equal(byLeg.get('2026-12-25|1'), rec);
  assert.equal(byLeg.size, 1);
});

test('matching: record non trovato resta unmatched', () => {
  const days = [day('2026-12-25', [dkLeg()])];
  const altroGiorno = record({ operatingDateUtc: '2026-12-28' });
  const altroVolo = record({ flight: 'NO999', number: '999' });
  const altraPartenza = record({ dep: 'VRN' });
  const { byLeg, matched, unmatched } = matchImportedCrew(days, [altroGiorno, altroVolo, altraPartenza]);
  assert.equal(byLeg.size, 0);
  assert.deepEqual(matched, []);
  assert.equal(unmatched.length, 3);
});

// ------------------------------------------------------------ nomi e ruoli

test('displayName: title case con apostrofi, trattini e particelle', () => {
  assert.equal(displayName('MARIO ROSSI'), 'Mario Rossi');
  assert.equal(displayName("JEAN-PIERRE D'ANGELO"), "Jean-Pierre D'Angelo");
  assert.equal(displayName('MARIO DE LUCA'), 'Mario de Luca');
  assert.equal(displayName('MARIA DE LOS ANGELES'), 'Maria de los Angeles');
  assert.equal(displayName('RONALD MCDONALD'), 'Ronald McDonald');
  assert.equal(displayName('HANS MÜLLER'), 'Hans Müller');
  assert.equal(displayName('Mario de Luca'), 'Mario de Luca'); // già misto: rispettato
  assert.equal(displayName('  '), '');
  assert.equal(displayName(null), '');
});

test('sortCrew: CP, FO, PU, CA, altri, poi cognome; deadhead dopo in pari ruolo', () => {
  const crew = [
    member('ANNA ZETA', 'ZZZ', 'CA'),
    member('LUCA BIANCHI', 'BBB', 'FO'),
    member('MARIO ROSSI', 'AAA', 'CP', { deadhead: true }),
    member('SARA NERI', 'NNN', 'PU'),
    member('PAOLO VERDI', 'CCC', 'CP'),
    member('EVA GIALLI', 'GGG', 'TR'),
    member('UGO ALFA', 'UUU', 'CA'),
    // rank CP ma assegnato FO sulla tratta: conta il ruolo assegnato
    { ...member('IVO BLU', 'III', 'CP'), assignedRank: 'FO' },
  ];
  assert.deepEqual(sortCrew(crew).map((m) => m.crewId), ['CCC', 'AAA', 'BBB', 'III', 'NNN', 'UUU', 'ZZZ', 'GGG']);
  assert.equal(crew[0].crewId, 'ZZZ'); // originale non mutato
});

test('crewDisplayName: precedenza import > manuale > codice, e utente', () => {
  const manual = { AAA: 'Mario R.', BBB: 'Luca B.' };
  // import vince sul manuale
  assert.deepEqual(
    crewDisplayName(member('MARIO ROSSI', 'AAA', 'CP'), manual, null),
    { name: 'Mario Rossi', source: 'import', isMe: false },
  );
  // senza import: manuale per codice (anche membro DK3 { code })
  assert.deepEqual(
    crewDisplayName({ code: 'BBB', tag: null }, manual, null),
    { name: 'Luca B.', source: 'manual', isMe: false },
  );
  // niente nome: codice
  assert.deepEqual(
    crewDisplayName({ code: 'ZZZ' }, manual, null),
    { name: 'ZZZ', source: 'code', isMe: false },
  );
  // utente con nome importato: si mostra il nome, isMe marca il badge "Tu"
  assert.deepEqual(
    crewDisplayName(member('MARIO ROSSI', 'AAA', 'CP'), manual, 'aaa'),
    { name: 'Mario Rossi', source: 'import', isMe: true },
  );
  // utente senza nomi: "Tu" invece del proprio codice
  assert.deepEqual(
    crewDisplayName({ code: 'AAA' }, {}, 'AAA'),
    { name: 'Tu', source: 'me', isMe: true },
  );
  assert.deepEqual(crewDisplayName(null, manual, 'AAA'), { name: '', source: 'none', isMe: false });
});

test('pilotSummary: cognomi CP/FO, fallback manuale/codice, deadhead esclusi', () => {
  assert.equal(pilotSummary(record(), {}), 'CP Rossi · FO Bianchi');
  const conParticella = record({ crew: [member('MARIO DE LUCA', 'AAA', 'CP'), member('LUCA BIANCHI', 'BBB', 'FO')] });
  assert.equal(pilotSummary(conParticella, {}), 'CP De Luca · FO Bianchi');
  // tre parole (nome composto / doppio cognome): cognome = ultima parola
  const treParole = record({ crew: [member('ANNA MARIA ROSSI', 'AAA', 'CP'), member('MARIO ROSSI BIANCHI', 'BBB', 'FO')] });
  assert.equal(pilotSummary(treParole, {}), 'CP Rossi · FO Bianchi');
  const senzaNomi = record({ crew: [member(null, 'AAA', 'CP'), member(null, 'BBB', 'FO')] });
  assert.equal(pilotSummary(senzaNomi, { AAA: 'Mario Rossi' }), 'CP Mario Rossi · FO BBB');
  const soloCabina = record({ crew: [member('SARA NERI', 'NNN', 'PU'), member('MARIO ROSSI', 'AAA', 'CP', { deadhead: true })] });
  assert.equal(pilotSummary(soloCabina, {}), null);
  assert.equal(pilotSummary(null, {}), null);
});

// ------------------------------------------------------------ merge

test('mergeCrewRecords: upsert per key, conteggi e ordine', () => {
  const a = record();
  const b = record({ seq: 2, depTimeUtc: '1800', arrTimeUtc: '2300', arr: 'HRG' });
  const aNuovo = record({ crew: [member('PAOLO VERDI', 'CCC', 'CP')] });
  const c = record({ operatingDateUtc: '2026-12-26' });
  const existing = [a, b];
  const { list, added, updated } = mergeCrewRecords(existing, [c, aNuovo, c]);
  assert.equal(added, 1); // c due volte in ingresso: conta una volta, vince l'ultimo
  assert.equal(updated, 1);
  assert.deepEqual(list.map((r) => r.key), [a.key, b.key, c.key]); // aggiornato sul posto, nuovo in coda
  assert.equal(list[0], aNuovo);
  assert.deepEqual(existing, [a, b]); // input non mutati
});

test('mergeCrewRecords: key ricavata dai campi, record senza key in arrivo scartati', () => {
  const senzaKey = { ...record(), key: undefined };
  const { list, added, updated } = mergeCrewRecords([], [senzaKey, { crew: [] }, null]);
  assert.equal(added, 1);
  assert.equal(updated, 0);
  assert.equal(list.length, 1);
  assert.equal(list[0].key, '20261225-NO123-1-MXP');
  // reimport dello stesso: aggiornamento, non duplicato
  const again = mergeCrewRecords(list, [record()]);
  assert.deepEqual([again.added, again.updated, again.list.length], [0, 1, 1]);
});
