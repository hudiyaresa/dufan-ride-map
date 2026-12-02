"""Build the data file for the Dufan ride map.

Sources:
  * OpenStreetMap (Overpass): park boundary, zones, paths, buildings, water, toilets, prayer rooms, mapped rides.
  * ancol.com ride list (public JSON used by ancol.com/wahana): official ride names, height limits, labels.
  * Google Maps search results from `.\\cari maps` (optional CSV): positions for rides OSM does not have yet.
  * data/posisi_manual.csv: hand-checked positions, they win over everything else.

Output: docs/data.js (one `window.DUFAN = {...}` object, so the page also works from file:// without a server).

Run from the repo root of this folder:
    python ambil_data.py                 # use cached downloads in data/ when present
    python ambil_data.py --segar         # download OSM and the ride list again
    python ambil_data.py --gmaps ../09_cari_cepat/output/wahana_dufan.csv
"""
from __future__ import annotations

import argparse
import csv
import html
import json
import math
import re
import sys
import unicodedata
from pathlib import Path
from urllib.parse import quote

import requests

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
WEB = HERE / "docs"
UA = {"User-Agent": "dufan-ride-map/0.1 (personal, non-commercial)"}

DUFAN_WAY = 119280267          # tourism=theme_park "Dunia Fantasi"
PINTU = (-6.1252249, 106.833319)  # node 10052801876 "Pintu Masuk Dunia Fantasi"
OVERPASS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
LIST_WAHANA = "https://www.ancol.com/wahana/list-wahana?type=permainan"

# A small box around the park is lighter for Overpass than map_to_area; the park polygon filters it later.
KOTAK = (-6.1272, 106.8283, -6.1205, 106.8362)
QUERY = f"""[out:json][timeout:120][bbox:{KOTAK[0]},{KOTAK[1]},{KOTAK[2]},{KOTAK[3]}];
(
  way({DUFAN_WAY});
  way[highway];
  way[building];
  way[leisure];
  way[attraction];
  nwr[natural=water];
  nwr[water];
  nwr[waterway];
  nwr[amenity];
  nwr[attraction];
  nwr[tourism];
  nwr[healthcare];
  node[entrance];
  node[name~"Pintu",i];
);
out geom;
"""


# ---------------------------------------------------------------------------------------------- helpers
def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    s = re.sub(r"\b(dufan|ancol|dunia fantasi|wahana|the ride|4d simulator|4d sim)\b", " ", s)
    return re.sub(r"[^a-z0-9]", "", s)


def bersih(teks: str | None, maks: int = 0) -> str:
    t = html.unescape(re.sub(r"<[^>]+>", " ", teks or ""))
    t = re.sub(r"\s+", " ", t).strip()
    return t[:maks].rsplit(" ", 1)[0] + "..." if maks and len(t) > maks else t


def r6(x: float) -> float:
    return round(x, 6)


def dalam_poligon(lat: float, lon: float, ring: list[list[float]]) -> bool:
    """Ray casting; ring is [[lon, lat], ...]."""
    ada = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi + 1e-15) + xi:
            ada = not ada
        j = i
    return ada


def jarak_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    dy = (a[0] - b[0]) * 111_320
    dx = (a[1] - b[1]) * 111_320 * math.cos(math.radians(a[0]))
    return math.hypot(dx, dy)


def pusat(coords: list[list[float]]) -> tuple[float, float]:
    lats = [c[1] for c in coords]
    lons = [c[0] for c in coords]
    return sum(lats) / len(lats), sum(lons) / len(lons)


# ---------------------------------------------------------------------------------------------- download
def ambil_osm(segar: bool) -> dict:
    cache = DATA / "osm_dufan.json"
    if cache.exists() and not segar:
        return json.loads(cache.read_text(encoding="utf-8"))
    for url in OVERPASS:
        try:
            r = requests.post(url, data={"data": QUERY}, headers=UA, timeout=180)
            if r.ok and r.headers.get("content-type", "").startswith("application/json"):
                d = r.json()
                if d.get("elements"):
                    cache.write_text(json.dumps(d), encoding="utf-8")
                    print(f"[osm] {len(d['elements'])} elemen dari {url}")
                    return d
            print(f"[osm] {url}: HTTP {r.status_code}")
        except requests.RequestException as e:
            print(f"[osm] {url}: {e}")
    sys.exit("Overpass tidak bisa dihubungi. Coba lagi nanti.")


def ambil_wahana(segar: bool, jenis: str = "permainan") -> list[dict]:
    """ancol.com list for one type: permainan (rides) or pertunjukan (shows)."""
    cache = DATA / ("list_wahana.json" if jenis == "permainan" else f"list_{jenis}.json")
    if cache.exists() and not segar:
        return json.loads(cache.read_text(encoding="utf-8"))
    url = LIST_WAHANA.replace("type=permainan", f"type={jenis}")
    r = requests.get(url, headers={**UA, "X-Requested-With": "XMLHttpRequest"}, timeout=60)
    r.raise_for_status()
    d = r.json()
    cache.write_text(json.dumps(d, ensure_ascii=False), encoding="utf-8")
    print(f"[ancol] {len(d)} {jenis} semua unit")
    return d


# ---------------------------------------------------------------------------------------------- OSM -> layers
def geom_way(e: dict) -> list[list[float]]:
    return [[r6(p["lon"]), r6(p["lat"])] for p in e.get("geometry") or []]


def susun_osm(d: dict) -> tuple[dict, list[list[float]], list[dict], list[dict]]:
    batas: list[list[float]] = []
    lapisan = {k: [] for k in ("kawasan", "air", "bangunan", "jalan")}
    wahana_osm: list[dict] = []
    fasilitas: list[dict] = []
    for e in d["elements"]:
        if e["type"] == "way" and e["id"] == DUFAN_WAY:
            batas = geom_way(e)
    for e in d["elements"]:
        t = e.get("tags") or {}
        if e["type"] == "way" and e["id"] == DUFAN_WAY:
            continue
        if e["type"] == "node":
            titik = (e["lat"], e["lon"])
        elif e["type"] == "way" and e.get("geometry"):
            titik = pusat(geom_way(e))
        elif e["type"] == "relation" and e.get("members"):
            pts = [[p["lon"], p["lat"]] for m in e["members"] for p in (m.get("geometry") or [])]
            if not pts:
                continue
            titik = pusat(pts)
        else:
            continue
        # keep what is inside the park, plus the entrance plaza
        if batas and not dalam_poligon(titik[0], titik[1], batas) and jarak_m(titik, PINTU) > 150:
            continue
        nama = t.get("name", "")
        if t.get("attraction") or (t.get("tourism") == "attraction" and nama):
            wahana_osm.append({"nama": nama, "jenis": t.get("attraction") or "attraction",
                               "lat": r6(titik[0]), "lon": r6(titik[1]), "osm": f"{e['type']}/{e['id']}",
                               "bentuk": geom_way(e) if e["type"] == "way" else None})
            if e["type"] == "way":
                lapisan["bangunan"].append({"g": geom_way(e), "n": nama, "w": 1})
            continue
        amen = t.get("amenity")
        if amen in ("toilets", "place_of_worship", "first_aid", "restaurant", "fast_food", "cafe", "food_court",
                    "atm", "drinking_water", "information", "clinic") or t.get("healthcare") or \
                t.get("tourism") == "information" or t.get("entrance") or "pintu" in nama.lower():
            jenis = amen or ("info" if t.get("tourism") == "information" else
                             "kesehatan" if t.get("healthcare") else "pintu")
            if t.get("building") == "mosque":
                jenis = "place_of_worship"
            # outside the park only gates, toilets and prayer rooms are useful (no outside food allowed in Dufan)
            di_dalam = not batas or dalam_poligon(titik[0], titik[1], batas)
            if di_dalam or jenis in ("pintu", "toilets", "place_of_worship"):
                fasilitas.append({"nama": nama, "jenis": jenis, "lat": r6(titik[0]), "lon": r6(titik[1]),
                                  "sumber": "OpenStreetMap"})
            if e["type"] != "way":
                continue
        if e["type"] != "way":
            continue
        g = geom_way(e)
        if len(g) < 2:
            continue
        if t.get("leisure") == "park" and nama:
            lapisan["kawasan"].append({"g": g, "n": nama})
        elif t.get("natural") == "water" or t.get("water") or t.get("leisure") == "swimming_pool" or t.get("waterway"):
            lapisan["air"].append({"g": g})
        elif t.get("building"):
            lapisan["bangunan"].append({"g": g, "n": nama})
        elif t.get("highway") in ("footway", "pedestrian", "path", "steps", "service", "living_street",
                                  "corridor", "track", "unclassified", "residential"):
            lapisan["jalan"].append({"g": g, "k": t["highway"]})
    return lapisan, batas, wahana_osm, fasilitas


# ---------------------------------------------------------------------------------------------- rides
def kategori(w: dict, label: list[str]) -> str:
    """Main category, used for the dot colour."""
    lab = {x.lower() for x in label}
    tmin = int(w.get("tinggi_min") or -1)
    if "permainan air" in lab:
        return "air"
    if "ahli" in lab or tmin >= 145:
        return "ekstrem"
    if "anak-anak" in lab and "dewasa" not in lab:
        return "anak"
    return "keluarga"


def semua_kategori(w: dict, label: list[str], tmin: int) -> list[str]:
    """Every category a ride belongs to, used by the filter. Istana Boneka is a water ride and a family ride."""
    lab = {x.lower() for x in label}
    tag = {kategori(w, label)}
    if "anak-anak" in lab:
        tag.add("anak")
    if "keluarga" in lab:
        tag.add("keluarga")
    if "permainan air" in lab:
        tag.add("air")
    if "ahli" in lab or tmin >= 145:
        tag.add("ekstrem")
    # water rides a child can take with the family (Istana Boneka, Arung Jeram, Ice Age)
    if "air" in tag and tmin <= 110:
        tag.add("keluarga")
    return sorted(tag)


def baca_csv_per_nama(nama_file: str) -> dict[str, dict]:
    p = DATA / nama_file
    if not p.exists():
        return {}
    with p.open(encoding="utf-8-sig") as f:
        return {norm(r["nama"]): r for r in csv.DictReader(f)}


def baca_gmaps(path: Path | None) -> list[dict]:
    if not path or not path.exists():
        return []
    rows = []
    with path.open(encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            try:
                lat, lon = float(r.get("lat") or r.get("latitude")), float(r.get("lng") or r.get("lon") or r.get("longitude"))
            except (TypeError, ValueError):
                continue
            rows.append({"nama": r.get("nama") or r.get("name") or "", "lat": lat, "lon": lon})
    return rows


def baca_manual() -> dict[str, dict]:
    p = DATA / "posisi_manual.csv"
    if not p.exists():
        return {}
    hasil = {}
    with p.open(encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            if r.get("lat") and r.get("lon"):
                hasil[norm(r["nama"])] = {"lat": float(r["lat"]), "lon": float(r["lon"]),
                                          "sumber": r.get("sumber") or "manual", "pasti": r.get("pasti", "0") == "1",
                                          "catatan": (r.get("catatan") or "").strip()}
    return hasil


# Warnings the official list does not express with height limits.
PERINGATAN = {
    norm("The Conjuring House"): "Rumah hantu. Tidak ada syarat tinggi, tapi seram untuk anak kecil.",
    norm("Rumah Riana"): "Wahana misteri bertema horor, usia minimal 10 tahun.",
}


def baca_fasilitas_manual() -> list[dict]:
    p = DATA / "fasilitas_manual.csv"
    if not p.exists():
        return []
    with p.open(encoding="utf-8-sig") as f:
        return [{"nama": r["nama"], "jenis": r["jenis"], "lat": float(r["lat"]), "lon": float(r["lon"]),
                 "sumber": r.get("sumber", ""), **({"ket": r["ket"].strip()} if (r.get("ket") or "").strip() else {})}
                for r in csv.DictReader(f) if r.get("lat")]


def baca_deskripsi() -> dict[str, str]:
    """Short ride descriptions written for this map (not copied from ancol.com)."""
    p = DATA / "deskripsi.csv"
    if not p.exists():
        return {}
    with p.open(encoding="utf-8-sig") as f:
        return {norm(r["nama"]): r["ringkas"].strip() for r in csv.DictReader(f)}


def foto_wahana(w: dict) -> list[str]:
    """Photo URLs on ancol.com (768 px webp). The page hotlinks them; nothing is copied into the repo."""
    hasil = []
    for img in sorted(w.get("images") or [], key=lambda i: int(i.get("ordinal_no") or 0)):
        if img.get("category") != "gambar":
            continue
        u = img.get("small_image_url") or img.get("image_url")
        if u:
            hasil.append(quote(u, safe=":/%.-_~"))
    return hasil


def susun_wahana(semua: list[dict], wahana_osm: list[dict], gmaps: list[dict], batas: list[list[float]],
                 kawasan: list[dict], pertunjukan: list[dict] | None = None) -> list[dict]:
    manual = baca_manual()
    deskripsi = baca_deskripsi()
    koreksi = baca_csv_per_nama("tinggi_koreksi.csv")
    operasional = baca_csv_per_nama("operasional.csv")
    show_ids = {str(x["id"]) for x in pertunjukan or []}
    semua = list(semua) + list(pertunjukan or [])
    osm_by = {}
    for w in wahana_osm:
        if w["nama"]:
            osm_by.setdefault(norm(w["nama"]), []).append(w)
    hasil = []
    for w in semua:
        if "'nama': 'Dufan" not in str(w.get("unit")) and "Dufan" not in str((w.get("unit") or {}) if isinstance(w.get("unit"), dict) else ""):
            continue
        nama = bersih(w["nama"])
        kunci = norm(nama)
        try:
            label = [x.get("judul") for x in (json.loads(w["labels"]) if isinstance(w["labels"], str) else w["labels"] or [])]
        except (ValueError, TypeError):
            label = []
        tmin, tmax = int(w.get("tinggi_min") or -1), int(w.get("tinggi_max") or -1)
        item = {
            "id": int(w["id"]), "nama": nama, "kategori": kategori(w, label),
            "tmin": tmin, "tmax": tmax, "umin": int(w.get("usia_min") or -1),
            "label": sorted({x for x in label if x}),
            "link": w.get("detail_link") or f"https://www.ancol.com/wahana/{w.get('slug_id')}",
        }
        # height limits other sources disagree on: keep the stricter number and say why
        if kunci in koreksi:
            k = koreksi[kunci]
            if (k.get("tmin") or "").strip():
                item["tmin"] = int(k["tmin"])
            if (k.get("tmax") or "").strip():
                item["tmax"] = int(k["tmax"])
            if (k.get("catatan") or "").strip():
                item["catatan_tinggi"] = k["catatan"].strip()
        if str(w["id"]) in show_ids:
            item["kategori"] = "pertunjukan"
            item["tag"] = ["pertunjukan"]
        else:
            item["tag"] = semua_kategori(w, label, item["tmin"])
        # opening time and maintenance status from the ancol.com ride info chart
        if kunci in operasional:
            o = operasional[kunci]
            if (o.get("buka") or "").strip():
                item["buka"] = o["buka"].strip()
            if (o.get("status") or "").strip() == "perawatan":
                item["perawatan"] = True
            if (o.get("jadwal") or "").strip():
                item["jadwal"] = o["jadwal"].strip()
        if kunci in PERINGATAN:
            item["peringatan"] = PERINGATAN[kunci]
        if kunci in deskripsi:
            item["ringkas"] = deskripsi[kunci]
        foto = foto_wahana(w)
        if foto:
            item["foto"] = foto
        pos = None
        if kunci in manual:
            m = manual[kunci]
            pos = {"lat": m["lat"], "lon": m["lon"], "sumber": m["sumber"], "pasti": m["pasti"]}
            if m["catatan"]:
                item["catatan"] = m["catatan"]
        elif kunci in osm_by:
            o = osm_by[kunci][0]
            pos = {"lat": o["lat"], "lon": o["lon"], "sumber": f"OSM {o['osm']}", "pasti": True}
            if len(osm_by[kunci]) > 1:
                item["catatan"] = f"OSM punya {len(osm_by[kunci])} titik bernama sama; dipakai yang pertama"
        else:
            kandidat = [g for g in gmaps if kunci and kunci in norm(g["nama"])
                        and (not batas or dalam_poligon(g["lat"], g["lon"], batas) or jarak_m((g["lat"], g["lon"]), PINTU) < 400)]
            if kandidat:
                g = kandidat[0]
                pos = {"lat": r6(g["lat"]), "lon": r6(g["lon"]), "sumber": "Google Maps (perkiraan)", "pasti": False}
        if pos:
            item.update(pos)
            item["kawasan"] = next((k["n"] for k in kawasan if dalam_poligon(pos["lat"], pos["lon"], k["g"])), "")
        hasil.append(item)
    return hasil


# ---------------------------------------------------------------------------------------------- main
def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--segar", action="store_true", help="download OSM and the ride list again")
    ap.add_argument("--gmaps", type=Path, help="CSV from `.\\cari maps` with ride positions (optional)")
    args = ap.parse_args()
    DATA.mkdir(exist_ok=True)

    osm = ambil_osm(args.segar)
    semua = ambil_wahana(args.segar)
    pertunjukan = [x for x in ambil_wahana(args.segar, "pertunjukan") if "'nama': 'Dufan" in str(x.get("unit"))]
    lapisan, batas, wahana_osm, fasilitas = susun_osm(osm)
    fasilitas += baca_fasilitas_manual()
    wahana = susun_wahana(semua, wahana_osm, baca_gmaps(args.gmaps), batas, lapisan["kawasan"], pertunjukan)

    # OSM rides that are not in the official list (old names, unnamed rides) are kept as grey shapes only.
    resmi = {norm(w["nama"]) for w in wahana}
    lain = [w for w in wahana_osm if w["nama"] and norm(w["nama"]) not in resmi and dalam_poligon(w["lat"], w["lon"], batas)]

    out = {
        "dibuat": __import__("datetime").datetime.now().strftime("%Y-%m-%d %H:%M"),
        "batas": batas, "pintu": {"lat": PINTU[0], "lon": PINTU[1]},
        "lapisan": lapisan, "wahana": wahana, "fasilitas": fasilitas,
        # date the opening hours and maintenance list (data/operasional.csv) were read from ancol.com
        "operasional_dibaca": "2 Desember 2026",
        "osm_lain": [{"nama": w["nama"], "lat": w["lat"], "lon": w["lon"]} for w in lain],
    }
    js = "window.DUFAN = " + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n"
    (WEB / "data.js").write_text(js, encoding="utf-8")

    ada = [w for w in wahana if "lat" in w]
    print(f"[ok] docs/data.js {len(js)/1024:.0f} KB | wahana resmi {len(wahana)}, berposisi {len(ada)} "
          f"({sum(1 for w in ada if w['pasti'])} pasti, {sum(1 for w in ada if not w['pasti'])} perkiraan) | "
          f"fasilitas {len(fasilitas)} | jalan {len(lapisan['jalan'])} | bangunan {len(lapisan['bangunan'])}")
    tanpa = [w["nama"] for w in wahana if "lat" not in w]
    if tanpa:
        print("[!] belum ada posisi:", ", ".join(tanpa))
    if lain:
        print("[i] wahana OSM di luar daftar resmi:", ", ".join(sorted({w['nama'] for w in lain})))


if __name__ == "__main__":
    main()
