// Dati dell'hotel per la scheda: nome pulito, città, telefono, valuta del paese, ricerca su Mappe.
// Il PDF scrive gli hotel in modi diversi: "BRI HOTEL PARCO DEI PRINCIPI 4, Bari",
// "Hotel Duo, Prague +420 266131111", "BLQ HOTEL DA DEFINIRE,".
import { timezoneFor } from './tz.js';

const RE_PHONE = /\+\d[\d\s-]{5,}\d/;

// "HOTEL PARCO DEI PRINCIPI" -> "Hotel Parco Dei Principi" (solo se è tutto maiuscolo)
const niceCase = (s) => (s && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s(/'-])\p{L}/gu, (m) => m.toUpperCase()) : s);

export function hotelInfo(hotel, airports = {}) {
  if (!hotel) return null;
  const apt = hotel.airport ?? null;
  const raw = (hotel.name ?? '').trim();
  const comma = raw.indexOf(',');
  let name = (comma >= 0 ? raw.slice(0, comma) : raw).trim();
  let rest = (comma >= 0 ? raw.slice(comma + 1) : '').trim();
  let phone = (hotel.phone ?? '').trim();
  const inName = RE_PHONE.exec(rest);
  if (inName) {
    if (!phone) phone = inName[0].trim();
    rest = rest.replace(inName[0], ' ').replace(/\s+/g, ' ').trim();
  }
  if (apt && name.startsWith(apt + ' ')) name = name.slice(apt.length + 1); // "BRI HOTEL ..." -> "HOTEL ..."
  const tbd = /DA DEFINIRE|\bTBD\b/i.test(raw) || !name;
  const city = niceCase(rest) || niceCase(airports[apt]?.name ?? '') || null;
  return {
    code: hotel.code,
    airport: apt,
    name: tbd ? null : niceCase(name),
    city,
    phone: phone || null,
    tel: phone ? phone.replace(/[^\d+]/g, '') : null,
    tbd,
    country: airports[apt]?.country ?? null,
    currency: currencyFor(apt, airports),
    mapsQuery: tbd ? null : [niceCase(name), city].filter(Boolean).join(', '),
  };
}

// valuta del paese (i nomi dei paesi sono quelli del PDF, in inglese maiuscolo)
const BY_COUNTRY = {
  ITALY: 'EUR', SPAIN: 'EUR', PORTUGAL: 'EUR', FRANCE: 'EUR', GERMANY: 'EUR', GREECE: 'EUR', MALTA: 'EUR', CYPRUS: 'EUR',
  NETHERLANDS: 'EUR', BELGIUM: 'EUR', AUSTRIA: 'EUR', IRELAND: 'EUR', CROATIA: 'EUR', SLOVENIA: 'EUR', SLOVAKIA: 'EUR',
  FINLAND: 'EUR', ESTONIA: 'EUR', LATVIA: 'EUR', LITHUANIA: 'EUR', LUXEMBOURG: 'EUR', BULGARIA: 'EUR', MONTENEGRO: 'EUR',
  CZECH: 'CZK', POLAND: 'PLN', HUNGARY: 'HUF', ROMANIA: 'RON', ALBANIA: 'ALL', SERBIA: 'RSD', SWITZERLAND: 'CHF',
  NORWAY: 'NOK', SWEDEN: 'SEK', DENMARK: 'DKK', ICELAND: 'ISK', TURKEY: 'TRY', TURKIYE: 'TRY', GEORGIA: 'GEL', ARMENIA: 'AMD',
  EGYPT: 'EGP', MOROCCO: 'MAD', TUNISIA: 'TND', ISRAEL: 'ILS', JORDAN: 'JOD', OMAN: 'OMR', QATAR: 'QAR', BAHRAIN: 'BHD',
  'SAUDI ARABIA': 'SAR', MALDIVES: 'MVR', KENYA: 'KES', TANZANIA: 'TZS', 'CAPE VERDE': 'CVE', SENEGAL: 'XOF', MADAGASCAR: 'MGA',
  MAURITIUS: 'MUR', SEYCHELLES: 'SCR', 'SRI LANKA': 'LKR', THAILAND: 'THB', CUBA: 'CUP', DOMINICAN: 'DOP', MEXICO: 'MXN',
  JAMAICA: 'JMD', ARUBA: 'AWG', BRAZIL: 'BRL', ARGENTINA: 'ARS', CANADA: 'CAD', JAPAN: 'JPY', CHINA: 'CNY', INDIA: 'INR',
};
export function currencyFor(apt, airports = {}) {
  const c = airports[apt]?.country?.toUpperCase().trim();
  if (c && BY_COUNTRY[c]) return BY_COUNTRY[c];
  if (c?.startsWith('UNITED') || !c) {
    // "UNITED" (nome tagliato nel PDF): si decide dal fuso dell'aeroporto
    const tz = timezoneFor(apt, airports) ?? '';
    if (tz === 'Europe/London') return 'GBP';
    if (tz === 'Asia/Dubai') return 'AED';
    if (tz.startsWith('America/')) return 'USD';
  }
  return null;
}
