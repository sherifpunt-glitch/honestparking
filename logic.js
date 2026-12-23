// Pure logic: no DOM, so `node --test` can check it.
(function (root) {
  const I = typeof module !== 'undefined' ? require('./i18n.js') : root.I18N, tr = I.tr;
  const R = 6371000, rad = Math.PI / 180;

  // Decode the TopoJSON into one list of rings per municipality.
  function loadTowns(topo) {
    const { scale: s, translate: t } = topo.transform;
    const arcs = topo.arcs.map(a => { let x = 0, y = 0; return a.map(p => [(x += p[0]) * s[0] + t[0], (y += p[1]) * s[1] + t[1]]); });
    const ring = ids => ids.flatMap((i, k) => { const a = i < 0 ? [...arcs[~i]].reverse() : arcs[i]; return k ? a.slice(1) : a; });
    return topo.m.map(g => {
      const rings = (g.t === 'Polygon' ? [g.a] : g.a).flat().map(ring), b = [180, 90, -180, -90];
      for (const r of rings) for (const [x, y] of r) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
      const name = g.nl === g.fr ? g.nl : g.r === '04000' ? `${g.fr} / ${g.nl}` : g.r === '02000' ? g.nl : g.fr;
      return { id: g.n, name, nl: g.nl, fr: g.fr, region: g.r, rings, box: b };
    });
  }
  const inside = (rings, x, y) => {
    let c = false;
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [a, b] = r[i], [d, e] = r[j];
      if (b > y !== e > y && x < (d - a) * (y - b) / (e - b) + a) c = !c;
    }
    return c;
  };
  // Metres from a point to the nearest edge of a town (flat approximation, fine at this scale).
  function edge(town, lat, lon) {
    const kx = R * rad * Math.cos(lat * rad), ky = R * rad; let best = Infinity;
    for (const r of town.rings) for (let i = 1; i < r.length; i++) {
      const ax = (r[i - 1][0] - lon) * kx, ay = (r[i - 1][1] - lat) * ky, dx = (r[i][0] - lon) * kx - ax, dy = (r[i][1] - lat) * ky - ay;
      const l = dx * dx + dy * dy, u = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0;
      best = Math.min(best, Math.hypot(ax + u * dx, ay + u * dy));
    }
    return best;
  }
  // Which town is this, and which other towns might it be given the GPS error?
  function locate(towns, lat, lon, accuracy = 0) {
    const reach = Math.min(Math.max(accuracy, 0), 5000) + 30; // borders are stored to about 30 m
    const px = reach / (R * rad * Math.cos(lat * rad)), py = reach / (R * rad);
    const near = towns.filter(t => lon > t.box[0] - px && lon < t.box[2] + px && lat > t.box[1] - py && lat < t.box[3] + py);
    const town = near.find(t => inside(t.rings, lon, lat)) || null;
    const others = near.filter(t => t !== town).map(t => ({ town: t, metres: edge(t, lat, lon) })).filter(o => o.metres <= reach).sort((a, b) => a.metres - b.metres);
    return { town, others };
  }
  function distance(a, b) {
    const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const clean = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Current Belgian series: digit, three letters, three digits. Older and personalised plates differ, so this only warns.
  const standardPlate = p => /^[1-9][A-Z]{3}\d{3}$/.test(clean(p));
  const showPlate = p => standardPlate(p) ? clean(p).replace(/^(.)(...)(...)$/, '$1-$2-$3') : clean(p);
  const smsStart = (zone, plate) => `${clean(zone)} ${clean(plate)}`;
  const smsLink = body => `sms:4411?&body=${encodeURIComponent(body)}`; // "?&" is read by both iOS and Android
  // Ways to pay on the street, from the cities' own pages (December 2026):
  // parking.brussels/en/park-your-car/pay-your-parking, slimnaarantwerpen.be/en/onstreet/sms-app, namur.be (6 nouvelles applications),
  // stad.gent (parkeren-op-straat-betalen-automaat-gsm), liege.be (stationnement-payant-sur-voirie), mons.be (parkings-payants-en-voirie).
  // `also` lists accepted apps whose store page we did not verify, so they get no link. The 4411 app is moving to EasyPark; the 4411 text stays.
  const PAY = {
    Brussels: { apps: ['EasyPark', 'Seety', 'Indigo Neo'], also: ['Autlo', 'Cogo'] },
    Gent: { apps: ['EasyPark', 'Seety', 'Indigo Neo', 'Yellowbrick'], also: ['ParkD', 'Xparc'], meter: 'card' },
    Antwerpen: { apps: ['EasyPark', 'Seety', 'Yellowbrick'], also: ['ParkD'], meter: 'card' },
    Namen: { apps: ['EasyPark', 'Seety', 'Indigo Neo', 'Yellowbrick'], also: ['Xparc'] },
    Luik: { apps: ['EasyPark', 'Seety', 'Yellowbrick'], also: [], meter: 'coins' },
    Bergen: { apps: ['EasyPark', 'Yellowbrick'], also: [], meter: 'bank' },
  };
  const payWays = town => { const w = town && PAY[town.region === '04000' ? 'Brussels' : town.nl]; return w ? { known: true, ...w } : { known: false, apps: ['EasyPark', 'Seety', 'Indigo Neo', 'Yellowbrick'], also: [] }; };
  // Store pages: they show Open when the app is installed, and never lead to a copycat app.
  const APPLE = { EasyPark: 449594317, Seety: 1138482208, 'Indigo Neo': 1109398417, Yellowbrick: 394867179 };
  const appLink = (app, android) => android ? app === 'Seety' ? 'https://play.google.com/store/apps/details?id=com.sparks' : `https://play.google.com/store/search?c=apps&q=${encodeURIComponent(app + ' parking')}` : `https://apps.apple.com/be/app/id${APPLE[app]}`;
  // Parking disc: the arrow goes on the half-hour mark that follows arrival.
  function discTime(d) { const x = new Date(d); x.setSeconds(0, 0); const m = x.getMinutes(); x.setMinutes(m === 0 || m === 30 ? m : m < 30 ? 30 : 60); return x; }
  // Zone codes this person used close by before, newest first, one line per code.
  function knownCodes(history, pos, within = 200) {
    const seen = new Set();
    return history.filter(h => h.zone && h.pos && pos && distance(h.pos, pos) <= within).sort((a, b) => b.start - a.start).filter(h => !seen.has(h.zone) && seen.add(h.zone));
  }
  // Unpack data/zones.json: areas (outlines), lines (street sides) and spots (grouped spaces), each pointing to a rule.
  function loadZones(d) {
    const ring = e => { const r = []; let x = 0, y = 0; for (let i = 0; i < e.length; i += 2) r.push([(x += e[i]) / 1e5, (y += e[i + 1]) / 1e5]); return r; };
    const shape = (type, ri, rings, extra) => { const box = [180, 90, -180, -90]; for (const r of rings) for (const [x, y] of r) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); } return { type, rule: d.rules[ri], rings, box, ...extra }; };
    return { ...d, shapes: [...d.areas.map(a => shape('area', a[0], a[1].map(ring))), ...d.lines.map(l => shape('line', l[0], [ring(l[1])])), ...d.spots.map(s => shape('spot', s[0], [[[s[1] / 1e5, s[2] / 1e5]]], { places: s[3], street: s[4] }))],
      sites: d.sites.map(s => ({ kind: s[0], name: s[1], lon: s[2], lat: s[3], src: s[4], free: !!s[5], places: s[6] })) };
  }
  // Nearest point of a shape, and how far away it is. Zero metres means you are inside it.
  function nearest(s, pos) {
    if (s.type === 'area' && inside(s.rings, pos.lon, pos.lat)) return { metres: 0, lat: pos.lat, lon: pos.lon };
    const kx = R * rad * Math.cos(pos.lat * rad), ky = R * rad; let best = { metres: Infinity };
    for (const r of s.rings) for (let i = 0; i < r.length; i++) {
      const p = r[Math.max(0, i - 1)], ax = (p[0] - pos.lon) * kx, ay = (p[1] - pos.lat) * ky, dx = (r[i][0] - pos.lon) * kx - ax, dy = (r[i][1] - pos.lat) * ky - ay;
      const l = dx * dx + dy * dy, u = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l)) : 0, x = ax + u * dx, y = ay + u * dy, m = Math.hypot(x, y);
      if (m < best.metres) best = { metres: m, lat: pos.lat + y / ky, lon: pos.lon + x / kx };
    }
    return best;
  }
  const boxGap = (b, pos) => { const kx = R * rad * Math.cos(pos.lat * rad), ky = R * rad; return Math.hypot(Math.max(b[0] - pos.lon, 0, pos.lon - b[2]) * kx, Math.max(b[1] - pos.lat, 0, pos.lat - b[3]) * ky); };
  const within = (z, pos, m) => z.shapes.filter(s => boxGap(s.box, pos) <= m).map(s => ({ s, ...nearest(s, pos) })).filter(o => o.metres <= m).sort((a, b) => a.metres - b.metres);

  const DAY = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const clock = m => `${Math.floor(m / 60)}${I.lang === 'fr' ? 'h' : ':'}${String(m % 60).padStart(2, '0')}`;
  const hours = w => w.map(([a, b, s, e]) => `${a === 1 && b === 7 ? tr('every day') : a === b ? tr('{0}|day', tr(DAY[a])) : tr('{0} to {1}|days', tr(DAY[a]), tr(DAY[b]))} ${s === 0 && e === 1440 ? tr('all day') : tr('{0} to {1}|hours', clock(s), clock(e))}`).join(`, ${tr('and')} `);
  // Join hours that touch, and say the days once: [[1,6,9-18],[1,6,18-21]] reads as Monday to Saturday 9:00 to 21:00.
  function allHours(w) {
    const days = new Map();
    for (const [a, b, s, e] of [...w].sort((x, y) => x[0] - y[0] || x[2] - y[2])) { const k = a + '-' + b, l = days.get(k) || [], z = l[l.length - 1]; if (z && z[3] >= s) z[3] = Math.max(z[3], e); else l.push([a, b, s, e]); days.set(k, l); }
    return [...days.values()].map(l => [hours([l[0]]), ...l.slice(1).map(x => tr('{0} to {1}|hours', clock(x[2]), clock(x[3])))].join(` ${tr('and')} `)).join(`, ${tr('and')} `);
  }
  const whole = h => tr(h === 1 ? '{0} hour' : '{0} hours', h), span = m => [m >= 60 && whole(Math.floor(m / 60)), m % 60 && tr('{0} minutes', m % 60)].filter(Boolean).join(' ');
  // Belgian public holidays. The city rules count them as a Sunday; Ghent and Antwerp add 11 July.
  const holidays = {};
  function holiday(d, city) {
    const y = d.getFullYear(), k = `${d.getMonth() + 1}-${d.getDate()}`;
    if (!holidays[y]) {
      const a = y % 19, b = Math.floor(y / 100), c = y % 100, e = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30, l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - e - c % 4) % 7, m = Math.floor((a + 11 * e + 22 * l) / 451), n = e + l - 7 * m + 114;
      const move = x => { const t = new Date(y, Math.floor(n / 31) - 1, n % 31 + 1 + x); return `${t.getMonth() + 1}-${t.getDate()}`; }; // Easter plus x days
      holidays[y] = { '1-1': 'New Year', [move(1)]: 'Easter Monday', '5-1': 'Labour Day', [move(39)]: 'Ascension Day', [move(50)]: 'Whit Monday', '7-21': 'the National Holiday', '8-15': 'Assumption Day', '11-1': "All Saints' Day", '11-11': 'Armistice Day', '12-25': 'Christmas Day' };
    }
    return holidays[y][k] || (k === '7-11' && (city === 'Ghent' || city === 'Antwerp') ? 'the Flemish holiday' : '');
  }
  const weekday = d => (d.getDay() + 6) % 7 + 1, dayFor = (rule, d) => holiday(d, rule.c) ? 7 : weekday(d);
  const partAt = (rule, day, m) => rule.p.find(p => p.w && p.w.some(([a, b, s, e]) => day >= a && day <= b && m >= s && m < e));
  // What applies at a moment: { kind, part, until, at }. kind 'check' = the source gives no days, so never call it free.
  function status(rule, when) {
    const p0 = rule.p[0];
    if (p0.k === 'free') return { kind: 'free', part: p0 };
    if (!p0.w) return { kind: 'check', part: p0 };
    const m0 = when.getHours() * 60 + when.getMinutes(), now = partAt(rule, dayFor(rule, when), m0);
    if (now) return { kind: now.k, part: now };
    for (let i = 0; i < 12; i++) {
      const date = new Date(when.getFullYear(), when.getMonth(), when.getDate() + i), d = dayFor(rule, date);
      const starts = rule.p.flatMap(p => p.w || []).filter(([a, b, s]) => d >= a && d <= b && (i || s > m0)).map(w => w[2]);
      if (starts.length) { const s = Math.min(...starts); date.setHours(0, s); return { kind: 'freenow', part: partAt(rule, d, s), at: +date, until: i === 0 ? clock(s) : i === 1 ? tr('tomorrow {0}', clock(s)) : `${tr(DAY[weekday(date)])} ${clock(s)}` }; }
    }
    return { kind: 'check', part: p0 };
  }
  // Price of n paid minutes. exact is false when the source has no price for this length: then it is the next step up.
  function cost(p, n, paying) {
    if (!paying && p.f && n <= p.f) return { eur: 0, exact: true, ticket: true };
    if (!p.c) return null;
    const { s = [], h, d, pm } = p.c, step = s.find(x => x[0] >= n), last = s[s.length - 1] || [0, 0]; let r;
    if (step) r = { eur: step[1], exact: step[0] === n || !step[1] };
    else if (h) { const u = (n - last[0]) / 60; r = { eur: last[1] + (pm ? u : Math.ceil(u)) * h, exact: pm || Number.isInteger(u) }; }
    if (d && (!r || r.eur >= d)) r = { eur: d, exact: true, day: true };
    return r ? { ...r, eur: Math.round(r.eur * 100) / 100 } : null;
  }
  // Price of a whole stay, minute by minute through the paid hours. eur is null when the source has no price for it.
  // over = the longest stay that is broken, in minutes; paid = minutes that count.
  function quote(rule, start, mins, paying) { // paying: a paid session is running, so the free ticket does not count
    const seen = new Map(), t = new Date(start), out = { eur: 0, exact: true, paid: 0, over: 0, closed: false, disc: false };
    let day = -1, dn; const p0 = rule.p[0];
    for (let i = 0; i < mins; i++) {
      if (t.getDate() !== day) { day = t.getDate(); dn = dayFor(rule, t); }
      const p = p0.w ? partAt(rule, dn, t.getHours() * 60 + t.getMinutes()) : p0;
      if (p && p.k !== 'free') { const k = day + '/' + rule.p.indexOf(p), g = seen.get(k) || { p, n: 0 }; g.n++; seen.set(k, g); }
      t.setTime(+t + 6e4);
    }
    for (const { p, n } of seen.values()) {
      if (p.m && n > p.m) out.over = p.m;
      if (p.k === 'closed') out.closed = true; else if (p.k === 'blue') out.disc = true;
      else if (p.k === 'paid') { const c = cost(p, n, paying); out.paid += n; if (!c) out.eur = null; else if (out.eur !== null) { out.eur = Math.round((out.eur + c.eur) * 100) / 100; out.exact = out.exact && c.exact; out.ticket = out.ticket || c.ticket; out.day = c.day; } }
    }
    return out;
  }
  // Rows for the price list, for someone who arrives at `start`.
  function prices(rule, start) {
    const rows = [30, 60, 120, 180, 240, 300, 480, 600].map(m => ({ mins: m, ...quote(rule, start, m) })).filter(r => r.paid && r.eur !== null && !r.over && !r.closed);
    return rows.filter((r, i) => i < 5 || r.eur !== rows[i - 1].eur);
  }
  const money = I.money, note = p => p.n ? tr(p.n) : '';
  // Fines come as '€48' or '€40 a day'.
  const fine = x => { const n = +x.match(/[\d.]+/)[0], m = I.money(n, Number.isInteger(n) ? 0 : 2); return x.endsWith(' a day') ? tr('{0} a day', m) : m; };
  // Everything the price card says about one place, in plain words. where = { rule, other } from parkingAt.
  function card(rule, when) {
    const st = status(rule, when), p = st.part, start = st.at || +when, hol = holiday(when, rule.c), o = { hue: rule.p[0].h, kind: st.kind, name: tr(p.t), start, rows: [], tips: [] };
    const max = p.m ? tr('You can stay {0} at most.', span(p.m)) : '';
    const paid = () => {
      o.rows = prices(rule, start); const free = [...o.rows].reverse().find(r => r.eur === 0 && !r.ticket), hour = o.rows.find(r => r.mins === 60) || o.rows[0];
      return free ? tr('Free for {0}, if you register', span(free.mins)) : hour ? tr('{0} for {1}', hour.exact ? money(hour.eur) : tr('Up to {0}', money(hour.eur)), span(hour.mins)) : '';
    };
    if (st.kind === 'free') { o.big = tr('Free'); o.sub = tr('You do not have to pay here.'); }
    else if (st.kind === 'closed') { o.big = tr('Do not park here'); o.sub = note(p); }
    else if (st.kind === 'check') {
      o.big = p.k === 'blue' ? tr('Free with a blue disc') : p.k === 'ticket' ? tr('Free with a ticket') : p.k === 'closed' ? tr('Do not park here') : tr('You have to pay here');
      o.sub = p.k === 'closed' ? note(p) : p.k === 'paid' ? tr('The city does not publish the price as open data. Look at the parking meter.') : tr('The days and hours are on the sign.');
    }
    else if (st.kind === 'freenow') {
      o.big = tr('Free now'); o.sub = tr('Free until {0}.', st.until) + ' '; const x = p.k === 'paid' ? paid() : '';
      o.sub += p.k === 'paid' ? (x ? tr('After that: {0}.', x[0].toLowerCase() + x.slice(1)) : tr('After that you pay.')) : p.k === 'blue' ? tr('After that you need your blue disc.') : p.k === 'closed' ? tr('After that you may not park here.') : tr('After that you need a free ticket.');
    }
    else if (st.kind === 'blue') { o.big = tr('Free with a blue disc'); o.sub = tr('Put your parking disc behind the windscreen.'); }
    else if (st.kind === 'ticket') { o.big = tr('Free for {0}', span(p.m)); o.sub = note(p) || tr('Take a free ticket at the meter.'); }
    else { o.big = paid() || tr('You have to pay here'); o.sub = o.rows.some(r => r.eur === 0 && !r.ticket) ? tr('After that you pay.') : tr('You have to pay now.'); if (!o.rows.length) o.sub += ' ' + tr('The price is on the meter.'); }
    if (p.k !== 'closed') { if (max) o.tips.push(max); if (p.k === 'paid' && p.f) o.tips.push(tr('Only staying {0}? That is free, but you still need a ticket.', span(p.f))); }
    for (const q of rule.p) if (q !== p && q.k === 'paid' && q.c && q.w && (q.t !== p.t || q.w[0][2] !== p.w[0][2])) { const c = cost(q, 60); if (c) o.tips.push(tr('Other price {0}: {1} for 1 hour.', hours(q.w), money(c.eur))); }
    if (p.w && p.k !== 'closed') { const h = allHours(rule.p.filter(q => q.k === p.k && q.w).flatMap(q => q.w)); o.tips.push(p.k === 'paid' ? tr('You pay {0}. Outside these hours it is free.', h) : tr('This applies {0}. Outside these hours it is free.', h)); }
    if (p.n && o.sub !== note(p) && p.k !== 'closed') o.tips.push(note(p));
    if (rule.ev) o.tips.push(tr('Other rules can apply during events.'));
    if (hol) o.tips.push(tr('Today is {0}. We count it as a Sunday, so check the sign.', tr(hol)));
    if (p.x) o.tips.push(tr('Not paid, no disc or too long: {0}.', fine(p.x)));
    return o;
  }
  function describe(rule) {
    return rule.p.map(p => [p.w && `${p.k === 'blue' ? 'Disc needed' : p.k === 'closed' ? 'Applies' : p.k === 'ticket' ? 'Ticket needed' : 'Paid'} ${allHours(p.w)}.`, p.m && `Longest stay ${span(p.m)}.`, p.n].filter(Boolean).join(' ')).filter((t, i, a) => a.indexOf(t) === i).map((t, i, a) => a.length > 1 && rule.p[i] ? `${rule.p[i].t}: ${t}` : t).join(' ') + (rule.ev ? ' Extra event parking rules can apply here.' : '');
  }
  // What the official data says about a spot, plus different rules close enough to be confused with.
  function parkingAt(z, pos, wide = 0) {
    const reach = Math.min(Math.max(pos.acc || 0, 25), 150), all = within(z, pos, reach), hit = all.find(o => o.metres <= (o.s.type === 'area' ? 0 : o.s.type === 'line' ? 15 : 30));
    const rule = hit ? hit.s.rule : null, name = r => r.p[0].t;
    // Parking strips are often drawn beside the road: when you are between them, `near` is the closest one.
    const close = rule ? null : all[0] || (wide && within(z, pos, wide)[0]), near = close ? close.s.rule : null;
    return { rule, near, other: [...new Set(all.map(o => o.s.rule).filter(r => r !== rule && (!rule || name(r) !== name(rule) || describe(r) !== describe(rule))).map(name))],
      meters: z.meters.filter(m => Math.abs(m[0] - pos.lat) < .005 && Math.abs(m[1] - pos.lon) < .005).map(m => ({ lat: m[0], lon: m[1], code: m[2], z: m[3], address: I.lang === 'nl' && m[5] || m[4], town: m[6] || 'Gent', pay: !m[6] || !!m[7], metres: distance(pos, { lat: m[0], lon: m[1] }) })).filter(m => m.metres <= 250).sort((a, b) => a.metres - b.metres) };
  }
  // Nearest places to park. want: 'free' (free now), 'blue' or 'site' (park and ride, carpool).
  function find(z, pos, want, when, km = 2) {
    if (want === 'site') return z.sites.filter(s => s.kind !== 'park').map(s => ({ site: s, lat: s.lat, lon: s.lon, metres: distance(pos, s) })).sort((a, b) => a.metres - b.metres).slice(0, 8);
    const st = new Map(), get = r => st.get(r) || (st.set(r, status(r, when)), st.get(r)), out = [];
    const ok = r => want === 'blue' ? r.p.some(p => p.k === 'blue') : ['free', 'freenow'].includes(get(r).kind) && r.p[0].k !== 'closed' && !(r.ev && get(r).kind === 'freenow');
    const list = within({ shapes: z.shapes.filter(s => ok(s.rule)) }, pos, km * 1000).map(o => ({ rule: o.s.rule, status: get(o.s.rule), street: o.s.street, lat: o.lat, lon: o.lon, metres: o.metres }));
    if (want === 'free') list.push(...z.sites.filter(s => s.free).map(s => ({ site: s, lat: s.lat, lon: s.lon, metres: distance(pos, s) })).filter(s => s.metres <= km * 1000));
    // One line per area: skip hits right next to one already listed with the same rule.
    for (const o of list.sort((a, b) => a.metres - b.metres)) if (out.length < 8 && !out.some(x => x.rule === o.rule && !x.site && !o.site && distance(x, o) < 200)) out.push(o);
    return out;
  }
  // Does a typed Ghent code fit the place? Returns a warning or ''.
  function codeWarning(zones, code, pos, town) {
    code = clean(code);
    const m = zones.meters.find(x => x[2] === code && !x[6]); // Ghent's own list
    if (town && town.nl === 'Gent' && !m) return tr("{0} is not in Ghent's list of meters. Read it again.", code);
    if (m && town && town.nl !== 'Gent') return tr('{0} is a meter in Ghent, but your car is in {1}.', code, I.town(town));
    if (m && pos && pos.lat) { const d = distance(pos, { lat: m[0], lon: m[1] }); if (d > 400 + (pos.acc || 0)) return tr('{0} is the meter at {1}, {2} from your car.', code, m[4], d > 1000 ? I.num((d / 1000).toFixed(1)) + ' km' : Math.round(d / 10) * 10 + ' m'); }
    return '';
  }
  function ics(s) {
    const f = t => new Date(t).toISOString().replace(/[-:]|\.\d+/g, '');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Honestparking//EN', 'BEGIN:VEVENT', `UID:${s.start}@honestparking`, `DTSTAMP:${f(s.start)}`, `DTSTART:${f(s.end)}`, `DTEND:${f(s.end + 3e5)}`,
      `SUMMARY:${tr('Back at the car: {0}', showPlate(s.plate))}`, `DESCRIPTION:${s.kind === 'paid' && s.way === 'app' ? tr('Stop your session in {0}.', s.app) : s.kind === 'paid' && s.way === 'meter' ? tr('Your paid time runs out.') : s.kind === 'paid' ? tr('Text Q to 4411 to stop paying.') : s.kind === 'blue' ? tr('Your parking disc runs out.') : ''}`,
      'BEGIN:VALARM', 'TRIGGER:-PT10M', 'ACTION:DISPLAY', `DESCRIPTION:${tr('Parking ends in 10 minutes')}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  }
  /* ---------- streets: the official BeSt address register, see tools/build-streets.py ---------- */
  const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/œ/g, 'oe').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();
  function loadStreets(text, towns) {
    const list = []; let town, y, x, i;
    for (const line of text.split('\n')) {
      if (line[0] === '#') { town = towns.find(t => t.id === line.slice(1)); y = x = i = 0; continue; }
      const [a, b, post, part, at] = line.split('|'), s = { names: b ? [a, b] : [a], post, part: part || '', town, i: i++, key: ' ' + fold(a) + (b ? ' / ' + fold(b) : '') };
      if (at) { const [dy, dx] = at.split(','); y += +dy; x += +dx; s.lat = y / 1e5; s.lon = x / 1e5; }
      list.push(s);
    }
    return list;
  }
  // Brussels names are stored Dutch first, the German-speaking towns French or German first.
  const streetLabel = s => s.names[1] && s.town.region === '04000' && I.lang !== 'nl' ? s.names[1] : s.names[0];
  const ALSO = { Gent: 'ghent', Antwerpen: 'antwerp', Brugge: 'bruges', Brussel: 'brussels', Oostende: 'ostend', Leuven: 'louvain' }, SHORT = { st: ['sint', 'saint'], ste: ['sainte'], bd: ['boulevard'], bld: ['boulevard'], ave: ['avenue'], ch: ['chaussee'], 11: ['elf', 'onze'], chee: ['chaussee'], stwg: ['steenweg'] };
  const townKey = t => t.key || (t.key = ' ' + fold([t.nl, t.fr, ALSO[t.nl] || '', t.region === '04000' ? 'brussel bruxelles brussels' : ''].join(' ')));
  // One wrong, missing, extra or swapped letter at most.
  function close1(a, b) {
    let i = 0; while (i < a.length && a[i] === b[i]) i++;
    const x = a.slice(i), y = b.slice(i), pre = (p, q) => q.startsWith(p) || p.length - q.length === 1 && p.startsWith(q);
    return pre(x.slice(1), y.slice(1)) || pre(x, y.slice(1)) || pre(x.slice(1), y) || (x[0] === y[1] && x[1] === y[0] && pre(x.slice(2), y.slice(2)));
  }
  // "Veldstraat 12 Gent" in any order. Every word must fit the street, the town or the postcode; one number may be the house number.
  function findStreets(list, towns, q, pos, max = 6) {
    const words = fold(q.replace(/(\d)\s*[-/]\s*\d+/, '$1')).split(' ').filter(Boolean); if (!words.length || words.join('').length < 2) return [];
    const has = (key, w) => key.includes(' ' + w) || !!SHORT[w] && SHORT[w].some(v => key.includes(' ' + v + ' ') || key.includes(' ' + v));
    const run = near => {
      const fits = (key, w) => has(key, w) || near && w.length > 4 && !/\d/.test(w) && key.split(' ').some(k => k.length > 3 && close1(w, k)), out = [];
      // Most words miss: look at each town once, and at the rare word first.
      const inTown = new Map(towns.map(t => [t, words.map(w => fits(townKey(t), w))]));
      const order = words.map((w, i) => i).sort((a, b) => words[b].length - words[a].length);
      next: for (const s of list) {
        const T = inTown.get(s.town); let num = '', name = 0, place = 0, first = false;
        for (const i of order) {
          const w = words[i];
          if (fits(s.key, w)) { name++; if (near || s.key.startsWith(' ' + w) || s.key.includes('/ ' + w)) first = true; } else if (T[i] || s.post === w || s.part && fits(' ' + fold(s.part), w)) place++;
          else if (/^\d{1,4}[a-z]{0,2}$/.test(w) && !num && words.length > 1) num = w.toUpperCase(); else continue next;
        }
        if (!name) continue;
        const full = s.key.split(' / ').some(k => k.trim().split(' ').length <= name && words.some(w => { const end = k.trim().split(' ').pop(); return end === w || near && w.length > 4 && Math.abs(end.length - w.length) < 2 && close1(w, end); }));
        const km = pos && pos.lat && s.lat ? distance(pos, s) / 1000 : 300;
        out.push({ s, num, score: (full ? 0 : 40) + (first ? 0 : 25) + (s.lat ? 0 : 30) - place * 20 + (num && name === 0 ? 50 : 0) + Math.min(60, km < 1 ? km : 6 + 12 * Math.log10(km)) });
      }
      return out.sort((a, b) => a.score - b.score || a.s.names[0].length - b.s.names[0].length).slice(0, max);
    };
    const hit = run(false); return hit.length ? hit : run(true);
  }
  const findTowns = (towns, q) => { const k = fold(q); return k.length < 2 ? [] : towns.filter(t => (' ' + [t.nl, t.fr, ALSO[t.nl] || ''].map(fold).join(' | ')).split(' | ').some(n => n.trim().startsWith(k))).sort((a, b) => a.nl.length - b.nl.length).slice(0, 2); };
  // One line of data/addr/<town>.txt: "12,dy,dx;…", each relative to the last. No number means the last one plus 2.
  function houses(s, line) {
    const out = []; let y = Math.round(s.lat * 1e5), x = Math.round(s.lon * 1e5), last = 0;
    if (line) for (const p of line.split(';')) { const [n, dy, dx] = p.split(','), num = n || String(last + 2); y += +dy; x += +dx; last = +num; out.push({ num, lat: y / 1e5, lon: x / 1e5 }); }
    return out;
  }
  // The house asked for, or else the closest number, on the same side of the street when there is one.
  function house(s, line, want) {
    const all = houses(s, line), w = String(want).toUpperCase().replace(/[^A-Z0-9]/g, ''), n = parseInt(w, 10), v = h => parseInt(h.num, 10);
    const hit = all.find(h => h.num.replace(/[^A-Z0-9]/g, '') === w) || all.find(h => v(h) === n); if (hit) return { ...hit, exact: true };
    if (!all.length || !(n > 0)) return null;
    const cost = h => Math.abs(v(h) - n) + ((v(h) - n) % 2 ? 6 : 0); return { ...all.reduce((a, b) => cost(b) < cost(a) ? b : a), exact: false };
  }
  const api = { nearest, inside, fold, loadStreets, streetLabel, findStreets, findTowns, houses, house, loadTowns, locate, distance, clean, standardPlate, showPlate, smsStart, smsLink, payWays, appLink, discTime, knownCodes, ics, loadZones, status, describe, holiday, cost, quote, prices, card, money, parkingAt, find, codeWarning, span };
  if (typeof module !== 'undefined') module.exports = api; else root.Logic = api;
})(this);
