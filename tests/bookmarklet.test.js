// Bookmarklet equipaggi NetLine: pagine sintetiche, nomi e id inventati.
// Simula con vm + fake DOM minimo l'esecuzione del codice javascript:
// generato da bookmarkletCode(), come avverrebbe nella pagina NetLine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { bookmarkletCode, runNetlineCrewExport } from '../tools/netline-crew-bookmarklet.js';

const FAST_OPTS = {
  pollMs: 5,
  delayMs: 0,
  minWaitMs: 0,
  pairingMinWaitMs: 0,
  mediumWaitMs: 20,
  unchangedAcceptMs: 60,
  timeoutMs: 350,
  pairingTimeoutMs: 350,
};

class FakeElement {
  constructor(tag, harness) {
    this.tagName = String(tag).toUpperCase();
    this.harness = harness;
    this.children = [];
    this.parentNode = null;
    this.style = {};
    this.onclick = null;
    this._text = '';
    this._attrs = new Map();
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(value) {
    this._text = String(value);
    this.children = [];
  }
  get attributes() {
    return [...this._attrs.entries()].map(([name, value]) => ({ name, value }));
  }
  setAttribute(name, value) { this._attrs.set(name, String(value)); }
  getAttribute(name) { return this._attrs.has(name) ? this._attrs.get(name) : null; }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  remove() {
    if (this.parentNode) {
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
  }
  click() {
    if (this.onclick) this.onclick();
    if (this.download) {
      this.harness.downloads.push({ filename: this.download, href: this.href });
    }
  }
}

function makeHarness({ pages, initialHash, hostname = 'netline.example.invalid', promptAnswer = '2026-12', opts = FAST_OPTS }) {
  const harness = {
    pages,
    currentHash: initialHash,
    hashHistory: [],
    alerts: [],
    promptCalls: [],
    downloads: [],
    blobsByUrl: new Map(),
    promptAnswer,
  };
  const currentPage = () => pages.get(harness.currentHash) || { text: 'Caricamento...', links: [] };
  harness.currentPage = currentPage;

  const body = new FakeElement('body', harness);
  Object.defineProperty(body, 'innerText', { get: () => currentPage().text });
  Object.defineProperty(body, 'innerHTML', {
    get: () => (currentPage().links || []).map((h) => `<a href="${h}">link</a>`).join(''),
  });
  const documentElement = new FakeElement('html', harness);
  Object.defineProperty(documentElement, 'innerText', { get: () => currentPage().text });
  Object.defineProperty(documentElement, 'innerHTML', { get: () => body.innerHTML });

  const document = {
    body,
    documentElement,
    createElement: (tag) => new FakeElement(tag, harness),
    querySelectorAll: () => (currentPage().links || []).map((href) => {
      const a = new FakeElement('a', harness);
      a.setAttribute('href', href);
      a.href = `https://${hostname}/${href}`;
      return a;
    }),
  };

  let hash = initialHash;
  const location = { hostname, pathname: '/', search: '' };
  Object.defineProperty(location, 'hash', {
    get: () => hash,
    set: (value) => {
      harness.hashHistory.push(value);
      if (value === hash) return;
      hash = value;
      const page = pages.get(value);
      const delay = page && page.switchDelayMs ? page.switchDelayMs : 0;
      if (delay) {
        // La SPA mostra ancora la pagina precedente per un po'.
        setTimeout(() => { if (hash === value) harness.currentHash = value; }, delay);
      } else {
        harness.currentHash = value;
      }
    },
  });

  class FakeBlob {
    constructor(parts, options) {
      this.parts = parts;
      this.type = options && options.type;
    }
  }
  let blobSeq = 0;
  const sandbox = {
    document,
    location,
    prompt: (msg, def) => {
      harness.promptCalls.push({ msg, def });
      return typeof harness.promptAnswer === 'function'
        ? harness.promptAnswer(msg, def)
        : harness.promptAnswer;
    },
    alert: (msg) => harness.alerts.push(String(msg)),
    Blob: FakeBlob,
    URL: {
      createObjectURL: (blob) => {
        const url = `blob:fake-${++blobSeq}`;
        harness.blobsByUrl.set(url, blob);
        return url;
      },
      revokeObjectURL: () => {},
    },
    setTimeout,
    clearTimeout,
    console,
    __DK3_NETLINE_OPTS__: opts,
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  harness.sandbox = sandbox;
  harness.location = location;
  harness.body = body;
  harness.downloadedJson = () => {
    assert.equal(harness.downloads.length, 1, 'atteso un solo download');
    const blob = harness.blobsByUrl.get(harness.downloads[0].href);
    assert.ok(blob, 'blob del download non catturato');
    assert.equal(blob.type, 'application/json');
    return JSON.parse(blob.parts.join(''));
  };
  return harness;
}

function startBookmarklet(harness) {
  const code = bookmarkletCode();
  assert.ok(code.startsWith('javascript:'));
  const body = decodeURIComponent(code.slice('javascript:'.length));
  return vm.runInContext(body, harness.sandbox);
}

const legRoute = (crew, type, flight, rest) =>
  `#/iadp/leg/roster/${crew}/${type}%2F${flight}%2F${rest}`;
const pairingRoute = (crew, code, date) =>
  `#/iadp/pairing/roster/${crew}/${code}%2F${date}`;

test('codice bookmarklet: valido, senza # grezzo che troncherebbe il javascript: URL', () => {
  const code = bookmarkletCode();
  assert.ok(code.startsWith('javascript:(async%20function%20runNetlineCrewExport'));
  assert.ok(!code.slice('javascript:'.length).includes('#'), 'il # deve essere %23');
  assert.ok(!code.includes(' '), 'gli spazi devono essere codificati per Safari');
  const body = decodeURIComponent(code.slice('javascript:'.length));
  assert.doesNotThrow(() => new Function(body)); // solo compilazione, non eseguito
  assert.ok(!/\bimport\b|\brequire\s*\(/.test(body), 'nessuna dipendenza esterna');
  assert.equal(typeof runNetlineCrewExport, 'function');
});

test('flusso completo: duty plan -> pairing -> tratte operative e DH, filtro mese, tratta in errore saltata', async () => {
  const duty = '#/iadp/duty-plan';
  const pDec = pairingRoute('1001', 'P100', '25Dec26');
  const pJan = pairingRoute('1001', 'P200', '05Jan27');
  const pFeb = pairingRoute('1001', 'P300', '10Feb27');
  const pOther = pairingRoute('9999', 'P900', '25Dec26');
  const legOp = legRoute('1001', 'FLD', 'NO101', '1%2F20261225%2FMXP');
  const legDh = legRoute('1001', 'FPR', 'NO102', '20261226%2FJFK');
  const legErr = legRoute('1001', 'FLD', 'NO103', '1%2F20261227%2FMXP');
  const legJan = legRoute('1001', 'FLD', 'NO201', '1%2F20270105%2FMXP');
  const legFeb = legRoute('1001', 'FLD', 'NO301', '1%2F20270210%2FMXP');

  const pages = new Map([
    [duty, {
      text: 'Individual duty plan\nDecember 2026',
      links: [pDec, pJan, pFeb, pOther],
    }],
    [pDec, {
      text: 'Pairing P100 25Dec26',
      links: [legOp, legDh, legErr, legOp], // duplicato da deduplicare
      switchDelayMs: 20,
    }],
    [pJan, { text: 'Pairing P200 05Jan27', links: [legJan], switchDelayMs: 20 }],
    [pFeb, { text: 'Pairing P300 10Feb27', links: [legFeb] }],
    [legOp, {
      switchDelayMs: 30, // dati precedenti visibili per un po'
      text: [
        'Flight NO101',
        '25 Dec 2026',
        'MXP - JFK',
        'STD 08:30 UTC STA 12:45 UTC',
        'CREW MEMBERS ON THIS LEG',
        'ALFA BRAVO',
        'CREW ID',
        '1001',
        'RANK',
        'CPT',
        'ASSIGNED RANK',
        'CPT',
        'HB',
        'MXP',
        'ADDITIONAL QUALIF',
        'TRI, LTC',
        'CHARLIE DELTA',
        'CREW ID',
        '1002',
        'RANK',
        'FO',
        'ASSIGNED RANK',
        'FO',
        'HB',
        'MXP',
        'ADDITIONAL QUALIF',
        '-',
      ].join('\n'),
      links: [],
    }],
    [legDh, {
      switchDelayMs: 30,
      text: [
        'Flight NO 102',
        '26 Dec 2026',
        'JFK - MXP',
        'Departure 14:00',
        'Arrival 06:10',
        'CREW MEMBERS ON THIS LEG',
        'DH ECHO FOXTROT',
        'CREW ID: 1001',
        'RANK: CPT',
        'HB: MXP',
        'ADDITIONAL QUALIF: TRI',
        'DH GOLF HOTEL',
        'CREW ID: 1003 RANK: CCM',
        'HB: FCO',
      ].join('\n'),
      links: [],
    }],
    [legErr, {
      // Nessuna sezione equipaggio: deve andare in timeout ed essere saltata.
      text: 'Flight NO103\n27 Dec 2026\nMXP - FCO\nFlight details',
      links: [],
    }],
    [legJan, {
      text: 'Flight NO201\n05 Jan 2027\nMXP - JFK\nCREW MEMBERS ON THIS LEG\n' +
        'INDIA JULIET\nCREW ID\n1001\nRANK\nCPT\nASSIGNED RANK\nCPT\nHB\nMXP',
      links: [],
    }],
  ]);

  const h = makeHarness({ pages, initialHash: duty, promptAnswer: '2026-12' });
  const data = await startBookmarklet(h);

  assert.equal(h.promptCalls.length, 1);
  assert.match(h.promptCalls[0].def, /^\d{4}-\d{2}$/, 'default mese corrente');
  assert.equal(data.period, '2026-12');
  assert.equal(h.downloads[0].filename, 'dk3-equipaggi-2026-12.json');
  assert.equal(h.location.hash, duty, 'hash iniziale ripristinato');

  // Visitati i pairing di dicembre e gennaio (mese adiacente, per le
  // tratte a cavallo mese), non febbraio ne' il pairing di un altro crewId.
  assert.ok(h.hashHistory.includes(pDec));
  assert.ok(h.hashHistory.includes(pJan));
  assert.ok(!h.hashHistory.includes(pFeb));
  assert.ok(!h.hashHistory.includes(pOther));
  assert.ok(!h.hashHistory.includes(legJan), 'tratta di gennaio filtrata prima della visita');

  const json = h.downloadedJson();
  assert.equal(json.app, 'dk3-roster');
  assert.equal(json.kind, 'netline-crew');
  assert.equal(json.version, 1);
  assert.equal(json.period, '2026-12');
  assert.ok(!Number.isNaN(Date.parse(json.exportedAt)));
  assert.equal(json.legs.length, 2);

  assert.deepEqual(json.legs[0], {
    key: '20261225-NO101-1-MXP',
    segmentType: 'FLD',
    flight: 'NO101',
    airline: 'NO',
    number: '101',
    seq: '1',
    operatingDateUtc: '2026-12-25',
    dep: 'MXP',
    arr: 'JFK',
    depTimeUtc: '2026-12-25T08:30:00Z',
    arrTimeUtc: '2026-12-25T12:45:00Z',
    crew: [
      {
        name: 'ALFA BRAVO', crewId: '1001', rank: 'CPT', assignedRank: 'CPT',
        homeBase: 'MXP', qualifications: ['TRI', 'LTC'], deadhead: false,
      },
      {
        name: 'CHARLIE DELTA', crewId: '1002', rank: 'FO', assignedRank: 'FO',
        homeBase: 'MXP', qualifications: [], deadhead: false,
      },
    ],
  });

  assert.deepEqual(json.legs[1], {
    key: '20261226-NO102--JFK',
    segmentType: 'FPR',
    flight: 'NO102',
    airline: 'NO',
    number: '102',
    seq: null,
    operatingDateUtc: '2026-12-26',
    dep: 'JFK',
    arr: 'MXP',
    depTimeUtc: null, // orari senza marca UTC: non inventati
    arrTimeUtc: null,
    crew: [
      {
        name: 'ECHO FOXTROT', crewId: '1001', rank: 'CPT', assignedRank: null,
        homeBase: 'MXP', qualifications: ['TRI'], deadhead: true,
      },
      {
        name: 'GOLF HOTEL', crewId: '1003', rank: 'CCM', assignedRank: null,
        homeBase: 'FCO', qualifications: [], deadhead: true,
      },
    ],
  });

  assert.equal(json.errors.length, 1);
  assert.equal(json.errors[0].route, legErr);
  assert.match(json.errors[0].message, /Timeout/);
  assert.match(h.alerts.at(-1), /esportate 2 tratte/);
});

test('mese vuoto = tutto il visibile; tratte dirette senza visitare i pairing', async () => {
  const duty = '#/iadp/duty-plan';
  const pairing = pairingRoute('1001', 'P100', '10Dec26');
  const legDec = legRoute('1001', 'FLD', 'NO301', '2%2F20261210%2FMXP');
  const legJan = legRoute('1001', 'FPR', 'NO302', '20270106%2FJFK');
  const pages = new Map([
    [duty, { text: 'Individual duty plan', links: [pairing, legDec, legJan] }],
    [pairing, { text: 'Pairing P100 10Dec26', links: [legDec] }],
    [legDec, {
      text: [
        'Flight NO301',
        '10 Dec 2026',
        'MXP',
        'ARRIVAL: JFK',
        'ETD UTC 09:15',
        'ETA 11:20Z',
        'CREW MEMBERS ON THIS LEG',
        'NAME: MIKE NOVEMBER',
        'CREW ID: 1005',
        'RANK: FO',
        'ASSIGNED RANK: FO',
        'HOME BASE: MXP',
        'ADDITIONAL QUALIFICATIONS: ETOPS; MNPS',
      ].join('\n'),
      links: [],
    }],
    [legJan, {
      text: [
        'Flight NO302',
        '06 Jan 2027',
        'JFK - MXP',
        'CREW MEMBERS ON THIS LEG',
        'DH',
        'KILO LIMA',
        'CREW ID',
        '1004',
        'RANK',
        'CCM',
        'HB',
        'FCO',
      ].join('\n'),
      links: [],
    }],
  ]);
  const h = makeHarness({ pages, initialHash: duty, promptAnswer: '' });
  await startBookmarklet(h);

  assert.ok(!h.hashHistory.includes(pairing), 'pairing non visitato con tratte dirette');
  assert.equal(h.downloads[0].filename, 'dk3-equipaggi-tutto.json');
  const json = h.downloadedJson();
  assert.equal(json.period, null);
  assert.equal(json.legs.length, 2);
  assert.equal(json.legs[0].arr, 'JFK');
  assert.equal(json.legs[0].depTimeUtc, '2026-12-10T09:15:00Z');
  assert.equal(json.legs[0].arrTimeUtc, '2026-12-10T11:20:00Z');
  assert.deepEqual(json.legs[0].crew[0], {
    name: 'MIKE NOVEMBER', crewId: '1005', rank: 'FO', assignedRank: 'FO',
    homeBase: 'MXP', qualifications: ['ETOPS', 'MNPS'], deadhead: false,
  });
  assert.equal(json.legs[1].crew[0].name, 'KILO LIMA');
  assert.equal(json.legs[1].crew[0].deadhead, true);
  assert.deepEqual(json.errors, []);
});

test('singola pagina tratta gia aperta: rotta corrente senza link', async () => {
  const leg = legRoute('1001', 'FLD', 'NO401', '1%2F20261215%2FMXP');
  const pages = new Map([
    [leg, {
      text: 'Flight NO401\n15 Dec 2026\nMXP - FCO\nCREW MEMBERS ON THIS LEG\n' +
        'OSCAR PAPA\nCREW ID: 1006\nRANK: CPT\nASSIGNED RANK: CPT\nHB: MXP',
      links: [],
    }],
  ]);
  const h = makeHarness({ pages, initialHash: leg, promptAnswer: '2026-12' });
  await startBookmarklet(h);
  const json = h.downloadedJson();
  assert.equal(json.legs.length, 1);
  assert.equal(json.legs[0].key, '20261215-NO401-1-MXP');
  assert.equal(json.legs[0].crew[0].name, 'OSCAR PAPA');
  assert.equal(h.location.hash, leg);
});

test('fuori da NetLine: alert e stop, nessun download', async () => {
  const pages = new Map([['#/altro', { text: 'Pagina qualsiasi', links: [] }]]);
  const h = makeHarness({
    pages, initialHash: '#/altro', hostname: 'example.invalid', promptAnswer: '2026-12',
  });
  const data = await startBookmarklet(h);
  assert.equal(data, null);
  assert.equal(h.downloads.length, 0);
  assert.equal(h.promptCalls.length, 0);
  assert.match(h.alerts[0], /non sembra NetLine/);
});

test('NetLine senza rotte visibili (non autenticato): alert e stop', async () => {
  const duty = '#/iadp/duty-plan';
  const pages = new Map([[duty, { text: 'Sign in', links: [] }]]);
  const h = makeHarness({ pages, initialHash: duty });
  const data = await startBookmarklet(h);
  assert.equal(data, null);
  assert.equal(h.downloads.length, 0);
  assert.equal(h.promptCalls.length, 0);
  assert.match(h.alerts[0], /Accedi a NetLine/);
});

test('mese non valido e prompt annullato: nessun download', async () => {
  const duty = '#/iadp/duty-plan';
  const leg = legRoute('1001', 'FLD', 'NO101', '1%2F20261225%2FMXP');
  const pages = new Map([
    [duty, { text: 'Individual duty plan', links: [leg] }],
    [leg, { text: 'Flight NO101 MXP CREW MEMBERS ON THIS LEG', links: [] }],
  ]);

  const invalid = makeHarness({ pages, initialHash: duty, promptAnswer: '2026-13' });
  assert.equal(await startBookmarklet(invalid), null);
  assert.equal(invalid.downloads.length, 0);
  assert.match(invalid.alerts[0], /formato mese non valido/);

  const cancelledPrompt = makeHarness({ pages, initialHash: duty, promptAnswer: null });
  assert.equal(await startBookmarklet(cancelledPrompt), null);
  assert.equal(cancelledPrompt.downloads.length, 0);
  assert.equal(cancelledPrompt.alerts.length, 0);
});

test('annulla durante le tratte: scarica il parziale con errore registrato', async () => {
  const duty = '#/iadp/duty-plan';
  const legs = [1, 2, 3].map((n) => legRoute('1001', 'FLD', `NO50${n}`, `1%2F2026122${n}%2FMXP`));
  const pages = new Map([[duty, { text: 'Individual duty plan', links: legs }]]);
  legs.forEach((route, i) => {
    pages.set(route, {
      text: `Flight NO50${i + 1}\n2${i + 1} Dec 2026\nMXP - FCO\n` +
        'CREW MEMBERS ON THIS LEG\nQUEBEC ROMEO\nCREW ID: 1007\nRANK: CPT\nHB: MXP',
      links: [],
    });
  });
  const h = makeHarness({
    pages,
    initialHash: duty,
    promptAnswer: '2026-12',
    opts: { ...FAST_OPTS, delayMs: 80 },
  });
  const promise = startBookmarklet(h);
  await new Promise((resolve) => setTimeout(resolve, 40));
  const overlay = h.body.children.find((c) => c.id === 'dk3-netline-overlay');
  assert.ok(overlay, 'overlay di progresso presente');
  const button = overlay.children.find((c) => c.tagName === 'BUTTON');
  assert.equal(button.textContent, 'Annulla');
  button.click();
  await promise;

  const json = h.downloadedJson();
  assert.equal(json.legs.length, 1);
  assert.equal(json.errors.length, 1);
  assert.match(json.errors[0].message, /annullata/);
  assert.equal(h.location.hash, duty, 'hash iniziale ripristinato anche dopo annulla');
});
