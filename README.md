# Parkcheck Belgium

Street parking helper for Belgium: detects the municipality, makes the driver confirm place, zone code and plate, prepares the 4411 text, and counts down.

- `npm start` serves it on http://localhost:8080, `npm test` runs the logic tests. No build step.
- GPS needs HTTPS (or localhost). Any static host works.
- `logic.js` is pure logic, `app.js` the interface, `data/belgium.json` the 2025 municipal borders.
- The app never takes payment. 4411 does, by text message. Start: `ZONE PLATE`. Stop: `Q`.
- For the street name, coordinates go to OpenStreetMap's Nominatim. Its public server and the public map tiles are for light use: switch to a paid provider before a real launch.

`python3 tools/build-zones.py` rebuilds `data/zones.json` from government open data. Publishers, links, licences and dates are listed in `SRC` in that script and shown in the app under Find. Rerun it regularly: zones, hours and prices change. Ghent's hours and limits are typed into the script from the city's tariff page, as they are not in its open data. Blue disc rule: road code, art. 27.1.

Borders: bmesuere/belgium-topojson (CC0). Map: Leaflet (BSD-2), OpenStreetMap contributors (ODbL). Font: Overpass (OFL).
