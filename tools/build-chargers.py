"""Rebuild data/chargers.json: public charging points for electric cars, from operators' open files and two cities.
Run: python3 tools/build-chargers.py     If one publisher does not answer, its last known rows are kept.
Row: [lat, lon, kW, points, operator index, source, address, charger number, euro per kWh, euro to start].
"""
import json, re, math, time, datetime, pathlib, urllib.request, collections, io
import xml.etree.ElementTree as ET
OUT = pathlib.Path(__file__).resolve().parent.parent / 'data/chargers.json'
old = json.loads(OUT.read_text()) if OUT.exists() else {'src': {}, 'ops': [], 'c': []}
TD = 'https://transportdata.be'
def raw(url):
    for i in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'open-data-reader/1.0'}), timeout=90) as r: return r.read()
        except Exception as e:
            if i == 2 or getattr(e, 'code', 0) in (401, 403): raise  # a refusal is an answer: do not insist
            time.sleep(15)
get = lambda url: json.loads(raw(url))
tidy = lambda s: re.sub(r'\s+', ' ', s or '').strip(' ,')
web, tel = {}, {}  # each operator's own help page and phone, as given in its file
def datex(data):  # DATEX II, the format of the European rule on charging points (AFIR)
    tag = lambda e: e.tag.split('}')[1]
    def text(e, *path):
        for name in path:
            e = next((c for c in e.iter() if tag(c) == name), None) if e is not None else None
        return e.text if e is not None else ''
    for _, e in ET.iterparse(io.BytesIO(data)):
        if tag(e) != 'energyInfrastructureSite': continue
        points = [p for p in e.iter() if tag(p) == 'refillPoint']; kw = [float(c.text) / 1000 for c in e.iter() if tag(c) in ('availableChargingPower', 'maxPowerAtSocket') and c.text]
        line = tidy(' '.join(text(a, 'value') or '' for a in e.iter() if tag(a) == 'addressLine')); city = next((text(c, 'value') for c in e.iter() if tag(c) == 'city'), '')
        rates = []
        for r in e.iter():
            if tag(r) != 'energyRate' or text(r, 'ratePolicy') != 'adHoc': continue
            v = {text(p, 'priceType'): float(text(p, 'value') or 0) * (1 if text(p, 'taxIncluded') != 'false' else 1.21) for p in r.iter() if tag(p) == 'energyPrice'}
            if v.get('pricePerKWh'): rates.append((round(v['pricePerKWh'], 2), round(v.get('basePrice', 0), 2), len(set(v) - {'pricePerKWh', 'basePrice'})))
        # one price for the whole site, or none: never a guess
        same = rates[0][:2] if rates and len(set(rates)) == 1 and not rates[0][2] else (0, 0)
        brand = next((text(b, 'value') for b in e.iter() if tag(b) == 'brand'), ''); op = next((o for o in e.iter() if tag(o) == 'operator'), None)
        name = brand or (text(op, 'value') if op is not None else ''); desk = next((h for h in e.iter() if tag(h) == 'helpdesk'), None)
        if op is not None and (text(op, 'linkToGeneralInformation') or '').startswith('https://'): web[name] = text(op, 'linkToGeneralInformation')
        if text(desk, 'telephoneNumber'): tel[name] = text(desk, 'telephoneNumber').replace(' ', '')
        yield dict(y=text(e, 'latitude'), x=text(e, 'longitude'), kw=max(kw, default=0), n=len(points), op=name, a=tidy(f'{line}, {city}'), id=points[0].get('id') if points else '', p=same[0], b=same[1])
        e.clear()
def mobiflow(): yield from datex(raw('https://my.mobiflow.be/co/datex/energy-infrastructure.xml?country_code=be'))
def indigo():
    for r in get(f'{TD}/api/3/action/package_show?id=indigo-open-data-evcharging')['result']['resources']:
        if 'static' in r['url']: time.sleep(5); rows = list(datex(raw(r['url']))); tel['Indigo'] = next((tel[x['op']] for x in rows if x['op'] in tel), ''); yield from ({**x, 'op': 'Indigo'} for x in rows); return
def road():
    # Only sites the operator itself describes as a car park or street: the file also holds chargers at people's homes.
    for x in get('https://roaming.road.io/files/9ef09c78-2666-418a-aa45-4f2261e2e305/locations.json?force=true'):
        ev = [e for e in x.get('evses') or [] if e['status'] not in ('REMOVED', 'INOPERATIVE', 'PLANNED')]
        if x['country_code'] != 'BE' or not x.get('publish') or not x.get('parking_type') or not ev or re.search(r'(?i)\b(thuis|home|privé|prive|removed|test)\b', x.get('name') or ''): continue
        kw = max((c.get('max_electric_power') or 0) / 1000 for e in ev for c in e['connectors'])
        o = x.get('operator') or {}
        if (o.get('website') or '').startswith('https://'): web[o['name']] = o['website']
        yield dict(y=x['coordinates']['latitude'], x=x['coordinates']['longitude'], kw=kw, n=len(ev), op=o.get('name') or 'E-Flux by Road', a=tidy(f"{x['address']}, {x['city']}"), id=ev[0].get('evse_id') or '')
def ghent():
    at = collections.OrderedDict()
    for x in get('https://data.stad.gent/api/explore/v2.1/catalog/datasets/laadpalen-gent/exports/json'):
        g = x['geo_point_2d']
        if x['status'] != 'In dienst' or not g: continue
        r = at.setdefault((x['cpo'], round(g['lat'], 4), round(g['lon'], 4)), dict(y=g['lat'], x=g['lon'], kw=0, n=0, op={'Total': 'TotalEnergies'}.get(x['cpo'], x['cpo']), a=tidy(tidy(f"{x['straatnaam'] or ''} {x['huisnummer'] or ''}") + ', Gent'), id='')); r['n'] += 1; r['kw'] = max(r['kw'], x['kw'] or 0)
    for r in at.values(): r['n'] = 0; yield r  # the city lists poles, not the number of sockets
def brussels():
    for x in get('https://opendata.brussels.be/api/explore/v2.1/catalog/datasets/bornes-de-recharge-pour-voitures-electriques-rbc/exports/json'):
        g = x['geo_point_2d']  # "power" in this list is a voltage, so it is not used
        if g: yield dict(y=g['lat'], x=g['lon'], kw=0, n=int(x['charging_points'] or 0), op='' if x['operator_name'] == 'not published' else x['operator_name'], a=x['municipality_nl'] + '|' + x['municipality_fr'], id='')
SRC = {
    'mob': ['Mobiflow', TD + '/dataset/mobiflow-public-charging-infrastructure-be', 'AFIR', mobiflow],
    'road': ['Road (E-Flux)', TD + '/dataset/road-public-charging-network', 'AFIR', road],
    'ind': ['Indigo', TD + '/dataset/indigo-open-data-evcharging', 'AFIR', indigo],
    'gent': ['City of Ghent', 'https://data.stad.gent/explore/dataset/laadpalen-gent/', 'Modellicentie Gratis Hergebruik', ghent],
    'bru': ['City of Brussels', 'https://opendata.brussels.be/explore/dataset/bornes-de-recharge-pour-voitures-electriques-rbc/', 'opendata.brussels.be', brussels],
}
brand = lambda s: re.sub('[^a-z0-9]', '', (s or '').lower())[:8]
rows, src, ops, grid = [], {}, [], collections.defaultdict(list)
for key, (name, page, lic, read) in SRC.items():
    try: new = list(read()); assert len(new) > 40; date = datetime.date.today().isoformat()
    except Exception as e:
        print('KEPT the last known list of', name, '-', repr(e)[:150]); date = old['src'].get(key, [0, 0, 0, ''])[3]
        new = [dict(y=c[0], x=c[1], kw=c[2], n=c[3], op=old['ops'][c[4]][0], a=c[6], id=c[7], p=c[8], b=c[9]) for c in old['c'] if c[5] == key]
    kept = 0
    for r in new:
        try: y, x = round(float(r['y']), 5), round(float(r['x']), 5)
        except (TypeError, ValueError): continue
        if not (49.4 < y < 51.6 and 2.5 < x < 6.5): continue
        cell = (int(y * 500), int(x * 300)); near = [q for i in (-1, 0, 1) for j in (-1, 0, 1) for q in grid[cell[0] + i, cell[1] + j]]
        # the same charger in two lists: same operator within 40 m
        if any(q[5] != key and brand(ops[q[4]]) == brand(r['op']) and math.hypot((q[0] - y) * 111200, (q[1] - x) * 70500) < 40 for q in near): continue
        op = {'MobilityPlus': 'Mobility Plus', 'Indigo Neo': 'Indigo'}.get(tidy(r['op']), tidy(r['op']))
        if op not in ops: ops.append(op)
        kw = round(r['kw'], 1); row = [y, x, int(kw) if kw == int(kw) else kw, r['n'], ops.index(op), key, r['a'], r['id'] or '', r.get('p') or 0, r.get('b') or 0]
        twin = next((q for q in near if q[4:7] == row[4:7] and re.match('[^,|]+ \\d', row[6])), None)  # more poles at one address: one line
        if twin: twin[3] += row[3]; twin[2] = max(twin[2], row[2]); twin[8:] = twin[8:] if twin[8:] == row[8:] else [0, 0]; continue
        rows.append(row); grid[cell].append(row); kept += 1
    src[key] = [name, page, lic, date]; print(key, len(new), 'read,', kept, 'kept')
names, before = ops, {o[0]: o for o in old['ops']}
ops = [[n, web.get(n) or before.get(n, [0, ''])[1], tel.get(n) or before.get(n, [0, 0, ''])[2]] for n in names]
assert len(rows) > max(4000, len(old['c']) * .7), 'too few charging points'
OUT.write_text(json.dumps({'date': datetime.date.today().isoformat(), 'src': src, 'ops': ops, 'c': rows}, ensure_ascii=False, separators=(',', ':')))
print(len(rows), 'charging places', OUT.stat().st_size // 1024, 'KB', collections.Counter(names[r[4]] for r in rows).most_common(12), 'with price', sum(1 for r in rows if r[8]), sorted({r[8] for r in rows})[:3], sorted({r[8] for r in rows})[-6:], sorted({r[2] for r in rows})[-8:])
