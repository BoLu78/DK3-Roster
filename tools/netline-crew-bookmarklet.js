// Bookmarklet equipaggi NetLine per DK3 Roster.
//
// Uso previsto: l'app importa bookmarkletCode(), mostra il codice all'utente
// e l'utente lo salva come preferito (Safari/iPhone incluso). Aprendo poi
// NetLine, gia' autenticato e sul duty plan, il preferito esegue
// runNetlineCrewExport() nella pagina e scarica un JSON locale
// dk3-equipaggi-YYYY-MM.json da importare in DK3 Roster.
//
// Limiti e garanzie:
// - Sola lettura: cambia solo location.hash per aprire pairing e tratte,
//   non conferma/acknowledge, non modifica turni, non chiama API.
// - Nessun token, nessuna credenziale, nessun server terzo: i dati restano
//   nella pagina e nel file scaricato sul dispositivo.
// - Raccoglie solo le rotte con il crewId dell'utente loggato (quello
//   presente nelle rotte della pagina, in maggioranza): non chiede mai
//   l'id di altre persone.
// - La sezione "CREW MEMBERS ON THIS LEG" non contiene contatti; il
//   simulatore non ha equipaggio e non viene esportato come tratta.
// - Arrivo e orari sono best effort dal testo della pagina: gli orari
//   vengono esportati solo se marcati esplicitamente UTC/GMT/Z, altrimenti
//   restano null (mai inventati o convertiti da orari locali presunti).
// - Il filtro mese usa la data UTC di partenza della tratta. I pairing del
//   mese richiesto e dei mesi adiacenti vengono visitati, per non perdere
//   tratte a cavallo di fine mese; le tratte fuori mese sono scartate.
// - Se la pagina corrente espone gia' link alle tratte (FLD/FPR) vengono
//   usati quelli; i pairing vengono visitati solo se non ci sono tratte
//   dirette nel periodo richiesto.
// - Con "Annulla" l'esportazione si ferma e, se almeno una tratta e' stata
//   letta, scarica comunque un file parziale con l'errore registrato.
//
// runNetlineCrewExport e' volutamente autosufficiente: tutto cio' che le
// serve e' dichiarato al suo interno, cosi' il suo toString() funziona da
// solo nella pagina NetLine, senza import o helper di questo modulo.
// L'unico aggancio esterno accettato e' window.__DK3_NETLINE_OPTS__
// (tempi di attesa/polling), usato dai test per accorciare le attese.

export async function runNetlineCrewExport(options) {
  'use strict';

  var W = (typeof window !== 'undefined' && window) || globalThis;
  var doc = W.document;
  var loc = W.location;
  var alertFn = typeof W.alert === 'function'
    ? function (msg) { W.alert(msg); }
    : function () {};
  var promptFn = typeof W.prompt === 'function'
    ? function (msg, def) { return W.prompt(msg, def); }
    : function () { return null; };
  var setTimeoutFn = typeof W.setTimeout === 'function'
    ? function (fn, ms) { return W.setTimeout(fn, ms); }
    : setTimeout;

  if (!doc || !loc) {
    alertFn('DK3 Roster: pagina non supportata (document/location assenti).');
    return null;
  }

  // Tempi di attesa: valori prudenti per la SPA reale, che per 1-2 secondi
  // puo' ancora mostrare i dati della pagina precedente.
  var opts = options || W.__DK3_NETLINE_OPTS__ || {};
  function optNum(value, fallback) {
    var n = Number(value);
    return isFinite(n) && n >= 0 ? n : fallback;
  }
  var pollMs = optNum(opts.pollMs, 250);
  var delayMs = optNum(opts.delayMs, 400); // pausa tra una tratta e l'altra
  var minWaitMs = optNum(opts.minWaitMs, 650);
  var pairingMinWaitMs = optNum(opts.pairingMinWaitMs, 450);
  var mediumWaitMs = optNum(opts.mediumWaitMs, 1500);
  var unchangedAcceptMs = optNum(opts.unchangedAcceptMs, 2500);
  var timeoutMs = optNum(opts.timeoutMs, 12000);
  var pairingTimeoutMs = optNum(opts.pairingTimeoutMs, 10000);

  var initialHash = loc.hash || '';
  var navigated = false;
  var cancelled = false;
  var downloaded = false;
  var period = null;
  var exportedLegs = [];
  var errors = [];
  var overlay = null;
  var overlayText = null;

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeoutFn(resolve, ms); });
  }
  function trim(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }
  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }
  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // ---- Rotte NetLine -----------------------------------------------------
  // Tratta operativa:  #/iadp/leg/roster/{CREWID}/FLD%2F{volo}%2F{seq}%2F{yyyymmddUTC}%2F{dep}
  // Positioning:       #/iadp/leg/roster/{CREWID}/FPR%2F{volo}%2F{yyyymmddUTC}%2F{dep}
  // Pairing:           #/iadp/pairing/roster/{CREWID}/{codice}%2F{ddMMMyy}
  var MONTHS = {
    JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06',
    JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12',
  };

  function parseRouteToken(token) {
    var clean = String(token || '').replace(/[)\]},;]+$/, '');
    var decoded = safeDecode(clean);
    if (decoded.indexOf('/iadp/') === 0) decoded = '#' + decoded;
    var parts = decoded.split('/');
    // ['', '#', ...] non capita: split di '#/iadp/...' da' ['#','iadp',...]
    if (parts[0] !== '#' || parts[1] !== 'iadp' || parts[3] !== 'roster') return null;
    var kind = parts[2];
    var crewId = parts[4] || '';
    var rest = parts.slice(5);
    if (!crewId || !rest.length) return null;
    var crewPart = /^[A-Za-z0-9_-]+$/.test(crewId) ? crewId : encodeURIComponent(crewId);

    if (kind === 'leg') {
      var segmentType = String(rest[0] || '').toUpperCase();
      if (segmentType !== 'FLD' && segmentType !== 'FPR') return null;
      var flight = String(rest[1] || '').toUpperCase();
      var dep = String(rest[rest.length - 1] || '').toUpperCase();
      var dateYmd = String(rest[rest.length - 2] || '');
      var seq = null;
      if (segmentType === 'FLD' && rest.length >= 5) {
        seq = rest.slice(2, rest.length - 2).join('/') || null;
      }
      if (!/^[A-Z0-9]{3,}$/.test(flight)) return null;
      if (!/^\d{8}$/.test(dateYmd)) return null;
      var mm = Number(dateYmd.slice(4, 6));
      var dd = Number(dateYmd.slice(6, 8));
      if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
      if (!/^[A-Z]{3,4}$/.test(dep)) return null;
      var fm = flight.match(/^([A-Z]{2,3})(\d{1,4}[A-Z]?)$/);
      var route = '#/iadp/leg/roster/' + crewPart + '/' + segmentType +
        '%2F' + flight + (seq ? '%2F' + seq : '') + '%2F' + dateYmd + '%2F' + dep;
      return {
        kind: 'leg',
        route: route,
        crewId: crewId,
        segmentType: segmentType,
        flight: flight,
        airline: fm ? fm[1] : null,
        number: fm ? fm[2] : null,
        seq: seq,
        dateYmd: dateYmd,
        operatingDateUtc: dateYmd.slice(0, 4) + '-' + dateYmd.slice(4, 6) + '-' + dateYmd.slice(6, 8),
        dep: dep,
      };
    }

    if (kind === 'pairing') {
      var dateStr = String(rest[rest.length - 1] || '');
      var code = rest.slice(0, rest.length - 1).join('/');
      var dm = dateStr.match(/^(\d{2})([A-Za-z]{3})(\d{2})$/);
      if (!code || !dm) return null;
      var month = MONTHS[dm[2].toUpperCase()];
      if (!month) return null;
      var codePart = /^[A-Za-z0-9_-]+$/.test(code) ? code : encodeURIComponent(code);
      return {
        kind: 'pairing',
        route: '#/iadp/pairing/roster/' + crewPart + '/' + codePart + '%2F' + dateStr,
        crewId: crewId,
        code: code,
        dateStr: dateStr,
        pairingMonth: '20' + dm[3] + '-' + month,
        pairingDay: Number(dm[1]),
      };
    }
    return null;
  }

  function extractRouteTokens(value) {
    var tokens = [];
    if (value == null) return tokens;
    var str = String(value);
    var variants = [str];
    if (/%23|%2f/i.test(str)) variants.push(safeDecode(str));
    variants.forEach(function (variant) {
      var m;
      var reHash = /#\/iadp\/(?:leg|pairing)\/roster\/[^\s"'<>\\]+/g;
      while ((m = reHash.exec(variant)) !== null) tokens.push(m[0]);
      var reBare = /(?:^|[\s"'=(])(\/iadp\/(?:leg|pairing)\/roster\/[^\s"'<>\\]+)/g;
      while ((m = reBare.exec(variant)) !== null) tokens.push('#' + m[1]);
    });
    return tokens;
  }

  // Raccoglie le rotte dai link/attributi della pagina corrente (piu' la
  // rotta corrente). Solo se nel DOM non c'e' nulla, ripiega sull'HTML.
  function collectRoutes() {
    var legs = new Map();
    var pairings = new Map();
    var foundInDom = 0;
    function addValue(value, fromDom) {
      extractRouteTokens(value).forEach(function (token) {
        var parsed = parseRouteToken(token);
        if (!parsed) return;
        var map = parsed.kind === 'leg' ? legs : pairings;
        if (!map.has(parsed.route)) {
          map.set(parsed.route, parsed);
          if (fromDom) foundInDom++;
        }
      });
    }
    addValue(loc.hash, false);
    var elements = [];
    try {
      elements = doc.querySelectorAll(
        'a[href], [href], [data-href], [data-route], [data-url], [onclick]');
    } catch (e) {
      try { elements = doc.querySelectorAll('a'); } catch (e2) { elements = []; }
    }
    Array.prototype.forEach.call(elements || [], function (el) {
      if (!el) return;
      var values = [];
      try { if (el.href) values.push(el.href); } catch (e) { /* ignora */ }
      ['href', 'data-href', 'data-route', 'data-url', 'onclick'].forEach(function (attr) {
        try {
          var v = typeof el.getAttribute === 'function' ? el.getAttribute(attr) : null;
          if (v) values.push(v);
        } catch (e) { /* ignora */ }
      });
      try {
        if (el.attributes) {
          Array.prototype.forEach.call(el.attributes, function (a) {
            if (a && a.value) values.push(a.value);
          });
        }
      } catch (e) { /* ignora */ }
      values.forEach(function (v) { addValue(v, true); });
    });
    if (!foundInDom) {
      var html = '';
      try { html = (doc.body && doc.body.innerHTML) || (doc.documentElement && doc.documentElement.innerHTML) || ''; }
      catch (e) { html = ''; }
      if (html) addValue(html, true);
    }
    return { legs: Array.from(legs.values()), pairings: Array.from(pairings.values()) };
  }

  // Il crewId dell'utente loggato e' quello maggioritario nelle rotte
  // visibili: le altre rotte (se mai presenti) vengono ignorate.
  function ownCrewId(routes) {
    var counts = new Map();
    var order = [];
    routes.legs.concat(routes.pairings).forEach(function (r) {
      if (!counts.has(r.crewId)) { counts.set(r.crewId, 0); order.push(r.crewId); }
      counts.set(r.crewId, counts.get(r.crewId) + 1);
    });
    var best = null;
    order.forEach(function (id) {
      if (best === null || counts.get(id) > counts.get(best)) best = id;
    });
    return best;
  }

  function getPageText() {
    var body = doc.body;
    var text = '';
    if (body) text = body.innerText || body.textContent || '';
    if (!text && doc.documentElement) {
      text = doc.documentElement.innerText || doc.documentElement.textContent || '';
    }
    return String(text || '');
  }

  // ---- Overlay di progresso ---------------------------------------------
  function updateOverlay(msg) {
    if (overlayText) {
      try { overlayText.textContent = msg; } catch (e) { /* ignora */ }
    }
  }
  function createOverlay() {
    try {
      overlay = doc.createElement('div');
      overlay.id = 'dk3-netline-overlay';
      if (overlay.style) {
        overlay.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;' +
          'z-index:2147483647;background:#111827;color:#fff;padding:12px 14px;' +
          'border-radius:12px;font:14px/1.4 -apple-system,system-ui,sans-serif;' +
          'box-shadow:0 8px 30px rgba(0,0,0,.35);display:flex;gap:12px;' +
          'align-items:center;justify-content:space-between';
      }
      overlayText = doc.createElement('span');
      overlayText.textContent = 'DK3 Roster: lettura equipaggi NetLine...';
      var button = doc.createElement('button');
      button.type = 'button';
      button.textContent = 'Annulla';
      if (button.style) {
        button.style.cssText = 'background:#fff;color:#111827;border:0;' +
          'border-radius:8px;padding:8px 12px;font:inherit;font-weight:600';
      }
      button.onclick = function () {
        cancelled = true;
        updateOverlay('DK3 Roster: annullamento in corso...');
      };
      overlay.appendChild(overlayText);
      overlay.appendChild(button);
      (doc.body || doc.documentElement).appendChild(overlay);
    } catch (e) {
      overlay = null;
      overlayText = null;
    }
  }
  function removeOverlay() {
    try {
      if (overlay && typeof overlay.remove === 'function') overlay.remove();
      else if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    } catch (e) { /* ignora */ }
    overlay = null;
    overlayText = null;
  }

  // ---- Attesa stabilizzazione SPA ---------------------------------------
  function flightMatches(textUpper, leg) {
    if (leg.airline && leg.number) {
      var num = leg.number.replace(/^0+(?=\d)/, '');
      var re = new RegExp('(^|[^A-Z0-9])' + escapeRegExp(leg.airline) +
        '[\\s\\-]*0*' + escapeRegExp(num) + '([^A-Z0-9]|$)');
      if (re.test(textUpper)) return true;
    }
    return textUpper.indexOf(leg.flight) !== -1;
  }
  function dateMatches(textUpper, leg) {
    var y = leg.dateYmd.slice(0, 4);
    var mo = leg.dateYmd.slice(4, 6);
    var d = leg.dateYmd.slice(6, 8);
    var monEn = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][Number(mo) - 1];
    var monIt = ['GEN', 'FEB', 'MAR', 'APR', 'MAG', 'GIU', 'LUG', 'AGO', 'SET', 'OTT', 'NOV', 'DIC'][Number(mo) - 1];
    var variants = [
      leg.operatingDateUtc,
      d + '/' + mo + '/' + y, d + '.' + mo + '.' + y, d + '-' + mo + '-' + y,
      d + ' ' + monEn + ' ' + y, d + ' ' + monIt + ' ' + y,
      monEn + ' ' + d + ', ' + y, monEn + ' ' + d + ' ' + y,
      d + monEn + y.slice(2), d + monEn + ' ' + y,
    ];
    return variants.some(function (v) { return textUpper.indexOf(v) !== -1; });
  }
  function hasCrewSection(text) {
    return /CREW\s+MEMBERS\s+ON\s+THIS\s+LEG/i.test(text);
  }

  async function waitForLeg(leg, prevText) {
    var start = Date.now();
    var lastText = null;
    var stable = 0;
    while (Date.now() - start <= timeoutMs) {
      if (cancelled) return null;
      var text = getPageText();
      var elapsed = Date.now() - start;
      stable = text === lastText ? stable + 1 : 0;
      lastText = text;
      var upper = text.toUpperCase();
      var section = hasCrewSection(text);
      var flightOk = flightMatches(upper, leg);
      var depOk = new RegExp('\\b' + escapeRegExp(leg.dep) + '\\b').test(upper);
      var dateOk = dateMatches(upper, leg);
      var changed = text !== prevText;
      var strong = section && flightOk && (depOk || dateOk);
      var medium = section && flightOk;
      // Accetta solo a pagina stabilizzata: sezione presente, volo e
      // partenza/data coerenti, testo fermo per due letture e diverso da
      // quello precedente (la SPA mostra i dati vecchi per 1-2 secondi).
      // Se il testo non cambia mai ma e' coerente, accetta dopo
      // unchangedAcceptMs; se non si stabilizza (es. orologio in pagina)
      // accetta comunque dopo un'attesa extra con dati coerenti.
      if (strong && elapsed >= minWaitMs &&
          ((stable >= 1 && (changed || dateOk || elapsed >= unchangedAcceptMs)) ||
           (changed && elapsed >= minWaitMs + 1500))) {
        return text;
      }
      // La partenza potrebbe non essere scritta come codice: basta il volo
      // con sezione equipaggio, pagina cambiata e stabile piu' a lungo.
      if (medium && changed && stable >= 2 && elapsed >= Math.max(minWaitMs, mediumWaitMs)) {
        return text;
      }
      await sleep(pollMs);
    }
    throw new Error('Timeout: sezione equipaggio non trovata o dati non coerenti per ' +
      leg.flight + ' da ' + leg.dep + ' del ' + leg.operatingDateUtc + '.');
  }

  async function waitForPairing(pairing, prevText, crewId) {
    var start = Date.now();
    var lastText = null;
    var stable = 0;
    while (Date.now() - start <= pairingTimeoutMs) {
      if (cancelled) return null;
      var text = getPageText();
      var elapsed = Date.now() - start;
      stable = text === lastText ? stable + 1 : 0;
      lastText = text;
      var routes = collectRoutes();
      var legs = routes.legs.filter(function (l) { return l.crewId === crewId; });
      var changed = text !== prevText;
      var upper = text.toUpperCase();
      var codeOk = upper.indexOf(String(pairing.code).toUpperCase()) !== -1 ||
        upper.indexOf(String(pairing.dateStr).toUpperCase()) !== -1;
      if (legs.length && elapsed >= pairingMinWaitMs && stable >= 1 &&
          (changed || elapsed >= unchangedAcceptMs)) {
        return legs;
      }
      // Pairing senza tratte volo (es. simulatore/terra): pagina del
      // pairing riconosciuta e stabile, nessuna tratta da raccogliere.
      if (codeOk && changed && stable >= 2 && elapsed >= pairingMinWaitMs + 1000) {
        return legs;
      }
      await sleep(pollMs);
    }
    throw new Error('Timeout: pairing ' + pairing.code + ' ' + pairing.dateStr + ' non caricato.');
  }

  // ---- Parsing schede equipaggio -----------------------------------------
  // Layout atteso a schede etichetta/valore, su righe separate oppure
  // "ETICHETTA: valore" (anche piu' coppie sulla stessa riga). Il nome
  // precede la scheda; nei positioning e' prefissato "DH" e manca
  // ASSIGNED RANK.
  var LABEL_RE = /^(ASSIGNED\s+RANK|ADDITIONAL\s+QUALIF(?:ICATIONS?)?\.?|CREW\s+ID|CREW\s+NAME|HOME\s+BASE|QUALIFICATIONS?|RANK|HB|NAME)(?=$|[\s:\-])\s*(?::|-)?\s*(.*)$/i;
  var INLINE_LABEL_RE = /\b(ASSIGNED\s+RANK|ADDITIONAL\s+QUALIF(?:ICATIONS?)?\.?|CREW\s+ID|CREW\s+NAME|HOME\s+BASE|QUALIFICATIONS?|RANK|HB|NAME)\s*:/i;

  function labelKey(label) {
    var l = label.toUpperCase().replace(/\s+/g, ' ');
    if (l.indexOf('ASSIGNED') !== -1) return 'assignedRank';
    if (l.indexOf('QUALIF') !== -1) return 'qualifications';
    if (l === 'CREW ID') return 'crewId';
    if (l === 'HOME BASE' || l === 'HB') return 'homeBase';
    if (l === 'RANK') return 'rank';
    return 'name';
  }

  function crewEntries(sectionText) {
    var entries = [];
    function pushLine(line) {
      var rest = trim(line);
      while (rest) {
        var m = rest.match(LABEL_RE);
        if (m) {
          entries.push({ type: 'label', key: labelKey(m[1]) });
          rest = trim(m[2] || '');
          continue;
        }
        var inline = rest.match(INLINE_LABEL_RE);
        if (inline && inline.index > 0) {
          entries.push({ type: 'value', text: trim(rest.slice(0, inline.index)) });
          rest = trim(rest.slice(inline.index));
          continue;
        }
        entries.push({ type: 'value', text: rest });
        rest = '';
      }
    }
    String(sectionText || '').split(/\r?\n/).forEach(function (line) {
      if (trim(line)) pushLine(line);
    });
    return entries;
  }

  function cleanValue(v) {
    var t = trim(v);
    if (!t || t === '-' || /^N\/?A$/i.test(t) || /^NONE$/i.test(t)) return null;
    return t;
  }
  function parseQualifications(v) {
    var t = cleanValue(v);
    if (!t) return [];
    return t.split(/[,;•|]/).map(trim).filter(Boolean);
  }
  function applyName(member, raw, deadheadHint) {
    var name = trim(raw);
    var deadhead = !!deadheadHint;
    var dh = name.match(/^\(?DH\)?[\s\-:]+(.+)$/i);
    if (dh) { deadhead = true; name = trim(dh[1]); }
    var suffix = name.match(/^(.*?)[\s\-]*\(DH\)$/i);
    if (suffix) { deadhead = true; name = trim(suffix[1]); }
    member.name = name.replace(/[,;]+$/, '') || null;
    member.deadhead = deadhead;
  }

  function parseCrew(text) {
    var m = String(text || '').match(/CREW\s+MEMBERS\s+ON\s+THIS\s+LEG/i);
    if (!m) return [];
    var section = String(text).slice(m.index + m[0].length);
    var entries = crewEntries(section);
    var members = [];
    var current = null;
    var pendingLabel = null;
    var candidateName = null;
    var candidateDeadhead = false;

    function finish() {
      if (current && (current.name || current.crewId)) members.push(current);
      current = null;
      pendingLabel = null;
    }
    function start() {
      current = {
        name: null, crewId: null, rank: null, assignedRank: null,
        homeBase: null, qualifications: [], deadhead: false,
      };
      if (candidateName) applyName(current, candidateName, candidateDeadhead);
      candidateName = null;
      candidateDeadhead = false;
    }

    entries.forEach(function (entry) {
      if (entry.type === 'label') {
        // Una nuova scheda inizia quando arriva un secondo CREW ID (o un
        // secondo NAME) per la stessa scheda gia' completa.
        if (current && entry.key === 'crewId' && current.crewId) finish();
        if (current && entry.key === 'name' && current.name && current.crewId) finish();
        if (!current) start();
        pendingLabel = entry.key;
        return;
      }
      var value = entry.text;
      if (pendingLabel) {
        var key = pendingLabel;
        pendingLabel = null;
        if (!current) start();
        if (key === 'crewId') {
          var idm = value.match(/[A-Za-z0-9_-]+/);
          current.crewId = idm ? idm[0] : cleanValue(value);
        } else if (key === 'qualifications') {
          current.qualifications = current.qualifications.concat(parseQualifications(value));
        } else if (key === 'name') {
          applyName(current, value, candidateDeadhead);
          candidateDeadhead = false;
        } else {
          current[key] = cleanValue(value);
        }
        return;
      }
      // Riga libera: "DH" da solo anticipa il nome successivo; altrimenti
      // e' il nome della prossima scheda (chiudendo quella precedente).
      if (/^(DH|DEADHEAD)$/i.test(value)) {
        candidateDeadhead = true;
        return;
      }
      if (current && (current.crewId || current.rank || current.assignedRank || current.homeBase)) {
        finish();
      }
      candidateName = value;
    });
    finish();

    // Deduplica eventuali schede ripetute nel DOM, fondendo i campi.
    var byKey = new Map();
    var result = [];
    members.forEach(function (member) {
      var key = member.crewId ? 'id:' + member.crewId
        : 'name:' + String(member.name || '') + '|' + String(member.rank || '');
      if (!byKey.has(key)) {
        byKey.set(key, member);
        result.push(member);
        return;
      }
      var prev = byKey.get(key);
      ['name', 'rank', 'assignedRank', 'homeBase'].forEach(function (f) {
        if (!prev[f] && member[f]) prev[f] = member[f];
      });
      if (!prev.qualifications.length && member.qualifications.length) {
        prev.qualifications = member.qualifications;
      }
      prev.deadhead = prev.deadhead || member.deadhead;
    });
    return result;
  }

  // ---- Arrivo e orari (best effort) --------------------------------------
  function parseArrAndTimes(text, leg) {
    var sectionMatch = String(text || '').match(/CREW\s+MEMBERS\s+ON\s+THIS\s+LEG/i);
    var header = sectionMatch ? String(text).slice(0, sectionMatch.index) : String(text || '');
    var upper = header.toUpperCase();
    var stop = {
      UTC: 1, GMT: 1, STD: 1, STA: 1, ETD: 1, ETA: 1, ATD: 1, ATA: 1,
      FLIGHT: 1, CREW: 1, LEG: 1, DATE: 1, TIME: 1,
    };
    var arr = null;
    var lines = upper.split(/\r?\n/).map(trim).filter(Boolean);
    lines.forEach(function (line) {
      if (arr) return;
      var lm = line.match(/^(?:ARRIVAL|DESTINATION|ARR|DEST|TO)\b\s*[:\-]?\s*([A-Z]{3,4})\b/);
      if (lm && !stop[lm[1]]) arr = lm[1];
    });
    if (!arr) {
      var routeRe = new RegExp('\\b' + escapeRegExp(leg.dep) +
        '\\b[^\\n]{0,40}?(?:-|–|—|→|>|\\/|\\bTO\\b)\\s*([A-Z]{3,4})\\b');
      var rm = upper.match(routeRe);
      if (rm && rm[1] !== leg.dep && !stop[rm[1]]) arr = rm[1];
    }

    // Orari: solo se marcati UTC/GMT/Z nella stessa riga; in caso contrario
    // potrebbero essere locali e restano null.
    var depTime = null;
    var arrTime = null;
    function explicitDate(line) {
      var iso = line.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
      if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
      var dm = line.match(/\b(\d{1,2})\s+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s+(\d{4})\b/);
      if (dm) return dm[3] + '-' + MONTHS[dm[2]] + '-' + pad2(Number(dm[1]));
      return null;
    }
    function collectTimes(line) {
      var found = [];
      var re = /(\d{1,2}):(\d{2})(?::\d{2})?\s*(?:UTC|GMT|Z\b)|\b(?:UTC|GMT)\s*(\d{1,2}):(\d{2})/g;
      var tm;
      while ((tm = re.exec(line)) !== null) {
        var hh = Number(tm[1] != null ? tm[1] : tm[3]);
        var mi = Number(tm[2] != null ? tm[2] : tm[4]);
        if (hh <= 23 && mi <= 59) found.push({ hh: hh, mi: mi, index: tm.index });
      }
      return found;
    }
    function lastMatchIndex(text, re) {
      var idx = -1;
      var m;
      var global = new RegExp(re.source, 'g');
      while ((m = global.exec(text)) !== null) idx = m.index;
      return idx;
    }
    lines.forEach(function (line) {
      var times = collectTimes(line);
      if (!times.length) return;
      times.forEach(function (t) {
        // Contesto piu' vicino all'orario: gestisce anche righe uniche del
        // tipo "STD 08:30 UTC STA 12:45 UTC" o "MXP 08:30Z - JFK 12:45Z".
        var before = line.slice(0, t.index);
        var depIdx = Math.max(
          lastMatchIndex(before, /\b(STD|ETD|ATD|DEPARTURE|DEPARTS|DEP)\b/),
          lastMatchIndex(before, new RegExp('\\b' + escapeRegExp(leg.dep) + '\\b')));
        var arrIdx = Math.max(
          lastMatchIndex(before, /\b(STA|ETA|ATA|ARRIVAL|ARRIVES|ARR)\b/),
          arr ? lastMatchIndex(before, new RegExp('\\b' + escapeRegExp(arr) + '\\b')) : -1);
        var entry = { hh: t.hh, mi: t.mi, date: explicitDate(line) };
        if (depIdx > arrIdx) {
          if (!depTime) depTime = entry;
        } else if (arrIdx > depIdx) {
          if (!arrTime) arrTime = entry;
        }
      });
    });
    function toIso(entry, fallbackDate, dayOffset) {
      if (!entry) return null;
      var date = entry.date || fallbackDate;
      if (!date) return null;
      var d = new Date(Date.UTC(
        Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)),
        entry.hh, entry.mi, 0) + (dayOffset || 0) * 86400000);
      return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
    }
    var depTimeUtc = toIso(depTime, leg.operatingDateUtc, 0);
    var arrOffset = 0;
    if (arrTime && depTime && !arrTime.date &&
        (arrTime.hh * 60 + arrTime.mi) < (depTime.hh * 60 + depTime.mi)) {
      arrOffset = 1; // arrivo il giorno UTC successivo alla partenza
    }
    var arrTimeUtc = toIso(arrTime, leg.operatingDateUtc, arrOffset);
    return { arr: arr, depTimeUtc: depTimeUtc, arrTimeUtc: arrTimeUtc };
  }

  // ---- Download JSON locale ----------------------------------------------
  function downloadJson(data, filename) {
    var BlobCtor = W.Blob;
    if (typeof BlobCtor !== 'function') throw new Error('Blob non disponibile in questo browser.');
    var urlApi = W.URL;
    if (!urlApi || typeof urlApi.createObjectURL !== 'function') {
      throw new Error('URL.createObjectURL non disponibile in questo browser.');
    }
    var blob = new BlobCtor([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var url = urlApi.createObjectURL(blob);
    var a = doc.createElement('a');
    a.href = url;
    a.download = filename;
    if (a.style) a.style.display = 'none';
    (doc.body || doc.documentElement).appendChild(a);
    a.click();
    try {
      if (typeof a.remove === 'function') a.remove();
      else if (a.parentNode) a.parentNode.removeChild(a);
    } catch (e) { /* ignora */ }
    var revokeTimer = setTimeoutFn(function () {
      try { if (typeof urlApi.revokeObjectURL === 'function') urlApi.revokeObjectURL(url); }
      catch (e) { /* ignora */ }
    }, 4000);
    // In Node (test) il timer e' un oggetto: non deve tenere vivo il processo.
    if (revokeTimer && typeof revokeTimer.unref === 'function') revokeTimer.unref();
  }

  function monthIndex(yyyyMm) {
    return Number(yyyyMm.slice(0, 4)) * 12 + Number(yyyyMm.slice(5, 7));
  }
  function inPeriod(leg) {
    return !period || leg.operatingDateUtc.slice(0, 7) === period;
  }
  function sortLegs(list) {
    return list.sort(function (a, b) {
      var ka = a.operatingDateUtc + '|' + (a.depTimeUtc || '') + '|' + a.flight + '|' + a.dep;
      var kb = b.operatingDateUtc + '|' + (b.depTimeUtc || '') + '|' + b.flight + '|' + b.dep;
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
  }

  try {
    // 1) Verifica di essere su NetLine e autenticati (rotte visibili).
    var hostname = String(loc.hostname || '').toLowerCase();
    var isNetline = hostname.indexOf('netline') !== -1 ||
      initialHash.indexOf('#/iadp') === 0 || initialHash.indexOf('/iadp/') !== -1;
    if (!isNetline) {
      alertFn('DK3 Roster: apri NetLine (duty plan) e poi usa questo preferito. ' +
        'Questa pagina non sembra NetLine.');
      return null;
    }
    var initial = collectRoutes();
    var crewId = ownCrewId(initial);
    var initialLegs = initial.legs.filter(function (l) { return l.crewId === crewId; });
    var initialPairings = initial.pairings.filter(function (p) { return p.crewId === crewId; });
    if (!crewId || (!initialLegs.length && !initialPairings.length)) {
      alertFn('DK3 Roster: non trovo rotte del duty plan in questa pagina. ' +
        'Accedi a NetLine, apri il tuo Individual duty plan e riprova.');
      return null;
    }

    // 2) Mese richiesto (vuoto = tutto il visibile).
    var rawMonth;
    if (options && options.month !== undefined) {
      rawMonth = options.month;
    } else {
      var today = new Date();
      var def = today.getFullYear() + '-' + pad2(today.getMonth() + 1);
      rawMonth = promptFn(
        'DK3 Roster: mese equipaggi da esportare (YYYY-MM).\n' +
        'Lascia vuoto per tutto il visibile.', def);
    }
    if (rawMonth === null || rawMonth === undefined) return null; // annullato
    rawMonth = trim(rawMonth);
    if (rawMonth === '') {
      period = null;
    } else if (/^\d{4}-(0[1-9]|1[0-2])$/.test(rawMonth)) {
      period = rawMonth;
    } else {
      alertFn('DK3 Roster: formato mese non valido: "' + rawMonth + '". Usa YYYY-MM, es. 2026-12.');
      return null;
    }

    createOverlay();

    // 3) Tratte dirette dalla pagina; se nel periodo non ce ne sono,
    //    visita i pairing uno a uno per raccogliere le loro tratte.
    var legsByRoute = new Map();
    initialLegs.filter(inPeriod).forEach(function (l) { legsByRoute.set(l.route, l); });

    if (!legsByRoute.size && initialPairings.length) {
      var pairings = initialPairings.filter(function (p) {
        return !period || Math.abs(monthIndex(p.pairingMonth) - monthIndex(period)) <= 1;
      }).sort(function (a, b) {
        var ka = a.pairingMonth + '-' + pad2(a.pairingDay) + '|' + a.code;
        var kb = b.pairingMonth + '-' + pad2(b.pairingDay) + '|' + b.code;
        return ka < kb ? -1 : ka > kb ? 1 : 0;
      });
      for (var pi = 0; pi < pairings.length; pi++) {
        if (cancelled) break;
        var pairing = pairings[pi];
        updateOverlay('DK3 Roster: pairing ' + (pi + 1) + '/' + pairings.length +
          ' (' + pairing.code + ' ' + pairing.dateStr + ')...');
        var prevPairingText = getPageText();
        if (loc.hash !== pairing.route) {
          loc.hash = pairing.route;
          navigated = true;
        }
        try {
          var pairingLegs = await waitForPairing(pairing, prevPairingText, crewId);
          if (pairingLegs) {
            pairingLegs.filter(inPeriod).forEach(function (l) {
              if (!legsByRoute.has(l.route)) legsByRoute.set(l.route, l);
            });
          }
        } catch (e) {
          errors.push({ route: pairing.route, message: e && e.message ? e.message : String(e) });
        }
        if (pi < pairings.length - 1 && !cancelled) await sleep(delayMs);
      }
    }

    var legsToVisit = sortLegs(Array.from(legsByRoute.values()));
    if (!legsToVisit.length) {
      if (!cancelled) {
        alertFn('DK3 Roster: nessuna tratta ' +
          (period ? 'nel mese ' + period + ' (data UTC)' : 'visibile') +
          ' trovata nel duty plan. Nessun file scaricato.');
      }
      return null;
    }

    // 4) Visita ogni tratta in sola lettura e parsa l'equipaggio.
    for (var li = 0; li < legsToVisit.length; li++) {
      if (cancelled) break;
      var leg = legsToVisit[li];
      updateOverlay('DK3 Roster: tratta ' + (li + 1) + '/' + legsToVisit.length +
        ' - ' + leg.flight + ' da ' + leg.dep + ' (' + leg.operatingDateUtc + ')...');
      var prevText = getPageText();
      if (loc.hash !== leg.route) {
        loc.hash = leg.route;
        navigated = true;
      }
      try {
        var text = await waitForLeg(leg, prevText);
        if (text !== null) {
          var extra = parseArrAndTimes(text, leg);
          exportedLegs.push({
            key: leg.dateYmd + '-' + leg.flight + '-' + (leg.seq || '') + '-' + leg.dep,
            segmentType: leg.segmentType,
            flight: leg.flight,
            airline: leg.airline,
            number: leg.number,
            seq: leg.seq,
            operatingDateUtc: leg.operatingDateUtc,
            dep: leg.dep,
            arr: extra.arr,
            depTimeUtc: extra.depTimeUtc,
            arrTimeUtc: extra.arrTimeUtc,
            crew: parseCrew(text),
          });
        }
      } catch (e) {
        // Tratta saltata: errore registrato, si prosegue con la successiva.
        errors.push({ route: leg.route, message: e && e.message ? e.message : String(e) });
      }
      if (li < legsToVisit.length - 1 && !cancelled) await sleep(delayMs);
    }

    if (cancelled && !exportedLegs.length) {
      alertFn('DK3 Roster: esportazione annullata, nessun file scaricato.');
      return null;
    }
    if (cancelled) {
      errors.push({
        route: loc.hash || initialHash,
        message: 'Esportazione annullata dall\'utente: file parziale.',
      });
    }

    // 5) Download del JSON locale.
    var data = {
      app: 'dk3-roster',
      kind: 'netline-crew',
      version: 1,
      exportedAt: new Date().toISOString(),
      period: period,
      legs: sortLegs(exportedLegs),
      errors: errors,
    };
    downloadJson(data, 'dk3-equipaggi-' + (period || 'tutto') + '.json');
    downloaded = true;
    alertFn('DK3 Roster: esportate ' + data.legs.length + ' tratte' +
      (period ? ' del mese ' + period : '') +
      (errors.length
        ? ' con ' + errors.length + (errors.length === 1 ? ' errore' : ' errori') +
          ' (vedi "errors" nel file)'
        : '') +
      '. Importa il file JSON scaricato in DK3 Roster.');
    return data;
  } catch (e) {
    // Errore imprevisto: se qualcosa e' stato letto, salva un parziale.
    var message = e && e.message ? e.message : String(e);
    if (exportedLegs.length && !downloaded) {
      errors.push({ route: loc.hash || initialHash, message: 'Errore imprevisto: ' + message });
      try {
        var partial = {
          app: 'dk3-roster',
          kind: 'netline-crew',
          version: 1,
          exportedAt: new Date().toISOString(),
          period: period,
          legs: sortLegs(exportedLegs),
          errors: errors,
        };
        downloadJson(partial, 'dk3-equipaggi-' + (period || 'tutto') + '.json');
        downloaded = true;
        alertFn('DK3 Roster: errore imprevisto (' + message + '). ' +
          'Scaricato comunque un file parziale con ' + partial.legs.length + ' tratte.');
        return partial;
      } catch (e2) { /* cade nell'alert sotto */ }
    }
    alertFn('DK3 Roster: esportazione non riuscita. ' + message);
    return null;
  } finally {
    removeOverlay();
    // Ripristina la pagina iniziale: solo navigazione hash, nessuna modifica.
    try {
      if (navigated && loc.hash !== initialHash) {
        if (initialHash) {
          loc.hash = initialHash;
        } else if (typeof W.history !== 'undefined' && W.history &&
            typeof W.history.replaceState === 'function') {
          W.history.replaceState(null, '', String(loc.pathname || '') + String(loc.search || ''));
        } else {
          loc.hash = '';
        }
      }
    } catch (e) { /* ignora */ }
  }
}

// Codice da salvare come preferito. encodeURI rende validi spazi e a capo
// quando il codice viene incollato nel campo URL di un preferito Safari;
// il carattere '#' va inoltre codificato a mano (%23), altrimenti nel
// javascript: URL verrebbe letto come inizio del frammento e il codice
// risulterebbe troncato. Il resto resta leggibile.
export function bookmarkletCode() {
  return 'javascript:' +
    encodeURI('(' + runNetlineCrewExport.toString() + ')()').replace(/#/g, '%23');
}
