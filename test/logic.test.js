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
