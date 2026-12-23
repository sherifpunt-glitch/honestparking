"""Rebuild data/zones.json from Belgian government open data.
Run: python3 tools/build-zones.py        (needs npx for mapshaper; pass a folder to reuse downloads)
"""
import json, re, subprocess, sys, tempfile, urllib.request, urllib.parse, datetime, pathlib, collections, math
CACHE = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp()); CACHE.mkdir(exist_ok=True)
MAPSHAPER = ['npx', '--yes', 'mapshaper@0.6.102']
ODWB = 'https://www.odwb.be/api/explore/v2.1/catalog/datasets/'; GENT = 'https://data.stad.gent/api/explore/v2.1/catalog/datasets/'
NAM = 'https://namur.opendatasoft.com/api/explore/v2.1/catalog/datasets/'; BRU = 'https://ows.parking.brussels/ws/ParkingBrussels/ows?service=WFS&version=1.0.0&request=GetFeature&outputFormat=application/json&typeName=ParkingBrussels:'
def get(name, url):
    f = CACHE / (name + '.json')
    if not f.exists():
        with urllib.request.urlopen(url, timeout=120) as r: f.write_bytes(r.read())
    d = json.loads(f.read_text())
    if not (d.get('features') if isinstance(d, dict) else d): f.unlink(); raise SystemExit(f'{name}: no data in the answer from {url}')
    return d
SRC = {  # id: publisher, page, licence, date of the data
 'bru': ['parking.brussels', 'https://geobru-geonetwork.irisnet.be/geonetwork/srv/api/records/3a549366-4a95-11ef-9cb4-f020ff9afd75', 'CC BY 4.0', '2026-11'],
 'gent': ['City of Ghent', 'https://data.stad.gent/explore/dataset/parkeertariefzones-gent/', 'Modellicentie Gratis Hergebruik', '2026-11'],
 'ant': ['City of Antwerp', 'https://portaal-stadantwerpen.opendata.arcgis.com/datasets/e83f9f556a574706a4fa462f1c61f1ce_212', 'City of Antwerp open data', '2026-09'],
 'nam': ['City of Namur', 'https://namur.opendatasoft.com/explore/dataset/namur-mobilite-zones-stationnement/', 'CC BY 4.0', '2026-10'],
 'lie': ['City of Liège', 'https://www.odwb.be/explore/dataset/plan_stationnement_points/', 'CC BY', '2024-05'],
 'mons': ['City of Mons', 'https://www.odwb.be/explore/dataset/stationnement-en-zones-payantes-a-mons/', 'ODWB', '2026-06'],
 'lal': ['City of La Louvière', 'https://www.odwb.be/explore/dataset/parkings-pour-voitures-en-voirie-la-louviere/', 'ODWB', '2021-01'],
 'tou': ['City of Tournai', 'https://www.odwb.be/explore/dataset/parking_gratuit/', 'ODWB', '2026-01'],
 'awv': ['Flemish road agency (AWV)', 'https://metadata.vlaanderen.be/srv/api/records/33bba5ea-8be8-476c-9c0e-2475280cd317', 'Modellicentie Gratis Hergebruik', '2026-12'],
 'spw': ['Walloon public service (SPW)', 'https://geoportail.wallonie.be/catalogue/2115e045-e12f-4962-88d3-3b556ced69ef.html', 'SPW', '2026-12'],
}
rules, key = [], {}
def rule(city, src, parts, ev=0):
    r = {'c': city, 's': src, 'p': parts, **({'ev': 1} if ev else {})}; k = json.dumps(r, sort_keys=True)
    if k not in key: key[k] = len(rules); rules.append(r)
    return key[k]
def part(kind, hue, title, w=None, max=None, free=None, price=None, fine=None, note=None):
    return {k: v for k, v in dict(k=kind, h=hue, t=title, w=w, m=max, f=free, e=price, x=fine, n=note).items() if v not in (None, '', 0)}
def enc(ring):  # 1e-5 degrees, delta coded
    out, px, py = [], 0, 0
    for x, y, *_ in ring:
        a, b = round(x * 1e5), round(y * 1e5)
        if out and a == px and b == py: continue
        out += [a - px, b - py]; px, py = a, b
    return out
areas, lines, spots, sites = [], [], [], []
def polys(g): return [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates']
def add(ri, g):
    for poly in polys(g):
        rs = [e for e in map(enc, poly) if len(e) >= 8]
        if rs: areas.append([ri, rs])
HUES = ['red', 'orange', 'yellow', 'green', 'grey', 'blue', 'pink', 'purple']
WD = {d: i + 1 for i, d in enumerate(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'])}
mins = lambda s: int(s[:2]) * 60 + int(s[3:5]) + (1 if s.endswith(':59') else 0)

# Brussels: 19 communes. Lambert 72 is reprojected here because the server rounds its WGS84 output to ~11 m.
get('bru', BRU + 'regulation_surfaces')
o = CACHE / 'bru-wgs.json'
if not o.exists(): subprocess.run([*MAPSHAPER, str(CACHE / 'bru.json'), '-proj', 'from=EPSG:31370', 'crs=wgs84', '-simplify', 'interval=1.5', 'keep-shapes', '-o', str(o), 'format=geojson', 'precision=0.00001'], check=True)
num = lambda v: None if v in (None, '-', '') else float(v)
by = collections.OrderedDict()
for f in json.loads(o.read_text())['features']: by.setdefault(f['properties']['code'], []).append(f)
def bpart(p):
    name = p['typreg_nameeng'] if p['typreg_nameeng'] != '-' else 'Restricted zone'; low = name.lower()
    hue = next((h for h in HUES if h in low), 'grey'); kind = 'blue' if 'blue' in low else 'paid' if p['type_nameeng'].startswith('Payable') else 'closed'
    a, b = WD[p['startday_nameeng']], WD[p['endday_nameeng']]
    steps = [(t, num(p[c])) for t, c in (('30 min', 'charge30'), ('1 h', 'charge60'), ('2 h', 'charge120'), ('3 h', 'charge180'), ('4 h', 'charge240'))]
    price = ', '.join(f'{t} €{v:.2f}' for t, v in steps if v) if kind == 'paid' else None
    if price and num(p['chargeextra']): price += f", then €{num(p['chargeextra']):.2f} per hour"
    mx, fr, fine = num(p['maxtime']), num(p['freetime']), num(p['fee'])
    title = re.sub(r' \((week|weekend)\)', '', name).replace('« Resident reserved » zone', 'Residents only')
    return part(kind, hue, title, [[a, b, mins(p['starthour']), mins(p['endhour'])]], mx and int(mx), fr and int(fr), price, fine and f'€{fine:g}', 'Reserved for permit holders.' if kind == 'closed' and 'Resident' in name else 'Reserved, not for ordinary cars.' if kind == 'closed' else None)
order = {'dominant': 0, 'secondary': 1, 'event-based': 2, '-': 0}
for code, fs in by.items():
    fs.sort(key=lambda f: order[f['properties']['type_validity']])
    if code == 'FREE': ri = rule('Brussels', 'bru', [part('free', 'free', 'Free parking')])
    else: ri = rule('Brussels', 'bru', [bpart(f['properties']) for f in fs if f['properties']['type_validity'] != 'event-based'], any(f['properties']['type_validity'] == 'event-based' for f in fs))
    add(ri, fs[0]['geometry'])

# Ghent: outlines from open data; days, hours and limits from the city's tariff page.
G = {'Rode': ('red', [[1, 7, 540, 1380]], 180, 'Longest stay counts from 9:00 to 19:00.'), 'Oranje': ('orange', [[1, 7, 540, 1380]], 300, 'Longest stay counts from 9:00 to 19:00.'), 'Gele': ('yellow', [[1, 6, 540, 1140]], 300, None), 'Groene': ('green', [[1, 6, 540, 1140]], None, None)}
for f in get('gent', GENT + 'parkeertariefzones-gent/exports/geojson')['features']:
    p = f['properties']; z = p['zone'].split()[0]
    if z == 'Blauwe': pt = part('blue', 'blue', 'Blue zone', [[1, {'zondag': 7, 'vrijdag': 5, 'zaterdag': 6}[p['subzone'].split()[-1].lower()], 540, 1080]], 120)
    else: h, w, m, n = G[z]; pt = part('paid', h, h.capitalize() + ' zone', w, m, note=n)
    add(rule('Ghent', 'gent', [pt]), f['geometry'])

# Antwerp: the city gives hours but, for paid zones, no days.
for f in get('ant', 'https://geodata.antwerpen.be/arcgissql/rest/services/P_Portal/portal_publiek3/MapServer/212/query?where=1%3D1&outFields=*&outSR=4326&f=geojson&geometryPrecision=6')['features']:
    p = f['properties']; c = p['TARIEFKLEUR_en']
    if p['Status'] != 'actief' or not c: continue
    c = c.strip(); hrs = p['Uurregeling_en']; stay = p['Maximum_parkeerduur_en'] or ''
    mm = re.match(r'(\d+) (hour|minute)', stay, re.I); m = int(mm[1]) * (60 if mm[2].lower() == 'hour' else 1) if mm else None
    low = c.lower(); hue = next((h for h in HUES if h in low), 'grey')
    if c == 'Blue':
        w = {'Mon-Sat 9am-7pm': [[1, 6, 540, 1140]], 'Mon-Sat 9am-6pm': [[1, 6, 540, 1080]], 'Mon-Fri 6pm-12pm / Sat-Sun & PH 9am-12pm': [[1, 5, 1080, 1440], [6, 7, 540, 1440]]}[hrs]; pt = part('blue', 'blue', 'Blue zone', w, m)
    elif 'permit' in low: pt = part('closed', 'grey', 'Permit holders only', note='Reserved for permit holders.')
    else:
        first = p['Starttarief_en']; more = (p['Extra_SNA_en'] or '').strip(); a, b = re.match(r'(\d+)-(\d+)', hrs).groups()
        price = first if first.startswith('2 hours') else f'first hour {first}'
        if 'Shop' in c: price = f'{first} for 30 minutes'
        elif more: price += (', ' + more if more[0].isdigit() else f', then {more}')
        if p['Dagticket_en'].startswith('€'): price += f", day ticket {p['Dagticket_en']}"
        price = re.sub(r'€ (\d+),(\d\d)', r'€\1.\2', price).replace(' / hour', ' per hour')
        pt = part('paid', hue, 'Shop & Go' if 'Shop' in c else c + ' zone', None, m, price=price, note=f'Hours {int(a)}:00 to {int(b)}:00. The city data does not list the days.' + (f' Longest stay: {stay}.' if 'mo-fr' in stay else ''))
    add(rule('Antwerp', 'ant', [pt]), f['geometry'])

# Namur
for f in get('nam', NAM + 'namur-mobilite-zones-stationnement/exports/geojson')['features']:
    p = f['properties']; a, b = re.search(r'de (\d+h\d*) à (\d+h\d*)', p['periode']).groups(); t = lambda s: int(s.split('h')[0]) * 60 + int(s.split('h')[1] or 0); w = [[1, 6, t(a), t(b)]]
    fine = '€' + re.match(r'(\d+)EUR', p['redevance'])[1] + ' a day'; d = p['duree']; mm = re.search(r'(\d+) ?(h|min)', d); m = int(mm[1]) * (60 if mm[2] == 'h' else 1)
    pt = {'Bleue': lambda: part('blue', 'blue', 'Blue zone', w, m, fine=fine), 'Mauve': lambda: part('ticket', 'purple', 'Free for 30 minutes', w, 30, fine=fine, note='Take a free ticket at the meter, or start a mobile session. Twice a day, one hour apart.'),
          'Rouge': lambda: part('paid', 'red', 'Red zone', w, m, price='4 h €9.00', fine=fine), 'Verte': lambda: part('paid', 'green', 'Green zone', w, m, 30, '4 h €3.00', fine, 'The free 30 minutes need a ticket from the meter.')}[p['zone']]()
    add(rule('Namur', 'nam', [pt]), f['geometry'])

# Mons and La Louvière are drawn as street lines.
def addline(ri, g):
    for l in ([g['coordinates']] if g['type'] == 'LineString' else g['coordinates']): lines.append([ri, enc(l)])
C = {'Orange': 'orange', 'Jaune': 'yellow', 'Verte': 'green', 'Rouge': 'red'}
for f in get('mons', ODWB + 'stationnement-en-zones-payantes-a-mons/exports/geojson')['features']:
    z = f['properties']['zones']; addline(rule('Mons', 'mons', [part('blue', 'blue', 'Blue zone') if z == 'Bleue' else part('paid', C[z], C[z].capitalize() + ' zone')]), f['geometry'])
for f in get('lal', ODWB + 'parkings-pour-voitures-en-voirie-la-louviere/exports/geojson')['features']:
    p = f['properties']; l = p['layer']; dm = re.match(r'(\d+) (min|heure)', p['duree_maximale'] or ''); m = int(dm[1]) * (60 if dm[2] == 'heure' else 1) if dm else None
    if l.startswith('Zone bleue') and p['couleur'] == 'bleue': pt = part('blue', 'blue', 'Blue zone', None, m)
    elif l == 'Zone de durée illimitée': pt = part('free', 'free', 'Free parking')
    elif 'Payante' in l: h = {'rouge': 'red', 'verte': 'green'}[p['couleur']]; pt = part('paid', h, h.capitalize() + ' zone', None, m)
    elif 'Shop' in l: pt = part('ticket', 'purple', 'Shop & Go, free for 30 minutes', None, 30)
    else: continue
    addline(rule('La Louvière', 'lal', [pt]), f['geometry'])

# Liège: 80 000 single spaces, grouped per street in cells of about 50 m.
L = {'Gratuit': part('free', 'free', 'Free parking'), 'Gratuit avec disque': part('blue', 'blue', 'Free with a disc'), 'Payant': part('paid', 'red', 'Paid parking'), 'Riverains': part('closed', 'grey', 'Residents only', note='Reserved for permit holders.')}
cells = collections.defaultdict(list)
q = urllib.parse.urlencode({'where': 'type in ("Gratuit","Gratuit avec disque","Payant","Riverains")', 'select': 'geo_point_2d,type,zone_name,street_name'})
for m in get('liege', ODWB + 'plan_stationnement_points/exports/json?' + q):
    g = m['geo_point_2d']; cells[(m['type'], m['street_name'], round(g['lat'] / .00045), round(g['lon'] / .0007))].append(g)
for (t, st, *_), gs in cells.items(): spots.append([rule('Liège', 'lie', [L[t]]), round(sum(g['lon'] for g in gs) / len(gs) * 1e5), round(sum(g['lat'] for g in gs) / len(gs) * 1e5), len(gs), st or ''])

# Car parks, park-and-ride and carpool sites. free=1 only where the publisher says so.
def site(kind, name, lon, lat, src, free=0, places=None, note=''): sites.append([kind, re.sub(r'\s+', ' ', name).strip(), round(lon, 5), round(lat, 5), src, free, int(places or 0), note])
for f in get('tou', ODWB + 'parking_gratuit/exports/geojson')['features']: site('park', f['properties']['nom'].replace('Tourai', 'Tournai'), *f['geometry']['coordinates'][:2], 'tou', 1)
for f in get('monsp', ODWB + 'parkings-a-mons/exports/geojson')['features']:
    p = f['properties']
    if p['Zone'] == 'Gratuit' and p['Com/prive'] in ('Public', 'Communal'): site('pr' if p['Type'] == 'Parking relais' else 'park', p['Nom'], *f['geometry']['coordinates'][:2], 'mons', 1, p['Nbre place'])
for f in get('bpr', BRU + 'park_and_ride&srsName=EPSG:4326')['features']: g = f['geometry']['coordinates']; g = g[0] if isinstance(g[0], list) else g; site('pr', 'P+R ' + f['properties']['name_fr'].title(), g[0], g[1], 'bru', 0, f['properties']['capacity_car'])
for f in get('gentp', GENT + 'locaties-openbare-parkings-gent/exports/geojson')['features']:
    p = f['properties']
    if p['type'] == 'Park and Ride': site('pr', 'P+R ' + p['naam'], *f['geometry']['coordinates'][:2], 'gent', 0, p['capaciteit'])
for f in get('namp', NAM + 'namur-mobilite-parking/exports/geojson')['features']:
    if f['properties']['plsy_fonction'] == 'Parking Relais': site('pr', f['properties']['plsy_descri'].replace('Parking Relais - ', ''), *f['geometry']['coordinates'][:2], 'nam', 0, f['properties']['places'])
for f in get('liepr', ODWB + 'parking-relais-p-r/exports/geojson')['features']:
    if f['properties']['status'] == 'Existant': site('pr', f['properties']['name'], *f['geometry']['coordinates'][:2], 'lie', 0, f['properties']['available_spaces'])
for f in get('awvt', 'https://opendata.apps.mow.vlaanderen.be/opendata-geoserver/awv/wfs?service=WFS&version=2.0.0&request=GetFeature&typeName=awv:Parkeerterrein&outputFormat=application/json&srsName=EPSG:4326')['features']:
    p = f['properties']
    if p['Type_parkeerterrein'] == 'Carpoolparking': r = polys(f['geometry'])[0][0]; site('carpool', p['Naam'], sum(c[0] for c in r) / len(r), sum(c[1] for c in r) / len(r), 'awv', 0, p['Aantal_autoparkeerplaatsen'])
for f in get('walcov', 'https://geoservices.wallonie.be/arcgis/rest/services/MOBILITE/TN_PARKINGS_COVOITURAGE/MapServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=geojson')['features']:
    p = f['properties']
    if p['TYPE_DE_PARKING'] not in ('Parking région flamande', 'Projet de parking programmé', 'Parking privé mutualisé'): site('carpool', re.sub(r'^P Covoiturage ', '', p['NOM']), *f['geometry']['coordinates'][:2], 'spw', 0, p['NBR_PLACES_P_VOITURE'])

# Meters
colour = lambda s: next(v for k, v in {'rode': 'red', 'oranje': 'orange', 'gele': 'yellow', 'groene': 'green'}.items() if s.lower().startswith(k))
meters = [[round(m['geo_point_2d']['lat'], 5), round(m['geo_point_2d']['lon'], 5), m['gexxxx'], colour(m['parkeertariefzone']), f"{m['straat']} {m['huisnr'] or ''}".strip()] for m in get('gentm', GENT + 'locaties-parkeerautomaten-gent/exports/json')]
for lo, hi, xs in ((2.5, 6.5, [s[2] for s in sites]), (49.4, 51.6, [s[3] for s in sites])): assert all(lo < x < hi for x in xs), 'a site lies outside Belgium'
assert len(meters) > 1000 and len(areas) > 200 and len(spots) > 3000
out = pathlib.Path(__file__).resolve().parent.parent / 'data/zones.json'
out.write_text(json.dumps({'date': datetime.date.today().isoformat(), 'src': SRC, 'rules': rules, 'areas': areas, 'lines': lines, 'spots': spots, 'sites': sites, 'meters': meters}, ensure_ascii=False, separators=(',', ':')))
print({k: len(v) for k, v in dict(rules=rules, areas=areas, lines=lines, spots=spots, sites=sites, meters=meters).items()}, out.stat().st_size // 1024, 'KB', 'points', sum(len(r) // 2 for a in areas for r in a[1]))
