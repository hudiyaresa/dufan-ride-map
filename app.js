/* Peta Wahana Dufan: offline-first ride map. Data comes from data.js (window.DUFAN). */
(function () {
  'use strict';
  const D = window.DUFAN;
  const KUNCI = 'dufan-peta-v1';
  const KAT = {
    anak: { label: 'Anak', warna: '#d97706' },
    keluarga: { label: 'Keluarga', warna: '#059669' },
    air: { label: 'Air', warna: '#2563eb' },
    ekstrem: { label: 'Ekstrem', warna: '#dc2626' },
    pertunjukan: { label: 'Pertunjukan', warna: '#7c3aed' },
  };
  const FASIL = { toilets: ['\u{1F6BB}', 'Toilet'], place_of_worship: ['\u{1F54C}', 'Mushola'], pintu: ['\u{1F6AA}', 'Pintu'],
    restaurant: ['\u{1F374}', 'Makan'], fast_food: ['\u{1F374}', 'Makan'], cafe: ['☕', 'Kafe'],
    first_aid: ['➕', 'P3K'], clinic: ['➕', 'Klinik'], kesehatan: ['➕', 'Kesehatan'],
    atm: ['\u{1F3E7}', 'ATM'], info: ['ℹ️', 'Info'], information: ['ℹ️', 'Info'], drinking_water: ['\u{1F6B0}', 'Air minum'] };
  const FAKTOR_JALAN = 1.3;      // walking distance vs straight line
  const M_PER_MENIT = 60;        // relaxed family pace

  // ------------------------------------------------------------------ state
  const st = Object.assign({ rencana: [], sudah: [], kat: [], tinggi: '', koreksi: {}, fasil: [] },
    JSON.parse(localStorage.getItem(KUNCI) || '{}'));
  // categories used to be a single string; now a list, empty = all
  if (!Array.isArray(st.kat)) st.kat = st.kat && st.kat !== 'semua' ? [st.kat] : [];
  if (!Array.isArray(st.fasil)) st.fasil = [];
  const simpan = () => localStorage.setItem(KUNCI, JSON.stringify(st));
  // ?tinggi=105-110 presets the child height filter (shareable link)
  const qs = new URLSearchParams(location.search);
  if (qs.has('tinggi')) { st.tinggi = qs.get('tinggi'); simpan(); }
  let saya = null;          // {lat, lon, acc}
  let gpsId = null;
  let sudahTerbang = false;
  let ubin = null;

  const wahana = D.wahana.map(w => {
    const k = st.koreksi[w.id];
    return k ? Object.assign({}, w, { lat: k.lat, lon: k.lon, pasti: true, sumber: 'posisi dari GPS kamu', koreksi: true }) : w;
  });
  const byId = Object.fromEntries(wahana.map(w => [w.id, w]));

  // ------------------------------------------------------------------ helpers
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ll = g => g.map(c => [c[1], c[0]]);
  function jarak(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const fmtM = m => m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1).replace('.', ',') + ' km';
  function toast(t, ms) {
    const el = $('#toast'); el.textContent = t; el.classList.add('tampil');
    clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove('tampil'), ms || 2500);
  }
  // child height: a single value ("110") or a range ("105-110")
  function rentang() {
    if (!st.tinggi) return null;
    const [a, b] = String(st.tinggi).split('-').map(Number);
    return [a, b || a];
  }
  // 'ya' = allowed for the whole range, 'ragu' = depends where in the range the child is, 'tidak' = not allowed
  function status(w) {
    const r = rentang(); if (!r) return 'ya';
    const [lo, hi] = r;
    if (w.umin >= 10 && hi < 130) return 'tidak';
    if ((w.tmin > 0 && hi < w.tmin) || (w.tmax > 0 && lo > w.tmax)) return 'tidak';
    if ((w.tmin > 0 && lo < w.tmin) || (w.tmax > 0 && hi > w.tmax)) return 'ragu';
    return 'ya';
  }
  const boleh = w => status(w) !== 'tidak';
  function syarat(w) {
    let s = 'semua tinggi';
    if (w.tmin > 0 && w.tmax > 0) s = `tinggi ${w.tmin}-${w.tmax} cm`;
    else if (w.tmin > 0) s = `min ${w.tmin} cm`;
    else if (w.tmax > 0) s = `maks ${w.tmax} cm`;
    return w.umin > 0 ? `${s}, usia min ${w.umin} th` : s;
  }
  function teksLabel(w) {
    const sudah = st.sudah.includes(w.id);
    return (sudah ? '✓ ' : '') + (w.pasti ? '' : '~') + esc(w.nama) + (!sudah && status(w) === 'ragu' ? ' ?' : '') +
      (!sudah && w.perawatan ? ' (tutup)' : '');
  }
  const titikAwal = () => saya || D.pintu;

  // ------------------------------------------------------------------ map
  const batas = L.latLngBounds(ll(D.batas));
  const map = L.map('peta', { zoomControl: false, minZoom: 16, maxZoom: 21, zoomSnap: 0.25, maxBounds: batas.pad(1.2),
    attributionControl: true, preferCanvas: false });
  map.attributionControl.setPrefix(false).addAttribution('&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>');
  const lebar = innerWidth >= 900;
  map.fitBounds(batas, { paddingTopLeft: [10, 10], paddingBottomRight: [lebar ? 390 : 10, lebar ? 10 : 90] });
  if (!lebar && map.getZoom() < 17) map.setView(batas.getCenter(), 17);

  const latar = L.polygon(ll(D.batas), { color: '#334155', weight: 2, fillColor: '#f8fafc', fillOpacity: 1, interactive: false }).addTo(map);
  const WARNA_KAWASAN = ['#fde68a', '#bbf7d0', '#bfdbfe', '#fbcfe8', '#ddd6fe', '#fed7aa', '#99f6e4', '#e9d5ff'];
  D.lapisan.kawasan.forEach((k, i) => {
    const p = L.polygon(ll(k.g), { color: WARNA_KAWASAN[i % 8], weight: 1, fillColor: WARNA_KAWASAN[i % 8], fillOpacity: 0.45, interactive: false }).addTo(map);
    L.tooltip({ permanent: true, direction: 'center', className: 'label-kawasan', interactive: false })
      .setLatLng(p.getBounds().getCenter()).setContent(esc(k.n.replace(/^Kawasan /, ''))).addTo(map);
  });
  D.lapisan.air.forEach(a => L.polygon(ll(a.g), { stroke: false, fillColor: '#93c5fd', fillOpacity: 0.8, interactive: false }).addTo(map));
  D.lapisan.jalan.forEach(j => {
    L.polyline(ll(j.g), { color: '#cbd5e1', weight: 6, interactive: false }).addTo(map);
    L.polyline(ll(j.g), { color: '#ffffff', weight: 3, interactive: false }).addTo(map);
  });
  D.lapisan.bangunan.forEach(b => L.polygon(ll(b.g), {
    color: b.w ? '#f59e0b' : '#cbd5e1', weight: 1, fillColor: b.w ? '#fef3c7' : '#e2e8f0', fillOpacity: 0.9, interactive: false,
  }).addTo(map));

  // facilities: toilets, food and prayer rooms are hidden until their toggle is on; gates and info stay visible
  const GRUP_FASIL = {
    toilet: { ikon: '\u{1F6BB}', label: 'Toilet', jenis: ['toilets'] },
    makan: { ikon: '\u{1F374}', label: 'Makan', jenis: ['restaurant', 'fast_food', 'cafe', 'food_court', 'ice_cream', 'makan'] },
    mushola: { ikon: '\u{1F54C}', label: 'Mushola', jenis: ['place_of_worship'] },
  };
  const grupDari = jenis => Object.keys(GRUP_FASIL).find(g => GRUP_FASIL[g].jenis.includes(jenis));
  const lapisFasil = Object.fromEntries(Object.keys(GRUP_FASIL).map(g => [g, L.layerGroup()]));
  D.fasilitas.forEach(f => {
    const g = grupDari(f.jenis);
    const [ikon, label] = g ? [GRUP_FASIL[g].ikon, GRUP_FASIL[g].label] : (FASIL[f.jenis] || ['•', f.jenis]);
    const m = L.marker([f.lat, f.lon], { icon: L.divIcon({ className: 'fasil' + (g ? ' fasil-' + g : ''), html: ikon, iconSize: [26, 26] }), keyboard: false })
      .bindPopup(() => {
        const d = fmtM(jarak(titikAwal(), f) * FAKTOR_JALAN) + (saya ? ' dari kamu' : ' dari pintu masuk');
        return `<div class="popup"><h3>${esc(f.nama || label)}</h3><p>${esc(label)}${f.ket ? ' · ' + esc(f.ket) : ''}</p>
          <p>±${d} jalan kaki</p>${f.sumber ? `<p class="kecil">Sumber: ${esc(f.sumber)}</p>` : ''}</div>`;
      });
    m.addTo(g ? lapisFasil[g] : map);
  });
  const tombolFasil = $('#fasil-toggle');
  Object.entries(GRUP_FASIL).forEach(([g, info]) => {
    const n = D.fasilitas.filter(f => grupDari(f.jenis) === g).length;
    if (!n) return;
    const b = document.createElement('button');
    b.dataset.g = g;
    b.innerHTML = `${info.ikon} ${info.label} <small>${n}</small>`;
    tombolFasil.appendChild(b);
  });
  function aturFasil(umumkan) {
    Object.keys(GRUP_FASIL).forEach(g => {
      const on = st.fasil.includes(g);
      if (on && !map.hasLayer(lapisFasil[g])) lapisFasil[g].addTo(map);
      if (!on && map.hasLayer(lapisFasil[g])) map.removeLayer(lapisFasil[g]);
      const b = tombolFasil.querySelector(`[data-g="${g}"]`);
      if (b) { b.classList.toggle('aktif', on); b.setAttribute('aria-pressed', String(on)); }
    });
    if (umumkan && st.fasil.includes(umumkan)) {
      const daftar = D.fasilitas.filter(f => grupDari(f.jenis) === umumkan);
      const dekat = daftar.map(f => ({ f, d: jarak(titikAwal(), f) })).sort((a, b) => a.d - b.d)[0];
      if (dekat) toast(`${GRUP_FASIL[umumkan].label} terdekat: ${dekat.f.nama || GRUP_FASIL[umumkan].label}, ±${fmtM(dekat.d * FAKTOR_JALAN)} ${saya ? 'dari kamu' : 'dari pintu masuk'}`, 3500);
    }
  }
  tombolFasil.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    toggle(st.fasil, b.dataset.g); aturFasil(b.dataset.g);
  });
  aturFasil();

  // rides
  const penanda = {};
  wahana.forEach(w => {
    if (w.lat == null) return;
    const warna = KAT[w.kategori].warna;
    const m = L.circleMarker([w.lat, w.lon], w.pasti
      ? { radius: 8, color: '#fff', weight: 2, fillColor: warna, fillOpacity: 1 }
      : { radius: 8, color: warna, weight: 2.5, dashArray: '3 3', fillColor: warna, fillOpacity: 0.35 });
    m.bindTooltip((w.pasti ? '' : '~') + esc(w.nama), { permanent: true, direction: 'right', offset: [8, 0],
      className: 'label-wahana' + (w.pasti ? '' : ' kira') });
    m.bindPopup(() => isiPopup(w), { maxWidth: 260 });
    m.addTo(map);
    penanda[w.id] = m;
  });
  function aturLabel() { map.getContainer().classList.toggle('sembunyi-label', map.getZoom() < 16.9); }
  map.on('zoomend', aturLabel); aturLabel();

  function isiPopup(w) {
    const diRencana = st.rencana.includes(w.id), sudah = st.sudah.includes(w.id);
    const jrk = w.lat != null ? fmtM(jarak(titikAwal(), w) * FAKTOR_JALAN) + (saya ? ' dari kamu' : ' dari pintu masuk') : '';
    const div = document.createElement('div');
    div.className = 'popup';
    div.innerHTML = `${w.foto ? `<img class="foto-pop" src="${esc(w.foto[0])}" alt="Foto ${esc(w.nama)}" data-a="detail" loading="lazy">` : ''}
      <h3>${w.pasti ? '' : '~'}${esc(w.nama)}</h3>
      ${w.ringkas ? `<p>${esc(w.ringkas)}</p>` : ''}
      <p>${esc(KAT[w.kategori].label)}${w.kawasan ? ' · ' + esc(w.kawasan.replace(/^Kawasan /, '')) : ''} · ${esc(syarat(w))}</p>
      ${status(w) === 'tidak' ? '<p class="peringatan">Belum boleh untuk tinggi yang dipilih.</p>' : ''}
      ${status(w) === 'ragu' ? `<p class="peringatan">Batas ${esc(syarat(w))}. Ukur anak di papan ukur depan wahana.</p>` : ''}
      ${w.peringatan ? `<p class="peringatan">${esc(w.peringatan)}</p>` : ''}
      ${jrk ? `<p>±${jrk} jalan kaki</p>` : ''}
      ${infoBuka(w) ? `<p><b>${esc(infoBuka(w))}</b></p>` : ''}
      ${w.catatan_tinggi ? `<p class="kecil">Tinggi: ${esc(w.catatan_tinggi)}</p>` : ''}
      <p class="kecil">${w.pasti ? 'Posisi tercatat' : 'Posisi perkiraan'}: ${esc(w.sumber || '')}${w.catatan ? '. ' + esc(w.catatan) : ''}</p>
      <div class="tombol">
        <button data-a="detail">Foto &amp; detail</button>
        <button data-a="rencana">${diRencana ? 'Hapus dari rencana' : '+ Rencana'}</button>
        <button data-a="sudah">${sudah ? 'Belum naik' : '✓ Sudah naik'}</button>
        <button data-a="koreksi" title="Simpan posisi GPS kamu sebagai lokasi wahana ini">Saya di sini</button>
        <a class="btn" href="${esc(w.link)}" target="_blank" rel="noopener">ancol.com</a>
      </div>`;
    div.addEventListener('click', e => {
      const a = e.target.dataset && e.target.dataset.a;
      if (a === 'rencana') toggle(st.rencana, w.id);
      else if (a === 'sudah') toggle(st.sudah, w.id);
      else if (a === 'koreksi') return koreksi(w);
      else if (a === 'detail') { map.closePopup(); location.hash = '#wahana-' + w.id; return; }
      else return;
      map.closePopup(); segarkan();
    });
    return div;
  }
  function toggle(arr, id) { const i = arr.indexOf(id); i >= 0 ? arr.splice(i, 1) : arr.push(id); simpan(); }

  function koreksi(w) {
    if (!saya) { mulaiGps(); return toast('Nyalakan lokasi dulu, lalu tekan lagi saat berdiri di pintu wahana.'); }
    if (saya.acc > 35) return toast(`Akurasi GPS masih ${Math.round(saya.acc)} m. Tunggu sebentar di tempat terbuka.`);
    st.koreksi[w.id] = { lat: +saya.lat.toFixed(6), lon: +saya.lon.toFixed(6), acc: Math.round(saya.acc), t: new Date().toISOString() };
    simpan();
    toast(`Posisi ${w.nama} disimpan. Muat ulang halaman untuk melihat titik baru.`, 3500);
  }

  // ------------------------------------------------------------------ filters
  const chips = $('#chips');
  [['semua', 'Semua']].concat(Object.entries(KAT).map(([k, v]) => [k, v.label])).forEach(([k, lbl]) => {
    const b = document.createElement('button');
    b.className = 'chip';
    b.dataset.k = k;
    b.setAttribute('aria-pressed', 'false');
    b.innerHTML = (KAT[k] ? `<i style="background:${KAT[k].warna}"></i>` : '') + lbl;
    chips.appendChild(b);
  });
  // several categories can be on at once; "Semua" clears the selection
  function aturChip() {
    chips.querySelectorAll('.chip').forEach(x => {
      const on = x.dataset.k === 'semua' ? st.kat.length === 0 : st.kat.includes(x.dataset.k);
      x.classList.toggle('aktif', on);
      x.setAttribute('aria-pressed', String(on));
    });
  }
  chips.addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    if (b.dataset.k === 'semua') st.kat = [];
    else toggle(st.kat, b.dataset.k);
    if (st.kat.length === Object.keys(KAT).length) st.kat = [];
    simpan(); aturChip(); segarkan();
  });
  aturChip();
  $('#tinggi').value = st.tinggi;
  $('#tinggi').addEventListener('change', e => { st.tinggi = e.target.value; simpan(); segarkan(); });
  $('#cari').addEventListener('input', () => segarkan());

  function cocok(w) {
    const q = $('#cari').value.trim().toLowerCase();
    if (q && !w.nama.toLowerCase().includes(q)) return false;
    return st.kat.length === 0 || (w.tag || [w.kategori]).some(t => st.kat.includes(t));
  }
  // groups shared by the list and the gallery
  const JUDUL_GRUP = () => [st.tinggi ? 'Cocok' : 'Belum dinaiki', 'Ukur tinggi dulu', 'Sedang perawatan', 'Sudah dinaiki', 'Belum boleh untuk tinggi ini'];
  function grupDariWahana(w) {
    if (st.sudah.includes(w.id)) return 3;
    const s = status(w);
    if (s === 'tidak') return 4;
    if (w.perawatan) return 2;
    return s === 'ragu' ? 1 : 0;
  }
  // tells how many rides the category filter or search hides, with a button to show all
  function catatanFilter() {
    const q = $('#cari').value.trim();
    const n = wahana.length - wahana.filter(cocok).length;
    if (!n) return '';
    const apa = [st.kat.length ? 'kategori ' + st.kat.map(k => KAT[k].label).join(', ') : '', q ? `pencarian "${esc(q)}"` : ''].filter(Boolean).join(' dan ');
    return `<div class="ringkas filter-info">${n} wahana disembunyikan oleh ${apa}. <button data-a="semua-kat">Tampilkan semua</button></div>`;
  }
  function tampilkanSemua() { st.kat = []; $('#cari').value = ''; simpan(); aturChip(); segarkan(); }
  function infoBuka(w) {
    if (w.perawatan) return `Sedang perawatan (info ancol.com ${D.operasional_dibaca || ''})`;
    if (w.jadwal) return w.jadwal;
    return w.buka ? `Buka ${w.buka}` : '';
  }

  // ------------------------------------------------------------------ route plan (nearest neighbour)
  let lapisRute = L.layerGroup().addTo(map);
  function urutRencana() {
    const sisa = st.rencana.map(id => byId[id]).filter(w => w && w.lat != null && !st.sudah.includes(w.id));
    const urut = [];
    let dari = titikAwal(), total = 0;
    while (sisa.length) {
      let bi = 0, bd = Infinity;
      sisa.forEach((w, i) => { const d = jarak(dari, w); if (d < bd) { bd = d; bi = i; } });
      const w = sisa.splice(bi, 1)[0];
      total += bd; urut.push({ w, d: bd }); dari = w;
    }
    return { urut, total: total * FAKTOR_JALAN };
  }
  function gambarRute(r) {
    lapisRute.clearLayers();
    if (!r.urut.length) return;
    const titik = [[titikAwal().lat, titikAwal().lon]].concat(r.urut.map(x => [x.w.lat, x.w.lon]));
    L.polyline(titik, { color: '#111827', weight: 3, dashArray: '6 6', opacity: 0.8, interactive: false }).addTo(lapisRute);
    r.urut.forEach((x, i) => L.marker([x.w.lat, x.w.lon], {
      icon: L.divIcon({ className: '', html: `<div class="urut">${i + 1}</div>`, iconSize: [22, 22], iconAnchor: [11, 26] }),
      interactive: false, keyboard: false,
    }).addTo(lapisRute));
  }

  // ------------------------------------------------------------------ lists
  function baris(w, opsi) {
    const d = opsi && opsi.leg != null ? opsi.leg : (w.lat != null ? jarak(titikAwal(), w) * FAKTOR_JALAN : null);
    const warna = KAT[w.kategori].warna;
    const s = status(w);
    const kelas = ['item', s === 'tidak' ? 'tidak-boleh' : s === 'ragu' ? 'ragu' : '', st.sudah.includes(w.id) ? 'sudah' : ''].join(' ');
    const sub = [KAT[w.kategori].label, w.kawasan ? w.kawasan.replace(/^Kawasan /, '') : '', syarat(w), infoBuka(w),
      w.lat == null ? 'lokasi belum tercatat' : (w.pasti ? '' : 'posisi perkiraan')].filter(Boolean).join(' · ');
    return `<div class="${kelas}" data-id="${w.id}">
      ${opsi && opsi.no ? `<div class="urut" style="position:static">${opsi.no}</div>` : `<span class="warna${w.pasti ? '' : ' kira'}" style="background:${warna};color:${warna}"></span>`}
      <div class="teks" data-a="lihat"><div class="nama">${w.pasti ? '' : '~'}${esc(w.nama)}</div><div class="sub">${esc(sub)}</div></div>
      ${d != null ? `<span class="jarak">${opsi && opsi.leg != null ? '+' : ''}${fmtM(d)}</span>` : ''}
      <button data-a="rencana" class="${st.rencana.includes(w.id) ? 'on' : ''}" aria-label="Rencana">${st.rencana.includes(w.id) ? '★' : '+'}</button>
      <button data-a="sudah" class="${st.sudah.includes(w.id) ? 'on' : ''}" aria-label="Sudah naik">✓</button>
    </div>`;
  }
  function segarkan() {
    // map markers
    wahana.forEach(w => {
      const m = penanda[w.id]; if (!m) return;
      const tampil = cocok(w);
      if (tampil && !map.hasLayer(m)) m.addTo(map);
      if (!tampil && map.hasLayer(m)) m.remove();
      const sudah = st.sudah.includes(w.id);
      const redup = !boleh(w) || sudah || !!w.perawatan;
      m.setStyle({ opacity: redup ? 0.35 : 1, fillOpacity: redup ? 0.15 : (w.pasti ? 1 : 0.35) });
      const tt = m.getTooltip();
      if (tt) {
        tt.setContent(teksLabel(w));
        const el = tt.getElement();
        if (el) {
          el.classList.toggle('redup', !boleh(w) && !sudah);
          el.classList.toggle('sudah', sudah);
          el.classList.toggle('ragu', !sudah && status(w) === 'ragu');
        }
      }
    });
    // ride list, grouped: fits the child, check the height, done, not allowed
    const urutJarak = (a, b) => {
      const da = a.lat != null ? jarak(titikAwal(), a) : 1e9, db = b.lat != null ? jarak(titikAwal(), b) : 1e9;
      return saya ? da - db : a.nama.localeCompare(b.nama, 'id');
    };
    const daftar = wahana.filter(cocok);
    const nSembunyi = wahana.length - daftar.length;
    $('#info-filter').hidden = !nSembunyi;
    $('#info-filter').textContent = `${nSembunyi} wahana disembunyikan filter · Tampilkan semua`;
    const grup = JUDUL_GRUP().map((judul, g) => [judul, daftar.filter(w => grupDariWahana(w) === g)]);
    const pakaiGrup = !!st.tinggi || st.sudah.length > 0 || daftar.some(w => w.perawatan);
    let isi = catatanFilter() + (saya ? '' : '<div class="ringkas">Urut abjad. Tekan &#9678; untuk mengurutkan dari posisi kamu.</div>');
    if (!daftar.length) isi += '<div class="kosong">Tidak ada wahana yang cocok.</div>';
    else if (pakaiGrup) {
      grup.forEach(([judul, ws]) => {
        if (ws.length) isi += `<div class="kelompok">${judul} (${ws.length})</div>` + ws.sort(urutJarak).map(w => baris(w)).join('');
      });
    } else isi += daftar.slice().sort(urutJarak).map(w => baris(w)).join('');
    $('#tab-daftar').innerHTML = isi;
    const nCocok = daftar.filter(w => grupDariWahana(w) <= 1).length;
    $('#n-daftar').textContent = `(${pakaiGrup ? nCocok : daftar.length})`;

    // plan
    const r = urutRencana();
    gambarRute(r);
    const sudahDiRencana = st.rencana.filter(id => st.sudah.includes(id)).map(id => byId[id]).filter(Boolean);
    const tanpaPosisi = st.rencana.map(id => byId[id]).filter(w => w && w.lat == null && !st.sudah.includes(w.id));
    let html = '';
    const bisaIsi = wahana.filter(w => cocok(w) && grupDariWahana(w) === 0 && w.kategori !== 'pertunjukan' && w.lat != null && !st.rencana.includes(w.id));
    if (!st.rencana.length) {
      html = '<div class="kosong">Belum ada rencana. Tekan + di daftar wahana atau di titik peta. Urutan dihitung otomatis dari yang terdekat.</div>';
    } else {
      const berikut = r.urut[0];
      html += `<div class="ringkas">${berikut ? `Berikutnya: <b>${esc(berikut.w.nama)}</b> (±${fmtM(berikut.d * FAKTOR_JALAN)}). ` : 'Semua wahana di rencana sudah dinaiki. '}
        Sisa ${r.urut.length} wahana, ±${fmtM(r.total)} jalan kaki, ±${Math.max(1, Math.round(r.total / M_PER_MENIT))} menit tanpa antre.
        <br><span class="sub">Mulai dari ${saya ? 'posisi kamu' : 'pintu masuk'}. Garis lurus, bukan jalur sebenarnya.</span></div>`;
      html += r.urut.map((x, i) => baris(x.w, { no: i + 1, leg: x.d * FAKTOR_JALAN })).join('');
      html += tanpaPosisi.map(w => baris(w)).join('');
      if (sudahDiRencana.length) html += `<div class="ringkas">Sudah dinaiki (${sudahDiRencana.length})</div>` + sudahDiRencana.map(w => baris(w)).join('');
    }
    const nKoreksi = Object.keys(st.koreksi).length;
    html += `<div class="aksi">
      ${st.tinggi && bisaIsi.length ? `<button data-a="isi-cocok" class="utama">+ Semua yang cocok untuk ${esc(st.tinggi)} cm${st.kat.length ? ' (' + st.kat.map(k => KAT[k].label).join(', ') + ')' : ''}: ${bisaIsi.length} wahana</button>` : ''}
      ${st.rencana.length ? '<button data-a="hapus-rencana">Hapus rencana</button>' : ''}
      ${st.sudah.length ? '<button data-a="reset-sudah">Hapus centang</button>' : ''}
      ${nKoreksi ? `<button data-a="ekspor">Ekspor ${nKoreksi} koreksi posisi</button>` : ''}
    </div>`;
    $('#tab-rencana').innerHTML = html;
    $('#n-rencana').textContent = r.urut.length ? `(${r.urut.length})` : '';
    if (!$('#galeri').hidden) renderGaleri();
    if (!$('#detail').hidden) renderDetail(detailId);
  }

  function klikDaftar(e) {
    const a = e.target.closest('[data-a]'); if (!a) return;
    const item = e.target.closest('.item');
    const w = item && byId[+item.dataset.id];
    switch (a.dataset.a) {
      case 'rencana': toggle(st.rencana, w.id); segarkan(); break;
      case 'sudah': toggle(st.sudah, w.id); segarkan(); break;
      case 'lihat': terbangKe(w); break;
      case 'isi-cocok':
        wahana.forEach(x => { if (cocok(x) && grupDariWahana(x) === 0 && x.kategori !== 'pertunjukan' && x.lat != null && !st.rencana.includes(x.id)) st.rencana.push(x.id); });
        simpan(); segarkan(); toast('Rencana diisi. Urutan mulai dari yang terdekat.');
        break;
      case 'hapus-rencana': if (confirm('Hapus semua wahana dari rencana?')) { st.rencana = []; simpan(); segarkan(); } break;
      case 'reset-sudah': if (confirm('Hapus semua tanda sudah naik?')) { st.sudah = []; simpan(); segarkan(); } break;
      case 'ekspor': ekspor(); break;
      case 'semua-kat': tampilkanSemua(); break;
    }
  }
  function terbangKe(w) {
    if (w.lat == null) return toast('Lokasi ' + w.nama + ' belum tercatat. Lihat papan peta atau tanya petugas.', 3500);
    $('#lembar').classList.add('tertutup');
    if (!map.hasLayer(penanda[w.id])) penanda[w.id].addTo(map);
    map.flyTo([w.lat, w.lon], Math.max(map.getZoom(), 18.5), { duration: 0.6 });
    setTimeout(() => penanda[w.id].openPopup(), 650);
  }
  $('#tab-daftar').addEventListener('click', klikDaftar);
  $('#tab-rencana').addEventListener('click', klikDaftar);

  function ekspor() {
    const baris = ['nama,lat,lon,sumber,pasti,catatan'].concat(Object.entries(st.koreksi).map(([id, k]) =>
      `"${byId[id].nama}",${k.lat},${k.lon},GPS di lokasi ${k.t.slice(0, 10)},1,akurasi ${k.acc} m`));
    const blob = new Blob([baris.join('\n') + '\n'], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'posisi_koreksi.csv'; a.click();
    if (navigator.clipboard) navigator.clipboard.writeText(baris.join('\n')).catch(() => {});
    toast('CSV koreksi diunduh dan disalin.');
  }

  // tabs and sheet
  document.querySelectorAll('.tab button').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('.tab button').forEach(x => x.classList.toggle('aktif', x === b));
    $('#tab-daftar').hidden = b.dataset.tab !== 'daftar';
    $('#tab-rencana').hidden = b.dataset.tab !== 'rencana';
    $('#lembar').classList.remove('tertutup');
  }));
  $('#pegangan').addEventListener('click', () => $('#lembar').classList.toggle('tertutup'));
  $('#cari').addEventListener('focus', () => { if (tampilan === 'peta') $('#lembar').classList.remove('tertutup'); });

  // ------------------------------------------------------------------ GPS
  let tandaSaya = null, lingkar = null;
  function mulaiGps() {
    if (!('geolocation' in navigator)) return toast('Browser ini tidak mendukung lokasi.');
    if (gpsId !== null) {
      if (saya) map.flyTo([saya.lat, saya.lon], Math.max(map.getZoom(), 18.5), { duration: 0.5 });
      return;
    }
    $('#btn-gps').classList.add('aktif');
    toast('Mencari lokasi...');
    gpsId = navigator.geolocation.watchPosition(p => {
      saya = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy };
      const posisi = [saya.lat, saya.lon];
      if (!tandaSaya) {
        lingkar = L.circle(posisi, { radius: saya.acc, color: '#2563eb', weight: 1, fillOpacity: 0.1, interactive: false }).addTo(map);
        tandaSaya = L.marker(posisi, { icon: L.divIcon({ className: '', html: '<div class="saya"></div>', iconSize: [18, 18] }), zIndexOffset: 1000, keyboard: false }).addTo(map);
      } else { tandaSaya.setLatLng(posisi); lingkar.setLatLng(posisi).setRadius(saya.acc); }
      cekDekat();
      const keDufan = jarak(saya, D.pintu);
      if (!sudahTerbang) {
        sudahTerbang = true;
        if (keDufan < 1500) map.flyTo(posisi, 18, { duration: 0.6 });
        else toast(`Kamu sekitar ${fmtM(keDufan)} dari Dufan. Urutan jarak aktif saat sudah dekat.`, 3500);
      }
      segarkan();
    }, err => {
      toast(err.code === 1 ? 'Izin lokasi ditolak. Aktifkan di pengaturan browser.' : 'Lokasi belum didapat. Coba di tempat terbuka.', 3500);
      if (err.code === 1) { navigator.geolocation.clearWatch(gpsId); gpsId = null; $('#btn-gps').classList.remove('aktif'); }
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  }
  $('#btn-gps').addEventListener('click', mulaiGps);

  // after staying 2 minutes near a ride that is not ticked yet, ask whether it was ridden
  const DEKAT_M = 30, DEKAT_MS = 2 * 60 * 1000;
  let dekat = null;            // {id, sejak}
  const sudahDitanya = new Set();
  function cekDekat() {
    if (!saya || saya.acc > 40) return;
    let terdekat = null, bd = Infinity;
    wahana.forEach(w => {
      if (w.lat == null || st.sudah.includes(w.id) || sudahDitanya.has(w.id) || !boleh(w) || w.perawatan || w.kategori === 'pertunjukan') return;
      const d = jarak(saya, w);
      if (d < bd) { bd = d; terdekat = w; }
    });
    if (!terdekat || bd > DEKAT_M) { dekat = null; return; }
    if (!dekat || dekat.id !== terdekat.id) { dekat = { id: terdekat.id, sejak: Date.now() }; return; }
    if (Date.now() - dekat.sejak >= DEKAT_MS && $('#dekat').hidden) {
      $('#dekat-teks').textContent = `Kamu sudah beberapa menit di dekat ${terdekat.nama}. Sudah naik?`;
      $('#dekat').hidden = false;
      $('#dekat').dataset.id = terdekat.id;
    }
  }
  $('#dekat-ya').addEventListener('click', () => {
    const id = +$('#dekat').dataset.id;
    if (!st.sudah.includes(id)) st.sudah.push(id);
    sudahDitanya.add(id); simpan(); $('#dekat').hidden = true; segarkan();
  });
  $('#dekat-tidak').addEventListener('click', () => { sudahDitanya.add(+$('#dekat').dataset.id); $('#dekat').hidden = true; });
  $('#btn-pas').addEventListener('click', () => map.flyToBounds(batas, { padding: [10, 10], duration: 0.5 }));

  // optional online basemap
  $('#btn-ubin').addEventListener('click', () => {
    if (ubin) { map.removeLayer(ubin); ubin = null; latar.setStyle({ fillOpacity: 1 }); $('#btn-ubin').classList.remove('aktif'); return; }
    if (!navigator.onLine) return toast('Latar OSM butuh internet. Peta dasar tetap jalan tanpa internet.');
    ubin = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 21 }).addTo(map);
    ubin.bringToBack(); latar.setStyle({ fillOpacity: 0.15 });
    $('#btn-ubin').classList.add('aktif');
  });

  // online indicator
  function net() { const el = $('#status-net'); el.textContent = navigator.onLine ? '● online' : '○ offline'; }
  addEventListener('online', net); addEventListener('offline', net); net();

  // ------------------------------------------------------------------ pages: #peta, #galeri, #wahana-<id>
  let tampilan = 'peta', detailId = null, langkahInternal = 0;
  const LABEL_STATUS = { ya: 'Cocok', ragu: 'Ukur dulu', tidak: 'Belum boleh' };
  function lencana(w) {
    if (st.sudah.includes(w.id)) return '<span class="lencana sudah">✓ Sudah</span>';
    if (w.perawatan) return '<span class="lencana perawatan">Perawatan</span>';
    if (!st.tinggi) return '';
    const s = status(w);
    return `<span class="lencana ${s}">${LABEL_STATUS[s]}</span>`;
  }
  // gallery order follows the same groups as the ride list
  function urutanGaleri() {
    return wahana.filter(cocok).sort((a, b) => grupDariWahana(a) - grupDariWahana(b) || a.nama.localeCompare(b.nama, 'id'));
  }
  function renderGaleri() {
    const urut = urutanGaleri();
    const judul = JUDUL_GRUP();
    const pakaiGrup = !!st.tinggi || st.sudah.length > 0 || urut.some(w => w.perawatan);
    let isi = '', grupLalu = -1;
    urut.forEach(w => {
      const g = grupDariWahana(w);
      if (pakaiGrup && g !== grupLalu) { isi += `<div class="kelompok">${judul[g]}</div>`; grupLalu = g; }
      const kelas = st.sudah.includes(w.id) ? 'sudah' : (w.perawatan ? 'tidak' : status(w));
      isi += `<a class="kartu ${kelas}" href="#wahana-${w.id}">
        ${w.foto ? `<img src="${esc(w.foto[0])}" alt="" loading="lazy">` : '<img alt="">'}
        ${lencana(w)}
        <div class="info"><div class="nama">${esc(w.nama)}</div>
        <div class="sub"><span class="titik-kat" style="background:${KAT[w.kategori].warna}"></span>${esc(KAT[w.kategori].label)} · ${esc(syarat(w))}</div>
        ${infoBuka(w) ? `<div class="sub">${esc(infoBuka(w))}</div>` : ''}</div></a>`;
    });
    $('#galeri').innerHTML = catatanFilter() + `<div class="galeri-atas"><span>${urut.length} wahana. Ketuk foto untuk detail.</span>
      <button data-a="simpan-foto">Simpan semua foto untuk offline (±2,5 MB)</button></div>
      <div class="grid">${isi || '<div class="kosong">Tidak ada wahana yang cocok.</div>'}</div>`;
  }
  function renderDetail(id) {
    const w = byId[id];
    if (!w) { location.hash = '#galeri'; return; }
    detailId = id;
    const urut = urutanGaleri(), i = urut.findIndex(x => x.id === id);
    const sebelum = i > 0 ? urut[i - 1] : null, sesudah = i >= 0 && i < urut.length - 1 ? urut[i + 1] : null;
    const s = status(w), sudah = st.sudah.includes(w.id), diRencana = st.rencana.includes(w.id);
    const foto = (w.foto || []).map((u, k) => `<img src="${esc(u)}" alt="Foto ${k + 1} ${esc(w.nama)}">`).join('');
    $('#detail').innerHTML = `<div class="detail-atas">
        <button data-a="kembali">← Kembali</button><span class="spasi"></span>
        ${sebelum ? `<a href="#wahana-${sebelum.id}" aria-label="Wahana sebelumnya">‹</a>` : ''}
        ${sesudah ? `<a href="#wahana-${sesudah.id}" aria-label="Wahana berikutnya">›</a>` : ''}
      </div>
      ${foto ? `<div class="strip">${foto}</div>` : ''}
      <div class="isi-detail">
        ${(w.foto || []).length > 1 ? `<div class="meta">Geser foto untuk melihat ${w.foto.length} foto.</div>` : ''}
        <h2>${esc(w.nama)}</h2>
        <div class="meta"><span class="titik-kat" style="background:${KAT[w.kategori].warna}"></span>${esc(KAT[w.kategori].label)}${w.kawasan ? ' · ' + esc(w.kawasan.replace(/^Kawasan /, '')) : ''} · ${esc(syarat(w))}</div>
        <div class="status">${lencana(w)}</div>
        ${infoBuka(w) ? `<p class="meta"><b>${esc(infoBuka(w))}</b>${w.perawatan ? '. Cek ulang lewat tautan "Wahana tutup hari ini?"' : ''}</p>` : ''}
        ${w.ringkas ? `<p class="ringkas-teks">${esc(w.ringkas)}</p>` : ''}
        ${w.catatan_tinggi ? `<p class="meta">Tinggi badan: ${esc(w.catatan_tinggi)}</p>` : ''}
        ${!sudah && s === 'ragu' ? `<p class="peringatan">Batas ${esc(syarat(w))}. Ukur anak di papan ukur depan wahana.</p>` : ''}
        ${!sudah && s === 'tidak' ? '<p class="peringatan">Belum boleh untuk tinggi yang dipilih.</p>' : ''}
        ${w.peringatan ? `<p class="peringatan">${esc(w.peringatan)}</p>` : ''}
        ${w.lat == null ? '<p class="meta">Lokasi di peta belum tercatat.</p>' : (w.pasti ? '' : '<p class="meta">Titik di peta masih perkiraan.</p>')}
        <div class="tombol">
          <button data-a="rencana" class="${diRencana ? 'on' : ''}">${diRencana ? '★ Di rencana' : '+ Rencana'}</button>
          <button data-a="sudah" class="${sudah ? 'on' : ''}">${sudah ? '✓ Sudah naik' : '✓ Tandai sudah naik'}</button>
          ${w.lat != null ? '<button data-a="ke-peta">Lihat di peta</button>' : ''}
          <a href="${esc(w.link)}" target="_blank" rel="noopener">ancol.com</a>
        </div>
        <p class="kredit">Foto: ancol.com. Penjelasan singkat ditulis untuk peta ini.</p>
      </div>`;
    $('#detail').scrollTop = 0;
  }
  function rute() {
    const h = location.hash || '#peta';
    const m = h.match(/^#wahana-(\d+)/);
    tampilan = m ? 'detail' : (h === '#galeri' ? 'galeri' : 'peta');
    $('#galeri').hidden = tampilan !== 'galeri';
    $('#detail').hidden = tampilan !== 'detail';
    $('#lembar').hidden = tampilan !== 'peta';
    $('#kontrol').hidden = tampilan !== 'peta';
    document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('aktif', a.dataset.v === (tampilan === 'detail' ? 'galeri' : tampilan)));
    if (tampilan === 'galeri') renderGaleri();
    if (tampilan === 'detail') renderDetail(+m[1]);
    if (tampilan === 'peta') {
      map.invalidateSize();
      if (tujuanPeta) { const w = tujuanPeta; tujuanPeta = null; setTimeout(() => terbangKe(w), 50); }
    }
  }
  let tujuanPeta = null;
  addEventListener('hashchange', () => { langkahInternal++; rute(); });
  $('#info-filter').addEventListener('click', tampilkanSemua);
  $('#galeri').addEventListener('click', e => {
    const b = e.target.closest('[data-a="simpan-foto"]'); if (b) simpanFoto(b);
    if (e.target.closest('[data-a="semua-kat"]')) tampilkanSemua();
  });
  $('#detail').addEventListener('click', e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    const w = byId[detailId];
    switch (a.dataset.a) {
      case 'kembali': langkahInternal > 0 ? history.back() : (location.hash = '#galeri'); break;
      case 'rencana': toggle(st.rencana, w.id); segarkan(); break;
      case 'sudah': toggle(st.sudah, w.id); segarkan(); break;
      case 'ke-peta': tujuanPeta = w; location.hash = '#peta'; break;
    }
  });
  async function simpanFoto(tombol) {
    if (!('caches' in window)) return toast('Browser ini tidak bisa menyimpan foto offline.');
    const urls = [...new Set(wahana.flatMap(w => w.foto || []))];
    tombol.disabled = true;
    let ok = 0;
    // a photo is stored only after it really loads as an image, so a server error page is never kept
    const muat = u => new Promise((jadi, gagal) => { const im = new Image(); im.onload = jadi; im.onerror = gagal; im.src = u; });
    const tunggu = ms => new Promise(r => setTimeout(r, ms));
    try {
      const c = await caches.open('dufan-foto-2');
      for (const u of urls) {
        for (let coba = 0; coba < 2; coba++) {
          try {
            if (!(await c.match(u))) { await muat(u); await c.put(u, await fetch(u, { mode: 'no-cors' })); }
            ok++;
            tombol.textContent = `Menyimpan foto ${ok}/${urls.length}...`;
            break;
          } catch (e) { await tunggu(1500); }
        }
      }
    } catch (e) { /* storage full or blocked */ }
    tombol.textContent = `${ok} dari ${urls.length} foto tersimpan untuk offline`;
    toast(ok === urls.length ? 'Semua foto bisa dilihat tanpa internet.' : 'Sebagian foto belum tersimpan. Coba lagi saat sinyal bagus.');
  }

  // info dialog
  $('#tgl-data').textContent = D.dibuat;
  $('#btn-info').addEventListener('click', () => $('#info').showModal ? $('#info').showModal() : $('#info').setAttribute('open', ''));

  segarkan();
  rute();

  // offline cache
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
