# Dufan ride map

An unofficial map of the rides at Dunia Fantasi (Dufan), Ancol, Jakarta. It is made for a phone inside the park,
where the signal is often weak. Open it once while online and it keeps working offline.

The interface is in Indonesian because most visitors are.

## What it does

- Lists the 31 rides on Ancol's ride status chart, The Conjuring House and the two weekend shows, and puts 31 of
  them on a map drawn from OpenStreetMap data, with the park zones, paths and water. Each ride shows its opening
  time, and rides under maintenance are marked.
- A ride can belong to more than one category (Istana Boneka is a water ride and a family ride), so filters do not
  hide it by surprise. When a filter hides rides, the map and lists say how many and offer "Tampilkan semua".
- Shows where you are with the phone GPS. The ride list then sorts by distance.
- Filters by type (kids, family, water, extreme; pick several at once) and by a child's height. The list is grouped into rides that fit,
  rides to measure first (the limit falls inside the chosen range), rides already done and rides not allowed yet,
  using the height and age limits from ancol.com. One button fills the plan with every ride that fits.
- Marks rides as done. Done rides get a tick on the map and move to the bottom of the list. If the GPS shows you
  standing near a ride for two minutes, the page asks whether you rode it.
- Builds a route: add rides to the plan and it orders them nearest first from where you stand, with a rough
  walking distance and time. Tick rides off as you go. The plan is kept in the browser.
- Shows toilets, places to eat and prayer rooms on demand. They stay hidden until you switch them on with the
  buttons on the map, and switching one on tells you the nearest.
- Has a ride gallery: every ride has a photo and a one-line description of what it is, and a detail page with the
  photos larger. Map popups show the photo too, and "Lihat di peta" jumps from a ride page back to its spot on the
  map. The phone's back button works between the pages.
- Lets you fix a ride position on site. Stand at the ride entrance, open the ride and tap "Saya di sini". The
  readings can be exported as CSV and merged into `data/posisi_manual.csv`.

Solid dots come from OpenStreetMap. Dashed dots with a "~" label are approximate.

## Use it at the park

1. Open the site once while you have signal. The service worker stores the map and app (about 300 KB).
2. Open "Galeri wahana" and tap "Simpan semua foto untuk offline" (about 2.5 MB) if you want the photos offline too.
3. On Android, use the browser menu and pick "Add to Home screen". On iPhone, use Share, then "Add to Home Screen".
4. In the park, tap the target button to show your position.

Rides close for maintenance without notice. The "Wahana tutup hari ini?" link opens the ancol.com ride status
page when you are online.

## Data

| What | Source | Notes |
|---|---|---|
| Park outline, zones, paths, buildings, water, toilets | OpenStreetMap, via Overpass | ODbL, © OpenStreetMap contributors |
| 8 ride positions (solid dots) | OpenStreetMap | Halilintar, Istana Boneka, Niagara-Gara and others |
| 22 ride positions (dashed dots) | Google Maps place pins | Checked against the 8 OSM rides: 3 to 25 m apart. To be replaced by on-site GPS readings |
| Kontiki, Happy Family The Ride | Estimated | Kontiki is part of Ice Age. Happy Family is likely in the old 4D theatre |
| Ride names, height limits, types | ancol.com ride and show lists | Facts only. Each ride links to its ancol.com page |
| Height limits other sources disagree on | `data/tinggi_koreksi.csv` | Ontang-Anting, Gajah Beledug and Baku Toki use the stricter number from a March 2023 height table or Traveloka; the reason is shown in the app |
| Opening times, maintenance, show times | Ancol ride status chart, read 2 December 2026 | `data/operasional.csv`. Changes often, so the app links to the live page |
| Food, toilets, prayer rooms | OpenStreetMap and Google Maps place pins | `data/fasilitas_manual.csv`, 15 food and drink spots inside the park |
| Ride photos | ancol.com | Shown straight from ancol.com and owned by Ancol. Not stored in this repo, only cached on the phone |
| One-line ride descriptions | Written for this map | `data/deskripsi.csv` |
| Rumah Miring, The Conjuring House, Kisah Timi Emi | Not placed yet | Listed as "lokasi belum tercatat" |

The map does not load map tiles unless you press the OSM button, so it does not depend on tile servers offline.

## Rebuild the data

```bash
pip install requests
python ambil_data.py            # uses cached downloads in data/ when present
python ambil_data.py --segar    # download OpenStreetMap and the ride list again
```

It writes `docs/data.js`. Hand-checked positions go in `data/posisi_manual.csv`
(`nama,lat,lon,sumber,pasti,catatan`, with `pasti` set to 1 for a checked position) and win over every other source.

## Run locally

```bash
python -m http.server 8803 --directory docs
```

Then open http://localhost:8803. The page also opens straight from `docs/index.html`, but GPS and the offline cache
need http or https.

## Deploy

The live site is the `gh-pages` branch, which holds only the `docs/` folder:

```bash
git subtree push --prefix docs origin gh-pages
```

Live at https://hudiyaresa.github.io/dufan-ride-map/. Add `?tinggi=105-110` to open it with a child height preset.

## Limits

- The route lines are straight lines between rides. Walking distance is estimated at 1.3 times the straight line.
- Wait times are not included.
- This is not an official Ancol product. Check the signs in the park.

## Credits

Map data © OpenStreetMap contributors (ODbL). Map library: Leaflet 1.9.4 (BSD-2-Clause), bundled in `docs/vendor`.
