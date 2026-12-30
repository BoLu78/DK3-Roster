// Soglia delle 50 ore del contratto piloti Neos (Allegato A, "Attività di volo superiore alle 50 ore", art. 1):
// - contano le ore di volo schedulate, comprese quelle al simulatore (non i posizionamenti, art. 6);
// - la soglia scende di 1,667 h (50/30 = 1h40) per ogni giorno di ferie o di malattia goduto nel mese;
// - sopra la soglia ogni ora è pagata con l'indennità per le ore oltre la 50ma.
import { hhmmToMinutes } from './stats.js';

export const BASE_MIN = 50 * 60;
export const PER_DAY_MIN = 100; // 50 h / 30 giorni = 1h40 per ogni giorno di ferie o malattia

// codici della malattia: nei PDF di prova non c'è ancora, quindi si accettano i più probabili
const SICK_RE = /^(SICK|SIC|MAL|MALATTIA|ILL|ILLNESS)\b/i;
const INJURY_RE = /^(INJ|INJURY|INFORTUNIO)\b/i;
const VACATION_RE = /^(HOL|VAC|LEAVE|FERIE)\b/i;
const MEDICAL_RE = /^(RAD|MED|MED_PIL|MED_CAB|MED_CC)$/i;

export function isSickDay(day) {
  return [day.code, day.duty, ...(day.notes ?? [])].some((c) => typeof c === 'string' && SICK_RE.test(c.trim()));
}
export function isInjuryDay(day) {
  return [day.code, day.duty, ...(day.notes ?? [])].some((c) => typeof c === 'string' && INJURY_RE.test(c.trim()));
}
// Visita medica: non è ferie/malattia, quindi non riduce la soglia e non dà ore di volo.
export function isMedicalDay(day) {
  return day.kind === 'medical' || MEDICAL_RE.test(day.code ?? '');
}
export function isVacationDay(day) {
  return day.kind === 'vacation' || [day.code, day.duty].some((c) => typeof c === 'string' && VACATION_RE.test(c.trim()));
}

const legMin = (l) => {
  if (!/^\d{4}$/.test(l.depTime ?? '') || !/^\d{4}$/.test(l.arrTime ?? '')) return 0;
  const m = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(2));
  return (m(l.arrTime) - m(l.depTime) + 1440) % 1440;
};
const isAirDh = (l) => l.kind === 'transport' && /^DH\b/.test(l.code ?? '');
export const isReinforcedDh = (l) => isAirDh(l) && (l.reinforced === true || /reinforced|\bRFDH\b/i.test(l.code ?? ''));

// Trasferimenti in aereo (DH) del mese, divisi come da contratto:
// - giro macchina (art. 6 bis): DH su volo Neos che parte dall'aeroporto dove si è appena atterrati con un
//   volo attivo e rientra in base → vale come ore volate, quindi conta anche per la soglia;
// - tutti gli altri DH (art. 6): valgono al 50%, pagati a parte, e non contano per la soglia.
// I trasferimenti a terra (bus, mezzo proprio) non contano.
export function dhSplit(days, base = 'MXP') {
  const out = { giro: [], positioning: [], reinforced: [] };
  const legs = [...days].sort((a, b) => a.date.localeCompare(b.date)).flatMap((d) => (d.legs ?? []).map((l) => ({ ...l, date: d.date })));
  legs.forEach((l, i) => {
    if (!isAirDh(l)) return;
    const prev = legs[i - 1];
    // DH reinforced (Allegato A art. 7): tariffa piena, distinti dagli altri.
    // Il testo non chiarisce se contano per la soglia 50 h: qui NON contano,
    // e l'interfaccia lo dichiara. Il giro macchina resta un'euristica: il
    // contratto chiede stesso aeromobile dopo servizio attivo e rientro in
    // base, ma il PDF non riporta la matricola dell'aeromobile.
    const giro = !isReinforcedDh(l) && /^DH NO\b/.test(l.code) && prev?.kind === 'flight' && prev.arr === l.dep && l.arr === base;
    const bucket = isReinforcedDh(l) ? out.reinforced : giro ? out.giro : out.positioning;
    bucket.push({ date: l.date, code: l.code, dep: l.dep, arr: l.arr, min: legMin(l) });
  });
  return out;
}

// days: giorni del mese (dal parser). extraSick: giorni di malattia scritti a mano perché non sono nel PDF.
// baseMin: minimo garantito del mese (50 h di default, ma non tutti i contratti sono uguali).
// Per ogni giorno di ferie o malattia scende di 1/30 del minimo (50 h -> 1h40).
// schedDeltaByDate: per giorno, ore schedulate − ore effettive dei voli (da src/scheduled.js): la paga conta lo schedulato.
export function contractMonth(days, { extraSick = 0, todayIso = null, base = 'MXP', baseMin = BASE_MIN, schedDeltaByDate = {} } = {}) {
  const perDayMin = Math.round(baseMin / 30);
  const vacation = days.filter((d) => isVacationDay(d)).length;
  const sickPdf = days.filter((d) => !isVacationDay(d) && isSickDay(d)).length;
  const injuryPdf = days.filter((d) => !isVacationDay(d) && !isSickDay(d) && isInjuryDay(d)).length;
  const extra = Math.max(0, extraSick | 0);
  const medical = days.filter((d) => isMedicalDay(d)).length;
  const absent = vacation + sickPdf + extra; // la visita medica non è un'assenza ai fini della soglia
  const targetMin = Math.max(0, baseMin - absent * perDayMin);
  const dh = dhSplit(days, base);
  const giroByDate = {};
  for (const g of dh.giro) giroByDate[g.date] = (giroByDate[g.date] ?? 0) + g.min;
  // ore per giorno che contano per la soglia: volo + simulatore + giri macchina
  const perDay = Object.fromEntries(days.map((d) => [d.date, hhmmToMinutes(d.ft) + (schedDeltaByDate[d.date] ?? 0) + hhmmToMinutes(d.simFt) + (giroByDate[d.date] ?? 0)]));
  // stesso conteggio con le ore effettive (solo come riferimento)
  const perDayActual = Object.fromEntries(days.map((d) => [d.date, perDay[d.date] - (schedDeltaByDate[d.date] ?? 0)]));
  const sum = (list) => list.reduce((a, d) => a + perDay[d.date], 0);
  const ftMin = sum(days);
  const doneMin = todayIso ? sum(days.filter((d) => d.date <= todayIso)) : null;
  const giroMin = dh.giro.reduce((a, g) => a + g.min, 0);
  const posMin = dh.positioning.reduce((a, g) => a + g.min, 0);
  const reinforcedMin = dh.reinforced.reduce((a, g) => a + g.min, 0);
  const flightActMin = days.reduce((a, d) => a + hhmmToMinutes(d.ft), 0);
  const schedDeltaMin = days.reduce((a, d) => a + (schedDeltaByDate[d.date] ?? 0), 0);
  const flightMin = flightActMin + schedDeltaMin;
  const simMin = days.reduce((a, d) => a + hhmmToMinutes(d.simFt), 0);
  // posPaidMin è esatto e può finire in mezzo minuto (1:45 al 50% = 0:52:30)
  return { baseMin, perDayMin, targetMin, ftMin, ftActMin: ftMin - schedDeltaMin, flightMin, flightActMin, schedDeltaMin, perDayActual, simMin, doneMin, perDay, giro: dh.giro, giroMin, positioning: dh.positioning, posMin, posPaidMin: posMin / 2, reinforced: dh.reinforced, reinforcedMin, reinforcedPaidMin: reinforcedMin, vacation, sickPdf, injuryPdf, medical, extraSick: extra, absent, diffMin: ftMin - targetMin };
}
