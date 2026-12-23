#!/usr/bin/env python3
"""Parking meters with their number, from the cities that publish them. Ghent's are in zones.json. Writes data/meters.json.

Row: lat, lon, number, zone colour, address, address in Dutch (Brussels only), town, 1 if the number is confirmed as the code for 4411.
Mons publishes places but no numbers. Other cities had no public list in December 2026.
"""
import datetime, json, pathlib, re, urllib.request
ODWB = 'https://www.odwb.be/api/explore/v2.1/catalog/datasets/%s/exports/json'
def get(url):
    with urllib.request.urlopen(url, timeout=60) as r: d = json.loads(r.read())
    assert isinstance(d, list) and d, url
    return d
hue = lambda s: next((v for k, v in {'rouge': 'red', 'orange': 'orange', 'jaune': 'yellow', 'verte': 'green', 'grise': 'grey', 'bleue': 'blue'}.items() if k in (s or '').lower()), 'grey')
out, count = [], {}
def add(town, d, code, colour, addr, nl='', pay=0):
    g = d.get('geo_point_2d')
    if not g or not (49.4 < g['lat'] < 51.6 and 2.5 < g['lon'] < 6.5): return
    tidy = lambda s: re.sub(r'\s+', ' ', (s or '').replace(',', ' ')).strip()
    row = [round(g['lat'], 5), round(g['lon'], 5), str(code or '').strip(), colour, tidy(addr), tidy(nl), town, pay]
    if row not in out: out.append(row); count[town] = count.get(town, 0) + 1
# parking.brussels: "text the zone code or meter code", so these numbers can be used to pay.
for m in get('https://opendata.brussels.be/api/explore/v2.1/catalog/datasets/horodateurs-situes-sur-le-territoire-de-la-ville-de-bruxelles/exports/json'):
    if m['status_en'] == 'Active': add('Brussel', m, m['id'], hue(m['parking_zone_fr']), m['address_fr'], m['address_nl'], 1)
for m in get(ODWB % 'horodateurs-verviers'): add('Verviers', m, (m['nom'] or '').replace('(VV)', ''), 'grey', m['adresse'])
for m in get(ODWB % 'horodateurs'): add('Doornik', m, m['ndeg'], 'grey', m['empla'])
for m in get(ODWB % 'horodateurs0'): add('Luik', m, m['identifier'], 'grey', f"{m['street_name']} {m['house_number'] or ''}")
for m in get(ODWB % 'horodateurs1'): add('Bergen', m, '', hue(m['area_code']), m['rue'])
for m in get('https://namur.opendatasoft.com/api/explore/v2.1/catalog/datasets/namur-mobilite-horodateurs/exports/json'): add('Namen', m, m['identifiant'], 'grey', f"{m['nom_rue']} {m['num_pol_proche'] or ''}")
assert len(out) > 1500 and len(count) == 6, count
(pathlib.Path(__file__).resolve().parent.parent / 'data/meters.json').write_text(json.dumps({'date': datetime.date.today().isoformat(), 'm': out}, ensure_ascii=False, separators=(',', ':')))
print(len(out), count)
