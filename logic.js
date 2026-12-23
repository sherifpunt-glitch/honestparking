// Pure logic: no DOM, so `node --test` can check it.
(function (root) {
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
  const clock = m => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  const hours = w => w.map(([a, b, s, e]) => `${a === 1 && b === 7 ? 'every day' : a === b ? DAY[a] : `${DAY[a]} to ${DAY[b]}`} ${s === 0 && e === 1440 ? 'all day' : `${clock(s)} to ${clock(e)}`}`).join(', and ');
  const span = m => m % 60 ? (m < 60 ? `${m} minutes` : `${m / 60} hours`) : `${m / 60} hour${m === 60 ? '' : 's'}`;
  // What applies at a moment: { kind, part, until }. kind 'check' = the source gives no days, so never call it free.
  function status(rule, when) {
    const p0 = rule.p[0];
    if (p0.k === 'free') return { kind: 'free', part: p0 };
    if (!p0.w) return { kind: 'check', part: p0 };
    const at = (d, m) => rule.p.find(p => p.w && p.w.some(([a, b, s, e]) => d >= a && d <= b && m >= s && m < e));
    const d0 = (when.getDay() + 6) % 7 + 1, m0 = when.getHours() * 60 + when.getMinutes(), now = at(d0, m0);
    if (now) return { kind: now.k, part: now };
    for (let i = 0; i < 8; i++) {
      const d = (d0 - 1 + i) % 7 + 1, starts = rule.p.flatMap(p => p.w || []).filter(([a, b, s]) => d >= a && d <= b && (i || s > m0)).map(w => w[2]);
      if (starts.length) { const s = Math.min(...starts); return { kind: 'freenow', part: at(d, s), until: `${i === 0 ? '' : i === 1 ? 'tomorrow ' : DAY[d] + ' '}${clock(s)}` }; }
    }
    return { kind: 'check', part: p0 };
  }
  function describe(rule) {
    return rule.p.map(p => [p.w && `${p.k === 'blue' ? 'Disc needed' : p.k === 'closed' ? 'Applies' : p.k === 'ticket' ? 'Ticket needed' : 'Paid'} ${hours(p.w)}.`, p.m && !/Longest stay:/.test(p.n || '') && `Longest stay ${span(p.m)}.`, p.k === 'paid' && p.f && `First ${p.f} minutes free.`, p.e && `Price: ${p.e}.`, p.x && `Penalty ${p.x}.`, p.n].filter(Boolean).join(' ')).filter((t, i, a) => a.indexOf(t) === i).map((t, i, a) => a.length > 1 && rule.p[i] ? `${rule.p[i].t}: ${t}` : t).join(' ') + (rule.ev ? ' Extra event parking rules can apply here.' : '');
  }
  // What the official data says about a spot, plus different rules close enough to be confused with.
  function parkingAt(z, pos) {
    const reach = Math.min(Math.max(pos.acc || 0, 25), 150), all = within(z, pos, reach), hit = all.find(o => o.metres <= (o.s.type === 'area' ? 0 : o.s.type === 'line' ? 15 : 30));
    const rule = hit ? hit.s.rule : null, name = r => r.p[0].t;
    return { rule, other: [...new Set(all.map(o => o.s.rule).filter(r => r !== rule && (!rule || name(r) !== name(rule) || describe(r) !== describe(rule))).map(name))],
      meters: z.meters.filter(m => Math.abs(m[0] - pos.lat) < .005 && Math.abs(m[1] - pos.lon) < .005).map(m => ({ lat: m[0], lon: m[1], code: m[2], z: m[3], address: m[4], metres: distance(pos, { lat: m[0], lon: m[1] }) })).filter(m => m.metres <= 250).sort((a, b) => a.metres - b.metres) };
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
    const m = zones.meters.find(x => x[2] === code);
    if (town && town.nl === 'Gent' && !m) return `${code} is not in Ghent's list of meters. Read it again.`;
    if (m && town && town.nl !== 'Gent') return `${code} is a meter in Ghent, but your car is in ${town.name}.`;
    if (m && pos && pos.lat) { const d = distance(pos, { lat: m[0], lon: m[1] }); if (d > 400 + (pos.acc || 0)) return `${code} is the meter at ${m[4]}, ${d > 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d / 10) * 10 + ' m'} from your car.`; }
    return '';
  }
  function ics(s) {
    const f = t => new Date(t).toISOString().replace(/[-:]|\.\d+/g, '');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Parkcheck//EN', 'BEGIN:VEVENT', `UID:${s.start}@parkcheck`, `DTSTAMP:${f(s.start)}`, `DTSTART:${f(s.end)}`, `DTEND:${f(s.end + 3e5)}`,
      `SUMMARY:Back at the car: ${showPlate(s.plate)}`, s.kind === 'paid' ? 'DESCRIPTION:Text Q to 4411 to stop paying.' : 'DESCRIPTION:Your parking disc runs out.',
      'BEGIN:VALARM', 'TRIGGER:-PT10M', 'ACTION:DISPLAY', 'DESCRIPTION:Parking ends in 10 minutes', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  }
  const api = { loadTowns, locate, distance, clean, standardPlate, showPlate, smsStart, smsLink, discTime, knownCodes, ics, loadZones, status, describe, parkingAt, find, codeWarning, span };
  if (typeof module !== 'undefined') module.exports = api; else root.Logic = api;
})(this);
