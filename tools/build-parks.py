"""Rebuild data/parks.json: car parks from city and operator open data, and Ghent's police counts of thefts from cars.
Run: python3 tools/build-parks.py     If one publisher does not answer, its last known rows are kept.
"""
import json, re, math, time, datetime, pathlib, unicodedata, urllib.request, collections
import xml.etree.ElementTree as ET
OUT = pathlib.Path(__file__).resolve().parent.parent / 'data/parks.json'
old = json.loads(OUT.read_text()) if OUT.exists() else {'parks': [], 'src': {}, 'gent': None}
ODWB = 'https://www.odwb.be/api/explore/v2.1/catalog/datasets/%s/exports/json'; GENT = 'https://data.stad.gent/api/explore/v2.1/catalog/datasets/%s/exports/json'
NAM = 'https://namur.opendatasoft.com/api/explore/v2.1/catalog/datasets/%s/exports/json'; TD = 'https://transportdata.be'
def raw(url):
    for i in range(3):
        try:
            with urllib.request.urlopen(url, timeout=60) as r: return r.read()
        except Exception:
            if i == 2: raise
            time.sleep(15)  # transportdata.be asks callers to slow down
get = lambda url: json.loads(raw(url))
def resource(dataset, word):  # the file name at transportdata.be changes with every update
    for r in get(f'{TD}/api/3/action/package_show?id={dataset}')['result']['resources']:
        if word in r['url'].lower(): time.sleep(5); return raw(r['url'])
    raise ValueError(f'{dataset}: no {word} file')
def row(name, lat, lon, places=0, op='', kind='', hours='', height=0, hour='', day='', url='', live=''):
    # kind: g = garage or roofed, o = open air, '' = the publisher does not say. height in metres.
    name = re.sub(r'\s+', ' ', name or '').strip(); num = lambda v: float(v) if str(v or '').replace('.', '', 1).isdigit() else 0
    r = dict(n=name, y=round(float(lat), 5), x=round(float(lon), 5), p=int(num(places)), o=op or '', k=kind, h=(hours or '').strip(), m=num(height), e=hour or '', d=day or '', u=url or '', l=live)
    return {k: v for k, v in r.items() if v or k in 'nyx'}
pt = lambda g: g['geo_point_2d']
def antwerp():
    for f in get('https://geodata.antwerpen.be/arcgissql/rest/services/P_Portal/portal_publiek5/MapServer/578/query?where=1%3D1&outFields=*&outSR=4326&f=geojson')['features']:
        p, (x, y) = f['properties'], f['geometry']['coordinates'][:2]
        if p['GEBRUIK'] == 'bestaand': yield row(p['NAAM'], y, x, p['PLAATSEN'], {'indigoneo': 'Indigo', 'Q-park': 'Q-Park'}.get(p['EXPLOITANT'], p['EXPLOITANT']), {'Parkeergarage': 'g', 'Parkeerterrein': 'o'}.get(p['TYPE'], ''), '', (p['Hoogte'] or 0) / 100 if str(p['Hoogte'] or 0).isdigit() else 0, p['Prijs_uur'], p['Prijs_dag'], p['LINK'])
def ghent():
    live = {fold(x['name']): x for x in get(GENT % 'bezetting-parkeergarages-real-time')}
    for p in get(GENT % 'locaties-openbare-parkings-gent'):
        if p['type'] != 'Parking': continue
        q = next((v for v in live.values() if near(pt(p), v['location']) < 120), None); d = q['description'] if q else ''
        yield row(p['naam'] if 'parking' in p['naam'].lower() else 'Parking ' + p['naam'], pt(p)['lat'], pt(p)['lon'], p['capaciteit'], (q or {}).get('operatorinformation') or '', 'g' if 'garage' in d else '', (q or {}).get('openingtimesdescription') or '', url=p['url'], live=q['name'] if q else '')
def brussels():
    for f in get('https://ows.parking.brussels/ws/ParkingBrussels/ows?service=WFS&version=1.0.0&request=GetFeature&outputFormat=application/json&typeName=ParkingBrussels:public_parking&srsName=EPSG:4326')['features']:
        p, (x, y) = f['properties'], f['geometry']['coordinates'][0]
        yield row('Parking ' + re.sub(r'(?i)^parking ', '', p['name_fr']).title(), y, x, p['capacity_car'], p['operator'], url=p['url'])
def liege():
    for p in get(ODWB % 'parkings-voitures-hors-voirie'):
        if 'abonnement' in (p['schedule'] or '') or 'réservation' in (p['schedule'] or '') or p['title'].startswith('P+R'): continue
        yield row(p['title'], pt(p)['lat'], pt(p)['lon'], p['available_spaces'], p['provider'][:1].upper() + p['provider'][1:], '', p['schedule'], url=p['website'])
def namur():
    for p in get(NAM % 'namur-mobilite-parking'):
        if p['plsy_fonction'] in ('Parking', 'Parking couvert'): yield row(p['plsy_descri'], pt(p)['lat'], pt(p)['lon'], p['places'], '', 'g' if 'couvert' in p['plsy_fonction'] else '', p['ouverture'])
def mons():
    for p in get(ODWB % 'parkings-a-mons'):
        if p['Type'] == 'Couvert': yield row(p['Nom'], pt(p)['lat'], pt(p)['lon'], p['Nbre place'], '', 'g')
def verviers():
    for p in get(ODWB % 'parkings-verviers'): yield row(p['nom'], pt(p)['lat'], pt(p)['lon'], p['estim_nobr'], '', '', p['heures'], url=p['lien'])
def apds(b, op):
    for p in json.loads(b)['places']:
        y, x = p['indicativePointLocation']['coordinates']  # published as latitude, longitude
        yield row('Parking ' + re.sub(r'(?i)^parking ', '', p['name'][0]['string']), y, x, p['characteristics'].get('spacesTotal'), op)
def qpark():
    root = ET.fromstring(resource('qpark-open-data-parking', '.xml')); tag = lambda e: e.tag.split('}')[1]
    for e in root.iter():
        if tag(e) != 'hierarchyElementGeneral': continue
        v = {}
        for c in e.iter():
            if c.text and c.text.strip(): v.setdefault(tag(c), c.text.strip())
        if 'latitude' in v: yield row('Parking ' + v['value'], v['latitude'], v['longitude'], 0, 'Q-Park')  # their file has no number of spaces
SRC = {  # id: publisher, page, licence, how to read it. Cities first: they know more than the operators' lists.
    'ant': ['City of Antwerp', 'https://portaal-stadantwerpen.opendata.arcgis.com/', 'City of Antwerp open data', antwerp],
    'gent': ['City of Ghent', 'https://data.stad.gent/explore/dataset/locaties-openbare-parkings-gent/', 'Modellicentie Gratis Hergebruik', ghent],
    'bru': ['parking.brussels', 'https://parking.brussels/', 'parking.brussels', brussels],
    'lie': ['City of Liège', 'https://www.odwb.be/explore/dataset/parkings-voitures-hors-voirie/', 'ODWB', liege],
    'nam': ['City of Namur', 'https://namur.opendatasoft.com/explore/dataset/namur-mobilite-parking/', 'CC BY 4.0', namur],
    'mons': ['City of Mons', 'https://www.odwb.be/explore/dataset/parkings-a-mons/', 'ODWB', mons],
    'ver': ['City of Verviers', 'https://www.odwb.be/explore/dataset/parkings-verviers/', 'ODWB', verviers],
    'qp': ['Q-Park', TD + '/dataset/qpark-open-data-parking', 'transportdata.be', qpark],
    'ind': ['Indigo', TD + '/dataset/indigo-open-data-be', 'transportdata.be', lambda: apds(resource('indigo-open-data-be', '.json'), 'Indigo')],
    'ip': ['Interparking', TD + '/dataset/interparking-belgium-car-park-locations-and-number-of-spaces', 'transportdata.be', lambda: apds(resource('interparking-belgium-car-park-locations-and-number-of-spaces', 'apds'), 'Interparking')],
}
fold = lambda s: re.sub('[^a-z0-9 ]', ' ', unicodedata.normalize('NFD', s.lower()).encode('ascii', 'ignore').decode())
words = lambda s: {w for w in fold(s).split() if len(w) > 2 and w not in ('parking', 'the', 'place', 'plein', 'gare', 'station', 'sint', 'saint')}
def near(a, b): return math.hypot((a['lat'] - b['lat']) * 111200, (a['lon'] - b['lon']) * 70500)
parks, src, failed = [], {}, []
for key, (name, page, lic, read) in SRC.items():
    try: new = list(read()); assert new; date = datetime.date.today().isoformat()
    except Exception as e:
        print('KEPT the last known list of', name, '-', repr(e)[:150]); failed.append(key)
        new = [{k: v for k, v in p.items() if k != 's'} for p in old['parks'] if p['s'] == key]; date = old['src'].get(key, [0, 0, 0, ''])[3]
    kept = 0
    for r in new:
        if not (49.4 < r['y'] < 51.6 and 2.5 < r['x'] < 6.5): continue
        def same(q):  # the same car park in two lists
            m = near({'lat': r['y'], 'lon': r['x']}, {'lat': q['y'], 'lon': q['x']}); op = r.get('o', '').lower()[:6]
            return q['s'] != key and (m < 40 or m < 150 and op and op == q.get('o', '').lower()[:6] or m < 350 and words(r['n']) & words(q['n']))
        if any(same(q) for q in parks): continue
        parks.append({**r, 's': key}); kept += 1
    src[key] = [name, page, lic, date]; print(key, len(new), 'read,', kept, 'kept')
def police():  # last complete year of "Diefstal uit of aan voertuigen", per neighbourhood
    for year in range(datetime.date.today().year - 1, 2022, -1):
        try: rows = get(GENT % f'criminaliteitscijfers-per-wijk-per-maand-gent-{year}')
        except urllib.error.HTTPError: continue
        if len({r['jaar_maand'][:7] for r in rows}) < 12: continue
        n = collections.Counter(); shape = {}
        for r in rows:
            if r['fact_category'] == 'Diefstal uit of aan voertuigen': n[r['quarter']] += r['total'] or 0
            if r['geometry']: shape[r['quarter']] = r['geometry']['geometry']
        hoods = []
        for q, g in shape.items():
            polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]; rings = []
            for ring in (r for p in polys for r in p):
                out = []
                for x, y, *_ in ring:
                    c = [round(x, 4), round(y, 4)]
                    if not out or c != out[-1]: out.append(c)
                if len(out) > 3: rings.append(out)
            hoods.append([q, n[q], rings])
        assert len(hoods) >= 20 and sum(n.values()) > 100
        return {'year': year, 'hoods': sorted(hoods, key=lambda h: -h[1])}
    raise ValueError('no complete year')
try: gent = police()
except Exception as e: print('KEPT the last police counts -', repr(e)[:150]); gent = old['gent']; failed.append('police')
assert len(parks) > 250 and gent, 'too few car parks'
OUT.write_text(json.dumps({'date': datetime.date.today().isoformat(), 'src': src, 'parks': parks, 'gent': gent}, ensure_ascii=False, separators=(',', ':')))
print(len(parks), 'car parks', OUT.stat().st_size // 1024, 'KB', gent['year'], [h[:2] for h in gent['hoods'][:3]], 'failed:', failed)
