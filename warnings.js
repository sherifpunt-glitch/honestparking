// Warnings from drivers, shared through Firestore's web API. No account needed: Firebase gives each phone an anonymous id.
(function (root) {
  const DAYS = 30, SIZE = .05, KINDS = { broken: 'Car broken into', glass: 'Broken glass on the ground', trying: 'Someone trying car doors', dark: 'Dark, no lighting' };
  const month = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const cellOf = (lat, lon) => `${Math.floor(lat / SIZE)}_${Math.floor(lon / SIZE)}`;
  // Same checks as firestore.rules, so people get a clear answer before sending.
  const personal = t => /https?:|www[.]|@|[a-z0-9]+[.](com|be|net|org|eu|io|nl|fr)\b/i.test(t) || /([0-9][ ./-]*){6,}/.test(t) || /\b([0-9][ .-]?)?([a-z]{3}[ .-]?[0-9]{3}|[0-9]{3}[ .-]?[a-z]{3})\b/i.test(t);
  function make(c, store) {
    const base = `projects/${c.projectId}/databases/(default)/documents`, db = `${c.db || 'https://firestore.googleapis.com'}/v1/${base}`, name = p => `${base}/${p}`, cache = new Map();
    const post = async (url, body, token) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw Object.assign(new Error('refused'), { status: r.status, info: j }); return j; };
    let auth = null; try { auth = JSON.parse(store.getItem('hp-id')); } catch {}
    async function login() {
      if (auth && auth.until > Date.now() + 6e4) return auth;
      let j; if (auth) try { j = await post(`${c.token || 'https://securetoken.googleapis.com'}/v1/token?key=${c.apiKey}`, { grant_type: 'refresh_token', refresh_token: auth.refresh }); auth = { uid: j.user_id, token: j.id_token, refresh: j.refresh_token, until: Date.now() + j.expires_in * 1000 }; } catch (e) { if (!e.status) throw e; auth = null; }
      if (!auth) { j = await post(`${c.auth || 'https://identitytoolkit.googleapis.com'}/v1/accounts:signUp?key=${c.apiKey}`, { returnSecureToken: true }); auth = { uid: j.localId, token: j.idToken, refresh: j.refreshToken, until: Date.now() + j.expiresIn * 1000 }; }
      try { store.setItem('hp-id', JSON.stringify(auth)); } catch {} return auth;
    }
    const mine = () => { try { return JSON.parse(store.getItem('hp-mine')) || []; } catch { return []; } }, setMine = l => { try { store.setItem('hp-mine', JSON.stringify(l.slice(-50))); } catch {} };
    const now = [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }];
    async function load(lat, lon) { // asks for a block of about 15 km, never the exact place
      const key = cellOf(lat, lon), old = cache.get(key); if (old && Date.now() - old.t < 3e5) return old.p;
      const months = [...new Set([0, DAYS].map(d => month(new Date(Date.now() - d * 864e5))).concat(month(new Date(Date.now() + 864e5))))], [y, x] = key.split('_').map(Number), cells = [];
      for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) for (const m of months) cells.push({ stringValue: `${y + dy}_${x + dx}_${m}` });
      const p = post(`${db}:runQuery?key=${c.apiKey}`, { structuredQuery: { from: [{ collectionId: 'warnings' }], where: { fieldFilter: { field: { fieldPath: 'cell' }, op: 'IN', value: { arrayValue: { values: cells.slice(0, 30) } } } }, limit: 300 } })
        .then(rows => { const e = cache.get(key); e.list = rows.filter(r => r.document).map(({ document: d }) => { const f = d.fields, n = v => +(v.doubleValue ?? v.integerValue); return { id: d.name.split('/').pop(), lat: n(f.lat), lon: n(f.lon), kind: f.kind.stringValue, seen: n(f.seen), text: f.text.stringValue, at: Date.parse(f.at.timestampValue), flags: n(f.flags) }; }); return true; }).catch(() => { cache.delete(key); return false; });
      cache.set(key, { t: Date.now(), p, list: old ? old.list : null }); return p;
    }
    const shown = w => w.flags < 3 && KINDS[w.kind] && Date.now() - w.at < DAYS * 864e5;
    const list = (lat, lon) => { const e = cache.get(cellOf(lat, lon)); return e && e.list ? e.list.filter(shown).sort((a, b) => b.at - a.at) : null; };
    async function send(w) {
      const a = await login(), id = [...crypto.getRandomValues(new Uint8Array(10))].map(b => b.toString(16).padStart(2, '0')).join(''), lat = +w.lat.toFixed(4), lon = +w.lon.toFixed(4);
      await post(`${db}:commit`, { writes: [
        { update: { name: name('warnings/' + id), fields: { cell: { stringValue: `${cellOf(lat, lon)}_${month(new Date())}` }, lat: { doubleValue: lat }, lon: { doubleValue: lon }, kind: { stringValue: w.kind }, seen: { integerValue: w.seen }, text: { stringValue: w.text }, flags: { integerValue: 0 } } }, updateTransforms: now, currentDocument: { exists: false } },
        { update: { name: name('authors/' + id), fields: { uid: { stringValue: a.uid } } }, currentDocument: { exists: false } },
        { update: { name: name('limits/' + a.uid), fields: { last: { stringValue: id } } }, updateTransforms: now }] }, a.token);
      setMine([...mine(), id]); cache.clear(); return id;
    }
    async function flag(id) {
      const a = await login(); await post(`${db}:commit`, { writes: [{ update: { name: name(`flags/${id}_${a.uid}`), fields: {} }, currentDocument: { exists: false } }, { transform: { document: name('warnings/' + id), fieldTransforms: [{ fieldPath: 'flags', increment: { integerValue: 1 } }] } }] }, a.token);
      cache.clear();
    }
    async function remove(id) { const a = await login(); await post(`${db}:commit`, { writes: [{ delete: name('warnings/' + id) }] }, a.token); setMine(mine().filter(x => x !== id)); cache.clear(); }
    return { load, list, send, flag, remove, mine };
  }
  const api = { KINDS, DAYS, personal, make };
  if (typeof module !== 'undefined') module.exports = api; else root.Warnings = api;
})(this);
