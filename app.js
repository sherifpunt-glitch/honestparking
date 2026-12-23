{
const $ = id => document.getElementById(id), L_ = Logic, tr = I18N.tr, tn = I18N.town, KEY = 'parkcheck-v1'; // the old app name: keep it, or people lose their saved plates
const preview = window.top !== window; // inside a sandboxed frame: no GPS, SMS links or downloads
let S = { plates: [], history: [], draft: { kind: 'paid', zone: '', plate: '', mins: 60 }, loc: null, step: 'where', session: null };
try { S = Object.assign(S, JSON.parse(localStorage.getItem(KEY))); } catch {}
let view = 'park', towns = [], zones = { shapes: [], sites: [], meters: [], src: {} }, busy = false, streetReq = 0, editing = null, ticks = {}, timer, saveFailed = false;
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { if (!saveFailed) { saveFailed = true; toast(tr('This browser will not remember your details after you close it.')); } } };
const hm = t => new Date(t).toLocaleTimeString('en-BE', { hour: '2-digit', minute: '2-digit', hour12: false });
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
let tt; function toast(m) { $('toast').textContent = m; clearTimeout(tt); tt = setTimeout(() => $('toast').textContent = '', 4500); }
const townOf = () => S.loc && towns.find(t => t.id === S.loc.town);

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: false, minZoom: 7 }).setView([50.6, 4.5], 7);
L.control.zoom({ position: 'bottomright' }).addTo(map);
map.attributionControl.setPrefix(false);
if (!preview) L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
// Centre a spot a little below the middle, clear of the search bar and filters.
function center(lat, lon, z) { const down = innerWidth < 760 ? view === 'find' ? 38 : 16 : 0; map.setView(map.unproject(map.project([lat, lon], z).subtract([0, down]), z), z); }
const borders = L.layerGroup().addTo(map);
const dots = L.layerGroup().addTo(map);
const HUE = { red: '#d2473f', orange: '#e08a1e', yellow: '#f5c400', green: '#2e9e4f', grey: '#7a828c', blue: '#2467bd', pink: '#f277c6', purple: '#7b4bb3', free: '#2f9e5b' };
// On the map, colour says what you may do now, not the city's own zone colour.
const NOW = { free: '#2f9e5b', freenow: '#2f9e5b', blue: '#2467bd', ticket: '#7b4bb3', paid: '#d9534a', check: '#e08a1e', closed: '#6b7a80' };
// Cities that draw single strips or spaces: accept the closest one within 60 m. A finger on a map is not exact.
const place = (l, t) => ({ ...L_.parkingAt(zones, l, t && !ZONED.includes(t.nl) ? 60 : 0), pos: l });
const spot = () => S.loc && S.loc.lat ? place(S.loc, townOf()) : null;
const canvas = L.canvas({ padding: .3 }), overlay = L.layerGroup().addTo(map);
let parks = [], chosen = null, hoods = null, changed = { list: [] }, live = {}, liveAt = 0, loadedAt = 0;
let chargers = { c: [], ops: [], src: {} }, chargeAt = 0, plug = null;
let want = 'free', look = null, lookReq = 0;
function drawDots() {
  dots.clearLayers(); const p = spot(); if (!p || S.session || view !== 'park') return;
  for (const m of p.meters.slice(0, 25)) L.circleMarker([m.lat, m.lon], { radius: 7, color: '#fff', weight: 2, fillColor: HUE[m.z], fillOpacity: 1 }).bindTooltip(document.createTextNode(`${m.code}, ${m.address}`).textContent.replace(/[&<>]/g, '')).addTo(dots);
}
function drawZones() {
  overlay.clearLayers();
  const b = map.getBounds().pad(.2), far = map.getZoom() < 14;
  $('zoom-hint').hidden = view !== 'find' || !far || !['free', 'blue'].includes(want) || !!look;
  if (S.session || (view !== 'find' && S.step !== 'where') || view === 'plates' || view === 'history') return;
  if (view === 'find') for (const s of zones.sites) if (b.contains([s.lat, s.lon]) && (want === 'site' ? s.kind !== 'park' : want === 'free' && s.free)) L.circleMarker([s.lat, s.lon], { radius: 9, color: '#fff', weight: 2, fillColor: s.free ? NOW.free : '#0e5a63', fillOpacity: 1, renderer: canvas, interactive: false }).addTo(overlay);
  if (view === 'find' && want === 'park') for (const s of parks) if (b.contains([s.y, s.x])) L.circleMarker([s.y, s.x], { radius: 11, color: '#fff', weight: 2.5, fillColor: '#0e5a63', fillOpacity: 1, renderer: canvas, interactive: false }).addTo(overlay);
  if (view === 'find' && want === 'charge') for (const s of chargers.c) if (b.contains([s[0], s[1]])) L.circleMarker([s[0], s[1]], { radius: map.getZoom() < 12 ? 4 : far ? 7 : 11, color: '#fff', weight: map.getZoom() < 12 ? .8 : 2, fillColor: '#6b3fa0', fillOpacity: 1, renderer: canvas, interactive: false }).addTo(overlay);
  if (view === 'find' && want === 'risk') { // Ghent's neighbourhoods in colour; every other town is grey, because nobody publishes its figures in a usable form
    const flip = rings => rings.map(r => r.map(([x, y]) => [y, x]));
    for (const t of towns) if (!hoods || t.nl !== 'Gent') L.polygon(flip(t.rings), { renderer: canvas, interactive: false, stroke: false, fillColor: RISK[0], fillOpacity: .42 }).addTo(overlay);
    for (const h of hoods ? hoods.hoods : []) L.polygon(h[2].map(r => flip([r])), { renderer: canvas, interactive: false, color: '#fff', weight: 1.5, fillColor: RISK[hoodLevel(h)], fillOpacity: .5 }).addTo(overlay);
  }
  if (shared && !far) { const c = map.getCenter(); for (const w of shared.list(c.lat, c.lng) || []) if (b.contains([w.lat, w.lon])) L.marker([w.lat, w.lon], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'alert', iconSize: [30, 30], html: '!' }) }).addTo(overlay); }
  if (far || view === 'find' && want === 'risk') return;
  const now = new Date(), memo = new Map();
  for (const s of zones.shapes) {
    if (s.box[0] > b.getEast() || s.box[2] < b.getWest() || s.box[1] > b.getNorth() || s.box[3] < b.getSouth()) continue;
    let k = memo.get(s.rule); if (!k) memo.set(s.rule, k = L_.status(s.rule, now).kind);
    const hit = view !== 'find' || (want === 'blue' ? s.rule.p.some(p => p.k === 'blue') : want === 'free' ? k === 'free' || k === 'freenow' : false);
    const o = { renderer: canvas, interactive: false, color: want === 'blue' && hit && view === 'find' ? NOW.blue : NOW[k], fillColor: want === 'blue' && hit && view === 'find' ? NOW.blue : NOW[k] }, ll = s.rings.map(r => r.map(([x, y]) => [y, x]));
    overlay.addLayer(s.type === 'area' ? L.polygon(ll, { ...o, weight: hit ? 1.5 : .5, fillOpacity: view !== 'find' ? .2 : hit ? .4 : .2 }) : s.type === 'line' ? L.polyline(ll, { ...o, weight: hit ? 7 : 4, opacity: hit ? .85 : .45 }) : L.circleMarker(ll[0][0], { ...o, weight: 0, radius: hit ? 6 : 4, fillOpacity: hit ? .85 : .3 }));
  }
}
let mv; map.on('moveend', () => { clearTimeout(mv); mv = setTimeout(() => { drawZones(); if (view === 'find') rFind(); }, 120); });
const pin = L.marker([50.6, 4.5], { draggable: true, autoPan: true, keyboard: false, icon: L.divIcon({ className: 'pin', iconSize: [44, 54], iconAnchor: [22, 53], html: '<svg viewBox="0 0 44 54"><path d="M22 53C8 36 3 29 3 20a19 19 0 0 1 38 0c0 9-5 16-19 33z" fill="#d9534a" stroke="#fff" stroke-width="2.5"/><path d="M17 31V11h6a6 6 0 0 1 0 12h-6" fill="none" stroke="#fff" stroke-width="4.5"/></svg>' }) });
const halo = L.circle([0, 0], { radius: 1, color: '#d9534a', weight: 1, fillOpacity: .12, interactive: false });
pin.on('dragend', () => { const p = pin.getLatLng(); setPos(p.lat, p.lng, 0, 'pin'); });
map.on('click', e => {
  if (view === 'find' && want === 'park') { // a tap on a car park shows that car park, not the street price beside it
    const s = parks.map(s => ({ s, d: map.latLngToContainerPoint([s.y, s.x]).distanceTo(e.containerPoint) })).sort((a, b) => a.d - b.d)[0];
    if (s && s.d < 30) { look = null; chosen = s.s; eye.remove(); center(s.s.y, s.s.x, Math.max(16, map.getZoom())); return rFind(); }
  }
  if (view === 'find' && want === 'charge') {
    const s = chargers.c.map(s => ({ s, d: map.latLngToContainerPoint([s[0], s[1]]).distanceTo(e.containerPoint) })).sort((a, b) => a.d - b.d)[0];
    if (s && s.d < 30) { look = null; plug = s.s; eye.remove(); center(s.s[0], s.s[1], Math.max(16, map.getZoom())); return rFind(); }
  }
  if (view === 'find') return lookAt(e.latlng.lat, e.latlng.lng);
  if (!S.session && view === 'park' && S.step === 'where') setPos(e.latlng.lat, e.latlng.lng, 0, 'pin');
});

function drawBorders() {
  borders.clearLayers();
  const cur = townOf();
  for (const t of towns) {
    const on = t === cur;
    const p = L.polygon(t.rings.map(r => r.map(([x, y]) => [y, x])), { color: on ? '#0e5a63' : '#6f9a9f', weight: on ? 3 : .8, fillColor: '#0e5a63', fillOpacity: on && preview ? .1 : 0, interactive: false });
    if (on && (preview || !S.loc.lat)) p.bindTooltip(tn(t), { permanent: true, direction: 'center' });
    borders.addLayer(p);
  }
}
function showMap(move) {
  const l = S.session ? S.session.loc : S.loc;
  if (l && l.lat) { pin.setLatLng([l.lat, l.lon]).addTo(map); pin.dragging[S.session || S.step !== 'where' ? 'disable' : 'enable'](); if (l.acc > 25) halo.setLatLng([l.lat, l.lon]).setRadius(l.acc).addTo(map); else halo.remove(); if (move) { if (l.acc > 150) map.fitBounds(L.latLng(l.lat, l.lon).toBounds(l.acc * 2)); else center(l.lat, l.lon, preview ? 13 : 17); } }
  else { pin.remove(); halo.remove(); const t = townOf(); if (t && move) map.fitBounds([[t.box[1], t.box[0]], [t.box[3], t.box[2]]], { padding: [16, 16] }); }
}

// The spot someone taps to compare prices. It is separate from the red pin, which is their car.
const eye = L.marker([0, 0], { keyboard: false, interactive: false, icon: L.divIcon({ className: 'pin', iconSize: [44, 54], iconAnchor: [22, 53], html: '<svg viewBox="0 0 44 54"><path d="M22 53C8 36 3 29 3 20a19 19 0 0 1 38 0c0 9-5 16-19 33z" fill="#0b3138" stroke="#fff" stroke-width="2.5"/><path d="M29 13.5a9 9 0 1 0 0 13M12 18h11M12 22h11" fill="none" stroke="#fff" stroke-width="3"/></svg>' }) });
async function lookAt(lat, lon, label = '', mid = false) {
  const n = ++lookReq; look = { lat, lon, acc: 0, street: label, mid }; eye.setLatLng([lat, lon]).addTo(map);
  const y = map.latLngToContainerPoint([lat, lon]).y; if (y < 185) map.panBy([0, y - 185]); // keep the pin clear of the filters
  rLook(); drawZones(); $('panel').scrollTop = 0;
  if (label) return;
  const name = await streetName(look); if (n === lookReq && name) { look.street = name; rLook(); }
}

/* ---------- location ---------- */
function setPos(lat, lon, acc, how, label = '') {
  const r = L_.locate(towns, lat, lon, acc);
  S.loc = { lat, lon, acc, how, at: Date.now(), town: r.town && r.town.id, others: r.others.map(o => o.town.id), street: label };
  S.step = 'where'; save(); drawBorders(); drawDots(); showMap(how === 'gps' || !!label); render(); if (!label) street();
}
async function street() {
  const l = S.loc, n = ++streetReq;
  if (preview || !l || !l.town || !l.lat) return;
  const name = await streetName(l);
  if (n !== streetReq || S.loc !== l || !name) return;
  l.street = name; save(); render();
}
// The street name is a bonus: prices and towns work without it.
async function streetName(l) {
  if (preview) return '';
  await new Promise(ok => setTimeout(ok, 400));
  if (l !== S.loc && l !== look) return ''; // moved on already
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=${l.lat.toFixed(5)}&lon=${l.lon.toFixed(5)}`, { signal: AbortSignal.timeout(8000) }), a = (await r.json()).address || {};
    return [a.road || a.pedestrian || a.square, a.house_number].filter(Boolean).join(' ');
  } catch { return ''; }
}
function find() {
  if (!navigator.geolocation) return failed();
  busy = true; render();
  navigator.geolocation.getCurrentPosition(p => { busy = false; if (S.session) return; setPos(p.coords.latitude, p.coords.longitude, Math.round(p.coords.accuracy), 'gps'); }, e => { busy = false; failed(e); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
}
function failed(e) {
  render();
  note(preview ? tr('This preview cannot read your GPS. Type your street at the top, or tap the map to place the pin.') : e && e.code === 1 ? tr('Location is switched off for this app. Allow it in your browser settings, or type your street at the top.') : tr('No GPS signal. Try again outside, or type your street at the top.'), true);
}
function note(t, warn) { $('where-note').textContent = t; $('where-note').className = warn ? 'warn' : ''; }

/* ---------- rendering ---------- */
function render() {
  const s = S.session, cur = view !== 'park' ? view : s ? (s.state === 'active' ? 'active' : 'sent') : S.step;
  if (document.body.dataset.step !== cur) { document.body.dataset.step = cur; map.invalidateSize({ pan: false }); $('panel').scrollTop = 0; }
  for (const v of ['where', 'zone', 'pay', 'review', 'sent', 'active', 'find', 'plates', 'history']) $('v-' + v).hidden = v !== cur;
  document.querySelectorAll('nav button').forEach(b => b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  ({ where: rWhere, zone: rZone, pay: rPay, review: rReview, sent: rSent, active: rActive, find: rFind, plates: rPlates, history: rHist })[cur]();
}
function go(step) { sheet(false); S.step = step; if (step === 'review') ticks = {}; save(); render(); showMap(step === 'where'); drawZones(); $('panel').scrollTop = 0; }

function rWhere() {
  const l = S.loc, t = townOf();
  $('find').disabled = busy; $('find').textContent = busy ? tr('Looking for you…') : tr('Find my location');
  $('find').hidden = !!t && !busy;
  $('yes').hidden = !t || busy; $('where-lead').hidden = !t;
  $('town').textContent = t ? tn(t) : l ? tr('Outside Belgium') : tr('Where is your car?');
  $('street').textContent = l && l.street ? l.how === 'address' || l.how === 'middle' ? l.street : tr('Near {0}', l.street) : '';
  $('here').hidden = busy || !t; if (!$('here').hidden) drawCard($('here'), spot(), t);
  if (busy) return note('');
  if (!l) return note(tr('We look up where you are and what parking costs there. You check it before anything is sent.'));
  if (!t) return note(tr('Honestparking only covers Belgium for now. Wrong spot? Tap the map or type a street.'), true);
  const near = (l.others || []).map(i => towns.find(x => x.id === i)).filter(Boolean).slice(0, 3).map(tn);
  if (near.length) note(tr('You are close to the border with {0}. Rules and zone codes differ there, so check the sign.', near.join(` ${tr('and')} `)), true);
  else if (l.acc > 100) note(tr('GPS is only accurate to about {0} right now. Tap your car on the map.', l.acc > 999 ? Math.round(l.acc / 1000) + ' km' : l.acc + ' m'), true);
  else if (l.how === 'middle') note(tr('This is the middle of the street. Prices can differ further along, so tap your car on the map.'), true);
  else note(l.how === 'address' ? tr('From the official address list. Parked further along? Tap your car on the map.') : l.how === 'gps' ? tr('Accurate to about {0} m. Wrong spot? Tap your car on the map.', l.acc) : l.how === 'pin' ? tr('You placed the pin yourself.') : tr('Tap your car on the map to see the price.'));
}
function rZone() {
  const d = S.draft, blue = d.kind === 'blue', free = d.kind === 'free'; $('zone-err').textContent = '';
  document.querySelectorAll('[data-kind]').forEach(b => b.setAttribute('aria-pressed', b.dataset.kind === d.kind));
  $('review').textContent = d.kind === 'paid' ? tr('Choose how to pay') : tr('Check everything'); $('blue-only').hidden = !blue; $('free-only').hidden = !free;
  rDial(); $('less').disabled = d.mins <= 15; $('more').disabled = d.mins >= 1440;
  $('mins-label').textContent = blue ? tr('How long does the sign allow?') : free ? tr('When should we remind you?') : tr('How long are you staying?');
  $('plate').replaceChildren(...(S.plates.length ? S.plates.map(p => el('option', { value: p.num, textContent: L_.showPlate(p.num) + (p.name ? ` (${p.name})` : ''), selected: p.num === d.plate })) : [el('option', { value: '', textContent: tr('No plate saved yet') })]));
  $('plate').hidden = !S.plates.length;
  if (S.plates.length && !S.plates.some(p => p.num === d.plate)) d.plate = S.plates[0].num;
  const p = spot(); $('info').hidden = !townOf(); if (townOf()) drawCard($('info'), p, townOf(), true); rCost();
  $('quick').replaceChildren(...[30, 60, 120, 180].map(m => { const b = el('button', { textContent: m < 60 ? `${m} min` : `${m / 60} ${I18N.lang === 'nl' ? 'u' : 'h'}`, onclick() { d.mins = m; save(); rZone(); } }); b.setAttribute('aria-pressed', d.mins === m); return b; }));
}
// The round dial: one full turn is the longest stay here, or 4 hours.
const turn = () => { const p = spot(), r = p && (p.rule || p.near), x = r && r.p[0]; return x && x.k === S.draft.kind && x.m >= 60 && x.m <= 600 ? x.m : 240; };
function rDial() {
  const d = S.draft, f = Math.min(1, d.mins / turn()), a = f * 2 * Math.PI, from = d.kind === 'blue' ? +L_.discTime(Date.now()) : Date.now();
  $('mins').textContent = L_.span(d.mins); $('until').textContent = tr('until {0}', hm(from + d.mins * 6e4));
  $('arc').style.strokeDasharray = `${f * 100} 100`; $('knob').setAttribute('cx', 110 + 94 * Math.sin(a)); $('knob').setAttribute('cy', 110 - 94 * Math.cos(a));
}
{
  const dial = $('dial'), ring = dial.querySelector('svg'); let on = false;
  const move = e => {
    if (!on) return; const b = ring.getBoundingClientRect(), a = Math.atan2(e.clientX - b.left - b.width / 2, b.top + b.height / 2 - e.clientY), full = turn();
    const m = Math.max(15, Math.round((a < 0 ? a + 2 * Math.PI : a) / (2 * Math.PI) * full / 15) * 15);
    if (Math.abs(m - Math.min(S.draft.mins, full)) > full / 2 || m === S.draft.mins) return; // no jump from full to empty at the top
    S.draft.mins = m; rZone();
  };
  ring.addEventListener('pointerdown', e => { on = true; ring.setPointerCapture(e.pointerId); move(e); });
  ring.addEventListener('pointermove', move);
  for (const t of ['pointerup', 'pointercancel']) ring.addEventListener(t, () => { if (on) { on = false; save(); } });
}
// Estimate for the stay the person chose. Only when the official data has one clear price for this spot.
function estimate(mins = S.draft.mins) {
  const p = spot(), r = p && (p.rule || p.near); if (!r || S.draft.kind !== 'paid' || !r.p.some(x => x.c)) return null;
  const q = L_.quote(r, Date.now(), mins); return q.eur === null || q.closed ? null : { ...q, rule: r };
}
const about = q => q.eur ? q.exact ? tr('About {0}', L_.money(q.eur)) : tr('At most {0}', L_.money(q.eur)) : tr('Free');
function rCost() {
  const d = S.draft, q = estimate(); $('cost').hidden = d.kind !== 'paid';
  $('cost').className = q && q.over ? 'cost warn' : 'cost';
  $('cost').replaceChildren(...(!q ? [tr('The price is on the parking meter.')] : q.over ? [tr('Too long. You can stay {0} at most here.', L_.span(q.over))] : [el('b', { textContent: about(q) }), ` ${tr('for {0}', L_.span(d.mins))}${q.ticket && !q.eur ? tr(', with a free ticket') : ''}.`]));
}
// How to pay. The app never takes money itself: it hands over to 4411, a parking app or the meter.
const wayOf = o => o.way || 'sms', android = /Android/.test(navigator.userAgent);
function rPay() {
  const d = S.draft, t = townOf(), w = L_.payWays(t), p = spot(), q = estimate();
  if (d.app && !w.apps.includes(d.app)) d.app = '';
  $('pay-err').textContent = '';
  $('pay-cost').hidden = !q; if (q) $('pay-cost').replaceChildren(el('b', { textContent: about(q) }), ` ${tr('for {0}', L_.span(d.mins))}.`);
  document.querySelectorAll('[data-way]').forEach(b => b.setAttribute('aria-pressed', b.dataset.way === d.way));
  $('way-sms').textContent = tr('Usually on your phone bill, plus €0.15 per text. Needs a Belgian number.');
  $('way-app').textContent = tr('{0}. The app may add its own fee.', w.apps.join(', '));
  $('way-meter').textContent = w.meter === 'card' ? tr('Bank card only, no cash.') : w.meter === 'coins' ? tr('Coins are accepted.') : w.meter === 'bank' ? tr('Bank cards are accepted.') : tr('Look at the meter to see how you can pay.');
  $('pay-app').hidden = d.way !== 'app'; $('paid-only').hidden = !d.way || d.way === 'meter';
  $('apps').replaceChildren(...w.apps.map(a => { const b = el('button', { textContent: a, onclick() { d.app = a; save(); rPay(); } }); b.setAttribute('aria-pressed', d.app === a); return b; }));
  $('apps-also').textContent = w.also.length ? tr('Also accepted here: {0}.', w.also.join(', ')) : '';
  $('pay-src').textContent = w.known ? tr('Based on the official parking pages for {0}, checked in December 2026. The meter has the last word.', tn(t)) : tr('We could not check which ways work in {0}. Look for the logos and 4411 on the meter first.', tn(t));
  if (document.activeElement !== $('zone')) $('zone').value = d.zone;
  const used = L_.knownCodes(S.history, S.loc && S.loc.lat ? S.loc : null).slice(0, 2).map(h => [h.zone, tr('used here {0}', new Date(h.start).toLocaleDateString(I18N.locale, { day: 'numeric', month: 'short' }))]);
  const close = p ? p.meters.filter(m => m.pay && !used.some(u => u[0] === m.code)).slice(0, 3).map(m => [m.code, `${m.address}, ${Math.round(m.metres / 5) * 5} m`]) : [];
  $('known').replaceChildren(...[...used, ...close].map(([code, why]) => { const b = el('button', { onclick() { d.zone = code; save(); rPay(); } }, el('b', { textContent: code }), ' ' + why); b.setAttribute('aria-pressed', L_.clean(d.zone) === code); return b; }));
}
function rReview() {
  const d = S.draft, blue = d.kind === 'blue', now = Date.now();
  const place = tn(townOf()) + (S.loc.street ? `, ${S.loc.street}` : '');
  const rows = [['place', tr('Your car is in'), place], blue ? ['zone', tr('The sign shows a blue zone, maximum'), L_.span(d.mins)] : d.kind === 'free' ? ['zone', tr('No sign or blue line says otherwise'), tr('Free here')] : ['zone', tr('Zone code on the meter'), wayOf(d) === 'meter' ? '' : L_.clean(d.zone)], ['plate', tr('Plate on the car'), L_.showPlate(d.plate)]].filter(r => r[2]);
  $('review-back').dataset.step = d.kind === 'paid' ? 'pay' : 'zone';
  $('checks').replaceChildren(...rows.map(([k, label, val]) => el('label', { htmlFor: 'c-' + k }, el('input', { type: 'checkbox', id: 'c-' + k, checked: !!ticks[k], onchange() { ticks[k] = this.checked; $('start').disabled = !rows.every(r => ticks[r[0]]); } }), el('span', { textContent: label }), el('b', { textContent: val }))));
  const odd = !L_.standardPlate(d.plate) ? tr('This plate does not follow the current Belgian format (1-ABC-234). That is fine for older, personalised or foreign plates, but read it twice.') + ' ' : '';
  $('review-note').textContent = odd + (blue ? tr('Set your parking disc to {0}, the half-hour mark after you arrived.', hm(L_.discTime(now))) : d.kind === 'free' ? tr('We remind you at {0}. Nothing is paid or sent.', hm(now + d.mins * 6e4)) : (estimate() ? `${about(estimate())} ${tr('for {0}', L_.span(d.mins))}. ` : '') + (wayOf(d) === 'meter' ? tr('We remind you at {0}.', hm(now + d.mins * 6e4)) : tr('We remind you at {0}. You pay until you stop.', hm(now + d.mins * 6e4))));
  const p = spot(), st = p && p.rule && L_.status(p.rule, new Date()), sure = p && p.rule && !p.other.length, listed = sure && { blue: 'blue', free: 'free', paid: 'paid' }[p.rule.p[0].k], max = sure && d.kind === p.rule.p[0].k && p.rule.p[0].m;
  const warn = [d.kind === 'paid' && wayOf(d) !== 'meter' && L_.clean(d.zone) ? L_.codeWarning(zones, d.zone, S.loc, townOf()) : '', max && d.mins > max ? tr('The longest stay here is {0} during the controlled hours.', L_.span(max)) : '', listed && listed !== d.kind && !(d.kind === 'free' && st.kind === 'freenow') ? tr('The official map lists this spot as: {0}.', tr(p.rule.p[0].t).toLowerCase()) : '', sure && p.rule.p[0].k === 'closed' ? tr('The official map says: {0}.', tr(p.rule.p[0].t).toLowerCase()) : '', d.kind === 'free' && st && st.kind === 'freenow' && now + d.mins * 6e4 > st.at ? tr('Free only until {0}.', st.until) : ''].filter(Boolean).join(' ');
  $('review-warn').textContent = warn; $('review-warn').hidden = !warn;
  $('start').textContent = blue ? tr('My disc is set, start the timer') : d.kind === 'free' ? tr('Remember my car') : wayOf(d) === 'app' ? tr('Next: pay in {0}', d.app) : wayOf(d) === 'meter' ? tr('Next: pay at the meter') : tr('Prepare the text to 4411');
  $('start').disabled = !rows.every(r => ticks[r[0]]);
}
function rSent() {
  const s = S.session, stop = s.state === 'stopping', way = wayOf(s), sms = way === 'sms';
  for (const id of ['sms-box', 'sms-copy', 'sent-note']) $(id).hidden = !sms;
  $('hand').hidden = sms; $('confirmed').className = 'wide next'; $('sms-open').hidden = false; $('sms-open').target = sms ? '' : '_blank'; $('sms-open').rel = 'noopener';
  if (!sms) return rHand(s, stop, way);
  $('sms-open').textContent = tr('Open the text message');
  const body = stop ? 'Q' : L_.smsStart(s.zone, s.plate);
  $('sent-title').textContent = stop ? tr('Stop paying') : tr('Send this text');
  $('sent-text').textContent = stop ? tr('Send Q, then wait for the reply. Until 4411 confirms, assume you are still paying.') : tr('Nothing is paid until 4411 replies. Check that the plate in the reply is yours.');
  $('sms-body').textContent = body; $('sms-open').href = L_.smsLink(body);
  $('confirmed').textContent = stop ? tr('Yes, 4411 says it stopped') : tr('Yes, 4411 confirmed');
  $('cancel').textContent = stop ? tr('I am staying longer') : tr('I did not send it, go back');
}
// The same step for a parking app or the meter: what to type there, then a clear yes.
function rHand(s, stop, way) {
  const line = (k, v) => { const b = el('button', { className: 'quiet', textContent: tr('Copy'), onclick: () => copy(L_.clean(v), tr('Copied')) }); b.setAttribute('aria-label', `${tr('Copy')}: ${k}`); return el('div', { className: 'sms' }, el('span', { textContent: k }), el('b', { textContent: v }), ...(way === 'app' ? [b] : [])); };
  const rows = stop ? [] : [line(tr('Licence plate'), L_.showPlate(s.plate)), ...(s.zone ? [line(tr('Zone code'), s.zone)] : []), ...(way === 'meter' ? [line(tr('Time to pay for'), L_.span(s.mins) + (s.eur ? ` (${s.eurExact ? '' : '≤ '}${L_.money(s.eur)})` : ''))] : [])];
  $('hand').replaceChildren(...rows);
  if (way === 'app') {
    $('sent-title').textContent = stop ? tr('Stop in {0}', s.app) : tr('Pay in {0}', s.app);
    $('sent-text').textContent = stop ? tr('Open the app and stop your session there. Until the app says it stopped, assume you are still paying.') : tr('Open the app, check the plate and the zone, and start. Then come back here. Your bank card stays in that app: we never see it.');
    $('sms-open').textContent = tr('Open {0}', s.app); $('sms-open').href = L_.appLink(s.app, android);
    $('confirmed').textContent = stop ? tr('Yes, it has stopped') : tr('Yes, my session has started');
  } else {
    $('sent-title').textContent = tr('Pay at the meter');
    $('sent-text').textContent = (s.meter ? tr('The closest meter is at {0}, about {1} m away.', s.meter.address, Math.round(s.meter.metres / 5) * 5) + ' ' : '') + tr('Type your plate, choose your time and pay. Keep the ticket if you get one.');
    $('sms-open').hidden = !s.meter; if (s.meter) { $('sms-open').textContent = tr('Walk to the meter'); $('sms-open').href = `https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${s.meter.lat},${s.meter.lon}`; } else $('confirmed').className = 'go';
    $('confirmed').textContent = tr('Yes, I have paid');
  }
  $('cancel').textContent = stop ? tr('I am staying longer') : tr('I did not pay, go back');
}
function rActive() {
  const s = S.session, meter = wayOf(s) === 'meter' && s.kind === 'paid', paid = s.kind === 'paid', free = s.kind === 'free', left = s.end - Date.now(), late = left <= 0, m = Math.ceil(Math.abs(left) / 6e4);
  $('v-active').className = late ? 'late' : '';
  $('act-lead').textContent = late ? (free ? tr('Reminder was') : tr('Over time by')) : meter ? tr('Paid time left') : paid || free ? tr('Reminder in') : tr('Disc time left');
  $('count').textContent = `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  $('fill').style.strokeDasharray = `${Math.max(0, Math.min(100, late ? 100 : left / (s.end - s.start) * 100))} 100`;
  $('act-text').textContent = `${s.place}${s.zone ? `, ${tr('zone {0}', s.zone)}` : ''}. ${late ? (meter ? tr('Move your car now, or pay again at the meter.') : paid ? tr('You may still be paying: go and stop it.') : free ? tr('Your reminder time has passed.') : tr('Move your car now.')) : tr('Be back by {0}.', hm(s.end))}`;
  const q = paid && !meter && s.rule && L_.quote(s.rule, s.start, Math.max(1, Math.ceil((Date.now() - s.start) / 6e4)), true);
  $('act-cost').hidden = !q || q.eur === null; if (q && q.eur !== null) $('act-cost').replaceChildren(tr('Cost so far:') + ' ', el('b', { textContent: about(q).toLowerCase() }));
  $('act-plate').textContent = L_.showPlate(s.plate);
  $('stop').textContent = paid && !meter ? tr('Stop parking') : tr('I have left the spot');
  $('plus').hidden = s.kind === 'blue' || meter; $('ics').hidden = preview;
  $('walk').hidden = !s.loc.lat; if (s.loc.lat) $('walk').href = `https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${s.loc.lat},${s.loc.lon}`;
  $('act-note').textContent = meter ? tr('This timer is not your ticket. To stay longer, pay again at the meter, up to the longest stay on the sign.') : paid ? tr('This reminder does not stop your payment, and it does not extend the maximum stay on the sign.') : free ? tr('Free parking: nothing to stop or pay.') : tr('Disc set to {0}.', hm(s.disc));
}
function rPlates() {
  $('plate-list').replaceChildren(...S.plates.map(p => el('li', {}, el('div', { className: 'plate', textContent: L_.showPlate(p.num) }), el('div', { textContent: p.name || '' }),
    el('button', { className: 'quiet', textContent: tr('Edit'), onclick() { editing = p.num; $('p-num').value = L_.showPlate(p.num); $('p-name').value = p.name; $('p-cancel').hidden = false; $('p-num').focus(); } }),
    el('button', { className: 'quiet', textContent: tr('Remove'), onclick() { S.plates = S.plates.filter(x => x !== p); if (editing === p.num) resetPlate(); save(); render(); toast(tr('{0} removed', L_.showPlate(p.num))); } }))));
}
function rHist() {
  $('clear').hidden = !S.history.length;
  $('hist').replaceChildren(...(S.history.length ? S.history.map(h => el('li', {}, el('div', {}, el('b', { textContent: h.place }), el('small', { textContent: `${new Date(h.start).toLocaleDateString(I18N.locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}, ${[tr('{0} to {1}|clock', hm(h.start), hm(h.stop)), h.zone ? tr('zone {0}', h.zone) : h.kind === 'paid' ? tr('paid|history') : h.kind === 'free' ? tr('free|history') : tr('blue disc|history'), h.eur && tr('about {0}|history', L_.money(h.eur))].filter(Boolean).join(', ')}` })), el('div', { className: 'plate', textContent: L_.showPlate(h.plate) }))) : [el('li', { textContent: tr('Nothing yet. Finished parking shows up here, handy if you need to contest a fine.') })]));
}

/* ---------- zone details and finder ---------- */
const COVERED = ['Gent', 'Antwerpen', 'Namen', 'Luik', 'Bergen', 'La Louvière'], covered = t => t && (t.region === '04000' || COVERED.includes(t.nl));
// Only these draw whole areas, so 'outside the lines' can mean 'usually free'. Namur and Brussels draw street strips with gaps.
const METERED = ['Gent', 'Brussel', 'Luik', 'Namen', 'Bergen', 'Doornik', 'Verviers']; // see tools/build-meters.py
const ZONED = ['Gent', 'Antwerpen'], gapText = t => ZONED.includes(t.nl) ? tr('Usually that means free parking, but the map may miss a street. Check for signs or a blue line.') : tr('The map says nothing about this exact spot, so follow the sign on the street.');
const townNote = t => t.nl === 'Mechelen' ? tr('Around the centre, the city sets blue zones at 2 hours, Monday to Saturday 8:00 to 20:00. Other blue zones differ: Liersesteenweg 1 hour, Nekkerhal and Katanga evenings and weekends.') : '';
const law = () => tr('Blue zone sign without extra text: disc needed on working days 9:00 to 18:00, for 2 hours at most.');
const srcLine = id => zones.src[id] ? tr('Source: {0}, data from {1}.', tr(zones.src[id][0]), zones.src[id][3]) : '';
const speak = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
const COLOUR = { free: '#23814a', freenow: '#23814a', blue: '#2467bd', ticket: '#7b4bb3', paid: '#c2413b', check: '#c2413b', closed: '#56646b', none: '#56646b' };
// Everything about one place, in big plain words. Used for the car, the chosen spot and any tapped street.
function facts(p, t) {
  const near = p && p.other.length ? tr('Right next to you: {0}. Check which sign is yours.', p.other.map(n => tr(n)).join(', ').toLowerCase()) : '';
  if (p && (p.rule || p.near)) {
    const rule = p.rule || p.near, c = L_.card(rule, new Date()), names = p.rule ? [] : p.other.filter(n => n !== rule.p[0].t); if (p.rule && near) c.tips.unshift(near);
    if (!p.rule) { c.name = tr('Closest: {0}', c.name.toLowerCase()); c.tips.unshift([tr('This spot is just beside a parking zone.'), names.length && tr('Also close: {0}.', names.map(n => tr(n)).join(', ').toLowerCase()), tr('Check the sign.')].filter(Boolean).join(' ')); }
    const soon = c.kind === 'freenow'; c.list = soon ? tr('Prices from {0}', L_.status(rule, new Date()).until) : tr('If you park now'); c.src = srcLine(rule.s);
    return c;
  }
  if (!covered(t)) return { kind: 'none', big: tr('Price not known here'), name: tn(t), sub: tr('{0} has no open parking map that we could find. Look at the sign or the meter.', tn(t)), rows: [], tips: [townNote(t), law()].filter(Boolean) };
  if (!p) return { kind: 'none', big: tr('Tap the map'), name: tn(t), sub: tr('Tap the exact street to see the price.'), rows: [], tips: [] };
  return { kind: ZONED.includes(t.nl) ? 'free' : 'none', big: ZONED.includes(t.nl) ? tr('Usually free here') : tr('Not on the city map'), name: tr('No zone listed'), sub: gapText(t), rows: [], tips: [] };
}
const day = d => new Date(d + 'T12:00').toLocaleDateString(I18N.locale, { day: 'numeric', month: 'long', year: 'numeric' });
// Police counts, never a verdict: no official source says a street is safe.
const hoodAt = o => hoods && hoods.hoods.find(h => L_.inside(h[2], o.lon, o.lat));
const RISK = ['#8b979b', '#2f9e5b', '#e08a1e', '#c23b33'], hoodLevel = h => { const r = hoods.hoods.filter(x => x[1] > h[1]).length / hoods.hoods.length; return r < 1 / 3 ? 3 : r < 2 / 3 ? 2 : 1; };
const LEVEL = [' Higher than in most neighbourhoods of Ghent.', ' About the middle for Ghent.', ' Lower than in most neighbourhoods of Ghent.'];
const hoodText = h => { const i = hoods.hoods.filter(x => x[1] > h[1]).length / hoods.hoods.length; return tr('Police counted {0} thefts from cars in this neighbourhood in {1} ({2}).', h[1], hoods.year, h[0]) + ' ' + tr(LEVEL[i < 1 / 3 ? 0 : i < 2 / 3 ? 1 : 2].trim()); };
// The safety sign: what drivers saw here comes first, then the police count. Never the word safe: nobody can promise that.
const shared = self.WARNINGS && WARNINGS.projectId ? Warnings.make(WARNINGS, localStorage) : null;
const ago = w => { const n = Math.floor((new Date().setHours(12) - new Date(w.at).setHours(12)) / 864e5 + .5) + [0, 1, 3][w.seen]; return n < 1 ? tr('today') : n === 1 ? tr('yesterday') : tr('{0} days ago', n); };
let whyOpen = false;
function theft(o, t) {
  const h = hoodAt(o), all = shared && shared.list(o.lat, o.lon), seen = (all || []).map(w => ({ ...w, metres: L_.distance(o, w) })).filter(w => w.metres <= 300).sort((a, b) => a.metres - b.metres), bad = seen.filter(w => w.kind !== 'dark').length;
  const level = bad ? 3 : h ? hoodLevel(h) : 0;
  const say = bad ? bad === 1 ? tr('Be careful: a driver saw something here') : tr('Be careful: {0} warnings from drivers here', bad) : [tr('Theft risk: no data'), tr('Theft risk: low'), tr('Theft risk: medium'), tr('Theft risk: high')][level];
  if (shared && !all) shared.load(o.lat, o.lon).then(ok => { if (ok) { drawZones(); if (!S.session && (view === 'find' || S.step === 'where') && !$('warn').open) render(); } });
  const box = el('div', { className: 'theft' }, el('p', { className: 'sign l' + level }, el('i', { ariaHidden: 'true', textContent: level === 3 ? '!' : level === 0 ? '?' : level === 1 ? '✓' : '–' }), el('b', { textContent: say })));
  if (seen.length) box.append(el('ul', { className: 'seen' }, ...seen.slice(0, 3).map(w => { const own = shared.mine().includes(w.id); return el('li', {}, el('b', { textContent: tr(Warnings.KINDS[w.kind]) }), el('small', { textContent: `${ago(w)}, ${far(w.metres)}` }), w.text && el('q', { textContent: w.text }),
    el('button', { className: 'link', textContent: own ? tr('Remove my warning') : tr('Wrong or rude? Report it'), async onclick(e) { e.target.disabled = true; try { await (own ? shared.remove(w.id) : shared.flag(w.id)); toast(own ? tr('Your warning is removed.') : tr('Thank you. After 3 reports it disappears.')); render(); } catch (x) { toast(x.status === 403 && !own ? tr('You reported this one already.') : tr('That did not work. Check your connection and try again.')); e.target.disabled = false; } } })); })));
  if (shared) box.append(el('button', { className: 'quiet warnbtn', textContent: tr('Warn other drivers'), onclick: () => openWarn(o, t) }));
  const d = el('details', { open: whyOpen, ontoggle() { whyOpen = d.open; } }, el('summary', { textContent: tr('What does this mean?') }), el('ul', {}, ...[
    h ? hoodText(h) + ' ' + tr('Busy places have more cars, so also more thefts.') : tr('We have no police figures per street for {0}, so we cannot say if it is safe.', tn(t)),
    shared && tr('Warnings come from other drivers of the last {0} days. We do not check them. No warnings does not mean that nothing happens here.', Warnings.DAYS),
    shared && tr('To find warnings, the app asks our Google database for a wide area around this place, not the exact spot.'),
    tr('Always: lock the car, close the windows and leave nothing in sight. Take keys, papers and bags with you.')].filter(Boolean).map(x => el('li', { textContent: x }))),
    ...(h ? [] : [el('a', { href: I18N.lang === 'fr' ? 'https://www.police.be/statistiques/fr/criminalite/statistiques-de-criminalite' : 'https://www.politie.be/statistieken/nl', target: '_blank', rel: 'noopener', textContent: tr('Federal police figures per town') })]));
  box.append(d); return box;
}
let warnAt = null;
function openWarn(o, t) {
  const street = o.street || (view === 'park' && S.loc && S.loc.street); warnAt = { lat: o.lat, lon: o.lon };
  $('warn-form').reset(); $('w-err').textContent = ''; $('w-send').disabled = false; $('w-place').textContent = [street, tn(t)].filter(Boolean).join(', '); $('warn').showModal(); $('warn').scrollTop = 0;
}
$('w-close').onclick = () => $('warn').close();
$('warn-form').onsubmit = async e => {
  e.preventDefault(); const f = new FormData(e.target), text = f.get('text').trim().replace(/\s+/g, ' '), bad = m => { $('w-err').textContent = m; $('w-send').disabled = false; };
  if (!f.get('kind')) return bad(tr('Choose what you saw.'));
  if (Warnings.personal(text)) return bad(tr('Please take out plates, phone numbers, email addresses and links.'));
  $('w-send').disabled = true;
  try { await shared.send({ ...warnAt, kind: f.get('kind'), seen: +f.get('seen'), text }); await shared.load(warnAt.lat, warnAt.lon); $('warn').close(); toast(tr('Thank you. Other drivers can see your warning now.')); drawZones(); render(); }
  catch (x) { bad(x.status === 403 ? tr('You can send one warning every 5 minutes. Please wait a little.') : tr('That did not work. Check your connection and try again.')); }
};
async function loadLive() { // free spaces right now, published by Ghent only
  if (preview || Date.now() - liveAt < 12e4) return; liveAt = Date.now();
  try { const d = await (await fetch('https://data.stad.gent/api/explore/v2.1/catalog/datasets/bezetting-parkeergarages-real-time/records?limit=50&select=name,availablecapacity,isopennow,temporaryclosed,lastupdate')).json(); live = Object.fromEntries(d.results.filter(x => Date.now() - new Date(x.lastupdate) < 18e5).map(x => [x.name, x])); if (view === 'find' && want === 'park') rFind(); } catch { live = {}; }
}
function parkRow(s) {
  const o = { lat: s.y, lon: s.x }, t = L_.locate(towns, s.y, s.x).town, l = s.l && live[s.l], h = hoodAt(o), always = /24 ?h?\/(24|7)/i.test(s.h || ''), eur = v => /^€/.test(v || '') && v;
  const lines = [l && (l.temporaryclosed || !l.isopennow ? tr('Closed now') : tr('{0} spaces free now', l.availablecapacity)),
    [s.p && tr('{0} spaces', s.p), s.k === 'g' ? tr('Indoor') : s.k === 'o' ? tr('Open air') : '', s.o].filter(Boolean).join(', '),
    s.h && (always ? tr('Open day and night') : tr('Hours: {0}', s.h)), s.m && tr('Cars up to {0} m high', I18N.num(s.m)),
    eur(s.e) && (/min/.test(s.e) ? tr('Price: {0}', s.e) : tr('Price: {0} for 1 hour', s.e)) + (eur(s.d) ? `, ${tr('{0} for a day', s.d)}` : ''), h && tr('Thefts from cars in this neighbourhood in {0}: {1}', hoods.year, h[1])].filter(Boolean);
  return el('li', {}, el('div', {}, el('b', { textContent: s.n }), el('strong', { textContent: far(s.metres) }), ...lines.map((x, i) => el(l && !i ? 'em' : 'small', { textContent: x }))), el('span', { className: 'acts' },
    el('a', { className: 'btn quiet', href: drive(o), target: '_blank', rel: 'noopener', textContent: tr('Drive there') }),
    el('a', { className: 'btn quiet', href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([s.n, s.o, t && t.nl].filter(Boolean).join(' '))}`, target: '_blank', rel: 'noopener', textContent: tr('See reviews') })));
}
async function loadChargers() { // half a megabyte, so only when someone asks for it
  if (chargeAt && Date.now() - chargeAt < 36e5) return; chargeAt = Date.now();
  try { chargers = await file('chargers'); rSources(); } catch { chargeAt = 0; chargers.failed = true; }
  if (view === 'find' && want === 'charge') { drawZones(); rFind(); }
}
const spotName = s => { const [a, b] = s[6].split('|'); const near = !a && parks.find(p => L_.distance({ lat: p.y, lon: p.x }, { lat: s[0], lon: s[1] }) < 120); return (I18N.lang === 'fr' && b) || a || (near ? near.n : tr('Charging point')); }, phone = n => n.replace(/^\+32(\d)(\d{3})(\d\d)(\d\d)$/, '0$1 $2 $3 $4');
function chargeRow(s) {
  const o = { lat: s[0], lon: s[1] }, op = chargers.ops[s[4]][0], lines = [op, s[2] ? tr(s[2] >= 50 ? 'Fast charger, up to {0} kW' : 'Normal charger, up to {0} kW', I18N.num(Math.round(s[2]))) : '', s[3] ? s[3] === 1 ? tr('1 charging point') : tr('{0} charging points', s[3]) : '',
    s[8] ? tr('{0} per kWh', L_.money(s[8])) + (s[9] ? ' + ' + tr('{0} to start', L_.money(s[9])) : '') : tr('Price: see the charger or the company')].filter(Boolean);
  return el('li', {}, el('div', {}, el('b', { textContent: spotName(s) }), el('strong', { textContent: far(L_.distance(map.getCenter().lat ? { lat: map.getCenter().lat, lon: map.getCenter().lng } : o, o)) }), ...lines.map(x => el('small', { textContent: x }))), el('span', { className: 'acts' },
    el('button', { className: 'go', textContent: tr('Charge here'), onclick: () => openCharge(s) }), el('a', { className: 'btn quiet', href: drive(o), target: '_blank', rel: 'noopener', textContent: tr('Drive there') })));
}
// We cannot switch a charger on ourselves: only the company that runs it can. So we lead to its own page, app and phone.
const CHARGE_APP = { Mobiflow: 1247533064, TotalEnergies: 6468563231 };
function openCharge(s) {
  const [op, site, tel] = chargers.ops[s[4]], link = (text, href, go) => el('a', { className: 'btn ' + (go ? 'go' : 'quiet'), href, target: /^tel/.test(href) ? '' : '_blank', rel: 'noopener', textContent: text }), android = /Android/i.test(navigator.userAgent), app = CHARGE_APP[op];
  $('c-place').textContent = [spotName(s), op].filter(Boolean).join(', ');
  $('c-num').replaceChildren(...(/\*/.test(s[7]) ? [el('span', { textContent: tr(s[3] > 1 ? 'Number of one of the chargers here:' : 'Number of this charger:') }), el('b', { textContent: s[7] }), el('button', { className: 'link', textContent: tr('Copy'), async onclick() { try { await navigator.clipboard.writeText(s[7]); toast(tr('Copied')); } catch { toast(s[7]); } } })] : []));
  $('c-acts').replaceChildren(...[app && link(tr('Open the {0} app', op), android ? `https://play.google.com/store/search?c=apps&q=${encodeURIComponent(op)}` : `https://apps.apple.com/be/app/id${app}`, true), site && link(tr('Open the {0} website', op), site, !app), tel && link(tr('Call {0}: {1}', op, phone(tel)), 'tel:' + tel)].filter(Boolean));
  $('charge').showModal(); $('charge').scrollTop = 0;
}
$('c-close').onclick = () => $('charge').close();
function drawCard(box, p, t, small) {
  const c = facts(p, t), open = box.querySelector('.rules')?.open; box.hidden = false; box.style.setProperty('--z', COLOUR[c.kind]);
  const price = r => r.eur ? r.exact ? L_.money(r.eur) : tr('up to {0}', L_.money(r.eur)) : r.ticket ? tr('Free with a ticket') : tr('Free');
  const row = r => el('tr', {}, el('th', { scope: 'row', textContent: L_.span(r.mins) }), el('td', { textContent: price(r) }));
  const say = () => {
    if (speechSynthesis.speaking) return speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance([c.name, c.big, c.sub, ...c.rows.filter(r => r.mins > 60).map(r => `${L_.span(r.mins)}: ${price(r)}`), ...c.tips.slice(0, 2)].join('. ').replace(/\.\./g, '.').replace(/€(\d+)\.(\d\d)/g, (_, a, b) => +b ? +a ? `${a} euro ${+b}` : `${+b} cents` : `${a} euro`));
    u.lang = { en: 'en-GB', nl: 'nl-BE', fr: 'fr-FR' }[I18N.lang]; u.rate = .9; speechSynthesis.speak(u);
  };
  box.replaceChildren(el('div', { className: 'top' }, el('span', { textContent: c.name }), el('strong', { textContent: c.big }), el('p', { textContent: c.sub })));
  const ch = p && p.pos && (p.rule || p.near) && changed.list.find(x => x[3] === (p.rule || p.near).p[0].t && L_.distance({ lat: x[0], lon: x[1] }, p.pos) < 40);
  if (ch) box.append(el('p', { className: 'changed', textContent: ch[2] === ch[3] ? tr('New hours or prices here since {0}.', day(ch[4])) : ch[2] ? tr('Changed here on {0}. Before: {1}.', day(ch[4]), tr(ch[2]).toLowerCase()) : tr('New zone here since {0}.', day(ch[4])) }));
  if (small) return;
  if (p && p.pos) box.append(theft(p.pos, t));
  if (c.rows.length) box.append(el('table', {}, el('caption', { textContent: c.list }), el('tbody', {}, ...c.rows.map(row))));
  if (c.tips.length || c.src) { const d = el('details', { className: 'rules', open: !!open }, el('summary', { textContent: tr('Rules and hours') }), el('ul', {}, ...c.tips.map(x => el('li', { textContent: x }))), el('small', { textContent: [c.src, changed.checked && tr('Last checked for changes: {0}.', day(changed.checked))].filter(Boolean).join(' ') })); box.append(d); }
  // Meters with their number, where the city publishes them.
  const near = p ? p.meters.slice(0, 3) : [];
  if (near.length) box.append(el('div', { className: 'meters' }, el('b', { textContent: tr('Closest parking meters') }), el('ul', {}, ...near.map(m => el('li', {}, el('strong', { textContent: m.code ? tr('No. {0}', m.code) : tr('No number published') }), el('span', { textContent: `${m.address}, ${Math.max(5, Math.round(m.metres / 5) * 5)} m` }))))));
  else if (!METERED.includes(t.nl)) box.append(el('p', { className: 'meters', textContent: tr('{0} does not publish its meter numbers. You find the number on the meter itself.', tn(t)) }));
  if (speak) box.append(el('button', { className: 'quiet say', textContent: tr('Read this aloud'), onclick: say }));
}
function rLook() {
  const t = look && L_.locate(towns, look.lat, look.lon).town; $('look').hidden = $('look-acts').hidden = !t; $('list').hidden = !!t;
  $('look-title').textContent = !look ? tr({ park: 'Tap a car park on the map', charge: 'Tap a charger on the map', risk: 'Tap a place to see the theft risk' }[want] || 'Tap a street to see the price') : !t ? tr('Outside Belgium') : look.street ? `${look.street}, ${tn(t)}` : tn(t);
  if (!t) return;
  drawCard($('look'), place(look, t), t); $('look-drive').href = drive(look); $('look-park').hidden = !!S.session;
}
const drive = o => `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${o.lat.toFixed(5)},${o.lon.toFixed(5)}`;
const far = m => m < 5 ? tr('right here') : m < 950 ? `${Math.round(m / 10) * 10} m` : `${I18N.num((m / 1000).toFixed(1))} km`;
const useSpot = o => { view = 'park'; eye.remove(); setPos(o.lat, o.lon, 0, o.street ? o.mid ? 'middle' : 'address' : 'pin', o.street); drawZones(); $('panel').scrollTop = 0; center(o.lat, o.lon, 17); };
function rFind() {
  rLook();
  document.querySelectorAll('[data-want]').forEach(b => b.setAttribute('aria-pressed', b.dataset.want === want));
  const c = map.getCenter(), pos = { lat: c.lat, lon: c.lng }, list = L_.find(zones, pos, want, new Date(), 3).slice(0, 5), t = L_.locate(towns, pos.lat, pos.lon).town;
  if (want === 'park') loadLive(); if (want === 'charge') loadChargers();
  $('key-risk').hidden = want !== 'risk'; $('key-zones').hidden = !['free', 'blue'].includes(want);
  $('list-title').textContent = want === 'risk' ? tr('Theft risk') : want === 'charge' ? tr('Charging points') : want === 'park' ? tr('Car parks') : want === 'free' ? tr('Free now') : want === 'blue' ? tr('Blue disc') : tr('P+R and carpool');
  $('find-where').textContent = t ? tr('Distances are from the middle of the map, now {0}.', tn(t)) : tr('Move the map to a place in Belgium.');
  $('find-gap').textContent = want === 'risk' ? tr('Only Ghent publishes police figures per neighbourhood that apps may use. Grey means no data. It does not mean safe.') : want === 'charge' ? tr('This list does not have every charger in Belgium, and does not show if one is in use. Prices are without a subscription.') : want === 'park' ? tr('Nobody official rates how safe a car park is. Read the reviews, and choose one that is well lit, with staff or cameras.') : !t || want === 'site' ? '' : !covered(t) ? [tr('{0} publishes no open parking map that we could find.', tn(t)), townNote(t), law()].filter(Boolean).join(' ') : want === 'free' && ZONED.includes(t.nl) ? tr("Streets in {0} without any colour are outside the city's paid and blue zones. They are usually free, but check for signs.", tn(t)) : '';
  $('find-gap').hidden = !$('find-gap').textContent;
  if (want === 'risk') return $('results').replaceChildren(el('li', {}, t ? theft(pos, t) : el('span', { textContent: tr('Outside Belgium') })));
  if (want === 'charge') {
    const m = s => L_.distance(pos, { lat: s[0], lon: s[1] }); if (plug && m(plug) > 300) plug = null;
    const near = chargers.c.map(s => [s === plug ? -1 : m(s), s]).filter(x => x[0] < 10000).sort((a, b) => a[0] - b[0]).slice(0, 8);
    return $('results').replaceChildren(...(near.length ? near.map(x => chargeRow(x[1])) : [el('li', { textContent: chargers.failed ? tr('That did not work. Check your connection and try again.') : chargers.c.length ? tr('No charger listed within 10 km.') : tr('Loading...') })]));
  }
  if (want === 'park') {
    if (chosen && L_.distance(pos, { lat: chosen.y, lon: chosen.x }) > 300) chosen = null;
    const near = parks.map(s => ({ ...s, first: s === chosen, metres: L_.distance(pos, { lat: s.y, lon: s.x }) })).sort((a, b) => b.first - a.first || a.metres - b.metres).filter(s => s.metres < 5000).slice(0, 8);
    return $('results').replaceChildren(...(near.length ? near.map(parkRow) : [el('li', { textContent: tr('No car park listed within 5 km. The official lists do not have them all.') })]));
  }
  $('results').replaceChildren(...(list.length ? list.map(o => {
    const s = o.site, title = s ? s.name : tr(o.rule.p[0].t) + (o.street ? `, ${o.street}` : ''), line = s ? (s.free ? tr('Free, says the city') : tr('Price not in the official data, check on site')) + (s.places ? '. ' + tr('{0} spaces', s.places) : '') : (c => c.kind === 'free' ? tr('Free') : `${c.big}. ${c.sub}${c.kind === 'freenow' ? '' : ' ' + c.tips[0]}`)(L_.card(o.rule, new Date()));
    const go1 = el('button', { textContent: tr('Show on map'), className: 'quiet', onclick() { sheet(false); center(o.lat, o.lon, 17); if (!s) lookAt(o.lat, o.lon); } }), go2 = el('a', { className: 'btn quiet', href: drive(o), target: '_blank', rel: 'noopener', textContent: tr('Drive there') });
    return el('li', {}, el('div', {}, el('b', { textContent: title }), el('strong', { textContent: far(o.metres) }), el('small', { textContent: line })), el('span', { className: 'acts' }, go1, go2));
  }) : [el('li', { textContent: want === 'site' ? tr('No sites loaded.') : want === 'free' && t && ZONED.includes(t.nl) ? tr('No free street is listed here right now. Move the map, or try Blue disc.') : tr('Nothing listed within 3 km. Move the map, or try another choice above.') })]));
}
const MORE = [
  ['Belgian address register BeSt (FPS BOSA and the regions)', 'https://opendata.bosa.be/', 'CC BY 4.0', '2026-12'],
  ['City of Brussels: parking meters', 'https://opendata.brussels.be/explore/dataset/horodateurs-situes-sur-le-territoire-de-la-ville-de-bruxelles/', 'CC0', '2026-12'],
  ['Liège, Mons, Namur, Tournai and Verviers: parking meters', 'https://www.odwb.be/explore/?q=horodateurs', 'CC BY', '2021-10 / 2026-12'],
];
let parkSrc = {};
function rSources() { $('sources').replaceChildren(...[...Object.values(zones.src), ...Object.values(parkSrc).map(([n, u, l, d]) => [tr(n) + ': ' + tr('car parks'), u, l, d, 1]), ...Object.values(chargers.src).map(([n, u, l, d]) => [tr(n) + ': ' + tr('charging points'), u, l, d, 1]), ...(hoods ? [['City of Ghent: police figures per neighbourhood', 'https://data.stad.gent/explore/?q=criminaliteitscijfers', 'Modellicentie Gratis Hergebruik', hoods.year]] : []), ...MORE].map(([n, u, lic, d, done]) => el('li', {}, el('a', { href: u, target: '_blank', rel: 'noopener', textContent: done ? n : tr(n) }), ` ${d}, ${lic}`))); }

/* ---------- session ---------- */
function begin(state) {
  const d = S.draft, now = Date.now(), blue = d.kind === 'blue', disc = blue ? +L_.discTime(now) : null;
  const paid = d.kind === 'paid', way = paid ? wayOf(d) : '', q = estimate() || {}, m = way === 'meter' && (spot() || { meters: [] }).meters[0];
  S.session = { state, kind: d.kind, way, app: way === 'app' ? d.app : '', eur: q.eur || 0, eurExact: !!q.exact, meter: m && m.metres < 400 ? { address: m.address, metres: m.metres, lat: m.lat, lon: m.lon } : null, zone: paid && way !== 'meter' ? L_.clean(d.zone) : '', plate: d.plate, mins: d.mins, start: now, disc, end: (disc || now) + d.mins * 6e4, loc: { ...S.loc }, place: tn(townOf()) + (S.loc.street ? `, ${S.loc.street}` : ''), warned: 0, rule: q.rule };
  save(); showMap(); render(); $('panel').scrollTop = 0;
}
function finish() {
  const s = S.session, q = s.kind === 'paid' && wayOf(s) === 'meter' ? s.rule && { eur: s.eur } : s.kind === 'paid' && s.rule && L_.quote(s.rule, s.start, Math.max(1, Math.ceil((Date.now() - s.start) / 6e4)), true);
  S.history.unshift({ eur: q ? q.eur : null, start: s.start, stop: Date.now(), place: s.place, kind: s.kind, zone: s.zone, plate: s.plate, pos: s.loc.lat ? { lat: s.loc.lat, lon: s.loc.lon } : null });
  S.history = S.history.slice(0, 200); S.session = null; S.loc = null; S.step = 'where'; S.draft.zone = '';
  save(); drawBorders(); drawDots(); showMap(); render(); toast(tr('Parking finished and saved in History'));
}
const askNotify = () => { try { if (!preview && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch {} };
async function alertUser(t) {
  toast(t); if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
  try { if (Notification.permission === 'granted') (await navigator.serviceWorker.ready).showNotification('Honestparking', { body: t, icon: 'icon-192.png', tag: 'honestparking' }); } catch {}
}
function tick() {
  const s = S.session; if (!s || s.state !== 'active') return;
  const left = s.end - Date.now(), level = left <= 0 ? 2 : left <= 6e5 && s.end - s.start > 6e5 ? 1 : 0;
  if (level > s.warned) { s.warned = level; save(); alertUser(level === 2 ? tr('Your parking time is up.') : tr('{0} minutes left. Time to walk back.', Math.ceil(left / 6e4))); }
  if (view === 'park') rActive();
}
// Prices depend on the time, so refresh what is on screen every minute.
setInterval(() => { if (document.hidden || !towns.length) return; if (view === 'find') rLook(); else if (view === 'park' && !S.session && S.step === 'where') rWhere(); }, 6e4);

/* ---------- events ---------- */
function resetPlate() { editing = null; $('plate-form').reset(); $('p-err').textContent = ''; $('p-cancel').hidden = true; }
document.querySelector('nav').onclick = e => {
  const b = e.target.closest('button'), v = b && b.dataset.view; if (!v) return;
  view = v; sheet(false); if (speak) speechSynthesis.cancel();
  const at = S.session ? S.session.loc : S.loc;
  render();
  if (v === 'find' && !look && at && at.lat) { center(at.lat, at.lon, 16); look = { lat: at.lat, lon: at.lon, acc: 0, street: at.street }; }
  if (v !== 'find') eye.remove(); else if (look) eye.setLatLng([look.lat, look.lon]).addTo(map);
  if (v === 'park') showMap(true);
  render(); drawDots(); drawZones(); $('panel').scrollTop = 0;
};
// Three text sizes, remembered on this phone.
const SIZES = [['normal', 100], ['large', 118], ['extra large', 138]];
function setSize() { const [name, pc] = SIZES[S.size || 0]; document.documentElement.style.fontSize = pc + '%'; document.documentElement.dataset.size = S.size || 0; $('size').setAttribute('aria-label', tr('Text size: {0}. Tap to change', tr(name))); return tr(name); }
$('size').onclick = () => { S.size = ((S.size || 0) + 1) % SIZES.length; save(); toast(tr('Text size: {0}', setSize())); };
// Language: the one chosen before, else the phone's own. Fixed page texts are looked up by their English original.
const fixed = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
while (walk.nextNode()) { const n = walk.currentNode, k = n.nodeValue.trim(); if (I18N.T[k]) fixed.push(s => n.nodeValue = n.nodeValue.replace(n.nodeValue.trim(), () => tr(k))); }
for (const a of ['aria-label', 'placeholder']) document.querySelectorAll(`[${a}]`).forEach(e => { const k = e.getAttribute(a); if (I18N.T[k]) fixed.push(() => e.setAttribute(a, tr(k))); });
function setLang(l) {
  I18N.set(l); document.documentElement.lang = $('lang').value = I18N.lang; document.querySelectorAll('.privacy').forEach(a => a.href = 'privacy.html#' + I18N.lang); fixed.forEach(f => f()); sheet(false); setSize(); rSources(); delete $('clear').dataset.sure;
  for (const [c, k] of [['in', 'Zoom in'], ['out', 'Zoom out']]) { const b = document.querySelector('.leaflet-control-zoom-' + c); b.title = tr(k); b.setAttribute('aria-label', tr(k)); }
}
setLang(S.lang || ((navigator.languages || [navigator.language]).map(l => l.slice(0, 2)).find(l => ['nl', 'fr', 'en'].includes(l)) || 'en'));
$('lang').onchange = e => { if (speak) speechSynthesis.cancel(); S.lang = e.target.value; save(); setLang(S.lang); drawBorders(); render(); };
document.querySelectorAll('.back').forEach(b => b.onclick = () => go(b.dataset.step));
document.querySelector('.seg').onclick = e => { const k = e.target.dataset.kind; if (k) { S.draft.kind = k; if (k === 'blue') { const p = spot(); S.draft.mins = p && p.rule && p.rule.p[0].k === 'blue' && p.rule.p[0].m || 120; } save(); rZone(); } };
document.querySelector('.want').onclick = e => { const w = (e.target.closest('button') || e.target).dataset.want; if (w) { want = w; look = null; lookReq++; eye.remove(); map.closePopup(); $('panel').scrollTop = 0; if (w === 'site' && map.getZoom() > 11) map.setZoom(11); if (w === 'risk' && map.getZoom() > 13) map.setZoom(13); drawZones(); rFind(); } };
$('look-park').onclick = () => useSpot(look);
$('less').onclick = () => bump(-15); $('more').onclick = () => bump(15);
function bump(n) { const d = S.draft; d.mins = Math.max(15, Math.min(1440, (n > 0 ? Math.floor(d.mins / 15) : Math.ceil(d.mins / 15)) * 15 + n)); save(); rZone(); }
// The sheet over the map: half or full height. Tap the grip, or drag it.
function sheet(full) { document.body.classList.toggle('full', full); $('grip').setAttribute('aria-expanded', full); $('grip').lastChild.textContent = full ? tr('Show less') : tr('Show more'); }
{ let y = 0, dragged = false; const g = $('grip');
  g.onpointerdown = e => { y = e.clientY; dragged = false; g.setPointerCapture(e.pointerId); };
  g.onpointerup = e => { const d = e.clientY - y; if (Math.abs(d) > 24) { dragged = true; sheet(d < 0); } };
  g.onclick = () => { if (dragged) dragged = false; else sheet(!document.body.classList.contains('full')); }; }
$('locate').onclick = () => {
  if (view === 'park' && S.session) return showMap(true);
  if (view === 'park') return find();
 if (!navigator.geolocation || preview) return toast(tr('This preview cannot read your GPS. Drag the map instead.')); navigator.geolocation.getCurrentPosition(p => { center(p.coords.latitude, p.coords.longitude, 17); lookAt(p.coords.latitude, p.coords.longitude); }, () => toast(tr('No location. Drag the map instead.')), { enableHighAccuracy: true, timeout: 15000 }); };
$('find').onclick = find; $('yes').onclick = () => {
  const p = spot(), d = S.draft;
  const r = p && (p.rule || p.near); if (r) { const st = L_.status(r, new Date()), k = st.kind === 'freenow' || st.kind === 'free' ? 'free' : st.part.k === 'blue' ? 'blue' : 'paid'; if (k !== d.kind) { d.kind = k; d.mins = k === 'blue' ? st.part.m || 120 : 60; } }
  go('zone');
};
/* ---------- search: every official street and house number, on the phone itself ---------- */
let streets = null, loading = null; const addr = {};
const needStreets = () => loading || (loading = fetch('data/streets.txt').then(r => { if (!r.ok) throw 0; return r.text(); }).then(t => { streets = L_.loadStreets(t, towns); if (searching()) search(); }).catch(() => { loading = null; if (searching()) hits(el('p', { textContent: tr('The street names did not load. Check your internet and try again.') })); }));
const searching = () => document.body.classList.contains('searching');
function hits(...kids) { $('hits').replaceChildren(...kids); $('hits').hidden = !kids.length; }
function endSearch(clear) { document.body.classList.remove('searching'); hits(); if (clear) $('q').value = ''; $('q').blur(); }
const hitRow = (big, small, onclick) => el('button', { onclick }, el('b', { textContent: big }), el('span', { textContent: small }));
let found = [];
function search() {
  const q = $('q').value.trim(); found = []; if (q.length < 2) return hits();
  const T = L_.findTowns(towns, q).map(t => ({ t }));
  const c = map.getCenter(), pos = S.loc && S.loc.lat ? S.loc : map.getZoom() > 11 ? { lat: c.lat, lon: c.lng } : null;
  found = streets ? [...T, ...L_.findStreets(streets, towns, q, pos, 6 - T.length)] : T;
  const rows = found.map(f => f.t ? hitRow(tn(f.t), tr('Town'), () => pick(f)) : hitRow(L_.streetLabel(f.s) + (f.num ? ' ' + f.num : ''), `${f.s.post} ${tn(f.s.town)}${f.s.part && L_.fold(f.s.part) !== L_.fold(tn(f.s.town)) ? ` (${f.s.part})` : ''}`, () => pick(f)));
  if (!streets) rows.push(el('p', { textContent: tr('Loading the street names…') })); else if (!rows.length) rows.push(el('p', { textContent: tr('No street found. Check the spelling, or add the name of the town.') }));
  hits(...rows);
}
function pick(f) {
  if (f.t) { endSearch(true); return pickTown(f.t); }
  if (!f.s.lat) { endSearch(true); pickTown(f.s.town); return toast(tr('{0} has no house numbers in the official list, so we do not know where it is. Tap your car on the map.', L_.streetLabel(f.s))); }
  return f.num ? toHouse(f.s, f.num) : askNumber(f.s);
}
// No number typed: show the street, then ask. The number is what makes the price right.
function askNumber(s) {
  const name = L_.streetLabel(s); put(s, name, true); $('q').value = '';
  const inp = el('input', { id: 'hn', inputMode: 'numeric', autocomplete: 'off', maxLength: 8, enterKeyHint: 'go' });
  const form = el('form', { onsubmit(e) { e.preventDefault(); if (inp.value.trim()) toHouse(s, inp.value); else endSearch(true); } }, el('label', { htmlFor: 'hn', textContent: tr('House number in {0}?', name) }), el('div', { className: 'row' }, inp, el('button', { className: 'go', textContent: tr('Show') })), el('button', { type: 'button', className: 'quiet wide', textContent: tr('I do not know the number'), onclick: () => endSearch(true) }));
  document.body.classList.add('searching'); hits(form); inp.focus();
}
const lines = async t => addr[t.id] = addr[t.id] || (await fetch(`data/addr/${t.id}.txt`).then(r => { if (!r.ok) throw 0; return r.text(); })).split('\n');
async function toHouse(s, num) {
  const name = L_.streetLabel(s), want = String(num).trim().toUpperCase(); let h;
  try {
    h = L_.house(s, (await lines(s.town))[s.i], want);
    // Long Brussels streets run through several communes, each with its own numbers.
    if (!(h && h.exact) && s.town.region === '04000') for (const o of streets.filter(o => o !== s && o.lat && o.town.region === '04000' && o.names[0] === s.names[0] && L_.distance(o, s) < 6000)) { const x = L_.house(o, (await lines(o.town))[o.i], want); if (x && x.exact) { h = x; break; } }
  } catch { endSearch(true); put(s, name, true); return toast(tr('The house numbers did not load. This is the middle of the street.')); }
  endSearch(true);
  if (!h) { put(s, name, true); return toast(tr('Number {0} is not in the official list. This is the middle of the street.', want)); }
  put(h, `${name} ${h.num}`, false); if (!h.exact) toast(tr('Number {0} is not in the official list. This is number {1}, the closest one.', want, h.num));
}
function put(at, label, mid) {
  sheet(false); if (view === 'find') { center(at.lat, at.lon, 17); return lookAt(at.lat, at.lon, label, mid); }
  if (!S.session) setPos(at.lat, at.lon, 0, mid ? 'middle' : 'address', label);
}
let sq; $('q').oninput = () => { document.body.classList.add('searching'); needStreets(); clearTimeout(sq); sq = setTimeout(search, 160); };
$('q').onfocus = () => { needStreets(); document.body.classList.add('searching'); search(); };
$('q').onkeydown = e => { if (e.key === 'Escape') endSearch(true); if (e.key === 'Enter') { e.preventDefault(); clearTimeout(sq); search(); if (found.length) pick(found[0]); } };
document.addEventListener('pointerdown', e => { if (searching() && !e.target.closest('#top')) endSearch(false); });
function pickTown(t) {
  sheet(false); if (view === 'find') return toTown(t); if (S.session) return; streetReq++;
  S.loc = { town: t.id, at: Date.now(), how: 'town', others: [], street: '', acc: 0 }; save(); drawBorders(); drawDots(); showMap(true); render();
}
function toTown(t) {
  look = null; lookReq++; eye.remove();
  // Zoom to the parking zones when the town has them: the middle of a commune is often a field.
  const own = zones.shapes.filter(s => { const x = (s.box[0] + s.box[2]) / 2, y = (s.box[1] + s.box[3]) / 2; return x > t.box[0] && x < t.box[2] && y > t.box[1] && y < t.box[3] && s.rule.p.some(p => p.k === 'paid') && L_.locate([t], y, x).town; });
  const mid = a => a.sort((x, y) => x - y)[a.length >> 1];
  if (own.length) map.setView([mid(own.map(s => (s.box[1] + s.box[3]) / 2)), mid(own.map(s => (s.box[0] + s.box[2]) / 2))], 15); else map.fitBounds([[t.box[1], t.box[0]], [t.box[3], t.box[2]]]);
  render(); toast(tr('{0}. Tap a street to see the price.', tn(t)));
}
$('zone').oninput = e => { S.draft.zone = e.target.value; save(); };
$('plate').onchange = e => { S.draft.plate = e.target.value; save(); };
$('add-plate').onclick = () => { view = 'plates'; render(); $('p-num').focus(); };
$('review').onclick = () => {
  const d = S.draft, err = !d.plate || !S.plates.length ? tr('Add your licence plate first.') : !(d.mins >= 5 && d.mins <= 1440) ? tr('Choose how long you are staying.') : '';
  $('zone-err').textContent = err; if (!err) go(d.kind === 'paid' ? 'pay' : 'review');
};
$('ways').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.draft.way = b.dataset.way; save(); rPay(); };
$('pay-next').onclick = () => {
  const d = S.draft, err = !d.way ? tr('Choose how you want to pay.') : d.way === 'app' && !d.app ? tr('Choose your parking app.') : d.way === 'sms' && L_.clean(d.zone).length < 2 ? tr('Fill in the zone code from the parking meter.') : '';
  $('pay-err').textContent = err; if (!err) go('review');
};
$('start').onclick = () => { askNotify(); begin(S.draft.kind === 'paid' ? 'sent' : 'active'); };
$('sms-open').onclick = e => { if (preview && wayOf(S.session) === 'sms') { e.preventDefault(); toast(tr('This preview cannot open your messages app. Copy the text instead.')); } };
async function copy(text, done) { try { await navigator.clipboard.writeText(text); toast(done); } catch { toast(tr('Copying is blocked here. Type the text over.')); } }
$('sms-copy').onclick = () => copy($('sms-body').textContent, tr('Copied. Send it to 4411.'));
$('confirmed').onclick = () => { const s = S.session; if (s.state === 'stopping') return finish(); s.state = 'active'; s.start = Date.now(); s.end = s.start + s.mins * 6e4; save(); render(); };
$('cancel').onclick = () => { if (S.session.state === 'stopping') S.session.state = 'active'; else { S.session = null; S.step = 'pay'; } save(); showMap(); render(); };
$('stop').onclick = () => { if (S.session.kind !== 'paid' || wayOf(S.session) === 'meter') return finish(); S.session.state = 'stopping'; save(); render(); };
$('plus').onclick = () => { const s = S.session; s.end = Math.max(s.end, Date.now()) + 9e5; s.warned = 0; save(); render(); };
$('ics').onclick = () => { const a = el('a', { href: URL.createObjectURL(new Blob([L_.ics(S.session)], { type: 'text/calendar' })), download: 'parking.ics' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4); };
$('clear').onclick = e => { if (e.target.dataset.sure) { S.history = []; delete e.target.dataset.sure; e.target.textContent = tr('Clear history'); save(); render(); } else { e.target.dataset.sure = 1; e.target.textContent = tr('Tap again to delete everything'); } };
$('p-cancel').onclick = resetPlate;
$('plate-form').onsubmit = e => {
  e.preventDefault();
  const num = L_.clean($('p-num').value), name = $('p-name').value.trim();
  const err = num.length < 2 ? tr('Type your licence plate.') : S.plates.some(p => p.num === num && num !== editing) ? tr('You already saved this plate.') : '';
  $('p-err').textContent = err; if (err) return;
  const old = S.plates.find(p => p.num === editing), first = !S.plates.length;
  if (old) { Object.assign(old, { num, name }); if (S.draft.plate === editing) S.draft.plate = num; } else { S.plates.push({ num, name }); S.draft.plate = num; }
  save(); resetPlate(); toast(L_.standardPlate(num) ? tr('Plate saved') : tr('Saved. Not the usual Belgian format, so check it once more.'));
  if (!S.session && (first || S.step === 'zone')) view = 'park';
  render();
};
document.addEventListener('visibilitychange', () => { if (document.hidden) return; tick(); if (loadedAt && Date.now() - loadedAt > 36e5) loadData().then(() => { drawZones(); if (view !== 'find') drawDots(); if (!S.session && !/INPUT/.test(document.activeElement.tagName)) render(); }).catch(() => {}); });
new ResizeObserver(() => map.invalidateSize()).observe($('map'));

// The daily check rewrites these files. Fetch them at the start, and again when the app comes back after an hour.
const file = f => fetch(`data/${f}.json`, { cache: 'no-cache' }).then(r => { if (!r.ok) throw 0; return r.json(); }), soft = (f, d) => file(f).catch(() => d);
async function loadData() {
  const [z, m, k, c] = await Promise.all([file('zones').then(L_.loadZones), soft('meters', { m: [] }), soft('parks', { parks: [], src: {}, gent: null }), soft('changes', { list: [] })]);
  zones = z; zones.meters.push(...m.m); parks = k.parks; parkSrc = k.src; hoods = k.gent; changed = c; loadedAt = Date.now(); rSources();
}
Promise.all([fetch('data/belgium.json').then(r => r.json()), loadData().catch(() => {})]).then(async ([topo]) => {
  towns = L_.loadTowns(topo);
  // A confirmed place goes stale: after 10 minutes without a session, ask again.
  if (!S.session && S.loc && !(Date.now() - (S.loc.at || 0) < 6e5)) { S.loc = null; S.step = 'where'; }
  if (S.step === 'review') S.step = 'zone';
  drawBorders(); drawDots(); showMap(true); drawZones(); render(); timer = setInterval(tick, 1000); tick();
  if (!S.session && !S.loc && !preview) try { if ((await navigator.permissions.query({ name: 'geolocation' })).state === 'granted') find(); } catch {}
}).catch(() => { $('where-note').textContent = tr('The map of towns did not load. Check your connection and reopen the app.'); $('where-note').className = 'warn'; });
if (!preview && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
