// Soglia delle 50 ore del contratto piloti Neos (Allegato A, "Attività di volo superiore alle 50 ore", art. 1):
// - contano le ore di volo schedulate, comprese quelle al simulatore (non i posizionamenti, art. 6);
// - la soglia scende di 1,667 h (50/30 = 1h40) per ogni giorno di ferie o di malattia goduto nel mese;
// - sopra la soglia ogni ora è pagata con l'indennità per le ore oltre la 50ma.
import { hhmmToMinutes } from './stats.js';

export const BASE_MIN = 50 * 60;
export const PER_DAY_MIN = 100; // 50 h / 30 giorni = 1h40 per ogni giorno di ferie o malattia

// codici della malattia: nei PDF di prova non c'è ancora, quindi si accettano i più probabili
const SICK_RE = /^(SICK|SIC|MAL|MALATTIA|ILL|ILLNESS)\b/i;

export function isSickDay(day) {
  return [day.code, day.duty, ...(day.notes ?? [])].some((c) => typeof c === 'string' && SICK_RE.test(c.trim()));
}

const legMin = (l) => {
  if (!/^\d{4}$/.test(l.depTime ?? '') || !/^\d{4}$/.test(l.arrTime ?? '')) return 0;
  const m = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(2));
  return (m(l.arrTime) - m(l.depTime) + 1440) % 1440;
};
const isAirDh = (l) => l.kind === 'transport' && /^DH\b/.test(l.code ?? '');

// Trasferimenti in aereo (DH) del mese, divisi come da contratto:
// - giro macchina (art. 6 bis): DH su volo Neos che parte dall'aeroporto dove si è appena atterrati con un
//   volo attivo e rientra in base → vale come ore volate, quindi conta anche per la soglia;
// - tutti gli altri DH (art. 6): valgono al 50%, pagati a parte, e non contano per la soglia.
// I trasferimenti a terra (bus, mezzo proprio) non contano.
export function dhSplit(days, base = 'MXP') {
  const out = { giro: [], positioning: [] };
  const legs = [...days].sort((a, b) => a.date.localeCompare(b.date)).flatMap((d) => (d.legs ?? []).map((l) => ({ ...l, date: d.date })));
  legs.forEach((l, i) => {
    if (!isAirDh(l)) return;
    const prev = legs[i - 1];
    const giro = /^DH NO\b/.test(l.code) && prev?.kind === 'flight' && prev.arr === l.dep && l.arr === base;
    (giro ? out.giro : out.positioning).push({ date: l.date, code: l.code, dep: l.dep, arr: l.arr, min: legMin(l) });
  });
  return out;
}

// days: giorni del mese (dal parser). extraSick: giorni di malattia scritti a mano perché non sono nel PDF.
export function contractMonth(days, { extraSick = 0, todayIso = null, base = 'MXP' } = {}) {
  const vacation = days.filter((d) => d.kind === 'vacation').length;
  const sickPdf = days.filter((d) => d.kind !== 'vacation' && isSickDay(d)).length;
  const extra = Math.max(0, extraSick | 0);
  const absent = vacation + sickPdf + extra;
  const targetMin = Math.max(0, BASE_MIN - absent * PER_DAY_MIN);
  const dh = dhSplit(days, base);
  const giroByDate = {};
  for (const g of dh.giro) giroByDate[g.date] = (giroByDate[g.date] ?? 0) + g.min;
  // ore per giorno che contano per la soglia: volo + simulatore + giri macchina
  const perDay = Object.fromEntries(days.map((d) => [d.date, hhmmToMinutes(d.ft) + hhmmToMinutes(d.simFt) + (giroByDate[d.date] ?? 0)]));
  const sum = (list) => list.reduce((a, d) => a + perDay[d.date], 0);
  const ftMin = sum(days);
  const doneMin = todayIso ? sum(days.filter((d) => d.date <= todayIso)) : null;
  const giroMin = dh.giro.reduce((a, g) => a + g.min, 0);
  const posMin = dh.positioning.reduce((a, g) => a + g.min, 0);
  const flightMin = days.reduce((a, d) => a + hhmmToMinutes(d.ft), 0);
  const simMin = days.reduce((a, d) => a + hhmmToMinutes(d.simFt), 0);
  return { baseMin: BASE_MIN, targetMin, ftMin, flightMin, simMin, doneMin, perDay, giro: dh.giro, giroMin, positioning: dh.positioning, posMin, posPaidMin: Math.round(posMin / 2), vacation, sickPdf, extraSick: extra, absent, diffMin: ftMin - targetMin };
}
