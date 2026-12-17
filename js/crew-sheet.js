// Equipaggio del giorno. Tre fonti, in ordine di precedenza per i nomi:
// 1) equipaggi importati da NetLine (nomi veri, per tratta, solo su questo telefono);
// 2) nomi scritti a mano dall'utente (impostazioni locali, mai persi);
// 3) sigle del PDF NetLine (il PDF non riporta nomi).
import { h } from './util.js';
import { state, saveSettings } from './state.js';
import { tr } from '../src/i18n.js';
import { sortCrew, crewDisplayName, rankOf } from '../src/crew.js';

const people = (c) => [...(c?.cockpit ?? []), ...(c?.cabin ?? []), ...(c?.other ?? [])];
const codesOf = (c) => people(c).map((x) => x.code).join(',');

// record equipaggio importato agganciato a una tratta del giorno (o null)
export const importedCrewFor = (day, legIndex) => state.crewByLeg?.get(`${day.date}|${legIndex}`) ?? null;

// tratte del giorno con il loro equipaggio PDF; tratte consecutive con le stesse persone vanno insieme.
export function crewGroups(day) {
  const out = [];
  (day.legs ?? []).forEach((l, legIndex) => {
    if (!l.crew) return;
    const name = l.kind === 'flight' ? `${l.airline ?? ''}${l.number ?? ''} ${l.dep ?? ''}-${l.arr ?? ''}` : `${l.code ?? ''} ${l.dep ?? ''}-${l.arr ?? ''}`.trim();
    const g = out[out.length - 1];
    if (g && codesOf(g.crews[0]) === codesOf(l.crew)) { g.legs.push(name); g.crews.push(l.crew); g.legIndexes.push(legIndex); }
    else out.push({ legs: [name], crews: [l.crew], legIndexes: [legIndex] });
  });
  for (const g of out) {
    const merge = (key) => (g.crews[0][key] ?? []).map((p) => {
      const tags = g.crews.map((c) => (c[key] ?? []).find((x) => x.code === p.code)?.tag ?? null);
      const uniq = [...new Set(tags.filter(Boolean))];
      let tag = null;
      if (uniq.length && tags.every((t) => t === tags[0])) tag = uniq[0];
      else if (uniq.length) tag = uniq.map((u) => `${u} · ${tags.map((t, i) => (t === u ? `${i + 1}ª` : null)).filter(Boolean).join(' ')}`).join(' / ');
      return { code: p.code, tag };
    });
    g.crew = { cockpit: merge('cockpit'), cabin: merge('cabin'), other: merge('other') };
    if (g.crews.length > 1) g.legs = g.legs.map((x, i) => `${i + 1}ª ${x}`);
  }
  return out;
}

// persone in servizio nel giorno: equipaggio importato se presente, altrimenti sigle PDF
export function crewCount(day) {
  const imported = new Set();
  (day.legs ?? []).forEach((l, i) => importedCrewFor(day, i)?.crew.forEach((m) => imported.add(m.crewId ?? m.name)));
  if (imported.size) return imported.size;
  return new Set(crewGroups(day).flatMap((g) => people(g.crew).map((x) => x.code))).size;
}

export const hasCrew = (day) => crewCount(day) > 0;

// riga persona importata: ruolo, nome (precedenza import > manuale), codice/base/qualifiche in piccolo
function importedRow(m, me, names) {
  const { name, isMe } = crewDisplayName(m, names, me);
  const rank = rankOf(m);
  const meta = [m.crewId, m.homeBase, ...(m.qualifications ?? [])].filter(Boolean).join(' · ');
  return h('div', { class: `cr-row${isMe ? ' me' : ''}` },
    h('span', { class: 'cr-rank' }, `${m.deadhead ? 'DH ' : ''}${rank ?? ''}`.trim() || '—'),
    h('span', { class: 'cr-name' }, name, isMe ? h('span', { class: 'cr-tag', style: 'margin-left:6px' }, tr('Tu', 'You')) : null),
    meta ? h('span', { class: 'cr-meta' }, meta) : null);
}

// elenco equipaggio importato di una tratta (dettaglio giorno)
export function importedCrewList(record) {
  if (!record?.crew?.length) return null;
  const me = state.data.pilot?.code ?? null;
  const names = state.settings.crewNames ?? {};
  return h('div', { class: 'leg-crew' },
    h('div', { class: 'leg-crew-title' }, `👥 ${tr('Equipaggio (NetLine)', 'Crew (NetLine)')}`),
    sortCrew(record.crew).map((m) => importedRow(m, me, names)));
}

export function showCrew(day) {
  document.querySelector('.hs-back')?.remove();
  const close = () => back.remove();
  const me = state.data.pilot?.code ?? null;
  const names = () => state.settings.crewNames ?? {};

  // gruppi da equipaggio importato: una sezione per tratta agganciata
  const importedGroups = (day.legs ?? []).map((l, i) => ({ leg: l, record: importedCrewFor(day, i) })).filter((x) => x.record?.crew?.length);
  const importedByCode = new Map();
  for (const { record } of importedGroups) for (const m of record.crew) if (m.crewId) importedByCode.set(m.crewId, m);

  const person = (p) => {
    const imp = importedByCode.get(p.code);
    if (imp) return importedRow({ ...imp, tag: p.tag }, me, names());
    const nameEl = h('span', { class: 'cr-name' }, p.code === me ? tr('Tu', 'You') : names()[p.code] ?? '');
    const edit = () => {
      const inp = h('input', { class: 'cr-input', value: names()[p.code] ?? '', placeholder: tr('Nome (facoltativo)', 'Name (optional)'), maxlength: 40 });
      const save = () => {
        const v = inp.value.trim();
        state.settings.crewNames = { ...names() };
        if (v) state.settings.crewNames[p.code] = v;
        else delete state.settings.crewNames[p.code];
        saveSettings();
        inp.replaceWith(h('span', { class: 'cr-name' }, v));
      };
      inp.addEventListener('blur', save);
      inp.addEventListener('keydown', (e) => e.key === 'Enter' && inp.blur());
      nameEl.replaceWith(inp);
      inp.focus();
    };
    return h('div', { class: `cr-row${p.code === me ? ' me' : ''}` },
      h('b', { class: 'cr-code' }, p.code),
      p.tag ? h('span', { class: 'cr-tag' }, p.tag) : null,
      nameEl,
      p.code === me ? null : h('button', { class: 'cr-edit', 'aria-label': tr('Scrivi il nome', 'Write the name'), onclick: edit }, '✎'));
  };
  const section = (title, list) => (list?.length ? [h('div', { class: 'cr-sec muted' }, `${title} (${list.length})`), list.map(person)] : null);
  const groups = crewGroups(day);

  // se ci sono tratte importate senza equipaggio PDF (es. DH), si mostrano a parte
  const pdfLegIndexes = new Set(groups.flatMap((g) => g.legIndexes));
  const extraImported = importedGroups.filter(({ leg }) => !pdfLegIndexes.has(day.legs.indexOf(leg)));

  const sheet = h('div', { class: 'hs', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('Equipaggio', 'Crew') },
    h('div', { class: 'hs-grip' }),
    h('h2', { class: 'hs-name' }, `👥 ${tr('Equipaggio', 'Crew')}`),
    groups.length ? groups.map((g) => h('div', { class: 'cr-group' },
      h('div', { class: 'cr-legs' }, g.legs.join(' · ')),
      section('Cockpit', g.crew.cockpit), section(tr('Cabina', 'Cabin'), g.crew.cabin), section(tr('Altri', 'Others'), g.crew.other)))
      : null,
    extraImported.map(({ leg, record }) => h('div', { class: 'cr-group' },
      h('div', { class: 'cr-legs' }, `${record.flight ?? leg.code ?? ''} ${record.dep ?? leg.dep ?? ''}-${record.arr ?? leg.arr ?? ''}`),
      sortCrew(record.crew).map((m) => importedRow(m, me, names())))),
    !groups.length && !extraImported.length ? h('p', { class: 'muted' }, tr('Nessun equipaggio per questo giorno. Il PDF riporta solo le sigle; con Altro → Equipaggi da NetLine puoi importare i nomi veri.', 'No crew for this day. The PDF only lists codes; with More → Crew from NetLine you can import the real names.')) : null,
    h('p', { class: 'muted hs-note' }, importedGroups.length
      ? tr('Nomi importati da NetLine, salvati solo su questo telefono. Se manca un nome vale quello scritto a mano con ✎, che non viene mai cancellato dagli import.', 'Names imported from NetLine, saved on this phone only. If a name is missing, the one written by hand with ✎ applies and is never deleted by imports.')
      : tr('Il PDF riporta solo le sigle. Con ✎ puoi scrivere il nome, oppure importare i nomi veri da Altro → Equipaggi da NetLine. Tutto resta solo su questo telefono.', 'The PDF only lists crew codes. Tap ✎ to write a name, or import the real names from More → Crew from NetLine. Everything stays on this phone only.')),
    h('button', { class: 'btn secondary', onclick: close }, tr('Chiudi', 'Close')));
  const back = h('div', { class: 'hs-back', onclick: (e) => e.target === back && close() }, sheet);
  document.body.append(back);
}
