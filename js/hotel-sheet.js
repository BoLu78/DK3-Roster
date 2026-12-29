// Scheda hotel a comparsa: nome, città, meteo dei giorni di sosta, telefono, Google Maps.
// Tutto viene dal PDF e dalla cache meteo già scaricata (Open-Meteo): nessuna richiesta nuova.
import { state } from './state.js';
import { h, dowName } from './util.js';
import { tr } from '../src/i18n.js';
import { hotelInfo } from '../src/hotel.js';
import { dailySummary } from '../src/weather.js';
import { utcOffsetHours } from '../src/timeline.js';

const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

// giorni da mostrare: il giorno prima dell'arrivo, tutte le notti del layover, la ripartenza e il giorno dopo
const sleepsAt = (d, apt) => state.data.days.get(d)?.hotel?.airport === apt;
function stayDays(date, apt) {
  let first = date;
  let last = date;
  for (let i = 0; i < 20 && sleepsAt(addDays(first, -1), apt); i++) first = addDays(first, -1);
  for (let i = 0; i < 20 && sleepsAt(addDays(last, 1), apt); i++) last = addDays(last, 1);
  const out = [];
  for (let d = addDays(first, -1); d <= addDays(last, 2) && out.length < 14; d = addDays(d, 1)) out.push({ d, stay: d >= first && d <= addDays(last, 1) });
  return out;
}

function weatherRow(info, date) {
  if (!state.settings.weatherOn) {
    return h('p', { class: 'muted hs-note' }, tr('Meteo spento: si accende in Altro → Meteo.', 'Weather is off: turn it on in More → Weather.', 'A meteorologia está desligada: liga-a em Mais → Meteorologia.'));
  }
  const airports = state.data.airports;
  const offset = (ms) => utcOffsetHours(ms, info.airport, airports);
  const days = stayDays(date, info.airport);
  const sums = days.map(({ d }) => dailySummary(state.weather?.cache, info.airport, d, offset));
  if (!sums.some(Boolean)) {
    return h('p', { class: 'muted hs-note' }, tr('Meteo non disponibile: ci sono previsioni solo per i prossimi 15 giorni.', 'No weather: forecasts are only available for the next 15 days.', 'Sem meteorologia: as previsões só existem para os próximos 15 dias.'));
  }
  const cells = days.map(({ d, stay }, k) => {
    const w = sums[k];
    return h('div', { class: `hs-day${stay ? '' : ' hs-out'}` },
      h('div', { class: 'hs-dow' }, `${dowName(d)} ${Number(d.slice(8))}`),
      w
        ? [h('div', { class: 'hs-ico', title: w.label }, w.icon),
            h('div', { class: 'hs-temp' }, h('b', {}, `${w.max}°`), h('span', {}, ` ${w.min}°`)),
            w.pop != null && w.pop >= 10 ? h('div', { class: 'hs-pop' }, `💧 ${w.pop}%`) : null]
        : h('div', { class: 'hs-na muted' }, '—'));
  });
  return [h('div', { class: 'hs-wx' }, cells), h('p', { class: 'muted hs-note', style: 'margin-top:2px' }, tr('Il primo e l’ultimo giorno (più chiari) sono quello prima dell’arrivo e quello dopo la ripartenza.', 'The first and last days (lighter) are the day before arrival and the day after departure.', 'O primeiro e o último dia (mais claros) são o dia antes da chegada e o dia depois da partida.') + (days.length > 4 ? tr(' Scorri per vederli tutti.', ' Swipe to see them all.', ' Desliza para os ver todos.') : ''))];
}

export function showHotel(hotel, date) {
  const info = hotelInfo(hotel, state.data.airports);
  if (!info) return;
  document.querySelector('.hs-back')?.remove();
  const close = () => back.remove();
  const q = info.mapsQuery ? encodeURIComponent(info.mapsQuery) : null;
  const row = (label, value) => (value ? h('div', { class: 'hs-row' }, h('span', { class: 'muted' }, label), value) : null);
  const sheet = h('div', { class: 'hs', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('Hotel', 'Hotel', 'Hotel') },
    h('div', { class: 'hs-grip' }),
    h('div', { class: 'hs-code muted' }, `${info.code}${info.airport ? ` · ${info.airport}` : ''}`),
    h('h2', { class: 'hs-name' }, info.tbd ? tr('Hotel da definire', 'Hotel to be confirmed', 'Hotel a confirmar') : info.name),
    info.city ? h('div', { class: 'hs-city muted' }, info.city) : null,
    weatherRow(info, date),
    info.tel ? h('div', { class: 'hs-rows' }, row(tr('Telefono', 'Phone', 'Telefone'), h('a', { href: `tel:${info.tel}` }, info.phone))) : null,
    // Google Maps funziona sia su iPhone sia su Android
    q ? h('a', { class: 'btn', href: `https://www.google.com/maps/search/?api=1&query=${q}`, target: '_blank', rel: 'noopener', style: 'text-decoration:none' }, tr('Apri in Google Maps', 'Open in Google Maps', 'Abrir no Google Maps')) : null,
    state.settings.weatherOn ? h('p', { class: 'muted hs-note' }, tr('Meteo: Open-Meteo', 'Weather: Open-Meteo', 'Meteorologia: Open-Meteo')) : null,
    h('button', { class: 'btn secondary', onclick: close }, tr('Chiudi', 'Close', 'Fechar')));
  const back = h('div', { class: 'hs-back', onclick: (e) => e.target === back && close() }, sheet);
  document.body.append(back);
  const onKey = (e) => {
    if (e.key === 'Escape') {
      close();
      document.removeEventListener('keydown', onKey);
    }
  };
  document.addEventListener('keydown', onKey);
}

// elemento "🛏 H2 BRI" toccabile che apre la scheda (senza aprire anche il giorno)
export function hotelChip(day, cls = '') {
  if (!day.hotel) return null;
  return h('button', {
    class: `hotel-chip ${cls}`,
    onclick: (e) => {
      e.stopPropagation();
      showHotel(day.hotel, day.date);
    },
  }, `🛏 ${day.hotel.code} ${day.hotel.airport ?? ''}`);
}
