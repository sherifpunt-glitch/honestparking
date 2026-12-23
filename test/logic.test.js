const test = require('node:test'), assert = require('node:assert'), L = require('../logic.js');
const towns = L.loadTowns(require('../data/belgium.json'));
test('finds the right town for known landmarks', () => {
  for (const [lat, lon, nl] of [[51.0536, 3.7253, 'Gent'], [50.8467, 4.3525, 'Brussel'], [51.2213, 4.3997, 'Antwerpen'], [50.6452, 5.5734, 'Luik'], [50.8333, 4.3667, 'Elsene'], [50.8792, 4.7009, 'Leuven'], [51.2089, 3.2242, 'Brugge'], [50.4669, 4.8675, 'Namen']])
    assert.equal(L.locate(towns, lat, lon).town?.nl, nl);
});
test('outside Belgium gives no town', () => { for (const p of [[48.8566, 2.3522], [52.3676, 4.9041]]) assert.equal(L.locate(towns, ...p).town, null); });
test('every one of the 565 towns is loaded', () => assert.equal(towns.length, 565));
test('near a border the neighbour is reported; far from one it is not', () => {
  assert.ok(L.locate(towns, 50.8333, 4.3667, 400).others.length > 0);
  assert.equal(L.locate(towns, 51.0536, 3.7253, 20).others.length, 0);
});
test('plates and messages', () => {
  assert.equal(L.showPlate('1 abc-234'), '1-ABC-234');
  assert.ok(!L.standardPlate('FRITES')); 
  assert.equal(L.smsStart('ge 0961', '1-abc-234'), 'GE0961 1ABC234');
  assert.equal(L.smsLink('GE0961 1ABC234'), 'sms:4411?&body=GE0961%201ABC234');
});
test('disc time is the next half-hour mark', () => {
  const f = (h, m) => { const d = L.discTime(new Date(2026, 0, 5, h, m, 20)); return d.getHours() * 60 + d.getMinutes(); };
  assert.equal(f(10, 5), 630); assert.equal(f(10, 31), 660); assert.equal(f(23, 45), 0); assert.equal(f(9, 30), 570);
});
test('known codes: nearby only, newest first, no repeats', () => {
  const p = { lat: 51.05, lon: 3.72 }, h = [{ zone: 'A', pos: p, start: 1 }, { zone: 'B', pos: p, start: 3 }, { zone: 'A', pos: p, start: 2 }, { zone: 'C', pos: { lat: 51.2, lon: 4.4 }, start: 9 }];
  assert.deepEqual(L.knownCodes(h, p).map(x => x.zone), ['B', 'A']);
});

const Z = L.loadZones(require('../data/zones.json')), at = (lat, lon) => L.parkingAt(Z, { lat, lon, acc: 5 });
const wed = new Date(2026, 11, 23, 11, 0), sun = new Date(2026, 11, 27, 11, 0);
test('Ghent: outline colour agrees with every meter, and the nearest code is right', () => {
  assert.equal(at(51.03438, 3.71214).meters[0].code, 'GE0468');
  const bad = Z.meters.filter(m => at(m[0], m[1]).rule?.p[0].h !== m[3]); assert.ok(bad.length < Z.meters.length * .03, bad.length + ' differ');
});
test('known places per city', () => {
  assert.equal(at(50.8467, 4.3525).rule.c, 'Brussels'); assert.equal(at(51.2180, 4.4010).rule.c, 'Antwerp'); assert.equal(at(50.46715, 4.86758).rule.c, 'Namur');
});
test('free now: paid zone is free on Sunday, not on Wednesday; unknown days are never called free', () => {
  const r = { p: [{ k: 'paid', t: 'Red', w: [[1, 6, 540, 1080]] }] };
  assert.equal(L.status(r, wed).kind, 'paid'); assert.deepEqual([L.status(r, sun).kind, L.status(r, sun).until], ['freenow', 'tomorrow 9:00']);
  assert.equal(L.status(r, new Date(2026, 11, 23, 18, 0)).kind, 'freenow'); assert.equal(L.status(r, new Date(2026, 11, 26, 20, 0)).until, 'Monday 9:00');
  assert.equal(L.status({ p: [{ k: 'paid', t: 'x' }] }, sun).kind, 'check');
});
test('finder: free results are free, blue results are blue, nearest first', () => {
  for (const [lat, lon] of [[50.8467, 4.3525], [51.0536, 3.7253], [50.6412, 5.5718], [50.4669, 4.8675], [50.4542, 3.9523]]) for (const want of ['free', 'blue']) {
    const r = L.find(Z, { lat, lon }, want, wed, 5); assert.ok(r.every((x, i) => !i || x.metres >= r[i - 1].metres));
    for (const x of r) if (x.rule) assert.ok(want === 'blue' ? x.rule.p.some(p => p.k === 'blue') : ['free', 'freenow'].includes(L.status(x.rule, wed).kind));
  }
});
test('every rule reads cleanly', () => { for (const r of Z.rules) assert.doesNotMatch(L.describe(r) + r.p.map(p => p.t), /undefined|null|NaN/); });
test('wrong codes are caught', () => {
  const gent = towns.find(t => t.nl === 'Gent'), leuven = towns.find(t => t.nl === 'Leuven'), pos = { lat: 51.03438, lon: 3.71214 };
  assert.equal(L.codeWarning(Z, 'ge0468', pos, gent), ''); assert.match(L.codeWarning(Z, 'GE9999', pos, gent), /not in Ghent/);
  assert.match(L.codeWarning(Z, 'GE0256', pos, gent), /km from your car/); assert.match(L.codeWarning(Z, 'GE0468', null, leuven), /Leuven/);
});

/* ---------- prices ---------- */
const rule = (c, t) => Z.rules.find(r => r.c === c && r.p[0].t === t), eur = (r, when, m) => L.quote(r, when, m).eur;
const G = t => rule('Ghent', t), D = (h, m = 0, d = 23, mo = 11) => new Date(2026, mo, d, h, m);
test('Ghent prices follow the 2026 council regulation', () => {
  assert.equal(eur(G('Red zone'), D(11), 60), 4.6); assert.equal(eur(G('Red zone'), D(11), 180), 13.8); assert.equal(L.quote(G('Red zone'), D(11), 240).over, 180);
  assert.equal(eur(G('Red zone'), D(11), 20), 0); assert.equal(L.quote(G('Red zone'), D(11), 15, true).eur, 1.15); assert.equal(eur(G('Red zone'), D(20), 60), 2.2);
  assert.equal(eur(G('Red zone'), D(18), 120), 6.8); // one day hour, one evening hour
  assert.equal(eur(G('Green zone'), D(9), 180), 3.6); assert.equal(eur(G('Green zone'), D(9), 600), 4.2); // day ticket
  assert.equal(eur(G('Yellow zone'), D(18), 120), 2.2); // paid until 19:00 only
});
test('Antwerp, Brussels, Namur, Mons, Liège: published steps', () => {
  const a = rule('Antwerp', 'Red zone'), n = rule('Namur', 'Red zone'), l = rule('Liège', 'Paid parking'), m = rule('Mons', 'Orange zone');
  assert.deepEqual([60, 120, 180].map(x => eur(a, D(11), x)), [2.6, 6.4, 12.8]);
  assert.deepEqual([60, 120, 180, 240].map(x => eur(n, D(10), x)), [1, 3, 6, 9]);
  assert.equal(eur(l, D(8), 600), 6); assert.equal(eur(l, D(12), 60), 1.5); assert.equal(L.quote(l, D(12), 60).paid, 30); assert.ok(!L.quote(l, D(12), 60).exact);
  assert.deepEqual([120, 180].map(x => eur(m, D(10), x)), [0, 1.5]);
  const b = Z.rules.find(r => r.c === 'Brussels' && r.p[0].t === 'Green zone' && !r.p[0].m); assert.equal(eur(b, D(9), 300), 13.6);
  assert.deepEqual([L.quote(a, D(11), 90).eur, L.quote(a, D(11), 90).exact], [6.4, false]);
});
test('holidays count as Sunday', () => {
  for (const [y, m, d] of [[2026, 4, 6], [2026, 5, 14], [2026, 5, 25], [2027, 3, 29], [2026, 12, 25], [2027, 5, 6]]) assert.ok(L.holiday(new Date(y, m - 1, d)), [y, m, d].join('-'));
  assert.equal(L.holiday(D(1)), ''); assert.equal(L.holiday(new Date(2026, 6, 11), 'Namur'), '');
  assert.equal(L.status(rule('Antwerp', 'Red zone'), D(11, 0, 25)).kind, 'freenow'); assert.equal(L.status(G('Red zone'), D(11, 0, 25)).kind, 'paid');
  assert.equal(L.status(rule('Antwerp', 'Red zone'), D(23, 0, 24)).until, 'Saturday 9:00');
});
test('longer never costs less, and no price means no number', () => {
  for (const r of Z.rules) for (const w of [wed, sun, D(17, 40)]) { let last = 0; for (const x of L.prices(r, w)) { assert.ok(x.eur >= last, r.c + r.p[0].t); last = x.eur; } }
  assert.equal(eur(rule('La Louvière', 'Red zone'), wed, 60), null);
});
test('cards read cleanly at any time, and paid zones with prices show one', () => {
  for (const r of Z.rules) for (const w of [wed, sun, D(3), D(18, 50), D(11, 0, 25)]) {
    const c = L.card(r, w); assert.doesNotMatch(JSON.stringify(c.big + c.sub + c.tips), /undefined|null|NaN|\.\d{3}/); assert.ok(c.big && c.sub);
    if (c.kind === 'paid') assert.match(c.big, /€|Free for \d/, r.c + JSON.stringify(r.p) + c.big);
  }
});

/* ---------- languages ---------- */
const I = require('../i18n.js'), fs = require('node:fs'), path = require('node:path'), src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
test('every sentence has Dutch and French, with the same blanks', () => {
  const keys = new Set();
  for (const f of ['app.js', 'logic.js']) for (const m of src(f).matchAll(/\btr\((?:[^()'"`]*\? *)?('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")(?: *: *('(?:[^'\\]|\\.)*'))?/g)) for (const s of [m[1], m[2]]) if (s) keys.add(s.slice(1, -1));
  const html = src('index.html').split('<body>')[1].replace(/<script[^]*?<\/script>|<select id="lang"[^]*?<\/select>/g, '');
  for (const m of html.matchAll(/>([^<>]*[a-z]{2}[^<>]*)</g)) if (m[1].trim() !== 'Honestparking') keys.add(m[1].trim());
  for (const m of html.matchAll(/(?:aria-label|placeholder)="([^"]*[a-z]{2}[^"]*)"/g)) keys.add(m[1]);
  for (const r of Z.rules) for (const p of r.p) { keys.add(p.t); if (p.n) keys.add(p.n); } for (const s of Object.values(Z.src)) keys.add(s[0]);
  assert.ok(keys.size > 200, String(keys.size)); assert.deepEqual([...keys].filter(k => !I.T[k]), []);
  const blanks = s => (s.match(/\{\d\}/g) || []).sort().join();
  for (const [k, v] of Object.entries(I.T)) { assert.equal(v.length, 2, k); for (const s of v) { assert.ok(s, k); assert.equal(blanks(s), blanks(k), k); } }
});
test('cards, prices and warnings in Dutch and French use only translated text', () => {
  const gent = towns.find(t => t.nl === 'Gent'); I.missing.clear();
  for (const [l, big, sub, tip] of [['nl', '€\u00a04,60 voor 1 uur', 'U moet nu betalen.', /U betaalt elke dag van 9:00 tot 23:00/], ['fr', '4,60\u00a0€ pour 1 heure', 'Vous devez payer maintenant.', /Vous payez tous les jours de 9h00 à 23h00/]]) {
    I.set(l); const c = L.card(G('Red zone'), wed); assert.equal(c.big, big); assert.equal(c.sub, sub); assert.match(c.tips.join(' '), tip);
    for (const r of Z.rules) for (const w of [wed, sun, D(3), D(18, 50), D(11, 0, 25)]) { const x = L.card(r, w); assert.doesNotMatch(x.name + x.big + x.sub + x.tips, /\b(the|you|free|hour|hours|Monday|Sunday|until|zone,? evening)\b|undefined|\{\d/, JSON.stringify(x)); }
    assert.match(L.codeWarning(Z, 'GE9999', null, gent), l === 'nl' ? /Gentse/ : /Gand/);
  }
  I.set('en'); assert.deepEqual([...I.missing], []);
});
test("'usually free' is only said in cities whose centre is mapped without gaps", () => {
  const list = src('app.js').match(/const ZONED = \[([^\]]*)\]/)[1].replace(/'/g, '').split(', '), centre = { Gent: [51.051, 3.725], Antwerpen: [51.217, 4.408], Namen: [50.465, 4.865] };
  for (const n of list) for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) assert.ok(at(centre[n][0] + i * .001, centre[n][1] + j * .0016).rule, n);
});
test('ways to pay: every offered app has a real store page, and unknown towns say so', () => {
  for (const t of towns) { const w = L.payWays(t); assert.ok(w.apps.length); for (const a of w.apps) { assert.match(L.appLink(a, false), /^https:\/\/apps\.apple\.com\/be\/app\/id\d{9,10}$/); assert.match(L.appLink(a, true), /^https:\/\/play\.google\.com\/store\//); } }
  const w = n => L.payWays(towns.find(t => t.nl === n));
  assert.ok(w('Gent').known && w('Elsene').known && w('Luik').known && w('Bergen').known && w('Namen').known && w('Antwerpen').known); assert.ok(!w('Leuven').known); assert.ok(!w('Bergen').apps.includes('Seety'));
  const s = { start: 0, end: 36e5, plate: '1ABC234', kind: 'paid' };
  assert.match(L.ics({ ...s, way: 'app', app: 'Seety' }), /Stop your session in Seety/); assert.match(L.ics({ ...s, way: 'meter' }), /paid time runs out/); assert.match(L.ics(s), /Text Q to 4411/);
});

/* ---------- streets ---------- */
const ST = L.loadStreets(src('data/streets.txt'), towns), top = (q, pos) => { const h = L.findStreets(ST, towns, q, pos)[0]; return h ? `${h.s.names[0]}|${h.s.town.nl}|${h.num}` : ''; };
test('streets: all towns, sane places, and searches people really type', () => {
  assert.ok(ST.length > 135000); assert.equal(new Set(ST.map(s => s.town.id)).size, towns.length); assert.ok(ST.every(s => s.names[0] && s.town));
  for (let i = 0; i < ST.length; i += 211) { const s = ST[i]; if (s.lat) { const r = L.locate(towns, s.lat, s.lon, 300); assert.ok(r.town === s.town || r.others.some(o => o.town === s.town), s.names[0] + s.town.nl); } }
  const gent = { lat: 51.05, lon: 3.72 };
  assert.equal(top('Veldstraat 12 Gent'), 'Veldstraat|Gent|12'); assert.equal(top('veldstraat 12, 9000 ghent'), 'Veldstraat|Gent|12'); assert.equal(top('veldstraat', gent), 'Veldstraat|Gent|');
  assert.equal(top('Rue de Fer 38 Namur'), 'Rue de Fer|Namen|38'); assert.equal(top('rue neuve bruxelles').split('|')[1], 'Brussel'); assert.equal(top('nieuwstraat 5 1000'), 'Nieuwstraat|Brussel|5');
  assert.equal(top('meir antwerpen'), 'Meir|Antwerpen|'); assert.equal(top('st pietersnieuwstraat 33 gent'), 'Sint-Pietersnieuwstraat|Gent|33'); assert.equal(top('veldstaat gent'), 'Veldstraat|Gent|');
  assert.match(top('av louise 54', { lat: 50.84, lon: 4.36 }), /^Louizalaan\|(Brussel|Elsene|Sint-Gillis)\|54$/); assert.match(top('eupen aachener strasse 3'), /^Rue d'Aix la Chapelle\|Eupen\|3$/);
  assert.equal(top('place du 20 aout liege').split('|')[1], 'Luik'); assert.equal(top('qqqzzz'), ''); assert.equal(L.findTowns(towns, 'bruges')[0].nl, 'Brugge'); assert.equal(L.findTowns(towns, 'liège')[0].nl, 'Luik');
});
test('house numbers: exact, with a letter, and the closest when unknown', () => {
  const s = L.findStreets(ST, towns, 'Veldstraat Gent')[0].s, line = src('data/addr/44021.txt').split('\n')[s.i], h = n => L.house(s, line, n);
  assert.ok(h('12').exact); assert.ok(L.distance(h('12'), { lat: 51.053263, lon: 3.722089 }) < 3); // checked against the Flemish address service
  assert.equal(h('12 a').exact, true); assert.equal(h('9999').exact, false); assert.equal(h('x'), null);
  let n = 0; for (const t of ['21004', '62063', '11002']) { const lines = src(`data/addr/${t}.txt`).split('\n'), own = ST.filter(x => x.town.id === t); assert.equal(lines.length, own.length); own.forEach((x, i) => { for (const y of L.houses(x, lines[i])) { n++; assert.ok(y.num && L.distance(x, y) < 20000, x.names[0] + y.num); } }); }
  assert.ok(n > 100000);
});
test('meters: numbers sit in their own town, and only confirmed ones are offered as a pay code', () => {
  const m = JSON.parse(src('data/meters.json')).m; assert.ok(m.length > 1500);
  for (const x of m) { const r = L.locate(towns, x[0], x[1], 200); assert.ok([r.town, ...r.others.map(o => o.town)].some(t => t && (t.nl === x[6] || t.region === '04000' && x[6] === 'Brussel')), x.join()); if (x[7]) assert.equal(x[6], 'Brussel'); }
  const z = { ...Z, meters: [...Z.meters, ...m] }; assert.ok(L.parkingAt(z, { lat: 50.85202, lon: 4.36729, acc: 0 }).meters[0].pay); assert.ok(!L.parkingAt(z, { lat: 50.6388, lon: 5.576, acc: 0 }).meters[0].pay);
});

test('daily check: a zone that changes colour is reported, broken data is refused', () => {
  const { changes, broken } = require('../tools/check-update.js'), a = require('../data/zones.json'), b = structuredClone(a);
  assert.deepEqual(changes(a, a, '2027-01-01'), []); assert.equal(broken(a, a), '');
  const g = a.areas.findIndex(x => a.rules[x[0]].s === 'gent' && a.rules[x[0]].p[0].k === 'paid'), blue = a.rules.findIndex(r => r.s === 'gent' && r.p[0].k === 'blue'), was = a.rules[a.areas[g][0]].p[0].t;
  b.areas[g][0] = blue; const c = changes(a, b, '2027-01-01');
  assert.ok(c.some(x => x[2] === was && x[3] === a.rules[blue].p[0].t), JSON.stringify(c));
  b.areas = b.areas.filter(x => a.rules[x[0]].s !== 'bru'); assert.match(broken(a, b), /^bru went from/);
});
test('car parks lie in Belgium and Ghent has police counts per neighbourhood', () => {
  const d = require('../data/parks.json'); assert.ok(d.parks.length > 250);
  const out = d.parks.filter(p => !L.locate(towns, p.y, p.x).town); assert.ok(out.length < 3, JSON.stringify(out));
  assert.ok(d.gent.hoods.find(h => L.inside(h[2], 3.7225, 51.0538))[1] > 20); assert.ok(d.gent.hoods.length >= 25);
});

test('charging points lie in Belgium, with sane power and prices', () => {
  const d = require('../data/chargers.json'); assert.ok(d.c.length > 4000);
  for (const c of d.c) { assert.ok(d.ops[c[4]] && d.src[c[5]] && c[2] >= 0 && c[2] <= 1000 && c[8] >= 0 && c[8] < 3 && c[9] < 10, JSON.stringify(c)); }
  const out = d.c.filter((c, i) => i % 9 === 0 && !L.locate(towns, c[0], c[1]).town); assert.ok(out.length < 6, JSON.stringify(out));
  for (const o of d.ops) assert.ok(!o[1] || /^https:/.test(o[1]), o);
});
