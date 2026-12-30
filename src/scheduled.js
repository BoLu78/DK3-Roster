// Ore schedulate per la paga. Il contratto (Allegato A, ore oltre la 50ma e indennità oraria) conta
// il tempo di volo SCHEDULATO, ma dopo il volo NetLine sostituisce gli orari con quelli effettivi.
// Fa fede l'ultimo orario schedulato prima della partenza (confermato dall'utente, 30 dic 2026):
// per ogni volo si cerca l'ultimo PDF importato stampato prima della partenza che contiene lo stesso volo.
import { buildDayTimeline } from './timeline.js';

// ora di stampa NetLine ("2026-12-27T17:08", ora italiana) -> ms UTC, stimata con l'ora solare (UTC+1):
// d'estate risulta un'ora più tardi del vero, quindi si resta prudenti (mai un PDF stampato dopo la partenza).
const printedMs = (imp) => {
  const p = imp.roster?.meta?.printedAt;
  return p ? Date.parse(`${p}:00Z`) - 60 * 60000 : null;
};
const blockMin = (depMs, arrMs) => (depMs != null && arrMs != null && arrMs > depMs ? Math.round((arrMs - depMs) / 60000) : null);
const sameFlight = (a, b) => a.kind === 'flight' && b.kind === 'flight' && `${a.airline ?? ''}${a.number ?? ''}` === `${b.airline ?? ''}${b.number ?? ''}` && a.dep === b.dep && a.arr === b.arr;

// days: giorni attuali del mese. imports: tutti gli import salvati.
// Ritorna per ogni volo attivo l'orario effettivo e quello schedulato, e la differenza per giorno.
export function scheduledFlights(days, imports) {
  const withMs = imports.map((i) => ({ i, ms: printedMs(i) })).filter((x) => x.ms != null).sort((a, b) => b.ms - a.ms);
  const flights = [];
  const deltaByDate = {};
  for (const day of days) {
    const tl = buildDayTimeline(day);
    for (const e of tl.legs) {
      if (e.leg.kind !== 'flight') continue;
      const act = blockMin(e.depMs, e.arrMs);
      if (act == null) continue;
      let sched = null;
      let printedAt = null;
      // l'ultimo PDF stampato prima della partenza che ha questo volo (stessa data ±1 giorno)
      for (const { i, ms } of withMs) {
        if (ms >= e.depMs) continue;
        const cand = i.roster.days.filter((d) => Math.abs(Date.parse(d.date) - Date.parse(day.date)) <= 86400000);
        for (const d of cand) {
          const t = buildDayTimeline(d);
          const m = t.legs.find((x) => sameFlight(x.leg, e.leg) && Math.abs(x.depMs - e.depMs) < 18 * 3600000);
          if (m) { sched = blockMin(m.depMs, m.arrMs); printedAt = i.roster.meta.printedAt; break; }
        }
        if (sched != null) break;
      }
      const f = { date: day.date, name: `${e.leg.airline ?? ''}${e.leg.number ?? ''}`, dep: e.leg.dep, arr: e.leg.arr, actMin: act, schedMin: sched, printedAt };
      flights.push(f);
      if (sched != null) deltaByDate[day.date] = (deltaByDate[day.date] ?? 0) + (sched - act);
    }
  }
  const known = flights.filter((f) => f.schedMin != null);
  return {
    flights,
    deltaByDate,
    deltaMin: known.reduce((a, f) => a + f.schedMin - f.actMin, 0),
    missing: flights.filter((f) => f.schedMin == null),
    changed: known.filter((f) => f.schedMin !== f.actMin).length,
  };
}
