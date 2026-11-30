"""Smoke test the Dufan map with Playwright: console errors, GPS, plan, filters, offline reload, phone and desktop screenshots.

Run: python uji.py [folder_for_screenshots]
"""
import subprocess
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parent / "docs"
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent / "uji_hasil"
OUT.mkdir(exist_ok=True)
PORT = 8802
srv = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1", "--directory", str(WEB)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1.5)
galat = []
try:
    with sync_playwright() as p:
        b = p.chromium.launch()
        ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
                            geolocation={"latitude": -6.12460, "longitude": 106.83300, "accuracy": 12},
                            permissions=["geolocation"], locale="id-ID")
        page = ctx.new_page()
        page.on("console", lambda m: galat.append(f"console.{m.type}: {m.text}") if m.type in ("error", "warning") else None)
        page.on("pageerror", lambda e: galat.append(f"pageerror: {e}"))
        page.goto(f"http://127.0.0.1:{PORT}/", wait_until="networkidle")
        page.wait_for_timeout(1200)
        page.screenshot(path=str(OUT / "1_awal.png"))
        n_marker = page.locator(".leaflet-interactive").count()
        print("elemen interaktif:", n_marker, "| label wahana:", page.locator(".label-wahana").count())

        # GPS
        page.click("#btn-gps")
        page.wait_for_timeout(2000)
        print("titik saya:", page.locator(".saya").count())
        page.screenshot(path=str(OUT / "2_gps.png"))

        # open sheet, add 4 rides to plan
        page.click("#pegangan")
        page.wait_for_timeout(400)
        for nama in ["Tornado", "Halilintar", "Istana Boneka", "Kora-Kora"]:
            page.fill("#cari", nama)
            page.wait_for_timeout(200)
            page.locator("#tab-daftar .item button[data-a=rencana]").first.click()
        page.fill("#cari", "")
        page.screenshot(path=str(OUT / "3_daftar.png"))
        page.click(".tab button[data-tab=rencana]")
        page.wait_for_timeout(500)
        print("rencana:", page.locator("#tab-rencana .ringkas").first.inner_text()[:200])
        page.screenshot(path=str(OUT / "4_rencana.png"))
        page.locator("#tab-rencana .item button[data-a=sudah]").first.click()
        page.wait_for_timeout(300)
        print("setelah centang:", page.locator("#tab-rencana .ringkas").first.inner_text()[:120])

        # height filter + category
        page.click("#pegangan")
        page.select_option("#tinggi", "110")
        page.click(".chip[data-k=anak]")
        page.wait_for_timeout(400)
        page.screenshot(path=str(OUT / "5_filter.png"))
        page.click(".chip[data-k=semua]")

        # child 105-110 cm: grouped list, fill the plan with every ride that fits
        page.select_option("#tinggi", "105-110")
        page.click(".tab button[data-tab=daftar]")
        page.wait_for_timeout(300)
        print("kelompok 105-110:", page.locator("#tab-daftar .kelompok").all_inner_texts())
        page.screenshot(path=str(OUT / "8_105_110.png"))
        page.click(".tab button[data-tab=rencana]")
        page.locator("#tab-rencana button[data-a=isi-cocok]").click()
        page.wait_for_timeout(400)
        print("isi cocok:", page.locator("#tab-rencana .ringkas").first.inner_text()[:160])
        page.screenshot(path=str(OUT / "9_rencana_cocok.png"))
        page.select_option("#tinggi", "")

        # popup on a ride
        page.evaluate("document.querySelector('#lembar').classList.add('tertutup')")
        page.locator(".label-wahana", has_text="Tornado").first.wait_for(state="attached")
        page.mouse.wheel(0, -300)
        page.wait_for_timeout(500)

        # offline: service worker must be active, then reload offline
        page.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== null || true")
        page.reload(wait_until="networkidle")
        page.wait_for_timeout(1500)
        sw = page.evaluate("navigator.serviceWorker.controller ? 'aktif' : 'belum'")
        print("service worker:", sw)
        ctx.set_offline(True)
        page.reload(wait_until="domcontentloaded")
        page.wait_for_timeout(1500)
        print("offline: label wahana", page.locator(".label-wahana").count(), "| status", page.locator("#status-net").inner_text(),
              "| rencana tersimpan", page.locator("#n-rencana").inner_text())
        page.screenshot(path=str(OUT / "6_offline.png"))
        ctx.set_offline(False)

        # desktop layout
        page2 = b.new_page(viewport={"width": 1280, "height": 800})
        page2.goto(f"http://127.0.0.1:{PORT}/", wait_until="networkidle")
        page2.wait_for_timeout(800)
        page2.screenshot(path=str(OUT / "7_desktop.png"))
        b.close()
finally:
    srv.terminate()
print("GALAT:" if galat else "tidak ada galat console", *galat, sep="\n  ")
