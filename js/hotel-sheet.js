// Scheda hotel a comparsa: nome, città, meteo dei giorni di sosta, telefono, valuta, Mappe.
// Tutto viene dal PDF e dalla cache meteo già scaricata (Open-Meteo): nessuna richiesta nuova.
import { state } from './state.js';
import { h, dowName } from './util.js';
import { tr, locale } from '../src/i18n.js';
import { hotelInfo } from '../src/hotel.js';
import { dailySummary } from '../src/weather.js';
import { utcOffsetHours } from '../src/timeline.js';

const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

// giorni da mostrare: dal giorno toccato finché si dorme nello stesso posto, più il giorno della ripartenza (max 4)
function stayDays(date, apt) {
  const out = [date];
  let d = date;
  while (out.length < 4) {
    const day = state.data.days.get(d);
    d = addDays(d, 1);
    out.push(d);
    if (day?.hotel?.airport !== apt) break;
    if (state.data.days.get(d)?.hotel?.airport !== apt) break;
  }
  return out.slice(0, 4);
}

function currencyName(code) {
  if (!code) return null;
  try {
    return `${new Intl.DisplayNames([locale()], { type: 'currency' }).of(code)} (${code})`;
  } catch {
    return code;
  }
}

function weatherRow(info, date) {
  if (!state.settings.weatherOn) {
    return h('p', { class: 'muted hs-note' }, tr('Meteo spento: si accende in Altro → Meteo.', 'Weather is off: turn it on in More → Weather.'));
  }
  const airports = state.data.airports;
  const offset = (ms) => utcOffsetHours(ms, info.airport, airports);
  const days = stayDays(date, info.airport);
  const sums = days.map((d) => dailySummary(state.weather?.cache, info.airport, d, offset));
  if (!sums.some(Boolean)) {
    return h('p', { class: 'muted hs-note' }, tr('Meteo non disponibile: ci sono previsioni solo per i prossimi 15 giorni.', 'No weather: forecasts are only available for the next 15 days.'));
  }
  const cells = days.map((d, k) => {
    const w = sums[k];
    return h('div', { class: 'hs-day' },
      h('div', { class: 'hs-dow' }, `${dowName(d)} ${Number(d.slice(8))}`),
      w
        ? [h('div', { class: 'hs-ico', title: w.label }, w.icon),
            h('div', { class: 'hs-temp' }, h('b', {}, `${w.max}°`), h('span', {}, ` ${w.min}°`)),
            w.pop != null && w.pop >= 10 ? h('div', { class: 'hs-pop' }, `💧 ${w.pop}%`) : null]
        : h('div', { class: 'hs-na muted' }, '—'));
  });
  return h('div', { class: 'hs-wx' }, cells);
}

export function showHotel(hotel, date) {
  const info = hotelInfo(hotel, state.data.airports);
  if (!info) return;
  document.querySelector('.hs-back')?.remove();
  const close = () => back.remove();
  const q = info.mapsQuery ? encodeURIComponent(info.mapsQuery) : null;
  const row = (label, value) => (value ? h('div', { class: 'hs-row' }, h('span', { class: 'muted' }, label), value) : null);
  const sheet = h('div', { class: 'hs', role: 'dialog', 'aria-modal': 'true', 'aria-label': tr('Hotel', 'Hotel') },
    h('div', { class: 'hs-grip' }),
    h('div', { class: 'hs-code muted' }, `${info.code}${info.airport ? ` · ${info.airport}` : ''}`),
    h('h2', { class: 'hs-name' }, info.tbd ? tr('Hotel da definire', 'Hotel to be confirmed') : info.name),
    info.city ? h('div', { class: 'hs-city muted' }, info.city) : null,
    weatherRow(info, date),
    h('div', { class: 'hs-rows' },
      row(tr('Telefono', 'Phone'), info.tel ? h('a', { href: `tel:${info.tel}` }, info.phone) : null),
      row(tr('Valuta', 'Currency'), currencyName(info.currency) ? h('span', {}, currencyName(info.currency)) : null)),
    q ? h('div', { class: 'hs-maps' },
      h('a', { class: 'btn', href: `https://maps.apple.com/?q=${q}`, target: '_blank', rel: 'noopener' }, tr('Apri in Mappe', 'Open in Maps')),
      h('a', { class: 'btn secondary', href: `https://www.google.com/maps/search/?api=1&query=${q}`, target: '_blank', rel: 'noopener' }, 'Google Maps')) : null,
    state.settings.weatherOn ? h('p', { class: 'muted hs-note' }, tr('Meteo: Open-Meteo', 'Weather: Open-Meteo')) : null,
    h('button', { class: 'btn secondary', onclick: close }, tr('Chiudi', 'Close')));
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
