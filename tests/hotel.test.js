import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hotelInfo, currencyFor } from '../src/hotel.js';
import { dailySummary } from '../src/weather.js';

const AP = { BRI: { country: 'ITALY', name: 'BARI' }, PRG: { country: 'CZECH', name: 'PRAGUE' }, BLQ: { country: 'ITALY', name: 'BOLOGNA' }, MAN: { country: 'UNITED', name: 'MANCHESTER' }, RAK: { country: 'MOROCCO', name: 'MARRAKECH' } };

test('hotel: nome pulito, città, telefono anche dentro il nome, da definire', () => {
  const a = hotelInfo({ code: 'H2', name: 'BRI HOTEL PARCO DEI PRINCIPI 4, Bari', phone: '+39 0805394812', airport: 'BRI' }, AP);
  assert.equal(a.name, 'Hotel Parco Dei Principi 4');
  assert.equal(a.city, 'Bari');
  assert.equal(a.tel, '+390805394812');
  assert.equal(a.mapsQuery, 'Hotel Parco Dei Principi 4, Bari');
  const b = hotelInfo({ code: 'H1', name: 'Hotel Duo, Prague +420 266131111', phone: '', airport: 'PRG' }, AP);
  assert.equal(b.name, 'Hotel Duo');
  assert.equal(b.city, 'Prague');
  assert.equal(b.phone, '+420 266131111');
  const c = hotelInfo({ code: 'H1', name: 'BLQ HOTEL DA DEFINIRE,', phone: '', airport: 'BLQ' }, AP);
  assert.equal(c.tbd, true);
  assert.equal(c.name, null);
  assert.equal(c.city, 'Bologna'); // dalla tabella aeroporti del PDF
  assert.equal(c.mapsQuery, null);
});

test('hotel: valuta del paese', () => {
  assert.equal(currencyFor('BRI', AP), 'EUR');
  assert.equal(currencyFor('PRG', AP), 'CZK');
  assert.equal(currencyFor('RAK', AP), 'MAD');
  assert.equal(currencyFor('MAN', AP), 'GBP'); // "UNITED" tagliato nel PDF: deciso dal fuso
});

test('meteo: riepilogo del giorno locale', () => {
  const hours = {};
  for (let k = 0; k < 24; k++) {
    const key = `2026-11-25T${String(k).padStart(2, '0')}`;
    hours[key] = [5 + (k === 13 ? 10 : 0), k === 15 ? 61 : 2, 10, k === 15 ? 70 : 10];
  }
  // giorno locale UTC+1: 00 locale = 23Z del giorno prima, che manca → 23 ore su 24, va bene
  const s = dailySummary({ BRI: { hours } }, 'BRI', '2026-11-25', () => 1);
  assert.equal(s.max, 15);
  assert.equal(s.min, 5);
  assert.equal(s.pop, 70);
  assert.equal(s.group, 'rain'); // il codice più "pesante" di giorno
  assert.equal(dailySummary({ BRI: { hours } }, 'BRI', '2026-11-27', () => 1), null); // giorno senza dati
});
