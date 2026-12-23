// Run after the build scripts, before publishing. Compares the new files with the published ones (git HEAD):
// stops when a city's data looks broken, dates each source by its last real change, and lists what changed on the street.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const root = path.join(__dirname, '..'), L = require('../logic.js');
const now = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const was = f => { try { return JSON.parse(execFileSync('git', ['show', `HEAD:${f}`], { cwd: root, maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'] })); } catch { return null; } };
const stop = m => { console.error('STOP, nothing is published:', m); process.exit(1); };
const title = r => r ? r.p[0].t : '';
const bySource = d => { const n = {}; for (const k of ['areas', 'lines', 'spots']) for (const s of d[k]) { const c = d.rules[s[0]].s; (n[c] = n[c] || []).push(JSON.stringify([d.rules[s[0]], s.slice(1)])); } return n; };
// A point that is really inside an outline, or halfway along a line.
function sample(s) {
  const r = s.rings[0]; if (s.type !== 'area') { const [lon, lat] = r[r.length >> 1]; return { lat, lon }; }
  for (let g = r.length >> 1; g > 1; g = g >> 1) for (let i = 0; i + g < r.length; i++) { const lon = (r[i][0] + r[i + g][0]) / 2, lat = (r[i][1] + r[i + g][1]) / 2; if (L.nearest(s, { lat, lon }).metres === 0) return { lat, lon }; }
  return { lat: r[0][1], lon: r[0][0] };
}
function changes(a, b, date) {
  const A = L.loadZones(a), B = L.loadZones(b), key = s => JSON.stringify([s.rule, s.rings]), inA = new Set(A.shapes.map(key)), inB = new Set(B.shapes.map(key)), out = [];
  for (const s of [...B.shapes.filter(s => !inA.has(key(s))), ...A.shapes.filter(s => !inB.has(key(s)))]) {
    const p = sample(s), o = L.parkingAt(A, p), n = L.parkingAt(B, p), x = o.rule || o.near, y = n.rule || n.near;
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    const row = [+p.lat.toFixed(5), +p.lon.toFixed(5), title(x), title(y), date];
    if (!out.some(q => q[2] === row[2] && q[3] === row[3] && L.distance({ lat: q[0], lon: q[1] }, p) < 40)) out.push(row);
  }
  return out;
}
function broken(a, b) {
  const x = bySource(a), y = bySource(b);
  for (const k in x) { const n = (y[k] || []).length, m = x[k].length; if (n < m * .7 || n > m * 1.6 + 20) return `${k} went from ${m} to ${n} parking zones`; }
  if (b.sites.length < a.sites.length * .7) return 'too few car parks';
  if (b.meters.length < a.meters.length * .7) return 'too few meters';
  try { for (const r of b.rules) L.card(r, new Date()); } catch (e) { return 'a rule cannot be shown: ' + e.message; }
  return '';
}
module.exports = { changes, broken };
if (require.main === module) {
  const date = new Date().toISOString().slice(0, 10), a = was('data/zones.json'), b = now('data/zones.json');
  if (a) {
    const bad = broken(a, b); if (bad) stop(bad);
    const m = was('data/meters.json'); if (m && now('data/meters.json').m.length < m.m.length * .7) stop('too few meters');
    const x = bySource(a), y = bySource(b);
    for (const k in b.src) if (a.src[k]) b.src[k][3] = JSON.stringify((x[k] || []).sort()) === JSON.stringify((y[k] || []).sort()) ? a.src[k][3] : date.slice(0, 7);
    fs.writeFileSync(path.join(root, 'data/zones.json'), JSON.stringify(b));
  }
  const before = was('data/changes.json') || { list: [] }, fresh = a ? changes(a, b, date) : [], limit = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
  const list = [...fresh, ...before.list.filter(c => c[4] >= limit)].slice(0, 3000);
  fs.writeFileSync(path.join(root, 'data/changes.json'), JSON.stringify({ checked: /zones/.test(process.env.KEPT || '') ? before.checked : date, list }));
  console.log(`Checked ${date}: ${fresh.length} places changed`); for (const c of fresh.slice(0, 20)) console.log(' ', c.join(' | '));
}
