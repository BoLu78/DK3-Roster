// Delayed reporting (OMA 7.2.2): cosa cambia per l'FDP se il ritardo viene comunicato prima del check-in.
// Il PDF non riporta quando è arrivato l'avviso: gli orari li inserisce l'utente.
// I limiti di FDP restano quelli di src/ftl.js, qui si decide solo da quando parte l'FDP e quale massimo vale.

export const NOTICE_MIN = 90; // preavviso minimo prima del check-in: se l'OMA cambia, si cambia solo qui
const ROSTER_CHANGE_MIN = 600; // preavviso oltre 10 h: è un roster change, qui non si calcola
const LONG_DELAY_MIN = 240; // ritardo di 4 h o più: vale il massimo più restrittivo
const REST_DELAY_MIN = 600; // ritardo di 10 h o più senza altri disturbi: conta come riposo
const MIN = 60000;
const HOUR = 3600000;

const minutes = (a, b) => Math.round((b - a) / MIN);

// input: { origMs, noticeMs, newMs, notice2Ms?, new2Ms? } (istanti UTC)
// Ritorna { error } se gli orari non sono coerenti, null se mancano, altrimenti la regola:
//   kind: 'after'     avviso dopo il check-in: non è delayed reporting
//         'unchanged' preavviso sotto il minimo: il check-in non cambia
//         'roster'    preavviso oltre 10 h: roster change, nessun calcolo (vale il turno nuovo)
//         'delayed'   delayed reporting
//   maxRule: 'original' | 'limiting' -> su quale check-in si calcola il massimo
export function delayRule({ origMs, noticeMs, newMs, notice2Ms = null, new2Ms = null }) {
  if (origMs == null || noticeMs == null || newMs == null) return null;
  if (newMs <= origMs) return { error: 'new' };
  const leadMin = minutes(noticeMs, origMs);
  const first = { leadMin, delayMin: minutes(origMs, newMs), finalMs: newMs, second: false, restIfUndisturbed: false };
  if (leadMin <= 0) return { ...first, kind: 'after', fdpStartMs: origMs, maxRule: 'original' };
  if (leadMin < NOTICE_MIN) return { ...first, kind: 'unchanged', fdpStartMs: origMs, maxRule: 'original' };
  if (leadMin > ROSTER_CHANGE_MIN) return { ...first, kind: 'roster' };
  const second = notice2Ms != null && new2Ms != null;
  if (second && notice2Ms < noticeMs) return { error: 'notice2' };
  if (second && new2Ms <= origMs) return { error: 'new2' };
  const finalMs = second ? new2Ms : newMs;
  const delayMin = minutes(origMs, finalMs);
  return {
    kind: 'delayed', leadMin, delayMin, finalMs, second,
    // seconda modifica: 1 h dopo la seconda notifica, o al primo check-in ritardato se viene prima
    fdpStartMs: second ? Math.min(notice2Ms + HOUR, newMs) : newMs,
    maxRule: delayMin >= LONG_DELAY_MIN ? 'limiting' : 'original',
    restIfUndisturbed: !second && delayMin >= REST_DELAY_MIN,
  };
}

// duty: servizio analizzato da analyze(). Aggiunge massimo, ora limite e fine prevista.
// input.depMs = off-block del primo volo quando l'utente ha inserito il ritardo: se nel frattempo un nuovo PDF
// riporta già gli orari ritardati, i voli non si spostano una seconda volta.
export function evaluateDelay(duty, input) {
  const rule = delayRule(input);
  if (!rule || rule.error || rule.kind === 'roster') return rule;
  const { fdp } = duty;
  const moved = input.depMs != null && input.depMs !== fdp.firstDepMs;
  const shiftMs = moved ? 0 : Math.max(0, rule.finalMs - fdp.startMs);
  const blockInMs = fdp.endMs + shiftMs;
  const limitsAt = (reportMs) => duty.limitsAt(reportMs, reportMs + (blockInMs - rule.fdpStartMs)) ?? null;
  const limOriginal = limitsAt(input.origMs);
  const limNew = limitsAt(rule.finalMs);
  const maxOriginal = limOriginal?.used ?? null;
  const maxNew = limNew?.used ?? null;
  const maxMin = rule.maxRule === 'original' ? maxOriginal : maxOriginal == null || maxNew == null ? null : Math.min(maxOriginal, maxNew);
  // limiti completi (anche Cpt Discretion) del check-in che decide il massimo
  const limits = rule.maxRule === 'original' || maxNew == null || maxOriginal == null || maxOriginal <= maxNew ? limOriginal : limNew;
  const fdpMin = minutes(rule.fdpStartMs, blockInMs);
  return { ...rule, maxOriginal, maxNew, maxMin, limits, shiftMs, blockInMs, fdpMin, latestMs: maxMin == null ? null : rule.fdpStartMs + maxMin * MIN, marginMin: maxMin == null ? null : maxMin - fdpMin };
}

// Ritardo salvato per un servizio. Se un nuovo PDF ha spostato il check-in all'orario ritardato, si ritrova lo stesso.
export function findDelay(saved, startMs) {
  if (!saved) return null;
  if (saved[startMs]) return { key: String(startMs), entry: saved[startMs] };
  const hit = Object.entries(saved).find(([, e]) => (e.new2Ms ?? e.newMs) === startMs || e.newMs === startMs);
  return hit ? { key: hit[0], entry: hit[1] } : null;
}

// Da "hh:mm" locale all'istante: il giorno è quello che cade tra 18 h prima e 6 h dopo il riferimento
// (avviso) oppure il primo dopo il riferimento (nuovo check-in). localToMs(iso, hhmm) -> ms.
export function guessDay(days, hhmm, refMs, mode, localToMs) {
  const from = mode === 'notice' ? refMs - 18 * HOUR : refMs + MIN;
  return days.find((iso) => localToMs(iso, hhmm) >= from) ?? days.at(-1);
}
