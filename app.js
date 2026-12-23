{
const $ = id => document.getElementById(id), L_ = Logic, KEY = 'parkcheck-v1';
const preview = window.top !== window; // inside a sandboxed frame: no GPS, SMS links or downloads
let S = { plates: [], history: [], draft: { kind: 'paid', zone: '', plate: '', mins: 60 }, loc: null, step: 'where', session: null };
try { S = Object.assign(S, JSON.parse(localStorage.getItem(KEY))); } catch {}
let view = 'park', towns = [], zones = { shapes: [], sites: [], meters: [], src: {} }, busy = false, streetReq = 0, editing = null, ticks = {}, timer, saveFailed = false;
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { if (!saveFailed) { saveFailed = true; toast('This browser will not remember your details after you close it.'); } } };
const hm = t => new Date(t).toLocaleTimeString('en-BE', { hour: '2-digit', minute: '2-digit', hour12: false });
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
let tt; function toast(m) { $('toast').textContent = m; clearTimeout(tt); tt = setTimeout(() => $('toast').textContent = '', 4500); }
const townOf = () => S.loc && towns.find(t => t.id === S.loc.town);

/* ---------- map ---------- */
const map = L.map('map', { zoomControl: false, minZoom: 7 }).setView([50.6, 4.5], 7);
L.control.zoom({ position: 'bottomright' }).addTo(map);
map.attributionControl.setPrefix(false);
if (!preview) L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
const borders = L.layerGroup().addTo(map);
const dots = L.layerGroup().addTo(map);
const HUE = { red: '#c8102e', orange: '#ef7d00', yellow: '#f5c400', green: '#2e9e4f', grey: '#7a828c', blue: '#1f6bd0', pink: '#f277c6', purple: '#8e3fbf', free: '#00a08a' };
// On the map, colour says what you may do now, not the city's own zone colour.
const NOW = { free: '#00a08a', freenow: '#00a08a', blue: '#1f6bd0', ticket: '#8e3fbf', paid: '#d3142f', check: '#ef7d00', closed: '#6b7480' };
const spot = () => S.loc && S.loc.lat ? L_.parkingAt(zones, S.loc) : null;
const canvas = L.canvas({ padding: .3 }), overlay = L.layerGroup().addTo(map);
let want = 'free';
function drawDots() {
  dots.clearLayers(); const p = spot(); if (!p || S.session || view !== 'park') return;
  for (const m of p.meters.slice(0, 25)) L.circleMarker([m.lat, m.lon], { radius: 7, color: '#fff', weight: 2, fillColor: HUE[m.z], fillOpacity: 1 }).bindTooltip(document.createTextNode(`${m.code}, ${m.address}`).textContent.replace(/[&<>]/g, '')).addTo(dots);
}
function drawZones() {
  overlay.clearLayers();
  const b = map.getBounds().pad(.2), far = map.getZoom() < 14;
  $('zoom-hint').hidden = view !== 'find' || !far;
  if (S.session || (view !== 'find' && S.step !== 'where') || view === 'plates' || view === 'history') return;
  if (view === 'find') for (const s of zones.sites) if (b.contains([s.lat, s.lon]) && (want === 'site' ? s.kind !== 'park' : want === 'free' && s.free)) L.circleMarker([s.lat, s.lon], { radius: 9, color: '#fff', weight: 2, fillColor: s.free ? NOW.free : '#0a4da3', fillOpacity: 1, renderer: canvas, interactive: false }).addTo(overlay);
  if (far) return;
  const now = new Date(), memo = new Map();
  for (const s of zones.shapes) {
    if (s.box[0] > b.getEast() || s.box[2] < b.getWest() || s.box[1] > b.getNorth() || s.box[3] < b.getSouth()) continue;
    let k = memo.get(s.rule); if (!k) memo.set(s.rule, k = L_.status(s.rule, now).kind);
    const hit = view !== 'find' || (want === 'blue' ? s.rule.p.some(p => p.k === 'blue') : want === 'free' ? k === 'free' || k === 'freenow' : false);
    const o = { renderer: canvas, interactive: false, color: want === 'blue' && hit && view === 'find' ? NOW.blue : NOW[k], fillColor: want === 'blue' && hit && view === 'find' ? NOW.blue : NOW[k] }, ll = s.rings.map(r => r.map(([x, y]) => [y, x]));
    overlay.addLayer(s.type === 'area' ? L.polygon(ll, { ...o, weight: hit ? 1.5 : .5, fillOpacity: hit ? .42 : .2 }) : s.type === 'line' ? L.polyline(ll, { ...o, weight: hit ? 7 : 4, opacity: hit ? .85 : .45 }) : L.circleMarker(ll[0][0], { ...o, weight: 0, radius: hit ? 6 : 4, fillOpacity: hit ? .85 : .3 }));
  }
}
let mv; map.on('moveend', () => { clearTimeout(mv); mv = setTimeout(() => { drawZones(); if (view === 'find') rFind(); }, 120); });
const pin = L.marker([50.6, 4.5], { draggable: true, autoPan: true, keyboard: false, icon: L.divIcon({ className: 'pin', iconSize: [44, 54], iconAnchor: [22, 53], html: '<svg viewBox="0 0 44 54"><path d="M22 53C8 36 3 29 3 20a19 19 0 0 1 38 0c0 9-5 16-19 33z" fill="#d3142f" stroke="#fff" stroke-width="2.5"/><path d="M17 31V11h6a6 6 0 0 1 0 12h-6" fill="none" stroke="#fff" stroke-width="4.5"/></svg>' }) });
const halo = L.circle([0, 0], { radius: 1, color: '#d3142f', weight: 1, fillOpacity: .12, interactive: false });
pin.on('dragend', () => { const p = pin.getLatLng(); setPos(p.lat, p.lng, 0, 'pin'); });
map.on('click', e => {
  if (view === 'find') return tapInfo(e.latlng);
  if (!S.session && view === 'park' && S.step === 'where') setPos(e.latlng.lat, e.latlng.lng, 0, 'pin');
});

function drawBorders() {
  borders.clearLayers();
  const cur = townOf();
  for (const t of towns) {
    const on = t === cur;
    const p = L.polygon(t.rings.map(r => r.map(([x, y]) => [y, x])), { color: on ? '#0a4da3' : '#6a89b3', weight: on ? 3 : .8, fillColor: '#0a4da3', fillOpacity: on && preview ? .1 : 0, interactive: false });
    if (on && (preview || !S.loc.lat)) p.bindTooltip(t.name, { permanent: true, direction: 'center' });
    borders.addLayer(p);
  }
}
function showMap(move) {
  const l = S.session ? S.session.loc : S.loc;
  if (l && l.lat) { pin.setLatLng([l.lat, l.lon]).addTo(map); pin.dragging[S.session || S.step !== 'where' ? 'disable' : 'enable'](); if (l.acc > 25) halo.setLatLng([l.lat, l.lon]).setRadius(l.acc).addTo(map); else halo.remove(); if (move) { if (l.acc > 150) map.fitBounds(L.latLng(l.lat, l.lon).toBounds(l.acc * 2)); else map.setView([l.lat, l.lon], preview ? 13 : 17); } }
  else { pin.remove(); halo.remove(); const t = townOf(); if (t && move) map.fitBounds([[t.box[1], t.box[0]], [t.box[3], t.box[2]]], { padding: [16, 16] }); }
}

/* ---------- location ---------- */
function setPos(lat, lon, acc, how) {
  const r = L_.locate(towns, lat, lon, acc);
  S.loc = { lat, lon, acc, how, at: Date.now(), town: r.town && r.town.id, others: r.others.map(o => o.town.id), street: '' };
  S.step = 'where'; save(); drawBorders(); drawDots(); showMap(how === 'gps'); render(); street();
}
async function street() {
  const l = S.loc, n = ++streetReq;
  if (preview || !l || !l.town || !l.lat) return;
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=${l.lat.toFixed(5)}&lon=${l.lon.toFixed(5)}`, { signal: AbortSignal.timeout(8000) });
    const a = (await r.json()).address || {};
    if (n !== streetReq || S.loc !== l) return;
    l.street = [a.road || a.pedestrian || a.square, a.house_number].filter(Boolean).join(' ');
    save(); render();
  } catch { /* the street name is a bonus: the pin and town still work */ }
}
function find() {
  if (!navigator.geolocation) return failed();
  busy = true; render();
  navigator.geolocation.getCurrentPosition(p => { busy = false; if (S.session) return; setPos(p.coords.latitude, p.coords.longitude, Math.round(p.coords.accuracy), 'gps'); }, e => { busy = false; failed(e); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
}
function failed(e) {
  render();
  note(preview ? 'This preview cannot read your GPS. Pick your town below, or tap the map to place the pin.' : e && e.code === 1 ? 'Location is switched off for this app. Allow it in your browser settings, or pick your town below.' : 'No GPS signal. Try again outside, or pick your town below.', true);
}
function note(t, warn) { $('where-note').textContent = t; $('where-note').className = warn ? 'warn' : ''; }

/* ---------- rendering ---------- */
function render() {
  const s = S.session, cur = view !== 'park' ? view : s ? (s.state === 'active' ? 'active' : 'sent') : S.step;
  for (const v of ['where', 'zone', 'review', 'sent', 'active', 'find', 'plates', 'history']) $('v-' + v).hidden = v !== cur;
  document.querySelectorAll('nav button').forEach(b => b.dataset.view === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  ({ where: rWhere, zone: rZone, review: rReview, sent: rSent, active: rActive, find: rFind, plates: rPlates, history: rHist })[cur]();
}
function go(step) { S.step = step; if (step === 'review') ticks = {}; save(); render(); showMap(); drawZones(); $('panel').scrollTop = 0; $('panel').scrollIntoView({ block: 'nearest' }); }

function rWhere() {
  const l = S.loc, t = townOf();
  $('find').disabled = busy; $('find').textContent = busy ? 'Looking for you…' : l ? 'Detect my location again' : 'Find my location';
  $('find').className = l && t ? 'quiet' : 'go'; $('find').style.cssText = l && t ? 'width:100%;margin-top:10px' : '';
  $('yes').hidden = !t || busy; $('where-lead').hidden = !t;
  $('town').textContent = t ? t.name : l ? 'Outside Belgium' : 'Where is your car?';
  $('street').textContent = l && l.street ? `Near ${l.street}` : '';
  if (busy) return note('');
  if (!l) return note('We find your town first, then you check it before anything is sent.');
  if (!t) return note('Parkcheck only covers Belgium for now. Wrong spot? Drag the pin or pick a town.', true);
  const near = (l.others || []).map(i => towns.find(x => x.id === i)).filter(Boolean).slice(0, 3).map(x => x.name);
  if (near.length) note(`You are close to the border with ${near.join(' and ')}. Rules and zone codes differ there, so check the sign.`, true);
  else if (l.acc > 100) note(`GPS is only accurate to about ${l.acc > 999 ? Math.round(l.acc / 1000) + ' km' : l.acc + ' m'} right now. Drag the pin to your car.`, true);
  else note(l.how === 'gps' ? `Accurate to about ${l.acc} m. Drag the pin if it is off.` : l.how === 'pin' ? 'You placed the pin yourself.' : 'Tap the map to mark the exact spot of your car.');
}
function rZone() {
  const d = S.draft, blue = d.kind === 'blue', free = d.kind === 'free'; $('zone-err').textContent = '';
  document.querySelectorAll('[data-kind]').forEach(b => b.setAttribute('aria-pressed', b.dataset.kind === d.kind));
  $('paid-only').hidden = d.kind !== 'paid'; $('blue-only').hidden = !blue; $('free-only').hidden = !free;
  if (document.activeElement !== $('zone')) $('zone').value = d.zone;
  if (document.activeElement !== $('mins')) $('mins').value = d.mins;
  $('mins-label').textContent = blue ? 'How long does the sign allow?' : free ? 'When should we remind you?' : 'How long are you staying?';
  $('plate').replaceChildren(...(S.plates.length ? S.plates.map(p => el('option', { value: p.num, textContent: L_.showPlate(p.num) + (p.name ? ` (${p.name})` : ''), selected: p.num === d.plate })) : [el('option', { value: '', textContent: 'No plate saved yet' })]));
  if (S.plates.length && !S.plates.some(p => p.num === d.plate)) d.plate = S.plates[0].num;
  const p = spot(); info(p);
  const used = L_.knownCodes(S.history, S.loc && S.loc.lat ? S.loc : null).slice(0, 2).map(h => [h.zone, `used here ${new Date(h.start).toLocaleDateString('en-BE', { day: 'numeric', month: 'short' })}`]);
  const close = p ? p.meters.filter(m => !used.some(u => u[0] === m.code)).slice(0, 3).map(m => [m.code, `${m.address}, ${Math.round(m.metres / 5) * 5} m`]) : [];
  $('known').replaceChildren(...[...used, ...close].map(([code, why]) => { const b = el('button', { onclick() { d.zone = code; save(); rZone(); } }, el('b', { textContent: code }), ' ' + why); b.setAttribute('aria-pressed', L_.clean(d.zone) === code); return b; }));
  $('quick').replaceChildren(...[30, 60, 90, 120, 180].map(m => { const b = el('button', { textContent: m < 60 ? `${m} min` : `${m / 60} h`, onclick() { d.mins = m; $('mins').value = m; save(); rZone(); } }); b.setAttribute('aria-pressed', d.mins === m); return b; }));
}
function rReview() {
  const d = S.draft, blue = d.kind === 'blue', now = Date.now();
  const place = townOf().name + (S.loc.street ? `, ${S.loc.street}` : '');
  const rows = [['place', 'Your car is in', place], blue ? ['zone', 'The sign shows a blue zone, maximum', L_.span(d.mins)] : d.kind === 'free' ? ['zone', 'No sign or blue line says otherwise', 'Free here'] : ['zone', 'Zone code on the meter', L_.clean(d.zone)], ['plate', 'Plate on the car', L_.showPlate(d.plate)]];
  $('checks').replaceChildren(...rows.map(([k, label, val]) => el('label', { htmlFor: 'c-' + k }, el('input', { type: 'checkbox', id: 'c-' + k, checked: !!ticks[k], onchange() { ticks[k] = this.checked; $('start').disabled = !rows.every(r => ticks[r[0]]); } }), el('span', { textContent: label }), el('b', { textContent: val }))));
  const odd = !L_.standardPlate(d.plate) ? 'This plate does not follow the current Belgian format (1-ABC-234). That is fine for older, personalised or foreign plates, but read it twice. ' : '';
  $('review-note').textContent = odd + (blue ? `Set your parking disc to ${hm(L_.discTime(now))}, the half-hour mark after you arrived.` : d.kind === 'free' ? `Reminder set for ${hm(now + d.mins * 6e4)}. Nothing is paid or sent.` : `Reminder set for ${hm(now + d.mins * 6e4)}. You pay the city's rate until you stop.`);
  const p = spot(), st = p && p.rule && L_.status(p.rule, new Date()), sure = p && p.rule && !p.other.length, listed = sure && { blue: 'blue', free: 'free', paid: 'paid' }[p.rule.p[0].k], max = sure && d.kind === p.rule.p[0].k && p.rule.p[0].m;
  const warn = [d.kind === 'paid' ? L_.codeWarning(zones, d.zone, S.loc, townOf()) : '', max && d.mins > max ? `The longest stay here is ${L_.span(max)} during the controlled hours.` : '', listed && listed !== d.kind && !(d.kind === 'free' && st.kind === 'freenow') ? `The official map lists this spot as: ${p.rule.p[0].t.toLowerCase()}.` : '', sure && p.rule.p[0].k === 'closed' ? `The official map says: ${p.rule.p[0].t.toLowerCase()}.` : '', d.kind === 'free' && st && st.kind === 'freenow' && now + d.mins * 6e4 > nextStart(st.until, now) ? `Free only until ${st.until}.` : ''].filter(Boolean).join(' ');
  $('review-warn').textContent = warn; $('review-warn').hidden = !warn;
  $('start').textContent = blue ? 'My disc is set, start the timer' : d.kind === 'free' ? 'Remember my car' : 'Prepare the text to 4411';
  $('start').disabled = !rows.every(r => ticks[r[0]]);
}
function rSent() {
  const s = S.session, stop = s.state === 'stopping', body = stop ? 'Q' : L_.smsStart(s.zone, s.plate);
  $('sent-title').textContent = stop ? 'Stop paying' : 'Send this text';
  $('sent-text').textContent = stop ? 'Send Q, then wait for the reply. Until 4411 confirms, assume you are still paying.' : 'Nothing is paid until 4411 replies. Check that the plate in the reply is yours.';
  $('sms-body').textContent = body; $('sms-open').href = L_.smsLink(body);
  $('confirmed').textContent = stop ? 'Yes, 4411 says it stopped' : 'Yes, 4411 confirmed';
  $('cancel').textContent = stop ? 'I am staying longer' : 'I did not send it, go back';
}
function rActive() {
  const s = S.session, paid = s.kind === 'paid', free = s.kind === 'free', left = s.end - Date.now(), late = left <= 0, m = Math.ceil(Math.abs(left) / 6e4);
  $('v-active').className = late ? 'late' : '';
  $('act-lead').textContent = late ? (free ? 'Reminder was' : 'Over time by') : paid || free ? 'Reminder in' : 'Disc time left';
  $('count').textContent = `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  $('fill').style.width = Math.max(0, Math.min(100, late ? 100 : left / (s.end - s.start) * 100)) + '%';
  $('act-text').textContent = `${s.place}${s.zone ? `, zone ${s.zone}` : ''}. ${late ? (paid ? 'You may still be paying: go and stop it.' : free ? 'Your reminder time has passed.' : 'Move your car now.') : `Be back by ${hm(s.end)}.`}`;
  $('act-plate').textContent = L_.showPlate(s.plate);
  $('stop').textContent = paid ? 'Stop parking' : 'I have left the spot';
  $('plus').hidden = s.kind === 'blue'; $('ics').hidden = preview;
  $('walk').hidden = !s.loc.lat; if (s.loc.lat) $('walk').href = `https://www.google.com/maps/dir/?api=1&travelmode=walking&destination=${s.loc.lat},${s.loc.lon}`;
  $('act-note').textContent = paid ? 'This reminder does not stop your payment, and it does not extend the maximum stay on the sign.' : free ? 'Free parking: nothing to stop or pay.' : `Disc set to ${hm(s.disc)}.`;
}
function rPlates() {
  $('plate-list').replaceChildren(...S.plates.map(p => el('li', {}, el('div', { className: 'plate', textContent: L_.showPlate(p.num) }), el('div', { textContent: p.name || '' }),
    el('button', { className: 'quiet', textContent: 'Edit', onclick() { editing = p.num; $('p-num').value = L_.showPlate(p.num); $('p-name').value = p.name; $('p-cancel').hidden = false; $('p-num').focus(); } }),
    el('button', { className: 'quiet', textContent: 'Remove', onclick() { S.plates = S.plates.filter(x => x !== p); if (editing === p.num) resetPlate(); save(); render(); toast(`${L_.showPlate(p.num)} removed`); } }))));
}
function rHist() {
  $('clear').hidden = !S.history.length;
  $('hist').replaceChildren(...(S.history.length ? S.history.map(h => el('li', {}, el('div', {}, el('b', { textContent: h.place }), el('small', { textContent: `${new Date(h.start).toLocaleDateString('en-BE', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}, ${hm(h.start)} to ${hm(h.stop)}${h.zone ? `, zone ${h.zone}` : h.kind === 'free' ? ', free' : ', blue disc'}` })), el('div', { className: 'plate', textContent: L_.showPlate(h.plate) }))) : [el('li', { textContent: 'Nothing yet. Finished parking shows up here, handy if you need to contest a fine.' })]));
}

/* ---------- zone details and finder ---------- */
const COVERED = ['Gent', 'Antwerpen', 'Namen', 'Luik', 'Bergen', 'La Louvière'], covered = t => t && (t.region === '04000' || COVERED.includes(t.nl));
// Only these map their paid areas completely enough for 'outside the lines' to mean 'usually free'.
const ZONED = ['Gent', 'Antwerpen', 'Namen'], gapText = t => ZONED.includes(t.nl) ? `Usually that means free parking, but the map may miss a street. Check for signs or a blue line.` : 'The map says nothing about this exact spot, so follow the sign on the street.';
const NOTES = { Mechelen: 'Around the centre, the city sets blue zones at 2 hours, Monday to Saturday 8:00 to 20:00. Other blue zones differ: Liersesteenweg 1 hour, Nekkerhal and Katanga evenings and weekends.' };
const LAW = 'Blue zone sign without extra text: disc needed on working days 9:00 to 18:00, for 2 hours at most.';
const said = st => ({ free: 'Free', freenow: `Free now, until ${st.until}`, blue: 'Disc needed now', paid: 'Paid now', ticket: 'Free ticket needed now', closed: 'Not allowed now', check: st.part.k === 'blue' ? 'Disc needed, check the hours' : st.part.k === 'ticket' ? 'Free ticket needed' : st.part.k === 'closed' ? 'Not allowed' : 'Paid, check the days' })[st.kind];
function nextStart(until, now) { const st = until.match(/(\d+):(\d+)$/), d = new Date(now); d.setHours(+st[1], +st[2], 0, 0); const day = until.replace(/ ?\d+:\d+$/, ''); if (day === 'tomorrow') d.setDate(d.getDate() + 1); else if (day) do d.setDate(d.getDate() + 1); while (d.toLocaleDateString('en-GB', { weekday: 'long' }) !== day); return +d; }
const srcLine = id => zones.src[id] ? `Source: ${zones.src[id][0]}, data from ${zones.src[id][3]}.` : '';
function info(p) {
  const t = townOf(), rule = p && p.rule; $('info').hidden = !t;
  if (!t) return;
  if (rule) {
    const st = L_.status(rule, new Date());
    $('info').style.setProperty('--z', HUE[rule.p[0].h]); $('info-t').textContent = `${rule.p[0].t}: ${said(st).toLowerCase()}`;
    $('info-d').textContent = L_.describe(rule);
  } else {
    $('info').style.setProperty('--z', HUE.grey);
    $('info-t').textContent = !covered(t) ? `No official parking map for ${t.name}` : !p ? 'Mark your exact spot to see the zone' : p.other.length ? 'Edge of a parking zone' : 'Not in a listed parking zone';
    $('info-d').textContent = !covered(t) ? `${NOTES[t.nl] || ''} ${LAW} Read the sign.` : !p ? 'Go back and tap the map where your car is.' : p.other.length ? '' : gapText(t);
  }
  if (p && p.other.length) $('info-d').textContent += ` Right next to you: ${p.other.join(', ').toLowerCase()}. Check the sign.`;
  $('info-s').textContent = rule ? srcLine(rule.s) : '';
}
const drive = o => `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${o.lat.toFixed(5)},${o.lon.toFixed(5)}`;
const far = m => m < 5 ? 'right here' : m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
const useSpot = o => { view = 'park'; setPos(o.lat, o.lon, 0, 'pin'); map.setView([o.lat, o.lon], 17); };
function rFind() {
  document.querySelectorAll('[data-want]').forEach(b => b.setAttribute('aria-pressed', b.dataset.want === want));
  const c = map.getCenter(), pos = { lat: c.lat, lon: c.lng }, list = L_.find(zones, pos, want, new Date(), 3), t = L_.locate(towns, pos.lat, pos.lon).town;
  $('find-where').textContent = t ? `Distances are from the middle of the map, now ${t.name}.` : 'Move the map to a place in Belgium.';
  $('find-gap').textContent = !t || want === 'site' ? '' : !covered(t) ? `${t.name} publishes no open parking map that we could find. ${NOTES[t.nl] || ''} ${LAW}` : want === 'free' && ZONED.includes(t.nl) ? `Streets in ${t.name} without any colour are outside the city's paid and blue zones. They are usually free, but check for signs.` : '';
  $('find-gap').hidden = !$('find-gap').textContent;
  $('results').replaceChildren(...(list.length ? list.map(o => {
    const s = o.site, title = s ? s.name : o.rule.p[0].t + (o.street ? `, ${o.street}` : ''), line = s ? (s.free ? 'Free, says the city' : 'Price not in the official data, check on site') + (s.places ? `. ${s.places} spaces` : '') : said(o.status) + (o.status.kind === 'free' ? '' : '. ' + L_.describe(o.rule));
    const go1 = el('button', { textContent: 'Show' , className: 'quiet', onclick() { map.setView([o.lat, o.lon], 17); } }), go2 = el('a', { className: 'btn quiet', href: drive(o), target: '_blank', rel: 'noopener', textContent: 'Drive there' }), go3 = el('button', { className: 'quiet', textContent: 'I parked here', onclick() { useSpot(o); } });
    return el('li', {}, el('div', {}, el('b', { textContent: title }), el('strong', { textContent: far(o.metres) }), el('small', { textContent: line }), el('small', { textContent: srcLine(s ? s.src : o.rule.s) })), el('span', { className: 'acts' }, go1, go2, ...(S.session ? [] : [go3])));
  }) : [el('li', { textContent: want === 'site' ? 'No sites loaded.' : 'Nothing listed within 3 km. Move the map, or try another choice above.' })]));
}
function tapInfo(ll) {
  const p = L_.parkingAt(zones, { lat: ll.lat, lon: ll.lng, acc: 0 }), box = el('div', { className: 'pop' });
  if (p.rule) box.append(el('b', { textContent: `${p.rule.p[0].t}: ${said(L_.status(p.rule, new Date())).toLowerCase()}` }), el('p', { textContent: L_.describe(p.rule) }), el('small', { textContent: srcLine(p.rule.s) }));
  else { const t = L_.locate(towns, ll.lat, ll.lng).town; box.append(el('b', { textContent: covered(t) ? 'Not in a listed parking zone' : 'No official data here' }), el('p', { textContent: covered(t) ? gapText(t) : 'Read the sign.' })); }
  if (!S.session) box.append(el('button', { textContent: 'I parked here', onclick() { map.closePopup(); useSpot({ lat: ll.lat, lon: ll.lng }); } }));
  L.popup({ maxWidth: 260 }).setLatLng(ll).setContent(box).openOn(map);
}
function rSources() { $('sources').replaceChildren(...Object.values(zones.src).map(([n, u, lic, d]) => el('li', {}, el('a', { href: u, target: '_blank', rel: 'noopener', textContent: n }), ` ${d}, ${lic}`))); }

/* ---------- session ---------- */
function begin(state) {
  const d = S.draft, now = Date.now(), blue = d.kind === 'blue', disc = blue ? +L_.discTime(now) : null;
  S.session = { state, kind: d.kind, zone: d.kind === 'paid' ? L_.clean(d.zone) : '', plate: d.plate, mins: d.mins, start: now, disc, end: (disc || now) + d.mins * 6e4, loc: { ...S.loc }, place: townOf().name + (S.loc.street ? `, ${S.loc.street}` : ''), warned: 0 };
  save(); showMap(); render(); $('panel').scrollTop = 0;
}
function finish() {
  const s = S.session;
  S.history.unshift({ start: s.start, stop: Date.now(), place: s.place, kind: s.kind, zone: s.zone, plate: s.plate, pos: s.loc.lat ? { lat: s.loc.lat, lon: s.loc.lon } : null });
  S.history = S.history.slice(0, 200); S.session = null; S.loc = null; S.step = 'where'; S.draft.zone = '';
  save(); drawBorders(); drawDots(); showMap(); render(); toast('Parking finished and saved in History');
}
const askNotify = () => { try { if (!preview && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch {} };
async function alertUser(t) {
  toast(t); if (navigator.vibrate) navigator.vibrate([300, 100, 300]);
  try { if (Notification.permission === 'granted') (await navigator.serviceWorker.ready).showNotification('Parkcheck', { body: t, icon: 'icon-192.png', tag: 'parkcheck' }); } catch {}
}
function tick() {
  const s = S.session; if (!s || s.state !== 'active') return;
  const left = s.end - Date.now(), level = left <= 0 ? 2 : left <= 6e5 && s.end - s.start > 6e5 ? 1 : 0;
  if (level > s.warned) { s.warned = level; save(); alertUser(level === 2 ? 'Your parking time is up.' : `${Math.ceil(left / 6e4)} minutes left. Time to walk back.`); }
  if (view === 'park') rActive();
}

/* ---------- events ---------- */
function resetPlate() { editing = null; $('plate-form').reset(); $('p-err').textContent = ''; $('p-cancel').hidden = true; }
document.querySelector('nav').onclick = e => { const v = e.target.dataset.view; if (v) { view = v; render(); const at = S.session ? S.session.loc : S.loc; if (v === 'find' && at && at.lat) map.setView([at.lat, at.lon], 15); drawDots(); drawZones(); $('panel').scrollTop = 0; } };
document.querySelectorAll('.back').forEach(b => b.onclick = () => go(b.dataset.step));
document.querySelector('.seg').onclick = e => { const k = e.target.dataset.kind; if (k) { S.draft.kind = k; if (k === 'blue') { const p = spot(); S.draft.mins = p && p.rule && p.rule.p[0].k === 'blue' && p.rule.p[0].m || 120; } save(); rZone(); } };
document.querySelector('.want').onclick = e => { const w = e.target.dataset.want; if (w) { want = w; if (w === 'site' && map.getZoom() > 11) map.setZoom(11); drawZones(); rFind(); } };
$('find-me').onclick = () => { if (!navigator.geolocation || preview) return toast('This preview cannot read your GPS. Drag the map instead.'); navigator.geolocation.getCurrentPosition(p => map.setView([p.coords.latitude, p.coords.longitude], 16), () => toast('No location. Drag the map instead.'), { enableHighAccuracy: true, timeout: 15000 }); };
$('find').onclick = find; $('yes').onclick = () => {
  const p = spot(), d = S.draft;
  if (p && p.rule) { const st = L_.status(p.rule, new Date()), k = st.kind === 'freenow' || st.kind === 'free' ? 'free' : st.part.k === 'blue' ? 'blue' : 'paid'; if (k !== d.kind) { d.kind = k; d.mins = k === 'blue' ? st.part.m || 120 : 60; } }
  go('zone');
};
$('search').oninput = e => {
  const v = e.target.value.trim().toLowerCase(), t = v && towns.find(x => [x.name, x.nl, x.fr].some(n => n.toLowerCase() === v));
  if (!t) return;
  e.target.value = ''; e.target.blur(); streetReq++;
  S.loc = { town: t.id, at: Date.now(), how: 'town', others: [], street: '', acc: 0 }; save(); drawBorders(); drawDots(); showMap(true); render();
};
$('zone').oninput = e => { S.draft.zone = e.target.value; save(); };
$('mins').oninput = e => { S.draft.mins = +e.target.value; save(); };
$('plate').onchange = e => { S.draft.plate = e.target.value; save(); };
$('add-plate').onclick = () => { view = 'plates'; render(); $('p-num').focus(); };
$('review').onclick = () => {
  const d = S.draft, err = d.kind === 'paid' && L_.clean(d.zone).length < 2 ? 'Fill in the zone code from the parking meter.' : !d.plate || !S.plates.length ? 'Add your licence plate first.' : !(d.mins >= 5 && d.mins <= 1440) ? 'Choose between 5 minutes and 24 hours.' : '';
  $('zone-err').textContent = err; if (!err) go('review');
};
$('start').onclick = () => { askNotify(); begin(S.draft.kind === 'paid' ? 'sent' : 'active'); };
$('sms-open').onclick = e => { if (preview) { e.preventDefault(); toast('This preview cannot open your messages app. Copy the text instead.'); } };
$('sms-copy').onclick = async () => { try { await navigator.clipboard.writeText($('sms-body').textContent); toast('Copied. Send it to 4411.'); } catch { toast('Copying is blocked here. Type the text over.'); } };
$('confirmed').onclick = () => { const s = S.session; if (s.state === 'stopping') return finish(); s.state = 'active'; s.start = Date.now(); s.end = s.start + s.mins * 6e4; save(); render(); };
$('cancel').onclick = () => { if (S.session.state === 'stopping') S.session.state = 'active'; else { S.session = null; S.step = 'zone'; } save(); showMap(); render(); };
$('stop').onclick = () => { if (S.session.kind !== 'paid') return finish(); S.session.state = 'stopping'; save(); render(); };
$('plus').onclick = () => { const s = S.session; s.end = Math.max(s.end, Date.now()) + 9e5; s.warned = 0; save(); render(); };
$('ics').onclick = () => { const a = el('a', { href: URL.createObjectURL(new Blob([L_.ics(S.session)], { type: 'text/calendar' })), download: 'parking.ics' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1e4); };
$('clear').onclick = e => { if (e.target.dataset.sure) { S.history = []; delete e.target.dataset.sure; e.target.textContent = 'Clear history'; save(); render(); } else { e.target.dataset.sure = 1; e.target.textContent = 'Tap again to delete everything'; } };
$('p-cancel').onclick = resetPlate;
$('plate-form').onsubmit = e => {
  e.preventDefault();
  const num = L_.clean($('p-num').value), name = $('p-name').value.trim();
  const err = num.length < 2 ? 'Type your licence plate.' : S.plates.some(p => p.num === num && num !== editing) ? 'You already saved this plate.' : '';
  $('p-err').textContent = err; if (err) return;
  const old = S.plates.find(p => p.num === editing), first = !S.plates.length;
  if (old) { Object.assign(old, { num, name }); if (S.draft.plate === editing) S.draft.plate = num; } else { S.plates.push({ num, name }); S.draft.plate = num; }
  save(); resetPlate(); toast(L_.standardPlate(num) ? 'Plate saved' : 'Saved. Not the usual Belgian format, so check it once more.');
  if (!S.session && (first || S.step === 'zone')) view = 'park';
  render();
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
new ResizeObserver(() => map.invalidateSize()).observe($('map'));

Promise.all([fetch('data/belgium.json').then(r => r.json()), fetch('data/zones.json').then(r => r.json()).then(L_.loadZones).catch(() => zones)]).then(async ([topo, c]) => {
  zones = c; rSources();
  towns = L_.loadTowns(topo);
  $('towns').replaceChildren(...[...new Set(towns.flatMap(t => [t.name, t.nl, t.fr]))].sort().map(value => el('option', { value })));
  // A confirmed place goes stale: after 10 minutes without a session, ask again.
  if (!S.session && S.loc && !(Date.now() - (S.loc.at || 0) < 6e5)) { S.loc = null; S.step = 'where'; }
  if (S.step === 'review') S.step = 'zone';
  drawBorders(); drawDots(); showMap(true); drawZones(); render(); timer = setInterval(tick, 1000); tick();
  if (!S.session && !S.loc && !preview) try { if ((await navigator.permissions.query({ name: 'geolocation' })).state === 'granted') find(); } catch {}
}).catch(() => { $('where-note').textContent = 'The map of towns did not load. Check your connection and reopen the app.'; $('where-note').className = 'warn'; });
if (!preview && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
