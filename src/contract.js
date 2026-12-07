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

// days: giorni del mese (dal parser). extraSick: giorni di malattia scritti a mano perché non sono nel PDF.
export function contractMonth(days, { extraSick = 0, todayIso = null } = {}) {
  const vacation = days.filter((d) => d.kind === 'vacation').length;
  const sickPdf = days.filter((d) => d.kind !== 'vacation' && isSickDay(d)).length;
  const extra = Math.max(0, extraSick | 0);
  const absent = vacation + sickPdf + extra;
  const targetMin = Math.max(0, BASE_MIN - absent * PER_DAY_MIN);
  const hoursOf = (list) => list.reduce((a, d) => a + hhmmToMinutes(d.ft) + hhmmToMinutes(d.simFt), 0);
  const ftMin = hoursOf(days);
  const doneMin = todayIso ? hoursOf(days.filter((d) => d.date <= todayIso)) : null;
  return { baseMin: BASE_MIN, targetMin, ftMin, doneMin, vacation, sickPdf, extraSick: extra, absent, diffMin: ftMin - targetMin };
}
