// Statistiche FT / DT e riepiloghi.
import { hhmmToMinutes, minutesToHhmm } from './parser.js';

export { hhmmToMinutes, minutesToHhmm };

// Limiti di riferimento (EASA ORO.FTL.210), mostrati come promemoria.
export const LIMITS = {
  ft28: 100 * 60,
  dt7: 60 * 60,
  dt14: 110 * 60,
  dt28: 190 * 60,
  dutyYear: 2000 * 60,
  ftYear: 900 * 60,
  ft12m: 1000 * 60,
  freeDaysYear: 96,
  freeDaysMonthDue: 10,
  freeDaysMonthMin: 7,
};

export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function monthSummary(days) {
  const s = { ft: 0, dt: 0, simFt: 0, flightDays: 0, sectors: 0, standbyDays: 0, reserveDays: 0, simDays: 0, groundDays: 0, medicalDays: 0, transportDays: 0, offDays: 0, vacDays: 0, restDays: 0, nights: 0, blankDays: 0 };
  for (const d of days) {
    s.ft += hhmmToMinutes(d.ft);
    s.dt += hhmmToMinutes(d.dt);
    s.simFt += hhmmToMinutes(d.simFt);
    s.sectors += d.legs.filter((l) => l.kind === 'flight').length;
    if (d.hotel) s.nights++;
    if (d.kind === 'flight') s.flightDays++;
    else if (d.kind === 'standby') d.code === 'RESERVE' ? s.reserveDays++ : s.standbyDays++;
    else if (d.kind === 'sim') s.simDays++;
    else if (d.kind === 'ground') s.groundDays++;
    else if (d.kind === 'medical') s.medicalDays++;
    else if (d.kind === 'transport') s.transportDays++;
    else if (d.kind === 'off') s.offDays++;
    else if (d.kind === 'vacation') s.vacDays++;
    else if (d.kind === 'rest') s.restDays++;
    else s.blankDays++;
  }
  return s;
}

// Somma FT e DT negli ultimi n giorni che finiscono a endIso (compreso).
export function rolling(daysByDate, endIso, n) {
  let ft = 0;
  let dt = 0;
  for (let i = 0; i < n; i++) {
    const d = daysByDate.get(addDays(endIso, -i));
    if (!d) continue;
    ft += hhmmToMinutes(d.ft);
    dt += hhmmToMinutes(d.dt);
  }
  return { ft, dt };
}

export function monthKey(iso) {
  return iso.slice(0, 7);
}


// Limiti annuali OMA 7.1.5 dai giorni importati. `complete` è vero solo se
// l'anno è coperto per intero dai PDF: altrimenti i totali sono parziali e
// vanno presentati come tali, mai come un "sei a posto".
export function annualSummary(days, year) {
  const y = String(year);
  const inYear = days.filter((d) => d.date.startsWith(y));
  const dates = new Set(days.map((d) => d.date));
  let covered = 0;
  for (let d = `${y}-01-01`; d <= `${y}-12-31`; d = addDays(d, 1)) if (dates.has(d)) covered++;
  const yearDays = Math.round((Date.parse(`${y}-12-31T00:00:00Z`) - Date.parse(`${y}-01-01T00:00:00Z`)) / 86400000) + 1;
  const ft = inYear.reduce((a, d) => a + hhmmToMinutes(d.ft), 0);
  const dt = inYear.reduce((a, d) => a + hhmmToMinutes(d.dt), 0);
  const freeDays = inYear.filter((d) => d.kind === 'off').length;
  // FT in 12 mesi consecutivi: massimo su finestre mobili di 365 giorni.
  const byDate = new Map(days.map((d) => [d.date, d]));
  let ft12m = 0;
  for (const d of inYear) {
    let sum = 0;
    for (let i = 0; i < 365; i++) sum += hhmmToMinutes(byDate.get(addDays(d.date, -i))?.ft);
    ft12m = Math.max(ft12m, sum);
  }
  return { year: Number(year), ft, dt, ft12m, freeDays, coveredDays: covered, yearDays, complete: covered >= yearDays };
}

// Riposi contrattuali CQPN art. 7: 10 giorni locali liberi spettanti al mese;
// l'azienda può programmarne meno, ma non meno di 7. Le assenze (ferie/malattia/
// infortunio/congedi) assorbono un riposo ogni 3 giorni, e con le assenze si può
// scendere anche sotto 7 (confermato dall'utente, 29 dic 2026; NetLine "Off claim" fa lo stesso).
// `absenceDays` arriva dal chiamante (codici assenza).
export function contractualRest(daysInMonth, absenceDays = 0) {
  const free = daysInMonth.filter((d) => d.kind === 'off').length;
  const absorbed = Math.floor(Math.max(0, absenceDays) / 3);
  const due = Math.max(0, LIMITS.freeDaysMonthDue - absorbed);
  const min = Math.max(0, LIMITS.freeDaysMonthMin - absorbed);
  return { free, absorbed, due, min, short: Math.max(0, due - free), belowMin: free < min };
}

// Saldo riposi mese per mese. Credito = spettanti − goduti: positivo = riposi che
// ti devono, negativo = riposi in più. Per ogni mese si usano i numeri stampati da
// NetLine (Off days / Off claim) quando un PDF copre il mese intero, altrimenti il calcolo.
// I riposi non goduti vanno restituiti entro il quadrimestre successivo (CQPN art. 7 p. 3 e 6).
// months: [{ key: 'YYYY-MM', free, due, printed: { offDays, offClaim } | null, complete }]
// start: { month: 'YYYY-MM', credit: n } | null (saldo prima di quel mese, dall'ufficio turni)
export function offBalance(months, start = null) {
  let running = start?.credit ?? 0;
  const rows = [];
  const all = []; // tutti i mesi, anche quelli non contati, con il motivo
  for (const m of [...months].sort((a, b) => a.key.localeCompare(b.key))) {
    if (start?.month && m.key < start.month) { all.push({ key: m.key, status: 'beforeStart', free: m.free, due: m.due }); continue; }
    if (!m.complete) { all.push({ key: m.key, status: 'incomplete', free: m.free, due: m.due, days: m.days }); continue; }
    const usePrinted = m.printed && m.printed.offDays != null && m.printed.offClaim != null;
    const free = usePrinted ? m.printed.offDays : m.free;
    const due = usePrinted ? m.printed.offClaim : m.due;
    const credit = due - free;
    running += credit;
    rows.push({ key: m.key, free, due, credit, running, source: usePrinted ? 'pdf' : 'calc',
      calcDiffers: usePrinted && (m.free !== m.printed.offDays || m.due !== m.printed.offClaim),
      returnBy: credit > 0 ? returnDeadline(m.key) : null });
    all.push({ ...rows[rows.length - 1], status: 'ok' });
  }
  return { rows, all, total: running, startCredit: start?.credit ?? 0 };
}

// fine del quadrimestre successivo a quello del mese (gen-apr, mag-ago, set-dic)
export function returnDeadline(key) {
  const y = Number(key.slice(0, 4)), mo = Number(key.slice(5, 7));
  const q = Math.floor((mo - 1) / 4); // 0, 1, 2
  const nq = q + 1;
  const year = nq > 2 ? y + 1 : y;
  const endMonth = ((nq % 3) + 1) * 4;
  return `${year}-${String(endMonth).padStart(2, '0')}`;
}

