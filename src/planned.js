// "Programmato" ed "effettivo". Dopo il volo NetLine aggiorna il duty plan con gli orari reali:
// il PDF stampato dopo il servizio ha l'effettivo, quello stampato prima aveva il programmato.
// Qui si ricostruisce com'era il turno prima che il servizio iniziasse, usando gli import salvati.
import { mergeImports } from './merge.js';

// "2026-12-23T13:16" (ora di stampa NetLine) -> ms. Margine di qualche ora sul fuso: basta per distinguere
// "stampato prima del servizio" da "stampato dopo".
const printedMs = (imp) => {
  const p = imp.roster?.meta?.printedAt;
  return p ? Date.parse(`${p}:00Z`) : null;
};

// Imports stampati prima di startMs (inizio del servizio): il turno come era programmato.
// Ritorna null se nessuna versione precedente o se l'ultima versione è comunque precedente al servizio.
export function plannedRoster(imports, startMs) {
  if (startMs == null) return null;
  const withMs = imports.map((i) => ({ i, ms: printedMs(i) })).filter((x) => x.ms != null);
  const before = withMs.filter((x) => x.ms < startMs).map((x) => x.i);
  const after = withMs.filter((x) => x.ms >= startMs);
  if (!before.length || !after.length) return null;
  return mergeImports(before);
}

const legKey = (l) => `${l.kind}|${l.airline ?? ''}${l.number ?? l.code ?? ''}|${l.dep}|${l.arr}`;

// Confronto tratta per tratta tra programmato ed effettivo per le date del servizio.
// legs: [{ name, dep, arr, plan: {depTime, arrTime}, act: {depTime, arrTime} }]
export function compareDuty(plannedDays, actualDays) {
  const plannedLegs = plannedDays.flatMap((d) => (d?.legs ?? []).map((l) => ({ ...l, date: d.date })));
  const actualLegs = actualDays.flatMap((d) => (d?.legs ?? []).map((l) => ({ ...l, date: d.date })));
  const used = new Set();
  const legs = actualLegs.map((a) => {
    const i = plannedLegs.findIndex((p, k) => !used.has(k) && legKey(p) === legKey(a));
    if (i >= 0) used.add(i);
    const p = i >= 0 ? plannedLegs[i] : null;
    return { leg: a, planned: p };
  });
  const changed = legs.some((x) => !x.planned || x.planned.depTime !== x.leg.depTime || x.planned.arrTime !== x.leg.arrTime || x.planned.date !== x.leg.date)
    || plannedLegs.length !== actualLegs.length;
  return { legs, changed, removed: plannedLegs.filter((_, k) => !used.has(k)) };
}
