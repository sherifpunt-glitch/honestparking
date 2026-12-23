# Honestparking

Street parking helper for Belgium: detects the municipality, makes the driver confirm place, zone code and plate, prepares the 4411 text, and counts down.

- `npm start` serves it on http://localhost:8080, `npm test` runs the logic tests. No build step.
- GPS needs HTTPS (or localhost). Any static host works.
- `logic.js` is pure logic, `app.js` the interface, `data/belgium.json` the 2025 municipal borders.
- Prices: `card`, `quote` and `prices` in `logic.js` work out a stay minute by minute from the rules in `data/zones.json`, with public holidays counted as Sundays. Between two published steps they show the next step as "up to".
- Prices come from the parking data of Brussels and Antwerp, and from the council regulations or city pages of Ghent, Liège, Mons and Namur. Links are next to each city in `tools/build-zones.py`. La Louvière has zones but no published price data.
- Layout: a map with a search bar and filters on top, and a sheet from below (half or full height). Forms fill the screen. From 760 px wide the sheet becomes a side panel.
- Search: `data/streets.txt` holds every street in the federal BeSt register, `data/addr/<town>.txt` its house numbers. Both load only when needed and are searched on the phone, so nobody's typing leaves it. Rebuild with `tools/build-streets.py` a few times a year (it adds about 13 MB to the repository each time).
- Meter numbers: `tools/build-meters.py` (Brussels, Liège, Mons, Namur, Tournai, Verviers) and `tools/build-zones.py` (Ghent). Other towns publish none.
- Languages: `i18n.js` holds every sentence in English, Dutch and French. Use `tr('…')` for new text; `npm test` lists what is not translated. The app starts in the phone's language.
- Text sizes are in rem: the Aa button scales everything. Keep it that way.
- The app never takes payment. The driver picks a 4411 text (start `ZONE PLATE`, stop `Q`), a parking app or the meter, and confirms it worked. What each city accepts is in `PAY` in `logic.js`, with sources: check it now and then.
- For the street name, coordinates go to OpenStreetMap's Nominatim. Its public server and the public map tiles are for light use: switch to a paid provider before a real launch.

`python3 tools/build-zones.py` rebuilds `data/zones.json` from government open data. Publishers, links, licences and dates are listed in `SRC` in that script and shown in the app under Find. `.github/workflows/update.yml` does this every night. Prices, hours and limits for Ghent, Liège, Mons and Namur, and the paid days for Antwerp, are typed into the script, as they are not in the open data. Ghent indexes its prices every February. Blue disc rule: road code, art. 27.1.

Borders: bmesuere/belgium-topojson (CC0). Map: Leaflet (BSD-2), OpenStreetMap contributors (ODbL). Font: Overpass (OFL).

## Nightly update

`.github/workflows/update.yml` rebuilds zones, meters and car parks, then `tools/check-update.js` compares them with the published files. It stops (and GitHub emails the owner) when a city's data suddenly shrinks or a rule cannot be shown. Otherwise it writes `data/changes.json`, which the app uses to say "Changed here on ...", and publishes. Not automatic: the prices, hours and limits typed into `build-zones.py`, and the street register.

Car parks: `tools/build-parks.py` merges city lists with those of Q-Park, Indigo and Interparking. Their files on transportdata.be state no licence. Safety: only Ghent publishes thefts from cars per neighbourhood. The app shows the count and never calls a place safe. Google reviews may not be copied, so the app only links to them.

Charging points: `tools/build-chargers.py` merges the open files of Mobiflow, Road (E-Flux) and Indigo with the lists of Ghent and Brussels. Chargers at private homes are left out. Starting a charge needs a contract with the charging companies (OCPI roaming), so the app leads to the company's own app, website or phone.

Theft risk: high, medium or low compares Ghent's neighbourhoods with each other, by the number of thefts from cars the police counted. Everywhere else the app says there is no data.

## Safety sign and shared warnings

The card shows one sign: warnings from drivers within 300 m first, otherwise Ghent's police count compared between neighbourhoods, otherwise "no figures". It never says "safe".

Warnings (`warnings.js`) are stored in Firebase Firestore, and stay hidden until `config.js` holds a project id and web API key. Setup: create a Firebase project (free plan), enable Anonymous sign-in, create a Firestore database in Europe (`eur3`), publish `firestore.rules`. The rules refuse links, plates, phone numbers, edits by others and more than one warning per person per 5 minutes. A warning disappears after 3 reports or 30 days; the owner can delete any of them in the Firebase console. Nobody can read who wrote a warning. The app asks for warnings per block of about 15 km, not for the exact place.
