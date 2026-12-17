// Unisce le versioni importate in un unico quadro dei turni.
// Ogni import è: { id, importedAt, fileName, roster, changes, seen }.
// Per ogni data vale la versione stampata più di recente che la contiene
// (a parità o senza data di stampa, quella importata più di recente).
import { diffDays } from './diff.js';

export function mergeImports(imports) {
  const stamp = (i) => i.roster?.meta?.printedAt ?? i.importedAt ?? '';
  const sorted = [...imports].sort((a, b) => stamp(a).localeCompare(stamp(b)) || String(a.importedAt ?? '').localeCompare(String(b.importedAt ?? '')) || (a.id ?? 0) - (b.id ?? 0));
  const days = new Map();
  const airports = {};
  const periods = [];
  let recurrent = [];
  let recurrentFrom = null;
  let pilot = null;
  for (const imp of sorted) {
    const r = imp.roster;
    for (const d of r.days) days.set(d.date, { ...d, importId: imp.id });
    Object.assign(airports, r.airports);
    periods.push({ importId: imp.id, start: r.meta.periodStart, end: r.meta.periodEnd, totals: r.totals, printedAt: r.meta.printedAt });
    const stamp = r.meta.printedAt ?? imp.importedAt;
    if (r.recurrent?.length && (!recurrentFrom || stamp >= recurrentFrom)) {
      recurrent = r.recurrent;
      recurrentFrom = stamp;
    }
    pilot = r.meta.pilotName ? { code: r.meta.pilotCode, name: r.meta.pilotName, base: r.meta.base } : pilot;
  }
  return { days, airports, periods, recurrent, pilot };
}

// Cosa cambia importando `newRoster` rispetto a ciò che c'è già.
export function changesFor(existingImports, newRoster) {
  const before = mergeImports(existingImports).days;
  const after = new Map(newRoster.days.map((d) => [d.date, d]));
  return diffDays(before, after);
}

// Le date modificate dall'ultimo import non ancora "viste", per segnarle in lista.
export function pendingChangeDates(imports) {
  const map = new Map();
  for (const imp of imports) {
    if (!imp.changes || imp.seen) continue;
    for (const kind of ['added', 'removed', 'changed']) {
      for (const c of imp.changes[kind]) {
        if (imp.seenDates?.includes(c.date)) continue; // già visto singolarmente
        map.set(c.date, { kind, lines: c.lines, before: c.before, after: c.after, importId: imp.id });
      }
    }
  }
  return map;
}

// Date con modifiche di un import (aggiunte, tolte, cambiate)
export const changeDatesOf = (imp) => (imp.changes ? ['added', 'removed', 'changed'].flatMap((k) => imp.changes[k].map((c) => c.date)) : []);

// Un import con tutte le date viste singolarmente conta come visto.
export function withDaySeen(imp, date) {
  const seenDates = [...new Set([...(imp.seenDates ?? []), date])];
  const seen = changeDatesOf(imp).every((d) => seenDates.includes(d));
  return { ...imp, seenDates, seen };
}


// Guardie prima di salvare un import: persona diversa e PDF più vecchio di
// quello già presente per lo stesso periodo. Restituisce avvisi strutturati;
// l'interfaccia decide se chiedere conferma (mai bloccare in silenzio).
export function importGuard(existingImports, newRoster) {
  const warnings = [];
  const meta = newRoster?.meta ?? {};
  const known = [...existingImports].reverse().find((i) => i.roster?.meta?.pilotCode || i.roster?.meta?.pilotName);
  const norm = (x) => String(x ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  if (known && (meta.pilotCode || meta.pilotName)) {
    const oldCode = norm(known.roster.meta.pilotCode);
    const newCode = norm(meta.pilotCode);
    const oldName = norm(known.roster.meta.pilotName);
    const newName = norm(meta.pilotName);
    if ((oldCode && newCode && oldCode !== newCode) || (!oldCode && oldName && newName && oldName !== newName)) {
      warnings.push({ kind: 'different-person', oldCode: known.roster.meta.pilotCode ?? null, newCode: meta.pilotCode ?? null });
    }
  }
  if (meta.printedAt && meta.periodStart && meta.periodEnd) {
    const newer = existingImports
      .filter((i) => i.roster?.meta?.printedAt > meta.printedAt && i.roster.meta.periodStart <= meta.periodEnd && i.roster.meta.periodEnd >= meta.periodStart)
      .sort((a, b) => b.roster.meta.printedAt.localeCompare(a.roster.meta.printedAt))[0];
    if (newer) warnings.push({ kind: 'older-print', printedAt: meta.printedAt, existingPrintedAt: newer.roster.meta.printedAt });
  }
  if (!meta.printedAt) warnings.push({ kind: 'no-print-date' });
  return warnings;
}

// Diagnostica copiabile per segnalare un problema: solo versione, periodo,
// conteggi ed esiti. Niente nomi, codici personali, turni, hotel o equipaggi.
export function importDiagnostic({ version = '', roster, check = null, guard = [] } = {}) {
  const days = roster?.days ?? [];
  const kinds = {};
  for (const d of days) kinds[d.kind ?? 'unknown'] = (kinds[d.kind ?? 'unknown'] ?? 0) + 1;
  const lines = [
    `DK3 Roster ${version}`.trim(),
    `Period: ${roster?.meta?.periodStart ?? '?'}..${roster?.meta?.periodEnd ?? '?'}`,
    `Printed: ${roster?.meta?.printedAt ?? 'unknown'}`,
    `Local times: ${roster?.meta?.localTimes ? 'yes' : 'no'}`,
    `Days: ${days.length} (${Object.entries(kinds).sort().map(([k, v]) => `${k}=${v}`).join(', ')})`,
    `Warnings: ${(roster?.warnings ?? []).length}`,
    `Guard: ${guard.map((g) => g.kind).join(', ') || 'none'}`,
  ];
  if (check) lines.push(`Totals FT/DT/OFF ok: ${check.ftOk}/${check.dtOk}/${check.offOk}`);
  return lines.join('\n');
}
