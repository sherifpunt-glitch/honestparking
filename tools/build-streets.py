#!/usr/bin/env python3
"""Every official street name and house number in Belgium, from the federal BeSt address register (FPS BOSA, CC BY 4.0).

Writes data/streets.txt (all streets, about 145 000) and data/addr/<town>.txt (house numbers, loaded when a street is chosen).
Run it a few times a year: python3 tools/build-streets.py [folder with the downloaded zips]
"""
import collections, csv, io, json, pathlib, re, statistics, sys, tempfile, urllib.request, zipfile
from multiprocessing import Pool
BASE = 'https://opendata.bosa.be/download/best/'
CACHE = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp())
DATA = pathlib.Path(__file__).resolve().parent.parent / 'data'
REGIONS = {'bebru': 'Brussels_empty_street.csv', 'bewal': 'Wallonia_empty_street.csv', 'bevlg': 'Flanders_empty_street.csv'}
clean = lambda s: re.sub(r'[|\n\r]+', ' ', s or '').strip()
natural = lambda n: [int(x) if x.isdigit() else x for x in re.split(r'(\d+)', n)]
def fetch(name):
    f = CACHE / name
    if not f.exists(): urllib.request.urlretrieve(BASE + 'openaddress-' * name.startswith('be') + name, f)
    return f
def rows(path, member=None):
    z = zipfile.ZipFile(path); return csv.DictReader(io.TextIOWrapper(z.open(member or z.namelist()[0]), 'utf-8'))
def names(nl, fr, de): # one or two names per street: Brussels is bilingual, the German-speaking east has French and German
    out = []
    for n in (nl, fr, de):
        n = clean(n)
        if n and n not in out: out.append(n)
    return out[:2]
def region(r):
    S = {}
    for x in rows(CACHE / f'{r}.zip'):
        if x['status'] != 'current' or not x['EPSG:4326_lat']: continue
        lat, lon = round(float(x['EPSG:4326_lat']) * 1e5), round(float(x['EPSG:4326_lon']) * 1e5)
        if not (4940000 < lat < 5160000 and 250000 < lon < 650000): continue
        s = S.get(x['street_id'])
        if not s:
            part = x['postname_fr'] or x['postname_nl'] or ''
            s = S[x['street_id']] = {'t': x['municipality_id'], 'n': names(x['streetname_nl'], x['streetname_fr'], x['streetname_de']), 'p': collections.Counter(), 'h': {}, 'part': clean(part.split('/')[-1])}
        s['p'][x['postcode']] += 1; s['h'].setdefault(clean(x['house_number']).upper().replace(' ', ''), (lat, lon))
    out = []
    for sid, s in S.items():
        if not s['n']: continue
        pts = list(s['h'].values()); my, mx = statistics.median(p[0] for p in pts), statistics.median(p[1] for p in pts)
        c = min(pts, key=lambda p: (p[0] - my) ** 2 + ((p[1] - mx) * .63) ** 2) # a real address, so the pin is on the street
        # Numbers in order, odd and even apart. A number that is 2 more than the last one is left out.
        line, py, px, last = [], c[0], c[1], None
        for n in sorted((n for n in s['h'] if n and ',' not in n and ';' not in n), key=lambda n: (int((re.match(r'\d+', n) or ['0'])[0]) % 2, [(isinstance(k, str), k) for k in natural(n)])):
            y, x = s['h'][n]; skip = n.isdigit() and last is not None and int(n) == last + 2
            line.append(f"{'' if skip else n},{y - py},{x - px}".replace(',0', ',')); py, px, last = y, x, int(n) if n.isdigit() else None
        out.append((s['t'], s['n'], s['p'].most_common(1)[0][0], s['part'], c, ';'.join(line)))
    for x in rows(CACHE / 'postalstreets-empty-latest.zip', REGIONS[r]): # official streets without house numbers: no position is published
        n = names(x['street_nl'], x['street_fr'], x['street_de'])
        if n and x['street_no'] not in S: out.append((x['city_no'], n, x['postal_id'], clean(x['citypart_fr'] or x['citypart_nl']), None, ''))
    return out
if __name__ == '__main__':
    for f in [r + '.zip' for r in REGIONS] + ['postalstreets-empty-latest.zip']: fetch(f)
    with Pool(3) as p: allrows = [x for part in p.map(region, REGIONS) for x in part]
    towns = {m['n'] for m in json.loads((DATA / 'belgium.json').read_text())['m']}
    lost = collections.Counter(x[0] for x in allrows if x[0] not in towns); assert sum(lost.values()) < 200, lost.most_common(9)
    by = collections.defaultdict(list)
    for x in allrows:
        if x[0] in towns: by[x[0]].append(x)
    assert set(by) == towns, towns - set(by)
    (DATA / 'addr').mkdir(exist_ok=True); index, houses = [], 0
    for t in sorted(by):
        L = sorted(by[t], key=lambda x: (x[1][0].lower(), x[2], x[3])); seen = set(); keep = []
        for x in L: # the same street can be listed once per postcode
            k = (*x[1], x[3], x[2] if x[4] else '')
            if x[4] or k not in seen: keep.append(x); seen.add(k)
        dup = collections.Counter(x[1][0] for x in keep); index.append('#' + t); py = px = 0
        for x in keep: # name|second name|postcode|part of the town, only to tell equal names apart|position
            pos = ''
            if x[4]: pos = f'{x[4][0] - py},{x[4][1] - px}'; py, px = x[4]
            index.append('|'.join([x[1][0], x[1][1] if len(x[1]) > 1 else '', x[2], x[3] if dup[x[1][0]] > 1 else '', pos]).rstrip('|'))
        (DATA / 'addr' / f'{t}.txt').write_text('\n'.join(x[5] for x in keep)); houses += sum(x[5].count(';') + 1 for x in keep if x[5])
    (DATA / 'streets.txt').write_text('\n'.join(index)); n = len(index) - len(by)
    assert n > 135000 and houses > 3_500_000, (n, houses)
    size = sum(f.stat().st_size for f in (DATA / 'addr').iterdir())
    print(n, 'streets', sum(not x[4] for x in allrows), 'without a position', houses, 'house numbers;', (DATA / 'streets.txt').stat().st_size // 1024, 'KB index,', size // 1024 // 1024, 'MB numbers, not placed:', dict(lost))
