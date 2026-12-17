// Equipaggi importati da NetLine (bookmarklet) e loro aggancio alle tratte DK3.
//
// Il PDF "Individual duty plan" riporta solo le sigle dei colleghi; il
// bookmarklet scarica da NetLine un JSON con i nomi veri, tratta per tratta:
//   { app:'dk3-roster', kind:'netline-crew', version:1, exportedAt, period,
//     legs:[{ key, segmentType:'FLD'|'FPR', flight, airline, number, seq,
//             operatingDateUtc:'YYYY-MM-DD', dep, arr, depTimeUtc, arrTimeUtc,
//             crew:[{ name, crewId, rank, assignedRank, homeBase,
//                     qualifications:[], deadhead }] }],
//     errors:[] }
// key = {yyyymmddUTC}-{flight}-{seq}-{dep}; la data è quella UTC di partenza,
// quindi un volo dopo mezzanotte locale può avere data UTC del giorno prima
// rispetto al giorno roster che lo contiene.
//
// Qui sta solo la logica pura (validazione, matching, nomi, merge): niente
// DOM, niente storage. I record normalizzati mantengono la forma del JSON,
// con codici in maiuscolo, orari UTC in formato 'hhmm' e flight senza zeri
// leading (es. 'NO123').
import { buildDayTimeline, sequenceOf } from './timeline.js';
import { tr } from './i18n.js';

const DAY_MS = 86400000;

// ------------------------------------------------------------------ utility

const str = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : v == null ? '' : String(v).trim());
const upper = (v) => str(v).toUpperCase() || null;

// Data 'YYYY-MM-DD' reale (niente 2026-02-30), altrimenti null.
function validDate(v) {
  const s = str(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return new Date(ms).toISOString().slice(0, 10) === s ? s : null;
}

// Orario UTC in 'hhmm'. Accetta 'hhmm', 'hh:mm' (anche con secondi), numeri
// e datetime ISO (convertiti in UTC). Non valido -> null (l'orario serve solo
// a disambiguare il matching, non è un motivo per scartare la tratta).
function normTimeUtc(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) v = String(Math.trunc(v)).padStart(4, '0');
  const s = str(v);
  if (s.includes('T')) {
    const ms = Date.parse(s);
    if (Number.isNaN(ms)) return null;
    const d = new Date(ms);
    return `${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}`;
  }
  const m = /^(\d{1,2}):?(\d{2})(?::\d{2})?$/.exec(s);
  if (!m) return null;
  const hh = +m[1];
  const mm = +m[2];
  return hh <= 23 && mm <= 59 ? `${String(hh).padStart(2, '0')}${m[2]}` : null;
}

// Data UTC ricavata da un datetime ISO, se operatingDateUtc manca.
function dateFromIso(v) {
  const s = str(v);
  if (!s.includes('T')) return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString().slice(0, 10);
}

const hhmmToMin = (s) => (s ? Number(s.slice(0, 2)) * 60 + Number(s.slice(2, 4)) : null);

// ------------------------------------------------------------------ volo

// Identificativo volo normalizzato: compagnia maiuscola + numero senza zeri
// leading ('no', '0123' -> 'NO123'; un eventuale suffisso lettera resta,
// '0123A' -> 'NO123A'). Null se compagnia o numero mancano/non validi.
export function flightId(airline, number) {
  const al = upper(airline);
  if (!al || !/^(?=.*[A-Z])[A-Z0-9]{2,3}$/.test(al)) return null;
  const m = /^0*(\d+)([A-Z]?)$/.exec(str(number).toUpperCase());
  if (!m) return null;
  return al + m[1] + m[2];
}

// Scompone 'NO 0123' / 'EJU5066' / 'W4 6403' in { airline, number }.
// La compagnia può contenere una cifra (W4, U2, 5Y): per questo non basta
// prendere i primi 2-3 caratteri ('NO123' non è compagnia 'NO1').
function parseFlight(v) {
  const m = /^([A-Z]{2,3}|[A-Z]\d|\d[A-Z])[\s-]?0*(\d+[A-Z]?)$/.exec(str(v).toUpperCase());
  return m ? { airline: m[1], number: m[2] } : null;
}

// Volo di un record importato: airline/number se ci sono, altrimenti flight.
function recordFlightId(rec) {
  return flightId(rec?.airline, rec?.number) ?? (() => {
    const p = parseFlight(rec?.flight);
    return p ? flightId(p.airline, p.number) : null;
  })();
}

// Chiave stabile di una tratta importata: '20261225-NO123-1-MXP'.
// Ricalcolata dai campi normalizzati (non ci si fida della key in arrivo,
// che potrebbe avere zeri leading o maiuscole diverse). seq mancante -> 0.
// Null se mancano data valida, volo o aeroporto di partenza.
export function legKeyOf(record) {
  const date = validDate(record?.operatingDateUtc);
  const fid = recordFlightId(record);
  const dep = upper(record?.dep);
  if (!date || !fid || !dep) return null;
  const seq = Number.isInteger(record?.seq) && record.seq >= 0 ? record.seq : 0;
  return `${date.replaceAll('-', '')}-${fid}-${seq}-${dep}`;
}

// ------------------------------------------------------------------ validazione

function normCrewMember(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = str(raw.name) || null;
  const crewId = upper(raw.crewId ?? raw.code);
  if (!name && !crewId) return null;
  const quals = Array.isArray(raw.qualifications) ? raw.qualifications : str(raw.qualifications) ? str(raw.qualifications).split(',') : [];
  return {
    name,
    crewId,
    rank: upper(raw.rank),
    assignedRank: upper(raw.assignedRank),
    homeBase: upper(raw.homeBase),
    qualifications: [...new Set(quals.map(upper).filter(Boolean))],
    deadhead: raw.deadhead === true || /^(true|y|yes|1|dh)$/i.test(str(raw.deadhead)),
  };
}

// Normalizza un record tratta; ritorna { record } oppure { error } se va scartato.
function normLeg(raw, index) {
  const where = `${tr('Tratta', 'Leg')} ${index + 1}`;
  if (!raw || typeof raw !== 'object') return { error: `${where}: ${tr('record non valido, scartato', 'invalid record, skipped')}` };
  const parsed = parseFlight(raw.flight);
  let airline = upper(raw.airline) ?? parsed?.airline ?? null;
  let number = str(raw.number) || parsed?.number || null;
  let fid = flightId(airline, number);
  if (!fid && parsed) { // airline/number presenti ma rotti: ripiega su flight
    ({ airline, number } = parsed);
    fid = flightId(airline, number);
  }
  if (!fid) return { error: `${where}: ${tr('volo mancante o non valido, scartata', 'missing or invalid flight, skipped')}` };
  const dep = upper(raw.dep);
  if (!dep || !/^[A-Z]{3}$/.test(dep)) return { error: `${where} (${fid}): ${tr('aeroporto di partenza mancante, scartata', 'missing departure airport, skipped')}` };
  const operatingDateUtc = validDate(raw.operatingDateUtc) ?? dateFromIso(raw.depTimeUtc);
  if (!operatingDateUtc) return { error: `${where} (${fid} ${dep}): ${tr('data UTC non valida, scartata', 'invalid UTC date, skipped')}` };

  // equipaggio: pulito e deduplicato per crewId (o nome), tenendo l'ultimo
  const byMember = new Map();
  for (const m of Array.isArray(raw.crew) ? raw.crew : []) {
    const member = normCrewMember(m);
    if (member) byMember.set(member.crewId ?? member.name.toUpperCase(), member);
  }
  const crew = [...byMember.values()];
  if (!crew.length) return { error: `${where} (${fid} ${dep}): ${tr('equipaggio vuoto, scartata', 'empty crew, skipped')}` };

  const seqNum = Number(raw.seq);
  const arr = upper(raw.arr);
  const record = {
    key: null, // riempita sotto, dai campi normalizzati
    segmentType: ['FLD', 'FPR'].includes(upper(raw.segmentType)) ? upper(raw.segmentType) : null,
    flight: fid,
    airline,
    number: fid.slice(airline.length),
    seq: Number.isInteger(seqNum) && seqNum >= 0 && (typeof raw.seq === 'number' || /^\d+$/.test(str(raw.seq))) ? seqNum : null,
    operatingDateUtc,
    dep,
    arr: arr && /^[A-Z]{3}$/.test(arr) ? arr : null,
    depTimeUtc: normTimeUtc(raw.depTimeUtc),
    arrTimeUtc: normTimeUtc(raw.arrTimeUtc),
    crew,
  };
  record.key = legKeyOf(record);
  return { record };
}

// Valida il JSON del bookmarklet. Busta sbagliata (app/kind/version o legs
// non lista) -> ok:false e nessuna tratta. Le singole tratte rotte vengono
// scartate con un errore in elenco, le altre passano: ok è true solo se
// resta almeno una tratta importabile. Dedupe per key tenendo l'ultimo
// record (posizione della prima occorrenza). Gli errori già segnalati dal
// bookmarklet (data.errors) vengono riportati in testa.
export function validateCrewImport(data) {
  const reject = (msg) => ({ ok: false, errors: [msg], legs: [] });
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return reject(tr('File equipaggi non riconosciuto.', 'Unrecognized crew file.'));
  }
  if (str(data.app).toLowerCase() !== 'dk3-roster' || str(data.kind).toLowerCase() !== 'netline-crew') {
    return reject(tr('Questo file non è un export equipaggi DK3.', 'This file is not a DK3 crew export.'));
  }
  if (Number(data.version) !== 1) {
    return reject(tr('Versione del file equipaggi non supportata: riesporta con il bookmarklet aggiornato.', 'Unsupported crew file version: export again with the updated bookmarklet.'));
  }
  if (!Array.isArray(data.legs)) {
    return reject(tr('File equipaggi senza tratte.', 'Crew file has no legs.'));
  }
  const errors = (Array.isArray(data.errors) ? data.errors : []).map(str).filter(Boolean);
  const byKey = new Map();
  data.legs.forEach((raw, i) => {
    const { record, error } = normLeg(raw, i);
    if (error) errors.push(error);
    else byKey.set(record.key, record);
  });
  const legs = [...byKey.values()];
  if (!legs.length && !errors.length) errors.push(tr('Nessuna tratta importabile nel file.', 'No importable legs in the file.'));
  return { ok: legs.length > 0, errors, legs };
}

// ------------------------------------------------------------------ matching

// Tratte DK3 candidate: voli operativi e DH in volo (transport con
// compagnia+numero, es. code 'DH EJU 5066'). I trasferimenti a terra no.
function candidateLegs(days) {
  const out = [];
  for (const day of days ?? []) {
    if (!day?.date || !Array.isArray(day.legs)) continue;
    const tl = buildDayTimeline(day);
    const idxs = sequenceOf(day).filter((e) => e.t === 'leg').map((e) => e.index);
    tl.legs.forEach((ev, i) => {
      const leg = ev.leg;
      if (leg.kind !== 'flight' && leg.kind !== 'transport') return;
      const fid = flightId(leg.airline, leg.number);
      const dep = upper(leg.dep);
      if (!fid || !dep) return;
      // data UTC di partenza dall'istante reale; senza orario si ripiega
      // sulla data del giorno (punteggio più basso: è un'approssimazione)
      const utcDate = ev.depMs != null ? new Date(ev.depMs).toISOString().slice(0, 10) : (validDate(day.utcBase) ?? day.date);
      out.push({
        dayDate: day.date,
        legIndex: idxs[i] ?? day.legs.indexOf(leg),
        kind: leg.kind,
        fid,
        dep,
        arr: upper(leg.arr),
        utcDate,
        timed: ev.depMs != null,
        depMin: ev.depMs != null ? hhmmToMin(new Date(ev.depMs).toISOString().slice(11, 16).replace(':', '')) : null,
        arrMin: ev.arrMs != null ? hhmmToMin(new Date(ev.arrMs).toISOString().slice(11, 16).replace(':', '')) : null,
        depMs: ev.depMs ?? null,
        occurrence: 1, // riempita sotto
      });
    });
  }
  // occorrenza cronologica tra tratte stesso volo+dep+data UTC: è il
  // confronto possibile con il seq NetLine (stesso volo più volte al giorno)
  const groups = new Map();
  for (const c of out) {
    const k = `${c.fid}|${c.dep}|${c.utcDate}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  for (const g of groups.values()) {
    g.sort((a, b) => (a.depMs ?? Infinity) - (b.depMs ?? Infinity) || a.dayDate.localeCompare(b.dayDate) || a.legIndex - b.legIndex)
      .forEach((c, i) => { c.occurrence = i + 1; });
  }
  return out;
}

// Differenza tra due orari del giorno, in minuti (0..720, a cavallo mezzanotte).
const clockDiff = (a, b) => {
  const d = Math.abs(a - b);
  return Math.min(d, 1440 - d);
};

// Punteggio record<->tratta, o null se incompatibili. Requisiti duri: stesso
// volo, stesso aeroporto di partenza, data UTC uguale oppure ±1 giorno solo
// se anche l'arrivo coincide (volo a cavallo mezzanotte UTC). Il resto
// (arrivo, orari, seq, tipo segmento) è punteggio morbido per disambiguare.
function matchScore(rec, cand) {
  const fid = recordFlightId(rec);
  if (!fid || fid !== cand.fid || upper(rec.dep) !== cand.dep) return null;
  const recDate = validDate(rec.operatingDateUtc);
  if (!recDate) return null;
  const dayDelta = Math.round((Date.parse(`${cand.utcDate}T00:00:00Z`) - Date.parse(`${recDate}T00:00:00Z`)) / DAY_MS);
  const arr = upper(rec.arr);
  const arrMatch = arr != null && cand.arr != null ? arr === cand.arr : null;
  if (Math.abs(dayDelta) > 1) return null;
  if (dayDelta !== 0 && arrMatch !== true) return null;

  let score = dayDelta === 0 ? (cand.timed ? 100 : 70) : 45;
  if (arrMatch === true) score += 25;
  else if (arrMatch === false) score -= 35;

  const depMin = hhmmToMin(normTimeUtc(rec.depTimeUtc));
  let depDiff = null;
  if (depMin != null && cand.depMin != null) {
    depDiff = clockDiff(depMin, cand.depMin);
    score += depDiff === 0 ? 25 : depDiff <= 15 ? 18 : depDiff <= 60 ? 10 : depDiff <= 180 ? 0 : -25;
  }
  const arrMin = hhmmToMin(normTimeUtc(rec.arrTimeUtc));
  if (arrMin != null && cand.arrMin != null) {
    const d = clockDiff(arrMin, cand.arrMin);
    score += d === 0 ? 10 : d <= 30 ? 5 : d > 180 ? -10 : 0;
  }
  if (Number.isInteger(rec.seq) && rec.seq >= 1) score += rec.seq === cand.occurrence ? 15 : -15;
  // FLD = tratta operativa, FPR = positioning: coerente col kind DK3 è un indizio
  if (rec.segmentType === 'FLD') score += cand.kind === 'flight' ? 10 : -10;
  else if (rec.segmentType === 'FPR') score += cand.kind === 'transport' ? 10 : -10;
  return { score, dayDelta: Math.abs(dayDelta), depDiff: depDiff ?? 9999 };
}

// Sotto questa soglia l'aggancio è troppo incerto: meglio nessun nome che
// il nome dell'equipaggio sbagliato. (Data esatta da sola vale 100; data ±1
// con arrivo coincidente 70; data esatta ma arrivo e orario entrambi molto
// diversi scende sotto soglia.)
const MATCH_THRESHOLD = 60;

// Aggancia i record importati alle tratte dei giorni roster, uno-a-uno:
// ogni record va a una sola tratta e viceversa, assegnazione greedy dal
// punteggio più alto (a parità: data più vicina, orario più vicino, poi
// ordine stabile per key/giorno/indice).
// Ritorna { byLeg: Map 'YYYY-MM-DD|legIndex' -> record, matched, unmatched }
// con matched/unmatched nell'ordine dei record in ingresso. I giorni si
// assumono con date uniche, come nel roster DK3.
export function matchImportedCrew(days, records) {
  const cands = candidateLegs(days);
  const pairs = [];
  (records ?? []).forEach((rec, ri) => {
    cands.forEach((cand, ci) => {
      const s = matchScore(rec, cand);
      if (s && s.score >= MATCH_THRESHOLD) pairs.push({ ri, ci, ...s });
    });
  });
  pairs.sort((a, b) =>
    b.score - a.score
    || a.dayDelta - b.dayDelta
    || a.depDiff - b.depDiff
    || String(records[a.ri]?.key ?? '').localeCompare(String(records[b.ri]?.key ?? ''))
    || cands[a.ci].dayDate.localeCompare(cands[b.ci].dayDate)
    || cands[a.ci].legIndex - cands[b.ci].legIndex);

  const usedRec = new Set();
  const usedCand = new Set();
  const byLeg = new Map();
  for (const p of pairs) {
    if (usedRec.has(p.ri) || usedCand.has(p.ci)) continue;
    usedRec.add(p.ri);
    usedCand.add(p.ci);
    byLeg.set(`${cands[p.ci].dayDate}|${cands[p.ci].legIndex}`, records[p.ri]);
  }
  const matched = [];
  const unmatched = [];
  (records ?? []).forEach((rec, ri) => (usedRec.has(ri) ? matched : unmatched).push(rec));
  return { byLeg, matched, unmatched };
}

// ------------------------------------------------------------------ nomi e ruoli

// I nomi NetLine sono in ordine NOME COGNOME (tre parole = nome composto o
// doppio cognome). Particelle che restano minuscole in mezzo al nome (non a
// inizio nome: "MARIO DE LUCA" -> "Mario de Luca").
const PARTICLES = new Set(['di', 'de', 'del', 'della', 'delle', 'dei', 'degli', 'da', 'dal', 'dalla', 'dalle', 'lo', 'la', 'le', 'los', 'las', 'van', 'von', 'der', 'den', 'ten', 'ter', 'bin', 'al', 'e']);

function titleWord(word) {
  return word.split('-').map((part) =>
    part.split("'").map((seg) => {
      if (!seg) return seg;
      const lower = seg.toLowerCase();
      // McDonald, non Mcdonald (Mac resta com'è: Macchi, non MacChi)
      if (/^mc[a-zà-ÿ]/.test(lower)) return `Mc${lower[2].toUpperCase()}${lower.slice(3)}`;
      return lower[0].toUpperCase() + lower.slice(1);
    }).join("'"),
  ).join('-');
}

// Nome leggibile dal maiuscolo NetLine: "D'ANGELO JEAN-PIERRE" ->
// "D'Angelo Jean-Pierre". Se il nome ha già delle minuscole (scritto a mano)
// viene rispettato così com'è. Null/vuoto -> ''.
export function displayName(name) {
  const s = str(name);
  if (!s) return '';
  if (/\p{Ll}/u.test(s)) return s;
  return s.split(' ').map((w, i) => {
    const lower = w.toLowerCase();
    return i > 0 && PARTICLES.has(lower) ? lower : titleWord(w);
  }).join(' ');
}

// Ruolo normalizzato per ordinamento/sintesi: assignedRank (ruolo sulla
// tratta) prima di rank (ruolo della persona); alias comuni ricondotti a
// CP/FO/PU/CA. Null se assente.
const RANK_ALIASES = { CPT: 'CP', CAPT: 'CP', CAPTAIN: 'CP', 'F/O': 'FO', SCCM: 'PU', PURSER: 'PU', CC: 'CA', FA: 'CA' };
export function rankOf(member) {
  const r = upper(member?.assignedRank) ?? upper(member?.rank);
  return r ? (RANK_ALIASES[r] ?? r) : null;
}

export const CREW_RANK_ORDER = ['CP', 'FO', 'PU', 'CA'];

// Ordine di presentazione: CP, FO, PU, CA, altri ruoli, senza ruolo; a parità
// chi è in servizio prima di chi è in deadhead, poi cognome (i nomi NetLine
// sono NOME COGNOME: ordinare per stringa intera sarebbe per nome proprio).
// Nuova lista, non modifica l'originale. Accetta anche membri DK3
// { code, tag } (senza ruolo).
export function sortCrew(crew) {
  const rankIdx = (m) => {
    const i = CREW_RANK_ORDER.indexOf(rankOf(m));
    return i === -1 ? (rankOf(m) ? CREW_RANK_ORDER.length : CREW_RANK_ORDER.length + 1) : i;
  };
  const label = (m) => (m?.name ? `${surnameOf(m.name)} ${displayName(m.name)}` : upper(m?.crewId ?? m?.code) || '');
  return [...(crew ?? [])].sort((a, b) =>
    rankIdx(a) - rankIdx(b)
    || (rankOf(a) ?? '').localeCompare(rankOf(b) ?? '')
    || Number(a?.deadhead === true) - Number(b?.deadhead === true)
    || label(a).localeCompare(label(b), 'it')
    || (upper(a?.crewId ?? a?.code) ?? '').localeCompare(upper(b?.crewId ?? b?.code) ?? ''));
}

// Nome da mostrare per una persona, con la sua provenienza:
//   { name, source: 'import'|'manual'|'code'|'me'|'none', isMe }
// Precedenza: nome importato NetLine > nome manuale per codice
// (settings.crewNames) > codice. Se la persona è l'utente (code = meCode)
// il nome segue la stessa precedenza e isMe segnala alla UI di marcarlo
// (badge "Tu"); solo senza nome importato/manuale si mostra 'Tu'/'You'
// invece del proprio codice. member può essere importato { name, crewId }
// o DK3 { code }.
export function crewDisplayName(member, manualNames, meCode) {
  const code = upper(member?.crewId ?? member?.code);
  const isMe = Boolean(code && upper(meCode) === code);
  const imported = displayName(member?.name);
  if (imported) return { name: imported, source: 'import', isMe };
  const manual = code ? str(manualNames?.[code] ?? manualNames?.[member?.crewId] ?? manualNames?.[member?.code]) : '';
  if (manual) return { name: manual, source: 'manual', isMe };
  if (isMe) return { name: tr('Tu', 'You'), source: 'me', isMe };
  if (code) return { name: code, source: 'code', isMe };
  return { name: '', source: 'none', isMe: false };
}

// Cognome da un nome NetLine "NOME COGNOME": è l'ultima parola, con le
// eventuali particelle che la precedono ("MARIO DE LUCA" -> "De Luca",
// particella capitalizzata perché a inizio cognome; con tre parole senza
// particella — nome composto o doppio cognome — resta solo l'ultima).
// Per i nomi manuali non si usa: si mostrano interi, come li ha scritti
// l'utente.
function surnameOf(importedName) {
  const words = displayName(importedName).split(' ').filter(Boolean);
  if (!words.length) return '';
  let start = words.length - 1;
  while (start > 0 && PARTICLES.has(words[start - 1].toLowerCase())) start -= 1;
  // se il nome è solo particelle+cognome (niente nome proprio) si tiene tutto
  const surname = words.slice(start);
  surname[0] = titleWord(surname[0].toUpperCase());
  return surname.join(' ');
}

// Sintesi discreta per la card in lista: piloti operativi (CP/FO, deadhead
// esclusi) come "CP Rossi · FO Bianchi" — cognome se importato, nome manuale
// intero, altrimenti sigla. Null se il record non ha piloti operativi.
export function pilotSummary(record, manualNames) {
  const pilots = sortCrew(record?.crew).filter((m) => ['CP', 'FO'].includes(rankOf(m)) && m.deadhead !== true);
  if (!pilots.length) return null;
  return pilots.map((m) => {
    const { name, source } = crewDisplayName(m, manualNames, null);
    return `${rankOf(m)} ${source === 'import' ? surnameOf(m.name) : name}`;
  }).join(' · ');
}

// ------------------------------------------------------------------ merge

// Upsert dei record importati su quelli già salvati, per key: il nuovo
// import aggiorna le tratte già note e aggiunge le nuove. Ordine: esistenti
// nella loro posizione (aggiornati sul posto), nuovi in coda nell'ordine di
// arrivo; duplicati nella stessa lista: vince l'ultimo. added/updated
// contano le key, anche se il contenuto è identico (import rinfrescato).
// Record senza key ricavabile: gli esistenti si tengono, gli in arrivo si
// scartano (senza key si duplicherebbero a ogni import). Non muta gli input;
// se la key mancava o era diversa viene scritta in una copia del record.
export function mergeCrewRecords(existing, incoming) {
  const keyOf = (rec) => legKeyOf(rec) ?? (str(rec?.key) || null);
  const withKey = (rec, key) => (rec.key === key ? rec : { ...rec, key });
  const list = [];
  const indexByKey = new Map();
  const put = (rec, key) => {
    if (indexByKey.has(key)) list[indexByKey.get(key)] = withKey(rec, key);
    else { indexByKey.set(key, list.length); list.push(withKey(rec, key)); }
  };
  for (const rec of existing ?? []) {
    const key = rec && typeof rec === 'object' ? keyOf(rec) : null;
    if (key) put(rec, key);
    else if (rec) list.push(rec); // senza key: si tiene, nella sua posizione
  }
  const existingKeys = new Set(indexByKey.keys());
  const addedKeys = new Set();
  const updatedKeys = new Set();
  for (const rec of incoming ?? []) {
    const key = rec && typeof rec === 'object' ? keyOf(rec) : null;
    if (!key) continue;
    (existingKeys.has(key) ? updatedKeys : addedKeys).add(key);
    put(rec, key);
  }
  return { list, added: addedKeys.size, updated: updatedKeys.size };
}
