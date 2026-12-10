/************************************************************
 * ASSESMENT 5R — Backend Apps Script — VERSI FINAL
 * Direktorat Operasi, PT Pertamina Lubricants
 *
 * Pembaruan pada versi ini:
 *  - Multi-Tahun & Jenis Penilaian (Resmi / Internal)
 *  - Penyebab (Root Cause) pada setiap temuan
 *  - Deteksi otomatis temuan berulang antar-periode
 *  - Riwayat perubahan status temuan (jejak audit)
 *
 * Setelah menempelkan berkas ini: simpan (Ctrl+S), kemudian
 * Deploy -> Manage deployments -> ikon pensil -> New version -> Deploy.
 *
 * SEKALI SAJA setelah deploy pertama: pilih fungsi "migrateHeaders"
 * pada menu drop-down di sebelah tombol Run, lalu jalankan.
 ************************************************************/

// ====== KONFIGURASI ======
var SHEET_ID  = '12brRNsQznR7Bgws_LXHpNleG2QIS9HFW6_JIPOVTCPA'; // Spreadsheet tujuan (akun processengineeringptpl)
var FOLDER_ID = '15nDVpa8FqZFa5tZw1nm0DHdrnb3wEN08';            // Folder foto pada Drive (akun processengineeringptpl)
var SHARED_SECRET = 'ganti-rahasia-ini-123'; // harus sama dengan SYNC_SECRET pada app.js
// ==========================

var SHEET_DATA    = 'Assessment';      // satu baris ringkasan per assessment
var SHEET_DETAIL  = 'Detail';          // satu baris per klausul (jawaban mentah)
var SHEET_TEMUAN  = 'Temuan';          // satu baris per temuan
var SHEET_RIWAYAT = 'RiwayatStatus';   // jejak perubahan status temuan (BARU)
var SHEET_USERS   = 'Users';           // (P-uid) akun asesor: username + password (hash) — BARU

// Header tab Users (BARU). Password TIDAK PERNAH disimpan plain text — selalu
// dalam bentuk hash SHA-256 (lihat _hashPassword). 'Aktif' = 'Ya'/'Tidak' untuk
// menonaktifkan akun tanpa harus menghapus barisnya (jejak tetap ada).
// 'Role' (BARU) — 'asesor' (default, baris lama kosong dianggap asesor) atau
// 'tindaklanjut' (PIC Tindak Lanjut, dikunci ke 1 PU lewat kolom 'PU Ditugaskan').
// 'Email' (BARU) — email domain kantor asesor, diisi manual oleh admin langsung di
// tab Users. Dipakai SATU-SATUNYA untuk notifikasi "Menunggu Verifikasi" (lihat
// _kirimEmailMenungguVerifikasi) — kosong berarti asesor itu tidak menerima email.
var HEAD_USERS = [
  'Username','Nama Lengkap','Password Hash','Aktif','Dibuat Oleh','Dibuat Pada','Direset Pada',
  'Role','PU Ditugaskan','Email'
];

// Header tab Assessment & Detail. Tahun dan Jenis diletakkan di akhir
// agar kolom yang sudah ada sebelumnya (termasuk Folder Foto) tidak bergeser.
// 'Asesor Username' (BARU) — dipakai untuk filter kepemilikan temuan secara akurat,
// karena 'Asesor' (nama lengkap) bisa duplikat/berubah, sedangkan username unik.
var HEAD_DATA = [
  'ID Sesi','Sync Count','Last Sync','Config Version','PU','Lokasi','Periode',
  'Asesor','Tanggal','Nilai Akhir','Predikat','Jumlah Temuan','Folder Foto',
  'Tahun','Jenis','Asesor Username'
];
// 'Periode' (BARU) ditaruh di ujung kanan (bukan disisipkan) supaya _tab() cukup
// menambahkan kolom ini di sheet lama tanpa menggeser kolom yang sudah ada.
// Baris lama (sebelum kolom ini ditambahkan) akan kosong di kolom Periode —
// dianggap tidak masuk hitungan radar Mid/End sampai asesor sync ulang sesinya.
var HEAD_DETAIL = [
  'ID Sesi','PU','Lokasi','Area','Aspek','No','Klausul','Jawaban','Skor Aspek',
  'Tahun','Jenis','Periode'
];
// Header tab Temuan: ditambahkan 'Penyebab' dan 'Berulang', serta 'Foto Temuan (DataURL)'
// dan 'Foto Perbaikan (DataURL)' (BARU) agar before/after bisa ditampilkan langsung di Dashboard Cloud.
// 'Area ID' (BARU) disimpan terpisah dari 'Area' (nama) — dipakai untuk mencocokkan foto standar
// secara ANDAL walau nama area sempat diubah admin sejak temuan ini pertama kali tercatat.
var HEAD_TEMUAN = [
  'ID Temuan','ID Sesi','PU','Lokasi','Periode','Asesor','Area','Kategori','Skor',
  'Deskripsi','Saran','Target','Deskripsi Perbaikan','Tgl Perbaikan','Status','Verifikator','Folder Foto',
  'Penyebab','Berulang','Foto Temuan (DataURL)','Foto Perbaikan (DataURL)','Dijadikan Standar','Area ID','Asesor Username',
  'Catatan Verifikasi','Update Terakhir','Dihubungi','Tanggal Temuan'
];
// Batas aman panjang string per sel Sheets (~50rb char); dataURL foto yang sudah dikompres
// biasanya jauh di bawah ini, tapi kita pasang jaga-jaga agar tidak error saat setValues.
var MAX_CELL_CHARS = 45000;
// Header tab RiwayatStatus (BARU) — satu baris per perubahan status
var HEAD_RIWAYAT = [
  'ID Temuan','ID Sesi','Status Lama','Status Baru','Diubah Oleh','Waktu Perubahan'
];

// ===== TEMUAN SAFETY (K3) — BARU =====
// Terpisah dari Temuan 5R. Satu baris per temuan safety. 'ID Safety' unik (dibuat app.js).
// Kolom tindak lanjut (Status s/d Foto Perbaikan) dikelola admin lewat Dashboard Safety —
// dipertahankan saat asesor sinkron ulang sesi (lihat _oldSafetyMap).
var SHEET_SAFETY = 'SafetyFindings';
var HEAD_SAFETY = [
  'ID Safety','ID Sesi','PU','Lokasi','Periode','Tahun','Asesor','Asesor Username',
  'Kategori','Lokasi Titik','Deskripsi','Tanggal Temuan',
  'Status','Deskripsi Perbaikan','Tgl Perbaikan','Verifikator',
  'Foto Temuan (DataURL)','Foto Perbaikan (DataURL)','Folder Foto',
  'Catatan Verifikasi','Update Terakhir','Dihubungi'
];
// Kolom foto dikecualikan dari listing utama (hemat payload) — diambil on-demand.
var SAFETY_KOLOM_FOTO = ['Foto Temuan (DataURL)','Foto Perbaikan (DataURL)'];

var TAHUN_DEFAULT = 2025; // dipakai untuk mengisi baris lama saat migrasi

// Ambil tahun & jenis dari record; berikan nilai baku apabila kosong
function _tahunJenis(rec) {
  var th = (rec && rec.tahun != null && rec.tahun !== '') ? rec.tahun : new Date().getFullYear();
  var jn = (rec && rec.jenis) ? rec.jenis : 'Resmi';
  return { tahun: th, jenis: jn };
}

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    if (body.secret !== SHARED_SECRET) return _json({ok:false, error:'unauthorized'});

    // ---- mode: admin mengirim config induk ----
    if (body.type === 'config') {
      _writeConfig(body.config);
      _refreshRingkasanDashboard(); // target/bobot bisa berubah -> Ringkasan & Dashboard perlu ikut update
      return _json({ok:true, type:'config', version:(body.config&&body.config.version)||null});
    }

    // ---- mode: admin memperbarui status temuan (dengan jejak audit) ----
    if (body.type === 'updateStatus') {
      return _json(_updateTemuanStatus(body.findingId, body.status, body.verifikator));
    }

    // ---- mode: admin memperbarui beberapa kolom temuan ----
    if (body.type === 'updateFinding') {
      return _json(_updateTemuanFields(body.findingId, body.fields, body.verifikator, body.username));
    }

    // ---- mode: admin memperbarui tindak lanjut Temuan Safety (K3) ----
    if (body.type === 'updateSafetyFinding') {
      return _json(_updateSafetyFields(body.safetyId, body.fields, body.verifikator, body.username));
    }

    // ---- mode: ASESOR pembuat (atau admin) memverifikasi temuan ----
    if (body.type === 'verifyFinding') {
      return _json(_verifyFinding(body.findingId, body.username, !!body.admin, body.fields || {}));
    }
    if (body.type === 'verifySafetyFinding') {
      return _json(_verifySafetyFinding(body.safetyId, body.username, !!body.admin, body.fields || {}));
    }

    // ---- (P-hapus-foto) TL/admin menghapus foto perbaikan (after) yang salah upload ----
    if (body.type === 'deleteFotoPerbaikan') {
      return _json(_hapusFotoPerbaikanTemuan(body.findingId, body.username, !!body.admin));
    }
    if (body.type === 'deleteFotoPerbaikanSafety') {
      return _json(_hapusFotoPerbaikanSafety(body.safetyId, body.username, !!body.admin));
    }

    // ---- (P-closing) mode: ASESOR menutup temuan miliknya sendiri (upload foto after,
    //      deskripsi tindak lanjut, tanggal, dan set status Close). Kepemilikan divalidasi
    //      DI SERVER (bukan cuma dipercaya dari client) — hanya boleh update temuan yang
    //      'Asesor Username'-nya sama dengan username yang sedang login. ----
    if (body.type === 'updateMyFinding') {
      return _json(_updateMyFinding(body.findingId, body.username, body.fields));
    }

    // ---- (P6) mode: admin menjadikan foto perbaikan (after) sebagai foto standar/acuan
    //      untuk klausul (area+kategori) tertentu, lalu otomatis menaikkan versi config
    //      agar tersebar sebagai notifikasi pembaruan formulir ke seluruh asesor ----
    if (body.type === 'markAsStandard') {
      return _json(_markFindingAsStandard(body.findingId));
    }

    // ---- (P-concern2) mode: admin membatalkan status "Dijadikan Standar" pada temuan ini.
    //      Menghapus entri fotoStandar terkait dari config_master dan menaikkan versi
    //      supaya seluruh asesor juga berhenti melihat foto acuan yang dibatalkan ----
    if (body.type === 'unmarkAsStandard') {
      return _json(_unmarkFindingAsStandard(body.findingId));
    }

    // ============================================================
    //  (P-galeri) GALERI FOTO STANDAR PER-PU — kelola manual oleh admin
    // ============================================================
    // Admin mengunggah foto standar manual untuk PU tertentu (masuk galeri, FIFO
    // sama seperti otomatis) — dipakai dari tab Foto Standar.
    if (body.type === 'uploadGaleriFoto') {
      return _json(_uploadGaleriFoto(body.areaId, body.aspek, body.pu, body.dataUrl));
    }
    // Admin menghapus satu foto tertentu dari galeri (dicocokkan lewat URL persis).
    if (body.type === 'deleteGaleriFoto') {
      return _json(_deleteGaleriFoto(body.areaId, body.aspek, body.pu, body.url));
    }
    // Admin menandai notifikasi FIFO sebagai telah dibaca (badge di tab Foto Standar).
    if (body.type === 'markGaleriNotifDibaca') {
      return _json(_markGaleriNotifDibaca());
    }

    // ============================================================
    //  (P-uid) SISTEM AKUN ASESOR — login, kelola akun oleh admin
    // ============================================================
    // Password TIDAK PERNAH dikirim/disimpan plain text — app.js meng-hash
    // dengan SHA-256 sebelum mengirim, dan yang dibandingkan/disimpan di
    // sini juga selalu hash. Endpoint ini tetap mensyaratkan SHARED_SECRET
    // (sudah dicek di baris paling atas doPost) sebagai pembatas akses API
    // dasar — bukan pengganti verifikasi password itu sendiri.
    if (body.type === 'login') {
      return _json(_loginUser(body.username, body.passwordHash));
    }
    if (body.type === 'registerUser') {
      return _json(_registerUser(body.username, body.namaLengkap, body.passwordHash, body.dibuatOleh, body.role, body.puDitugaskan));
    }
    if (body.type === 'setUserRole') {
      return _json(_setUserRole(body.username, body.role, body.puDitugaskan));
    }
    if (body.type === 'resetPassword') {
      return _json(_resetUserPassword(body.username, body.passwordHash));
    }
    if (body.type === 'setUserActive') {
      return _json(_setUserActive(body.username, body.aktif));
    }

    var ss = _getSheet();
    var sData    = _tab(ss, SHEET_DATA,    HEAD_DATA);
    var sDetail  = _tab(ss, SHEET_DETAIL,  HEAD_DETAIL);
    var sTemuan  = _tab(ss, SHEET_TEMUAN,  HEAD_TEMUAN);
    _tab(ss, SHEET_RIWAYAT, HEAD_RIWAYAT); // pastikan tab riwayat tersedia

    var rec = body.record;            // satu assessment
    var tj = _tahunJenis(rec);        // { tahun, jenis }
    var configVer = body.configVersion || 1;
    var nowStr = new Date().toISOString();

    // ---- folder foto per sesi (apabila terdapat foto) ----
    // (P-galeri) rec.photos = Foto Good Condition, rec.photosTemuan = Foto Not Good/Temuan
    // (BARU) — keduanya di-backup ke folder Drive yang sama, dengan prefix key pembeda
    // supaya nama file tidak bentrok dan tetap bisa dibedakan saat dilihat manual di Drive.
    var folderUrl = '';
    var photosGabung = {};
    for (var pgKey in (rec.photos || {})) photosGabung['good__' + pgKey] = rec.photos[pgKey];
    // Buat map areaKey -> findingId agar nama file foto temuan menyertakan ID temuan
    var areaKeyToFindingId = {};
    (body.findings || []).forEach(function(f){ areaKeyToFindingId[(f.areaId||'')+'|'+(f.kategori||'')] = f.id; });
    for (var ptKey in (rec.photosTemuan || {})) {
      var fid = areaKeyToFindingId[ptKey] || '';
      var fileKey = fid ? ('temuan__' + fid + '__' + ptKey) : ('temuan__' + ptKey);
      photosGabung[fileKey] = rec.photosTemuan[ptKey];
    }
    // Foto temuan safety (K3) ikut di-backup ke folder Drive sesi, prefix 'safety__'
    (body.safetyFindings || []).forEach(function(sf, i){
      if (sf && sf.foto) photosGabung['safety__' + (sf.id || i)] = [sf.foto];
    });
    var photoCount = _countPhotos(photosGabung);
    if (photoCount > 0) {
      var parent = _getFolder();
      var sub = parent.createFolder(rec.id + '_' + (rec.pu||'') + '_' + (rec.loc||'') + '_' + Date.now());
      _savePhotos(photosGabung, sub);
      folderUrl = sub.getUrl();
    }

    // ---- UPSERT baris ringkasan (mencari ID Sesi pada kolom A) ----
    var idCol = sData.getRange(2, 1, Math.max(sData.getLastRow()-1,1), 1).getValues();
    var foundRow = -1, syncCount = 1;
    for (var r = 0; r < idCol.length; r++) {
      if (idCol[r][0] === rec.id) { foundRow = r + 2; break; }
    }

    // ---- (P3) Deteksi DOUBLE PENGISIAN: kombinasi PU+Lokasi+Periode+Tahun+Jenis yang SAMA
    //      namun berasal dari ID Sesi BERBEDA (berarti diisi oleh asesor lain / device lain) ----
    var dupInfo = _cekDoublePengisian(sData, rec, tj, foundRow);

    var rowVals = [
      rec.id, 0, nowStr, configVer, rec.pu||'', rec.loc||'', rec.periode||'',
      rec.asesor||'', rec.date||'', (rec.avg!=null?rec.avg:''),
      body.predikat||'', (rec.findings? rec.findings.length:0), folderUrl,
      tj.tahun, tj.jenis, rec.asesorUsername||''
    ];
    if (foundRow > 0) {
      var prevCount = sData.getRange(foundRow, 2).getValue();
      syncCount = (Number(prevCount)||0) + 1;
      rowVals[1] = syncCount;
      if (!folderUrl) rowVals[12] = sData.getRange(foundRow, 13).getValue(); // pertahankan Folder Foto sebelumnya
      sData.getRange(foundRow, 1, 1, rowVals.length).setValues([rowVals]);
    } else {
      rowVals[1] = 1;
      sData.appendRow(rowVals);
    }

    // ---- DETAIL: hapus baris lama untuk ID ini, lalu tulis ulang ----
    _deleteDetailRows(sDetail, rec.id);
    if (body.detail && body.detail.length) {
      var rows = body.detail.map(function(d){
        return [rec.id, rec.pu||'', rec.loc||'', d.area, d.aspek, d.no, d.klausul, d.jawaban, d.skor,
                tj.tahun, tj.jenis, rec.periode||''];
      });
      sDetail.getRange(sDetail.getLastRow()+1, 1, rows.length, rows[0].length).setValues(rows);
    }

    // ---- Deteksi temuan berulang: bandingkan dengan histori PU+Lokasi+Area+Kategori
    //      pada sesi-sesi SEBELUMNYA (ID Sesi berbeda) yang berstatus Open/Close ----
    var historyKeys = _findingHistoryKeys(sTemuan, rec.id, rec.pu, rec.loc);

    // ---- TEMUAN: simpan status & penyebab lama (mungkin telah diubah admin),
    //      hapus baris sesi ini, lalu tulis ulang ----
    var oldData = _oldTemuanMap(sTemuan, rec.id); // {idTemuan: {status, penyebab, standar}}
    _deleteTemuanRows(sTemuan, rec.id);
    if (body.findings && body.findings.length) {
      var trows = body.findings.map(function(f){
        var prev = oldData[f.id] || {};
        var st = prev.status || f.status || 'Open';       // pertahankan status yang sudah diubah tim TL
        var penyebab = f.penyebab || prev.penyebab || '';  // penyebab (root cause)
        var key = (f.area||'') + '|' + (f.kategori||'');
        var berulang = historyKeys[key] ? 'Ya' : 'Tidak';
        var fotoT = _clampCell(f.foto || '');
        // Kolom tindak lanjut: nilai yang sudah diisi tim TL di baris lama diutamakan,
        // supaya sinkron ulang oleh asesor TIDAK menghapus progress penutupan temuan.
        var target = prev.target || f.target || '';
        var deskP = prev.deskPerbaikan || f.deskPerbaikan || '';
        var tglP = prev.tglPerbaikan || f.tglPerbaikan || '';
        var verif = prev.verifikator || f.verifikator || '';
        var fotoP = _clampCell(prev.fotoPerbaikan || f.fotoPerbaikan || '');
        var standar = prev.standar || 'Tidak'; // pertahankan penanda "dijadikan standar" agar tidak hilang saat re-sync
        var catV = prev.catatanVerifikasi || '';
        var updT = prev.updateTerakhir || nowStr;
        var dihub = prev.dihubungi || '';
        return [f.id, rec.id, rec.pu||'', rec.loc||'', rec.periode||'', rec.asesor||'',
                f.area||'', f.kategori||'', f.skor||'', f.deskripsi||'', f.saran||'',
                target, deskP, tglP, st, verif, folderUrl,
                penyebab, berulang, fotoT, fotoP, standar, f.areaId||'', rec.asesorUsername||'',
                catV, updT, dihub, rec.date||''];
      });
      sTemuan.getRange(sTemuan.getLastRow()+1, 1, trows.length, trows[0].length).setValues(trows);
    }

    // ---- TEMUAN SAFETY (K3): upsert per sesi (hapus baris sesi ini, tulis ulang) ----
    // Kolom tindak lanjut yang sudah diisi admin (Status s/d Foto Perbaikan) DIPERTAHANKAN
    // walau asesor sinkron ulang sesinya.
    var sSafety = _tab(ss, SHEET_SAFETY, HEAD_SAFETY);
    var oldSafety = _oldSafetyMap(sSafety, rec.id);
    _deleteSafetyRows(sSafety, rec.id);
    if (body.safetyFindings && body.safetyFindings.length) {
      var sfrows = body.safetyFindings.map(function(sf){
        var prev = oldSafety[sf.id] || {};
        var stS = prev.status || 'Open';
        return [ sf.id, rec.id, rec.pu||'', rec.loc||'', rec.periode||'', tj.tahun, rec.asesor||'', rec.asesorUsername||'',
                 sf.kategori||'', sf.lokasi||'', sf.deskripsi||'', sf.tanggal||'',
                 stS, prev.deskPerbaikan||'', prev.tglPerbaikan||'', prev.verifikator||'',
                 _clampCell(sf.foto||''), _clampCell(prev.fotoPerbaikan||''), folderUrl,
                 prev.catatanVerifikasi||'', prev.updateTerakhir||nowStr, prev.dihubungi||'' ];
      });
      sSafety.getRange(sSafety.getLastRow()+1, 1, sfrows.length, sfrows[0].length).setValues(sfrows);
    }

    // ---- (P-galeri) Auto-masuk galeri foto standar dari foto Good Condition ----
    // Setiap assessment yang disinkronkan otomatis menyumbang foto Good Condition-nya
    // (kalau ada) ke galeri foto standar PU yang bersangkutan, FIFO maks 3 foto per PU
    // per area+aspek. Ini TIDAK menunggu approval admin — supaya asesor tidak terhambat
    // saat sync; admin cukup mendapat notifikasi pasif (lihat _tambahFotoGaleri) dan bisa
    // menghapus foto yang kurang cocok kapan saja lewat tab Foto Standar.
    if (rec.photos && rec.pu) {
      var cfgGaleri = _readConfig() || {};
      var galeriBerubah = false;
      for (var pkey in rec.photos) {
        var arr = rec.photos[pkey] || [];
        if (!arr.length) continue;
        var parts = pkey.split('|'); // format: "areaId|aspek"
        var gAreaId = parts[0], gAspek = parts[1];
        if (!gAreaId || !gAspek) continue;
        // Ambil foto PERTAMA dari aspek ini sebagai representasi Good Condition
        _tambahFotoGaleri(cfgGaleri, gAreaId, gAspek, rec.pu, {
          url: arr[0], source: 'assessment', sourceLabel: 'penilaian ' + (rec.loc||'') + ' (' + (rec.date||'') + ')', tanggal: nowStr
        });
        galeriBerubah = true;
      }
      if (galeriBerubah) { cfgGaleri.version = (cfgGaleri.version || 1) + 1; _writeConfig(cfgGaleri); configVer = cfgGaleri.version; }
    }

    _refreshRingkasanDashboard(); // sesi baru tersimpan -> Ringkasan & Dashboard perlu ikut update

    return _json({ok:true, id:rec.id, photos:photoCount, folder:folderUrl, syncCount:syncCount,
                  safety:(body.safetyFindings||[]).length, duplicateWarning:dupInfo});
  } catch (err) {
    return _json({ok:false, error:String(err)});
  }
}

// ============================================================
//  (P3) DETEKSI DOUBLE PENGISIAN oleh asesor/device berbeda
// ============================================================
// Mencari baris LAIN (ID Sesi berbeda dari sesi yang sedang disinkronkan)
// dengan kombinasi PU+Lokasi+Periode+Tahun+Jenis yang sama persis.
// Kalau ditemukan, berarti ada dua asesor/dua device yang menilai kombinasi
// yang sama pada periode yang sama — dikembalikan sebagai info ke app.js
// supaya bisa ditampilkan sebagai notifikasi kepada asesor & admin.
function _cekDoublePengisian(sData, rec, tj, foundRow) {
  var last = sData.getLastRow();
  if (last < 2) return null;
  var vals = sData.getRange(2, 1, last - 1, sData.getLastColumn()).getValues();
  var head = sData.getRange(1, 1, 1, sData.getLastColumn()).getValues()[0];
  var iId = head.indexOf('ID Sesi'), iPU = head.indexOf('PU'), iLoc = head.indexOf('Lokasi'),
      iPer = head.indexOf('Periode'), iAsesor = head.indexOf('Asesor'),
      iTahun = head.indexOf('Tahun'), iJenis = head.indexOf('Jenis');
  for (var r = 0; r < vals.length; r++) {
    var row = vals[r];
    if (row[iId] === rec.id) continue; // baris sesi ini sendiri (upsert normal), bukan double
    var sameCombo = (row[iPU] === (rec.pu||'')) && (row[iLoc] === (rec.loc||'')) &&
                     (row[iPer] === (rec.periode||'')) &&
                     (String(row[iTahun]) === String(tj.tahun)) &&
                     (row[iJenis] === tj.jenis);
    if (sameCombo) {
      return {
        pu: rec.pu||'', loc: rec.loc||'', periode: rec.periode||'', tahun: tj.tahun, jenis: tj.jenis,
        asesorLain: row[iAsesor] || '(tidak diketahui)', idSesiLain: row[iId] || ''
      };
    }
  }
  return null;
}

// ============================================================
//  (P-galeri) GALERI FOTO STANDAR PER-PU — helper terpusat
// ============================================================
// Struktur baru: cfg.fotoStandar = { [areaId]: { [aspek]: { [pu]: [ {url, source,
// sourceLabel, tanggal}, ... maksimal GALERI_MAX_PER_PU, FIFO — foto terlama
// otomatis tergantikan foto terbaru ] } } }
// 'source' salah satu dari: 'admin' (unggah manual), 'assessment' (foto Good
// Condition otomatis dari sesi yang disinkronkan), 'temuan' (foto perbaikan
// otomatis saat temuan ditutup/closed).
var GALERI_MAX_PER_PU = 3;

// Menambahkan satu foto ke galeri PU tertentu, FIFO otomatis kalau sudah penuh.
// Mengembalikan {added:true, evicted:<foto lama yang tergantikan, atau null>}
function _tambahFotoGaleri(cfg, areaKey, aspek, pu, fotoEntry) {
  cfg.fotoStandar = cfg.fotoStandar || {};
  cfg.fotoStandar[areaKey] = cfg.fotoStandar[areaKey] || {};
  cfg.fotoStandar[areaKey][aspek] = cfg.fotoStandar[areaKey][aspek] || {};
  var galeri = cfg.fotoStandar[areaKey][aspek][pu] || [];
  var evicted = null;
  if (galeri.length >= GALERI_MAX_PER_PU) {
    evicted = galeri.shift(); // buang yang TERLAMA (FIFO)
  }
  galeri.push(fotoEntry);
  cfg.fotoStandar[areaKey][aspek][pu] = galeri;
  // (P-notif) catat notifikasi pasif untuk admin — dilihat kapan saja saat buka tab Foto Standar
  if (evicted) {
    cfg.fotoStandarNotif = cfg.fotoStandarNotif || [];
    cfg.fotoStandarNotif.push({
      areaKey: areaKey, aspek: aspek, pu: pu,
      pesan: 'Storage foto standar ' + pu + ' — ' + aspek + ' telah penuh (maks ' + GALERI_MAX_PER_PU + '). Foto terlama otomatis digantikan foto baru dari ' + (fotoEntry.sourceLabel || fotoEntry.source) + '.',
      tanggal: new Date().toISOString(), dibaca: false
    });
    // Batasi riwayat notifikasi agar config tidak membengkak tanpa batas
    if (cfg.fotoStandarNotif.length > 50) cfg.fotoStandarNotif = cfg.fotoStandarNotif.slice(-50);
  }
  return { added: true, evicted: evicted };
}

// Admin mengunggah foto standar secara manual untuk PU tertentu — masuk galeri
// dengan mekanisme FIFO yang sama seperti otomatis.
function _uploadGaleriFoto(areaId, aspek, pu, dataUrl) {
  try {
    if (!areaId || !aspek || !pu || !dataUrl) return {ok:false, error:'data tidak lengkap'};
    var cfg = _readConfig() || {};
    var hasil = _tambahFotoGaleri(cfg, areaId, aspek, pu, {
      url: dataUrl, source: 'admin', sourceLabel: 'unggahan manual admin', tanggal: new Date().toISOString()
    });
    cfg.version = (cfg.version || 1) + 1;
    _writeConfig(cfg);
    return {ok:true, configVersion: cfg.version, evicted: !!hasil.evicted};
  } catch (e) { return {ok:false, error:String(e)}; }
}
// Admin menghapus satu foto tertentu dari galeri PU (dicocokkan lewat URL persis).
function _deleteGaleriFoto(areaId, aspek, pu, url) {
  try {
    var cfg = _readConfig() || {};
    cfg.fotoStandar = cfg.fotoStandar || {};
    var galeri = (cfg.fotoStandar[areaId] && cfg.fotoStandar[areaId][aspek] && cfg.fotoStandar[areaId][aspek][pu]) || [];
    var idx = galeri.findIndex(function(g){ return g.url === url; });
    if (idx === -1) return {ok:false, error:'foto tidak ditemukan pada galeri'};
    galeri.splice(idx, 1);
    cfg.fotoStandar[areaId][aspek][pu] = galeri;
    cfg.version = (cfg.version || 1) + 1;
    _writeConfig(cfg);
    return {ok:true, configVersion: cfg.version};
  } catch (e) { return {ok:false, error:String(e)}; }
}
// Menandai seluruh notifikasi FIFO sebagai telah dibaca admin (badge dihilangkan).
function _markGaleriNotifDibaca() {
  try {
    var cfg = _readConfig() || {};
    (cfg.fotoStandarNotif || []).forEach(function(n){ n.dibaca = true; });
    _writeConfig(cfg);
    return {ok:true};
  } catch (e) { return {ok:false, error:String(e)}; }
}

// ============================================================
//  (P6) JADIKAN FOTO PERBAIKAN SEBAGAI STANDAR/ACUAN KLAUSUL (manual, oleh admin)
// ============================================================
// Menandai satu temuan sebagai sumber foto standar, menambahkan fotonya ke
// galeri PU yang bersangkutan di config_master.json, lalu menaikkan versi
// config supaya seluruh asesor menerima pembaruan saat online berikutnya.
function _markFindingAsStandard(findingId) {
  try {
    var ss = _getSheet();
    var sh = ss.getSheetByName(SHEET_TEMUAN);
    if (!sh || sh.getLastRow() < 2) return {ok:false, error:'belum ada temuan'};
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var iArea = head.indexOf('Area'), iAreaId = head.indexOf('Area ID'), iKat = head.indexOf('Kategori'),
        iFotoP = head.indexOf('Foto Perbaikan (DataURL)'), iStandar = head.indexOf('Dijadikan Standar'),
        iPU = head.indexOf('PU');
    var last = sh.getLastRow();
    var vals = sh.getRange(2, 1, last-1, sh.getLastColumn()).getValues();
    for (var r = 0; r < vals.length; r++) {
      if (vals[r][0] === findingId) {
        var area = vals[r][iArea], areaId = iAreaId > -1 ? vals[r][iAreaId] : '', kat = vals[r][iKat],
            fotoP = vals[r][iFotoP], pu = vals[r][iPU];
        if (!fotoP) return {ok:false, error:'temuan ini belum memiliki foto perbaikan (after)'};
        if (!pu) return {ok:false, error:'temuan ini tidak memiliki data PU'};
        var cfg = _readConfig() || {};
        // (P-concern1) Utamakan Area ID yang tersimpan langsung di baris temuan — andal
        // walau nama area sudah berubah sejak temuan ini dicatat.
        var areaKey = areaId || '';
        if (!areaKey) {
          var areaObj = (cfg.areaChecks || []).find(function(a){ return a.name === area; });
          areaKey = areaObj ? areaObj.id : area;
        }
        var hasil = _tambahFotoGaleri(cfg, areaKey, kat, pu, {
          url: fotoP, source: 'temuan', sourceLabel: 'penutupan temuan ' + findingId, tanggal: new Date().toISOString()
        });
        cfg.version = (cfg.version || 1) + 1;
        _writeConfig(cfg);
        if (iStandar > -1) sh.getRange(r + 2, iStandar + 1).setValue('Ya');
        return {ok:true, findingId: findingId, area: area, kategori: kat, pu: pu, configVersion: cfg.version, evicted: !!hasil.evicted};
      }
    }
    return {ok:false, error:'temuan tidak ditemukan'};
  } catch (e) { return {ok:false, error:String(e)}; }
}

// (P-concern2) Batalkan penanda "Dijadikan Standar" — menghapus foto yang bersangkutan
// dari galeri PU di config_master.json (mencocokkan URL persis agar tidak salah hapus
// foto lain), lalu naikkan versi config.
function _unmarkFindingAsStandard(findingId) {
  try {
    var ss = _getSheet();
    var sh = ss.getSheetByName(SHEET_TEMUAN);
    if (!sh || sh.getLastRow() < 2) return {ok:false, error:'belum ada temuan'};
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var iArea = head.indexOf('Area'), iAreaId = head.indexOf('Area ID'), iKat = head.indexOf('Kategori'),
        iFotoP = head.indexOf('Foto Perbaikan (DataURL)'), iStandar = head.indexOf('Dijadikan Standar'),
        iPU = head.indexOf('PU');
    var last = sh.getLastRow();
    var vals = sh.getRange(2, 1, last-1, sh.getLastColumn()).getValues();
    for (var r = 0; r < vals.length; r++) {
      if (vals[r][0] === findingId) {
        var area = vals[r][iArea], areaId = iAreaId > -1 ? vals[r][iAreaId] : '', kat = vals[r][iKat],
            fotoP = vals[r][iFotoP], pu = vals[r][iPU];
        var cfg = _readConfig() || {};
        cfg.fotoStandar = cfg.fotoStandar || {};
        var areaKey = areaId || area;
        var galeri = (cfg.fotoStandar[areaKey] && cfg.fotoStandar[areaKey][kat] && cfg.fotoStandar[areaKey][kat][pu]) || [];
        var idx = galeri.findIndex(function(g){ return g.url === fotoP; });
        if (idx > -1) {
          galeri.splice(idx, 1);
          cfg.fotoStandar[areaKey][kat][pu] = galeri;
          cfg.version = (cfg.version || 1) + 1;
          _writeConfig(cfg);
        }
        if (iStandar > -1) sh.getRange(r + 2, iStandar + 1).setValue('Tidak');
        return {ok:true, findingId: findingId, configVersion: cfg.version};
      }
    }
    return {ok:false, error:'temuan tidak ditemukan'};
  } catch (e) { return {ok:false, error:String(e)}; }
}

function _deleteDetailRows(sh, id) {
  var last = sh.getLastRow();
  if (last < 2) return;
  var ids = sh.getRange(2, 1, last-1, 1).getValues();
  for (var r = ids.length - 1; r >= 0; r--) {
    if (ids[r][0] === id) sh.deleteRow(r + 2);
  }
}

// ============================================================
//  DETEKSI TEMUAN BERULANG
// ============================================================
// Mengumpulkan kombinasi (Area|Kategori) yang PERNAH tercatat sebagai
// temuan pada PU & Lokasi yang sama, dari ID Sesi SELAIN sesi saat ini.
// Digunakan untuk menandai temuan baru sebagai "Berulang" bila kombinasi
// tersebut sudah pernah muncul pada periode/tahun sebelumnya.
function _findingHistoryKeys(sh, currentSessionId, pu, loc) {
  var map = {};
  var last = sh.getLastRow();
  if (last < 2) return map;
  // Kolom: B=ID Sesi(1), C=PU(2), D=Lokasi(3), G=Area(6), H=Kategori(7) — index 0-based
  var vals = sh.getRange(2, 1, last-1, 19).getValues();
  for (var r = 0; r < vals.length; r++) {
    var row = vals[r];
    var sesiId = row[1], rPu = row[2], rLoc = row[3], area = row[6], kategori = row[7];
    if (sesiId === currentSessionId) continue;      // abaikan sesi yang sedang diproses
    if (rPu !== pu || rLoc !== loc) continue;        // hanya PU & Lokasi yang sama
    var key = (area||'') + '|' + (kategori||'');
    map[key] = true;
  }
  return map;
}

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) || '';
    var secret = (e && e.parameter && e.parameter.secret) || '';
    if (action === 'list') {
      if (secret !== SHARED_SECRET) return _json({ok:false, error:'unauthorized'});
      return _json({ok:true, assessments:_listAssessments()});
    }
    if (action === 'config') {
      return _json({ok:true, config:_readConfig()});
    }
    if (action === 'findings') {
      if (secret !== SHARED_SECRET) return _json({ok:false, error:'unauthorized'});
      return _json({ok:true, findings:_filterByTLScope(_listTemuan(), e.parameter.username || '')});
    }
    // (Safety K3) Daftar seluruh temuan safety untuk Dashboard Safety admin
    if (action === 'safetyFindings') {
      if (secret !== SHARED_SECRET) return _json({ok:false, error:'unauthorized'});
      return _json({ok:true, safety:_filterByTLScope(_listSafety(), e.parameter.username || '')});
    }
    // (Safety K3) Foto before/after untuk SATU temuan safety — diambil on-demand
    if (action === 'safetyPhotos') {
      if (secret !== SHARED_SECRET) return _json({ok:false, error:'unauthorized'});
      return _json(Object.assign({ok:true}, _getSafetyPhotos(e.parameter.safetyId || '')));
    }
    // (P-closing) Temuan milik SATU asesor tertentu (untuk menu "Temuan Saya") — difilter
    // di server berdasarkan Asesor Username, bukan nama, supaya akurat walau ada nama sama.
    if (action === 'myFindings') {
      if (secret !== SHARED_SECRET) return _json({ok:false, error:'unauthorized'});
      var muUsername = (e.parameter.username || '').toLowerCase();
      return _json({ok:true, findings:_listTemuan().filter(function(f){ return String(f['Asesor Username']||'').toLowerCase() === muUsername; })});
    }
    // (P-closing-safety) Temuan Safety milik SATU asesor (menu "Temuan Saya") — difilter
    // di server, sama seperti myFindings, supaya tidak ikut mengirim temuan safety asesor lain.
    if (action === 'mySafetyFindings') {
      if (secret !== SHARED_SECRET) return _json({ok:false, error:'unauthorized'});
      var msUsername = (e.parameter.username || '').toLowerCase();
      return _json({ok:true, safety:_listSafety().filter(function(f){ return String(f['Asesor Username']||'').toLowerCase() === msUsername; })});
    }
    // (P-perf) Foto before/after untuk SATU temuan, diambil terpisah dari listing utama
    if (action === 'findingPhotos') {
      if (secret !== SHARED_SECRET) return _json({ok:false, error:'unauthorized'});
      var fpId = (e.parameter.findingId || '');
      return _json(Object.assign({ok:true}, _getFindingPhotos(fpId)));
    }
    if (action === 'trend') {
      return _json({ok:true, trend:getTrendSummary()});
    }
    if (action === 'riwayatStatus') {
      // Riwayat perubahan status untuk satu ID Temuan tertentu (jejak audit)
      if (secret !== SHARED_SECRET) return _json({ok:false, error:'unauthorized'});
      var fId = (e.parameter.findingId || '');
      return _json({ok:true, riwayat:_getRiwayatStatus(fId)});
    }
    // (P-uid) Daftar akun asesor untuk menu admin "Kelola Asesor" (tanpa password hash)
    if (action === 'listUsers') {
      if (secret !== SHARED_SECRET) return _json({ok:false, error:'unauthorized'});
      return _json({ok:true, users:_listUsers()});
    }
    if (action === 'debugid') {
      return _json({ok:true, sheet_id:SHEET_ID, folder_id:FOLDER_ID});
    }
    // (P-kalibrasi) Tarik 1 sesi utuh (ringkasan + detail klausul + temuan + safety APA ADANYA,
    // termasuk foto) supaya bisa dimuat ulang ke form untuk direvisi, lalu disubmit ulang dengan
    // ID Sesi yang SAMA. Temuan/safety WAJIB ikut ditarik & dikirim balik utuh walau tidak diedit —
    // kalau tidak, resubmit akan menghapus temuan lama tanpa menggantinya (lihat _deleteTemuanRows).
    if (action === 'sessionDetail') {
      if (secret !== SHARED_SECRET) return _json({ok:false, error:'unauthorized'});
      var sdId = (e.parameter.id || '');
      if (!sdId) return _json({ok:false, error:'parameter id wajib diisi'});
      var sdSession = _getSessionInfo(sdId);
      if (!sdSession) return _json({ok:false, error:'Sesi dengan ID tersebut tidak ditemukan'});
      return _json({
        ok:true,
        session:sdSession,
        detail:_detailForSesi(sdId),
        findings:_temuanForSesiUtuh(sdId),
        safetyFindings:_safetyForSesiUtuh(sdId)
      });
    }
    return _json({ok:true, service:'Assesment 5R backend', time:new Date().toISOString()});
  } catch (err) {
    return _json({ok:false, error:String(err)});
  }
}

function _listAssessments() {
  var ss = _getSheet();
  var sh = ss.getSheetByName(SHEET_DATA);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var head = vals[0];
  var out = [];
  for (var r = 1; r < vals.length; r++) {
    var o = {};
    for (var c = 0; c < head.length; c++) o[head[c]] = vals[r][c];
    out.push(o);
  }
  return out;
}

// ---- (P-kalibrasi) Bantuan tarik 1 sesi utuh untuk direvisi ----
function _getSessionInfo(sesiId) {
  var ss = _getSheet();
  var sh = ss.getSheetByName(SHEET_DATA);
  if (!sh || sh.getLastRow() < 2) return null;
  var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var head = vals[0];
  var iId = head.indexOf('ID Sesi');
  for (var r = 1; r < vals.length; r++) {
    if (vals[r][iId] === sesiId) {
      var o = {};
      for (var c = 0; c < head.length; c++) o[head[c]] = vals[r][c];
      return o;
    }
  }
  return null;
}
function _detailForSesi(sesiId) {
  var ss = _getSheet();
  var sh = ss.getSheetByName(SHEET_DETAIL);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var head = vals[0];
  var iId = head.indexOf('ID Sesi');
  var out = [];
  for (var r = 1; r < vals.length; r++) {
    if (vals[r][iId] !== sesiId) continue;
    var o = {};
    for (var c = 0; c < head.length; c++) o[head[c]] = vals[r][c];
    out.push(o);
  }
  return out;
}
// Versi UTUH (termasuk kolom foto) — khusus dipakai saat menarik 1 sesi untuk
// dikirim balik apa adanya pada resubmit kalibrasi. BEDA dengan _listTemuan()/_listSafety()
// yang sengaja membuang kolom foto demi performa listing admin (bukan untuk pass-through).
function _temuanForSesiUtuh(sesiId) {
  var ss = _getSheet();
  var sh = ss.getSheetByName(SHEET_TEMUAN);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var head = vals[0];
  var iId = head.indexOf('ID Sesi');
  var out = [];
  for (var r = 1; r < vals.length; r++) {
    if (vals[r][iId] !== sesiId) continue;
    var o = {};
    for (var c = 0; c < head.length; c++) o[head[c]] = vals[r][c];
    out.push(o);
  }
  return out;
}
function _safetyForSesiUtuh(sesiId) {
  var ss = _getSheet();
  var sh = ss.getSheetByName(SHEET_SAFETY);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var head = vals[0];
  var iId = head.indexOf('ID Sesi');
  var out = [];
  for (var r = 1; r < vals.length; r++) {
    if (vals[r][iId] !== sesiId) continue;
    var o = {};
    for (var c = 0; c < head.length; c++) o[head[c]] = vals[r][c];
    out.push(o);
  }
  return out;
}

// ---- Bantuan pengolahan TEMUAN ----
function _oldTemuanMap(sh, sesiId) {
  // Mengembalikan {idTemuan: {status, penyebab, standar, target, deskPerbaikan, tglPerbaikan,
  // verifikator, fotoPerbaikan}} untuk baris lama pada sesi ini — SEMUA kolom tindak lanjut
  // yang dikelola tim Tindak Lanjut / admin dipertahankan saat asesor sinkron ulang.
  var map = {};
  var last = sh.getLastRow();
  if (last < 2) return map;
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var iStatus = head.indexOf('Status');
  var iPenyebab = head.indexOf('Penyebab');
  var iStandar = head.indexOf('Dijadikan Standar');
  var iTarget = head.indexOf('Target');
  var iDeskP = head.indexOf('Deskripsi Perbaikan');
  var iTglP = head.indexOf('Tgl Perbaikan');
  var iVerif = head.indexOf('Verifikator');
  var iFotoP = head.indexOf('Foto Perbaikan (DataURL)');
  var iCatV = head.indexOf('Catatan Verifikasi');
  var iUpd = head.indexOf('Update Terakhir');
  var iDih = head.indexOf('Dihubungi');
  var vals = sh.getRange(2, 1, last-1, sh.getLastColumn()).getValues();
  for (var r = 0; r < vals.length; r++) {
    if (vals[r][1] === sesiId) {
      map[vals[r][0]] = {
        status: iStatus > -1 ? vals[r][iStatus] : '',
        penyebab: iPenyebab > -1 ? vals[r][iPenyebab] : '',
        standar: iStandar > -1 ? vals[r][iStandar] : '',
        target: iTarget > -1 ? vals[r][iTarget] : '',
        deskPerbaikan: iDeskP > -1 ? vals[r][iDeskP] : '',
        tglPerbaikan: iTglP > -1 ? vals[r][iTglP] : '',
        verifikator: iVerif > -1 ? vals[r][iVerif] : '',
        fotoPerbaikan: iFotoP > -1 ? vals[r][iFotoP] : '',
        catatanVerifikasi: iCatV > -1 ? vals[r][iCatV] : '',
        updateTerakhir: iUpd > -1 ? vals[r][iUpd] : '',
        dihubungi: iDih > -1 ? vals[r][iDih] : ''
      };
    }
  }
  return map;
}
// (P6) Batasi panjang dataURL foto agar aman ditulis ke satu sel Sheets.
// Kalau kelebihan panjang, foto dilewatkan (kosong) daripada bikin request gagal total —
// folder Drive tetap menyimpan foto aslinya sebagai cadangan (lihat Folder Foto).
function _clampCell(dataUrl) {
  if (!dataUrl) return '';
  if (dataUrl.length <= MAX_CELL_CHARS) return dataUrl;
  return ''; // terlalu besar untuk 1 sel — foto tetap tersimpan di Drive via folderUrl
}
function _deleteTemuanRows(sh, sesiId) {
  var last = sh.getLastRow();
  if (last < 2) return;
  var ids = sh.getRange(2, 2, last-1, 1).getValues(); // kolom B = ID Sesi
  for (var r = ids.length - 1; r >= 0; r--) {
    if (ids[r][0] === sesiId) sh.deleteRow(r + 2);
  }
}
// (P-perf) Kolom yang SENGAJA dikecualikan dari listing utama karena berisi dataURL
// foto yang bisa besar — supaya _listTemuan/_listAssessments tetap ringan saat
// jumlah temuan bertambah banyak. Foto diambil terpisah, on-demand, lewat
// action=findingPhotos hanya saat modal rincian temuan dibuka.
var TEMUAN_KOLOM_FOTO = ['Foto Temuan (DataURL)', 'Foto Perbaikan (DataURL)'];

function _listTemuan() {
  var ss = _getSheet();
  var sh = ss.getSheetByName(SHEET_TEMUAN);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var head = vals[0];
  var out = [];
  for (var r = 1; r < vals.length; r++) {
    var o = {};
    for (var c = 0; c < head.length; c++) {
      if (TEMUAN_KOLOM_FOTO.indexOf(head[c]) > -1) continue; // skip kolom foto — hemat payload
      o[head[c]] = vals[r][c];
    }
    // penanda ringan: apakah temuan ini punya foto, tanpa mengirim isi fotonya
    var iFotoT = head.indexOf('Foto Temuan (DataURL)'), iFotoP = head.indexOf('Foto Perbaikan (DataURL)');
    o['_adaFotoTemuan'] = iFotoT > -1 ? !!vals[r][iFotoT] : false;
    o['_adaFotoPerbaikan'] = iFotoP > -1 ? !!vals[r][iFotoP] : false;
    out.push(o);
  }
  return out;
}

// (P-foto-drive) Ekstrak Folder ID dari URL folder Drive sesi ("Folder Foto") agar bisa
// discan langsung lewat DriveApp — dipakai sebagai fallback saat kolom DataURL kosong
// (misal kelewat MAX_CELL_CHARS, atau foto ke-2/3/dst yang gak kebawa ke kolom DataURL).
function _folderIdFromUrl(url) {
  if (!url) return '';
  var m = /\/folders\/([a-zA-Z0-9_-]+)/.exec(url);
  return m ? m[1] : '';
}
// Cari semua file di folder Drive sesi yang namanya diawali prefix tertentu
// (lihat penamaan file di _savePhotos: 'temuan__<ID>__...' / 'safety__<ID>...'),
// lalu kembalikan sebagai dataURL siap-pakai. Gagal/folder tidak ada -> array kosong (aman).
// (P-foto-after-drive) Backup foto "sesudah/perbaikan" yang diupload lewat form Tindak
// Lanjut (oleh TL per-PU maupun asesor sendiri) ke folder Drive sesi yang sama — supaya
// gak cuma ngandelin 1 sel Sheets yang bisa kepotong (_clampCell) kalau fotonya kegedean.
// File lama dengan prefix sama ditrash dulu, jadi selalu cuma ada 1 file after per temuan.
// (P-foto-multi) dataUrls boleh berupa satu string (lama) atau array (BARU, maks 5
// foto perbaikan) — SEMUA file lama berprefix sama ditrash dulu, lalu ditulis ulang
// dengan suhffix _1, _2, dst sesuai urutan array, supaya replace penuh (bukan nambah).
function _saveAfterPhotoToDrive(folderUrl, prefix, dataUrls) {
  if (!folderUrl || !dataUrls) return false;
  var arr = Array.isArray(dataUrls) ? dataUrls : [dataUrls];
  arr = arr.filter(function (u) { return !!u; });
  if (!arr.length) return false;
  var fid = _folderIdFromUrl(folderUrl);
  if (!fid) return false;
  try {
    var folder = DriveApp.getFolderById(fid);
    var old = folder.getFiles();
    while (old.hasNext()) {
      var of = old.next();
      if (of.getName().indexOf(prefix) === 0) { try { of.setTrashed(true); } catch (e3) {} }
    }
    var any = false;
    for (var i = 0; i < arr.length && i < 5; i++) {
      var m = /^data:(image\/\w+);base64,(.+)$/.exec(arr[i]);
      if (!m) continue;
      var blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], prefix + '_' + (i + 1) + '.' + m[1].split('/')[1]);
      folder.createFile(blob);
      any = true;
    }
    return any;
  } catch (e) { return false; }
}
function _driveFotoFallback(folderUrl, prefix) {
  var fid = _folderIdFromUrl(folderUrl);
  if (!fid) return [];
  var matches = []; // {name, dataUrl} -- diurutkan by nama supaya _1,_2,_3 tampil berurutan
  try {
    var folder = DriveApp.getFolderById(fid);
    var files = folder.getFiles();
    while (files.hasNext()) {
      var f = files.next();
      if (f.getName().indexOf(prefix) === 0) {
        try {
          var blob = f.getBlob();
          matches.push({ name: f.getName(), dataUrl: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()) });
        } catch (e2) {}
      }
    }
  } catch (e) {}
  matches.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  return matches.map(function (m) { return m.dataUrl; });
}
// (P-hapus-foto) Buang semua file di folder Drive sesi yang namanya diawali prefix
// tertentu — dipakai saat TL/admin menghapus foto perbaikan (after) yang salah upload.
function _deleteDriveFotoPrefix(folderUrl, prefix) {
  var fid = _folderIdFromUrl(folderUrl);
  if (!fid) return false;
  try {
    var folder = DriveApp.getFolderById(fid);
    var files = folder.getFiles();
    var any = false;
    while (files.hasNext()) {
      var f = files.next();
      if (f.getName().indexOf(prefix) === 0) { try { f.setTrashed(true); any = true; } catch (e2) {} }
    }
    return any;
  } catch (e) { return false; }
}
// (P-hapus-foto) TL (dibatasi scope PU-nya) atau admin menghapus foto perbaikan (after)
// yang sudah terupload (salah upload, dsb) — baik di sel Sheets maupun cadangan Drive-nya.
// Status TIDAK ikut berubah; aksi ini dicatat ke RiwayatStatus (kolom Status Lama/Baru sama
// persis, supaya tetap ketraced di "Riwayat Status" tanpa perlu tabel/kolom baru).
function _hapusFotoPerbaikanGeneric(sheetName, idHeader, itemId, username, isAdmin) {
  try {
    if (!itemId) return {ok:false, error:'id kosong'};
    var ss = _getSheet();
    var sh = ss.getSheetByName(sheetName);
    if (!sh || sh.getLastRow() < 2) return {ok:false, error:'data tidak ditemukan'};
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var iId = head.indexOf(idHeader), iPU = head.indexOf('PU'), iFotoP = head.indexOf('Foto Perbaikan (DataURL)'),
        iFolder = head.indexOf('Folder Foto'), iStatus = head.indexOf('Status'), iSesi = head.indexOf('ID Sesi');
    var last = sh.getLastRow();
    var vals = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
    for (var r = 0; r < vals.length; r++) {
      if (vals[r][iId] === itemId) {
        if (!isAdmin) {
          var scopeCheck = _cekScopeTL(username, iPU > -1 ? vals[r][iPU] : '');
          if (!scopeCheck.ok) return scopeCheck;
        }
        var rowNum = r + 2;
        if (iFotoP > -1) sh.getRange(rowNum, iFotoP + 1).setValue('');
        var folderUrl = iFolder > -1 ? vals[r][iFolder] : '';
        var prefix = (sheetName === SHEET_SAFETY) ? ('tlafter_safety_' + itemId) : ('tlafter_' + itemId);
        _deleteDriveFotoPrefix(folderUrl, prefix);
        var statusNow = iStatus > -1 ? vals[r][iStatus] : '';
        _catatRiwayatStatus(itemId, iSesi > -1 ? vals[r][iSesi] : '', statusNow, statusNow,
          (username || 'Admin') + ' (hapus foto perbaikan)');
        return {ok:true, id: itemId};
      }
    }
    return {ok:false, error:'data tidak ditemukan'};
  } catch (e) { return {ok:false, error:String(e)}; }
}
function _hapusFotoPerbaikanTemuan(findingId, username, isAdmin) {
  return _hapusFotoPerbaikanGeneric(SHEET_TEMUAN, 'ID Temuan', findingId, username, isAdmin);
}
function _hapusFotoPerbaikanSafety(safetyId, username, isAdmin) {
  return _hapusFotoPerbaikanGeneric(SHEET_SAFETY, 'ID Safety', safetyId, username, isAdmin);
}
// (P-perf) Ambil dataURL foto (before/after) untuk SATU temuan saja — dipanggil
// on-demand saat admin membuka modal rincian temuan, bukan saat listing.
// (P-foto-drive) Kalau kolom DataURL kosong tapi ada Folder Foto, coba cari foto
// spesifik temuan ini langsung dari folder Drive sesi (bukan cuma kasih link folder).
function _getFindingPhotos(findingId) {
  var ss = _getSheet();
  var sh = ss.getSheetByName(SHEET_TEMUAN);
  if (!sh || sh.getLastRow() < 2) return {foto:'', fotoPerbaikan:'', fotoPerbaikanList:[], fotos:[], folderUrl:''};
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var iId = head.indexOf('ID Temuan'), iFotoT = head.indexOf('Foto Temuan (DataURL)'), iFotoP = head.indexOf('Foto Perbaikan (DataURL)'),
      iFolder = head.indexOf('Folder Foto');
  var last = sh.getLastRow();
  var ids = sh.getRange(2, iId + 1, last - 1, 1).getValues();
  for (var r = 0; r < ids.length; r++) {
    if (ids[r][0] === findingId) {
      var rowNum = r + 2;
      var foto = iFotoT > -1 ? (sh.getRange(rowNum, iFotoT + 1).getValue() || '') : '';
      var fotoPerbaikan = iFotoP > -1 ? (sh.getRange(rowNum, iFotoP + 1).getValue() || '') : '';
      var folderUrl = iFolder > -1 ? (sh.getRange(rowNum, iFolder + 1).getValue() || '') : '';
      var fotos = foto ? [foto] : _driveFotoFallback(folderUrl, 'temuan__' + findingId + '__');
      var fotoPerbaikanList = _driveFotoFallback(folderUrl, 'tlafter_' + findingId);
      if (!fotoPerbaikanList.length && fotoPerbaikan) fotoPerbaikanList = [fotoPerbaikan];
      return {foto: fotos[0] || '', fotoPerbaikan: fotoPerbaikanList[0] || '', fotoPerbaikanList: fotoPerbaikanList, fotos: fotos, folderUrl: folderUrl};
    }
  }
  return {foto:'', fotoPerbaikan:'', fotoPerbaikanList:[], fotos:[], folderUrl:''};
}

// Memperbarui status temuan DAN mencatat perubahan ke tab RiwayatStatus (jejak audit — BARU)
function _updateTemuanStatus(findingId, status, verifikator) {
  try {
    var ss = _getSheet();
    var sh = ss.getSheetByName(SHEET_TEMUAN);
    if (!sh || sh.getLastRow() < 2) return {ok:false, error:'belum ada temuan'};
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var iStatus = head.indexOf('Status');
    var ids = sh.getRange(2, 1, sh.getLastRow()-1, 1).getValues(); // kolom A = ID Temuan
    for (var r = 0; r < ids.length; r++) {
      if (ids[r][0] === findingId) {
        var rowNum = r + 2;
        var sesiId = sh.getRange(rowNum, 2).getValue();
        var statusLama = sh.getRange(rowNum, iStatus+1).getValue();
        sh.getRange(rowNum, iStatus+1).setValue(status);
        _catatRiwayatStatus(findingId, sesiId, statusLama, status, verifikator || '');
        return {ok:true, findingId:findingId, status:status};
      }
    }
    return {ok:false, error:'temuan tidak ditemukan'};
  } catch (e) { return {ok:false, error:String(e)}; }
}
function _updateTemuanFields(findingId, fields, verifikator, callerUsername) {
  try {
    var ss = _getSheet();
    var sh = ss.getSheetByName(SHEET_TEMUAN);
    if (!sh || sh.getLastRow() < 2) return {ok:false, error:'belum ada temuan'};
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var iStatus = head.indexOf('Status'), iFotoP = head.indexOf('Foto Perbaikan (DataURL)'),
        iAreaId = head.indexOf('Area ID'), iArea = head.indexOf('Area'), iKat = head.indexOf('Kategori'), iPU = head.indexOf('PU'),
        iFolder = head.indexOf('Folder Foto');
    var last = sh.getLastRow();
    var vals = sh.getRange(2, 1, last-1, sh.getLastColumn()).getValues();
    for (var r = 0; r < vals.length; r++) {
      if (vals[r][0] === findingId) {
        var scopeCheck = _cekScopeTL(callerUsername, iPU > -1 ? vals[r][iPU] : '');
        if (!scopeCheck.ok) return scopeCheck;
        var rowNum = r + 2;
        var statusLama = iStatus > -1 ? vals[r][iStatus] : '';
        fields = _paksaMenungguJikaTL(fields, callerUsername);
        // jika field Status ikut diubah lewat updateFinding, catat juga ke riwayat
        if (fields && Object.prototype.hasOwnProperty.call(fields, 'Status') && iStatus > -1) {
          var sesiId = vals[r][1];
          if (statusLama !== fields['Status']) {
            _catatRiwayatStatus(findingId, sesiId, statusLama, fields['Status'], verifikator || '');
          }
        }
        // (P-foto-multi) 'Foto Perbaikan (DataURL)' boleh array (maks 5) — semuanya
        // disimpan ke Drive; sel Sheets cuma menyimpan foto PERTAMA (back-compat).
        if (fields && fields['Foto Perbaikan (DataURL)']) {
          var folderUrlAfter = iFolder > -1 ? vals[r][iFolder] : '';
          _saveAfterPhotoToDrive(folderUrlAfter, 'tlafter_' + findingId, fields['Foto Perbaikan (DataURL)']);
          if (Array.isArray(fields['Foto Perbaikan (DataURL)'])) fields['Foto Perbaikan (DataURL)'] = fields['Foto Perbaikan (DataURL)'][0] || '';
        }
        for (var key in fields) {
          var col = head.indexOf(key);
          if (col < 0) continue;
          var val = fields[key];
          if (key === 'Foto Perbaikan (DataURL)' || key === 'Foto Temuan (DataURL)') val = _clampCell(val || '');
          sh.getRange(rowNum, col+1).setValue(val);
        }
        // Catat "Update Terakhir" saat Status berubah — dipakai deteksi temuan mandek
        var iUpd0 = head.indexOf('Update Terakhir');
        if (iUpd0 > -1 && fields && Object.prototype.hasOwnProperty.call(fields,'Status') && statusLama !== fields['Status']) {
          sh.getRange(rowNum, iUpd0+1).setValue(new Date().toISOString());
        }
        // (P-email-notif) Status baru naik jadi Menunggu Verifikasi -> email asesor pembuat
        if (fields && fields['Status'] === 'Menunggu Verifikasi' && statusLama !== 'Menunggu Verifikasi') {
          var iUserMF = head.indexOf('Asesor Username'), iDeskMF = head.indexOf('Deskripsi');
          _kirimEmailMenungguVerifikasi('temuan', findingId,
            iPU > -1 ? vals[r][iPU] : '', vals[r][3] /* Lokasi */,
            iArea > -1 ? vals[r][iArea] : '', iKat > -1 ? vals[r][iKat] : '',
            iDeskMF > -1 ? vals[r][iDeskMF] : '', iUserMF > -1 ? vals[r][iUserMF] : '');
        }
        // (P-galeri) Sama seperti closing oleh asesor: kalau admin mengubah status
        // menjadi Close dan ada foto perbaikan, otomatis masuk galeri foto standar.
        var configVersionBaru = null;
        var fotoUntukGaleri = (fields && fields['Foto Perbaikan (DataURL)']) || (iFotoP > -1 ? vals[r][iFotoP] : '');
        var statusBaru = (fields && fields['Status']) || statusLama;
        if (statusBaru === 'Close' && statusLama !== 'Close' && fotoUntukGaleri) {
          var gAreaId = iAreaId > -1 ? vals[r][iAreaId] : '', gArea = iArea > -1 ? vals[r][iArea] : '',
              gKat = iKat > -1 ? vals[r][iKat] : '', gPU = iPU > -1 ? vals[r][iPU] : '';
          if (gPU && gKat) {
            var cfgG = _readConfig() || {};
            var areaKeyG = gAreaId || '';
            if (!areaKeyG) {
              var areaObjG = (cfgG.areaChecks || []).find(function(a){ return a.name === gArea; });
              areaKeyG = areaObjG ? areaObjG.id : gArea;
            }
            _tambahFotoGaleri(cfgG, areaKeyG, gKat, gPU, {
              url: fotoUntukGaleri, source: 'temuan', sourceLabel: 'penutupan temuan oleh admin (' + (verifikator||'Admin') + ')', tanggal: new Date().toISOString()
            });
            cfgG.version = (cfgG.version || 1) + 1;
            _writeConfig(cfgG);
            configVersionBaru = cfgG.version;
          }
        }
        return {ok:true, findingId:findingId, configVersion: configVersionBaru};
      }
    }
    return {ok:false, error:'temuan tidak ditemukan'};
  } catch (e) { return {ok:false, error:String(e)}; }
}

// (P-closing) Asesor menutup temuan MILIKNYA SENDIRI. Kepemilikan divalidasi di sini
// (server), bukan cuma dipercaya dari parameter yang dikirim client — mencegah asesor
// mengedit temuan asesor lain walau tahu ID Temuan-nya. Field yang boleh diubah asesor
// dibatasi ketat (whitelist) — target/penyebab tetap murni domain admin di Monitoring Temuan.
var MY_FINDING_ALLOWED_FIELDS = ['Deskripsi Perbaikan', 'Tgl Perbaikan', 'Status', 'Foto Perbaikan (DataURL)', 'Verifikator'];
function _updateMyFinding(findingId, username, fields) {
  try {
    if (!username) return {ok:false, error:'sesi tidak valid, silakan login ulang'};
    var ss = _getSheet();
    var sh = ss.getSheetByName(SHEET_TEMUAN);
    if (!sh || sh.getLastRow() < 2) return {ok:false, error:'belum ada temuan'};
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var iId = head.indexOf('ID Temuan'), iUser = head.indexOf('Asesor Username'), iStatus = head.indexOf('Status'),
        iFotoP = head.indexOf('Foto Perbaikan (DataURL)'), iAreaId = head.indexOf('Area ID'),
        iArea = head.indexOf('Area'), iKat = head.indexOf('Kategori'), iPU = head.indexOf('PU'),
        iFolder = head.indexOf('Folder Foto');
    var last = sh.getLastRow();
    var vals = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
    for (var r = 0; r < vals.length; r++) {
      if (vals[r][iId] === findingId) {
        // ---- VALIDASI KEPEMILIKAN: baris ini harus milik username yang sedang login (case-insensitive) ----
        if (String(vals[r][iUser]||'').toLowerCase() !== String(username||'').toLowerCase()) {
          return {ok:false, error:'Anda tidak berwenang mengubah temuan ini — bukan temuan yang Anda buat.'};
        }
        var rowNum = r + 2;
        var statusLama = iStatus > -1 ? vals[r][iStatus] : '';
        // (P-foto-multi) 'Foto Perbaikan (DataURL)' boleh array (maks 5) — semuanya
        // disimpan ke Drive; sel Sheets cuma menyimpan foto PERTAMA (back-compat).
        if (fields && fields['Foto Perbaikan (DataURL)']) {
          var folderUrlAfter2 = iFolder > -1 ? vals[r][iFolder] : '';
          _saveAfterPhotoToDrive(folderUrlAfter2, 'tlafter_' + findingId, fields['Foto Perbaikan (DataURL)']);
          if (Array.isArray(fields['Foto Perbaikan (DataURL)'])) fields['Foto Perbaikan (DataURL)'] = fields['Foto Perbaikan (DataURL)'][0] || '';
        }
        var safeFields = {};
        for (var key in fields) {
          if (MY_FINDING_ALLOWED_FIELDS.indexOf(key) === -1) continue; // abaikan field di luar whitelist
          var col = head.indexOf(key);
          if (col < 0) continue;
          safeFields[key] = fields[key];
          if (key === 'Foto Perbaikan (DataURL)') safeFields[key] = _clampCell(fields[key] || '');
          sh.getRange(rowNum, col + 1).setValue(safeFields[key]);
        }
        if (safeFields['Status'] && safeFields['Status'] !== statusLama) {
          var sesiId = vals[r][1]; // kolom ID Sesi
          _catatRiwayatStatus(findingId, sesiId, statusLama, safeFields['Status'], username);
        }
        // (P-galeri) Temuan ditutup (Close) DAN memiliki foto perbaikan -> otomatis
        // masuk galeri foto standar PU yang bersangkutan (FIFO), tanpa perlu admin
        // menekan "Jadikan Foto Standar" secara manual.
        var configVersionBaru = null;
        var fotoUntukGaleri = safeFields['Foto Perbaikan (DataURL)'] || (iFotoP > -1 ? vals[r][iFotoP] : '');
        if (safeFields['Status'] === 'Close' && fotoUntukGaleri) {
          var gAreaId = iAreaId > -1 ? vals[r][iAreaId] : '', gArea = iArea > -1 ? vals[r][iArea] : '',
              gKat = iKat > -1 ? vals[r][iKat] : '', gPU = iPU > -1 ? vals[r][iPU] : '';
          if (gPU && gKat) {
            var cfgG = _readConfig() || {};
            var areaKeyG = gAreaId || '';
            if (!areaKeyG) {
              var areaObjG = (cfgG.areaChecks || []).find(function(a){ return a.name === gArea; });
              areaKeyG = areaObjG ? areaObjG.id : gArea;
            }
            _tambahFotoGaleri(cfgG, areaKeyG, gKat, gPU, {
              url: fotoUntukGaleri, source: 'temuan', sourceLabel: 'penutupan temuan oleh ' + username, tanggal: new Date().toISOString()
            });
            cfgG.version = (cfgG.version || 1) + 1;
            _writeConfig(cfgG);
            configVersionBaru = cfgG.version;
          }
        }
        return {ok:true, findingId: findingId, configVersion: configVersionBaru};
      }
    }
    return {ok:false, error:'temuan tidak ditemukan'};
  } catch (e) { return {ok:false, error:String(e)}; }
}

// ============================================================
//  RIWAYAT STATUS (JEJAK AUDIT) — BARU
// ============================================================
function _catatRiwayatStatus(findingId, sesiId, statusLama, statusBaru, diubahOleh) {
  var ss = _getSheet();
  var sh = _tab(ss, SHEET_RIWAYAT, HEAD_RIWAYAT);
  sh.appendRow([findingId, sesiId || '', statusLama || '', statusBaru || '', diubahOleh || '', new Date().toISOString()]);
}
function _getRiwayatStatus(findingId) {
  var ss = _getSheet();
  var sh = ss.getSheetByName(SHEET_RIWAYAT);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var head = vals[0];
  var out = [];
  for (var r = 1; r < vals.length; r++) {
    if (!findingId || vals[r][0] === findingId) {
      var o = {};
      for (var c = 0; c < head.length; c++) o[head[c]] = vals[r][c];
      out.push(o);
    }
  }
  return out;
}

// ============================================================
//  TEMUAN SAFETY (K3) — helper
// ============================================================
// Peta baris safety lama untuk sesi ini → agar tindak lanjut yang sudah diisi admin
// tidak tertimpa saat asesor sinkron ulang. {idSafety: {status, deskPerbaikan, tglPerbaikan, verifikator, fotoPerbaikan}}
function _oldSafetyMap(sh, sesiId) {
  var map = {};
  var last = sh.getLastRow();
  if (last < 2) return map;
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var iId = head.indexOf('ID Safety'), iSesi = head.indexOf('ID Sesi'),
      iStatus = head.indexOf('Status'), iDP = head.indexOf('Deskripsi Perbaikan'),
      iTgl = head.indexOf('Tgl Perbaikan'), iVerif = head.indexOf('Verifikator'),
      iFP = head.indexOf('Foto Perbaikan (DataURL)'), iDihS = head.indexOf('Dihubungi');
  var vals = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
  for (var r = 0; r < vals.length; r++) {
    if (vals[r][iSesi] === sesiId) {
      map[vals[r][iId]] = {
        status: iStatus > -1 ? vals[r][iStatus] : '',
        deskPerbaikan: iDP > -1 ? vals[r][iDP] : '',
        tglPerbaikan: iTgl > -1 ? vals[r][iTgl] : '',
        verifikator: iVerif > -1 ? vals[r][iVerif] : '',
        fotoPerbaikan: iFP > -1 ? vals[r][iFP] : '',
        dihubungi: iDihS > -1 ? vals[r][iDihS] : ''
      };
    }
  }
  return map;
}
function _deleteSafetyRows(sh, sesiId) {
  var last = sh.getLastRow();
  if (last < 2) return;
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var iSesi = head.indexOf('ID Sesi');
  var ids = sh.getRange(2, iSesi + 1, last - 1, 1).getValues();
  for (var r = ids.length - 1; r >= 0; r--) {
    if (ids[r][0] === sesiId) sh.deleteRow(r + 2);
  }
}
function _listSafety() {
  var ss = _getSheet();
  var sh = ss.getSheetByName(SHEET_SAFETY);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var head = vals[0];
  var iFotoT = head.indexOf('Foto Temuan (DataURL)'), iFotoP = head.indexOf('Foto Perbaikan (DataURL)');
  var out = [];
  for (var r = 1; r < vals.length; r++) {
    var o = {};
    for (var c = 0; c < head.length; c++) {
      if (SAFETY_KOLOM_FOTO.indexOf(head[c]) > -1) continue; // skip foto — hemat payload
      o[head[c]] = vals[r][c];
    }
    o['_adaFotoTemuan'] = iFotoT > -1 ? !!vals[r][iFotoT] : false;
    o['_adaFotoPerbaikan'] = iFotoP > -1 ? !!vals[r][iFotoP] : false;
    out.push(o);
  }
  return out;
}
// (P-foto-drive) Sama seperti _getFindingPhotos — fallback ke folder Drive sesi kalau
// kolom DataURL kosong.
function _getSafetyPhotos(safetyId) {
  var ss = _getSheet();
  var sh = ss.getSheetByName(SHEET_SAFETY);
  if (!sh || sh.getLastRow() < 2) return {foto:'', fotoPerbaikan:'', fotoPerbaikanList:[], fotos:[], folderUrl:''};
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var iId = head.indexOf('ID Safety'), iFotoT = head.indexOf('Foto Temuan (DataURL)'), iFotoP = head.indexOf('Foto Perbaikan (DataURL)'),
      iFolder = head.indexOf('Folder Foto');
  var last = sh.getLastRow();
  var ids = sh.getRange(2, iId + 1, last - 1, 1).getValues();
  for (var r = 0; r < ids.length; r++) {
    if (ids[r][0] === safetyId) {
      var rowNum = r + 2;
      var foto = iFotoT > -1 ? (sh.getRange(rowNum, iFotoT + 1).getValue() || '') : '';
      var fotoPerbaikan = iFotoP > -1 ? (sh.getRange(rowNum, iFotoP + 1).getValue() || '') : '';
      var folderUrl = iFolder > -1 ? (sh.getRange(rowNum, iFolder + 1).getValue() || '') : '';
      var fotos = foto ? [foto] : _driveFotoFallback(folderUrl, 'safety__' + safetyId);
      var fotoPerbaikanListS = _driveFotoFallback(folderUrl, 'tlafter_safety_' + safetyId);
      if (!fotoPerbaikanListS.length && fotoPerbaikan) fotoPerbaikanListS = [fotoPerbaikan];
      return {foto: fotos[0] || '', fotoPerbaikan: fotoPerbaikanListS[0] || '', fotoPerbaikanList: fotoPerbaikanListS, fotos: fotos, folderUrl: folderUrl};
    }
  }
  return {foto:'', fotoPerbaikan:'', fotoPerbaikanList:[], fotos:[], folderUrl:''};
}
// Admin memperbarui tindak lanjut satu temuan safety. Perubahan Status dicatat ke
// tab RiwayatStatus (jejak audit) sama seperti Temuan 5R.
var SAFETY_ALLOWED_FIELDS = ['Status','Deskripsi Perbaikan','Tgl Perbaikan','Verifikator','Foto Perbaikan (DataURL)','Kategori','Lokasi Titik','Deskripsi','Catatan Verifikasi','Dihubungi'];
function _updateSafetyFields(safetyId, fields, verifikator, callerUsername) {
  try {
    if (!safetyId) return {ok:false, error:'safetyId kosong'};
    var ss = _getSheet();
    var sh = ss.getSheetByName(SHEET_SAFETY);
    if (!sh || sh.getLastRow() < 2) return {ok:false, error:'belum ada temuan safety'};
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var iId = head.indexOf('ID Safety'), iSesi = head.indexOf('ID Sesi'), iStatus = head.indexOf('Status'), iPU = head.indexOf('PU'),
        iFolder = head.indexOf('Folder Foto');
    var last = sh.getLastRow();
    var vals = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
    for (var r = 0; r < vals.length; r++) {
      if (vals[r][iId] === safetyId) {
        var scopeCheck = _cekScopeTL(callerUsername, iPU > -1 ? vals[r][iPU] : '');
        if (!scopeCheck.ok) return scopeCheck;
        var rowNum = r + 2;
        var statusLama = iStatus > -1 ? vals[r][iStatus] : '';
        fields = _paksaMenungguJikaTL(fields, callerUsername);
        // (P-foto-multi) 'Foto Perbaikan (DataURL)' boleh array (maks 5) — semuanya
        // disimpan ke Drive; sel Sheets cuma menyimpan foto PERTAMA (back-compat).
        if (fields && fields['Foto Perbaikan (DataURL)']) {
          var folderUrlAfterS = iFolder > -1 ? vals[r][iFolder] : '';
          _saveAfterPhotoToDrive(folderUrlAfterS, 'tlafter_safety_' + safetyId, fields['Foto Perbaikan (DataURL)']);
          if (Array.isArray(fields['Foto Perbaikan (DataURL)'])) fields['Foto Perbaikan (DataURL)'] = fields['Foto Perbaikan (DataURL)'][0] || '';
        }
        if (fields && Object.prototype.hasOwnProperty.call(fields, 'Status') && iStatus > -1 && fields['Status'] !== statusLama) {
          _catatRiwayatStatus(safetyId, vals[r][iSesi], statusLama, fields['Status'], verifikator || '');
        }
        for (var key in fields) {
          if (SAFETY_ALLOWED_FIELDS.indexOf(key) === -1) continue;
          var col = head.indexOf(key);
          if (col < 0) continue;
          var v = fields[key];
          if (key === 'Foto Perbaikan (DataURL)') v = _clampCell(v || '');
          sh.getRange(rowNum, col + 1).setValue(v);
        }
        var iUpdS = head.indexOf('Update Terakhir');
        if (iUpdS > -1 && fields && Object.prototype.hasOwnProperty.call(fields,'Status') && statusLama !== fields['Status']) {
          sh.getRange(rowNum, iUpdS+1).setValue(new Date().toISOString());
        }
        // (P-email-notif) Status baru naik jadi Menunggu Verifikasi -> email asesor pembuat
        if (fields && fields['Status'] === 'Menunggu Verifikasi' && statusLama !== 'Menunggu Verifikasi') {
          var iUserS = head.indexOf('Asesor Username'), iKatS = head.indexOf('Kategori'),
              iLokTitikS = head.indexOf('Lokasi Titik'), iDeskS = head.indexOf('Deskripsi'), iLokS = head.indexOf('Lokasi');
          _kirimEmailMenungguVerifikasi('safety', safetyId,
            iPU > -1 ? vals[r][iPU] : '', iLokS > -1 ? vals[r][iLokS] : '',
            iLokTitikS > -1 ? vals[r][iLokTitikS] : '', iKatS > -1 ? vals[r][iKatS] : '',
            iDeskS > -1 ? vals[r][iDeskS] : '', iUserS > -1 ? vals[r][iUserS] : '');
        }
        return {ok:true, safetyId: safetyId};
      }
    }
    return {ok:false, error:'temuan safety tidak ditemukan'};
  } catch (e) { return {ok:false, error:String(e)}; }
}

// ============================================================
//  VERIFIKASI TEMUAN oleh ASESOR PEMBUAT (atau admin sebagai fallback)
// ============================================================
// Asesor yang membuat temuan meninjau bukti perbaikan tim TL lalu:
//   - Status 'Close'  -> disetujui (Verifikator terisi otomatis)
//   - Status 'Open'   -> ditolak (wajib Catatan Verifikasi -> tim TL revisi)
// Kepemilikan divalidasi DI SERVER: 'Asesor Username' baris harus sama dengan
// username pemanggil, KECUALI isAdmin=true.
var VERIFY_ALLOWED = ['Status','Verifikator','Catatan Verifikasi'];
function _verifyGeneric(sheetName, idHeader, itemId, username, isAdmin, fields) {
  try {
    if (!itemId) return {ok:false, error:'id kosong'};
    if (!isAdmin && !username) return {ok:false, error:'sesi tidak valid, silakan login ulang'};
    var ss = _getSheet();
    var sh = ss.getSheetByName(sheetName);
    if (!sh || sh.getLastRow() < 2) return {ok:false, error:'data tidak ditemukan'};
    var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var iId = head.indexOf(idHeader), iUser = head.indexOf('Asesor Username'),
        iSesi = head.indexOf('ID Sesi'), iStatus = head.indexOf('Status'), iUpd = head.indexOf('Update Terakhir');
    var last = sh.getLastRow();
    var vals = sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
    for (var r = 0; r < vals.length; r++) {
      if (vals[r][iId] === itemId) {
        if (!isAdmin && String(vals[r][iUser]||'').toLowerCase() !== String(username||'').toLowerCase()) {
          return {ok:false, error:'Anda bukan pembuat temuan ini — tidak berwenang memverifikasi.'};
        }
        var rowNum = r + 2;
        var statusLama = iStatus > -1 ? vals[r][iStatus] : '';
        var newStatus = fields && fields['Status'];
        if (newStatus === 'Open' && !(fields['Catatan Verifikasi'] || '').trim()) {
          return {ok:false, error:'Catatan Verifikasi wajib diisi saat menolak.'};
        }
        for (var key in fields) {
          if (VERIFY_ALLOWED.indexOf(key) === -1) continue;
          var col = head.indexOf(key);
          if (col >= 0) sh.getRange(rowNum, col + 1).setValue(fields[key]);
        }
        if (iStatus > -1 && newStatus && newStatus !== statusLama) {
          _catatRiwayatStatus(itemId, vals[r][iSesi], statusLama, newStatus, (fields['Verifikator'] || username || 'Admin'));
          if (iUpd > -1) sh.getRange(rowNum, iUpd + 1).setValue(new Date().toISOString());
        }
        return {ok:true, id: itemId, status: newStatus};
      }
    }
    return {ok:false, error:'temuan tidak ditemukan'};
  } catch (e) { return {ok:false, error:String(e)}; }
}
function _verifyFinding(findingId, username, isAdmin, fields) {
  return _verifyGeneric(SHEET_TEMUAN, 'ID Temuan', findingId, username, isAdmin, fields);
}
function _verifySafetyFinding(safetyId, username, isAdmin, fields) {
  return _verifyGeneric(SHEET_SAFETY, 'ID Safety', safetyId, username, isAdmin, fields);
}


var CONFIG_FILE = 'config_master.json';
function _configFile(create) {
  var folder = _getFolder();
  var it = folder.getFilesByName(CONFIG_FILE);
  if (it.hasNext()) return it.next();
  if (create) return folder.createFile(CONFIG_FILE, '{}', 'application/json');
  return null;
}
function _readConfig() {
  var f = _configFile(false);
  if (!f) return null;
  try { return JSON.parse(f.getBlob().getDataAsString()); } catch (e) { return null; }
}
function _writeConfig(cfg) {
  var f = _configFile(true);
  f.setContent(JSON.stringify(cfg));
  return true;
}

// ---- fungsi bantuan umum ----
// ============================================================
//  (P-uid) FUNGSI AKUN ASESOR
// ============================================================
function _usersSheet() {
  var ss = _getSheet();
  return _tab(ss, SHEET_USERS, HEAD_USERS);
}
// (P-tl-pu) Cek apakah username boleh mengubah temuan milik PU tertentu.
// Caller tanpa username (admin, pakai password bersama) ATAU akun berrole 'asesor'
// selalu diizinkan (perilaku lama, tidak berubah). Hanya akun berrole 'tindaklanjut'
// yang dibatasi — WAJIB PU target sama persis dengan PU Ditugaskan di akunnya.
function _cekScopeTL(username, puTarget) {
  if (!username) return {ok:true};
  try {
    var sh = _usersSheet();
    var row = _findUserRow(sh, username);
    if (row < 0) return {ok:true}; // username tidak dikenali -> jangan blokir (fail-open untuk kompatibilitas lama)
    var vals = sh.getRange(row, 1, 1, HEAD_USERS.length).getValues()[0];
    var role = vals[7] || 'asesor', puAkun = vals[8] || '';
    if (role !== 'tindaklanjut') return {ok:true};
    if (puAkun !== (puTarget || '')) {
      return {ok:false, error:'Akun ini hanya berwenang menindaklanjuti temuan PU ' + puAkun + ', bukan ' + (puTarget || '(tidak diketahui)') + '.'};
    }
    return {ok:true};
  } catch (e) { return {ok:true}; } // gagal cek -> jangan blokir permintaan yang sah
}
// (P-verif-asesor) Akun berrole 'tindaklanjut' TIDAK BOLEH menutup (Close) temuan
// sendiri — keputusan Close sekarang di tangan asesor pembuat lewat "Temuan Saya"
// (lihat _verifyGeneric). Kalau TL coba kirim Status=Close, turunkan paksa jadi
// "Menunggu Verifikasi" di server (bukan cuma dipercaya dari UI client).
function _paksaMenungguJikaTL(fields, username) {
  if (!fields || fields['Status'] !== 'Close' || !username) return fields;
  try {
    var sh = _usersSheet();
    var row = _findUserRow(sh, username);
    if (row < 0) return fields;
    var role = sh.getRange(row, 8).getValue() || 'asesor';
    if (role === 'tindaklanjut') fields['Status'] = 'Menunggu Verifikasi';
  } catch (e) {}
  return fields;
}
// (P-tl-pu) Filter daftar temuan/safety agar akun berrole 'tindaklanjut' cuma menerima
// baris milik PU yang ditugaskan ke akunnya — bukan sekadar disembunyikan di tampilan.
// Caller tanpa username, atau akun berrole bukan 'tindaklanjut', menerima seluruh baris (perilaku lama).
function _filterByTLScope(rows, username) {
  if (!username) return rows;
  try {
    var sh = _usersSheet();
    var row = _findUserRow(sh, username);
    if (row < 0) return rows;
    var vals = sh.getRange(row, 1, 1, HEAD_USERS.length).getValues()[0];
    var role = vals[7] || 'asesor', puAkun = vals[8] || '';
    if (role !== 'tindaklanjut') return rows;
    return rows.filter(function (x) { return x['PU'] === puAkun; });
  } catch (e) { return rows; }
}
// (P-email-notif) Ambil email domain kantor asesor pemilik username tertentu dari
// tab Users (kolom 'Email', diisi manual oleh admin). Kosong/tidak ketemu -> ''.
function _getUserEmail(username) {
  if (!username) return '';
  try {
    var sh = _usersSheet();
    var row = _findUserRow(sh, username);
    if (row < 0) return '';
    var vals = sh.getRange(row, 1, 1, HEAD_USERS.length).getValues()[0];
    return vals[9] || ''; // kolom Email
  } catch (e) { return ''; }
}
// (P-email-notif) Kirim email notifikasi ke asesor pembuat temuan begitu status
// naik jadi "Menunggu Verifikasi" — dipanggil dari _updateTemuanFields /
// _updateSafetyFields saat Tim Tindak Lanjut selesai mengerjakan perbaikan.
// Terbungkus try/catch TOTAL (dipanggil dari dalam try/catch pemanggilnya juga) —
// kegagalan kirim email (kuota habis, dsb) TIDAK BOLEH menggagalkan update status
// itu sendiri, cuma tercatat di log Apps Script.
// Pengirim: akun Google pemilik project Apps Script ini (processengineeringptpl@gmail.com),
// otomatis lewat MailApp — tidak perlu konfigurasi tambahan.
// (P-email-notif) Fungsi TES MANUAL — jalankan langsung dari editor Apps Script
// (pilih "testKirimEmail" di dropdown sebelah tombol Run, lalu klik Run) untuk
// mengecek apakah MailApp bisa benar-benar mengirim email ke alamat di tab Users,
// TANPA perlu lewat alur update status TL. Ganti username di bawah sesuai akun
// yang mau dites (harus sudah ada isian kolom Email di tab Users).
function testKirimEmail() {
  var username = 'salsa'; // <- ganti sesuai username yang mau dites
  var email = _getUserEmail(username);
  if (!email) {
    Logger.log('Username "' + username + '" tidak ditemukan atau kolom Email-nya kosong di tab Users.');
    return 'GAGAL: username tidak ditemukan / email kosong';
  }
  try {
    MailApp.sendEmail({
      to: email,
      subject: 'Test Email — Assessment 5R',
      body: 'Ini email percobaan dari Apps Script Assessment 5R.\n\nKalau email ini sampai, berarti pengiriman email (MailApp) berfungsi normal dan tinggal pastikan alur update status TL sudah pakai versi deploy terbaru.'
    });
    Logger.log('Email test berhasil dikirim ke ' + email);
    return 'OK — email test dikirim ke ' + email;
  } catch (e) {
    Logger.log('Gagal kirim email test: ' + e);
    return 'GAGAL: ' + e;
  }
}
function _kirimEmailMenungguVerifikasi(jenis, itemId, pu, lokasi, areaOrLokasiTitik, kategori, deskripsi, asesorUsername) {
  try {
    var email = _getUserEmail(asesorUsername);
    if (!email) return; // asesor ini belum punya email terdaftar -> lewati diam-diam
    var judul = 'Perbaikan Temuan ' + (jenis === 'safety' ? 'Safety (K3)' : '5R') + ' Menunggu Verifikasi Anda';
    var isi =
      'Halo,\n\n' +
      'Tim Tindak Lanjut telah menyelesaikan perbaikan untuk temuan berikut dan menunggu verifikasi Anda:\n\n' +
      'PU         : ' + (pu || '-') + '\n' +
      'Lokasi     : ' + (lokasi || '-') + '\n' +
      (jenis === 'safety' ? 'Lokasi Titik: ' : 'Area       : ') + (areaOrLokasiTitik || '-') + '\n' +
      'Kategori   : ' + (kategori || '-') + '\n' +
      'Deskripsi  : ' + (deskripsi || '-') + '\n\n' +
      'Silakan buka menu "Temuan Saya" pada aplikasi Assessment 5R untuk memeriksa foto before/after ' +
      'dan memutuskan Setujui atau Tolak perbaikan ini.\n\n' +
      'ID ' + (jenis === 'safety' ? 'Safety' : 'Temuan') + ': ' + itemId + '\n\n' +
      'Email ini dikirim otomatis oleh sistem Assessment 5R, Direktorat Operasi — PT Pertamina Lubricants.';
    MailApp.sendEmail({ to: email, subject: judul, body: isi });
  } catch (e) { Logger.log('Gagal kirim email Menunggu Verifikasi untuk ' + itemId + ': ' + e); }
}
function _findUserRow(sh, username) {
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var usernames = sh.getRange(2, 1, last - 1, 1).getValues();
  for (var r = 0; r < usernames.length; r++) {
    if (String(usernames[r][0]).toLowerCase() === String(username).toLowerCase()) return r + 2;
  }
  return -1;
}
// Verifikasi login: cocokkan hash password, dan pastikan akun berstatus Aktif.
function _loginUser(username, passwordHash) {
  try {
    if (!username || !passwordHash) return {ok:false, error:'username dan password wajib diisi'};
    var sh = _usersSheet();
    var row = _findUserRow(sh, username);
    if (row < 0) return {ok:false, error:'Username tidak ditemukan'};
    var vals = sh.getRange(row, 1, 1, HEAD_USERS.length).getValues()[0];
    var usernameAsli = vals[0]; // (P-fix-case) username PERSIS seperti tersimpan di Users — jangan echo input mentah,
                                 // supaya 'Asesor Username' yang dicatat ke setiap sesi selalu konsisten hurufnya
                                 // walau orangnya ketik beda kapitalisasi tiap login (mis. "Arif" vs "arif").
    var namaLengkap = vals[1], storedHash = vals[2], aktif = vals[3];
    var role = vals[7] || 'asesor'; // baris lama (sebelum kolom ini ada) dianggap 'asesor'
    var puDitugaskan = vals[8] || '';
    if (aktif !== 'Ya') return {ok:false, error:'Akun ini telah dinonaktifkan. Hubungi admin.'};
    if (storedHash !== passwordHash) return {ok:false, error:'Password salah'};
    return {ok:true, username: usernameAsli, namaLengkap: namaLengkap || usernameAsli, role: role, puDitugaskan: puDitugaskan};
  } catch (e) { return {ok:false, error:String(e)}; }
}
// Admin mendaftarkan akun baru (asesor ATAU PIC Tindak Lanjut). Username harus unik.
function _registerUser(username, namaLengkap, passwordHash, dibuatOleh, role, puDitugaskan) {
  try {
    if (!username || !passwordHash) return {ok:false, error:'username dan password wajib diisi'};
    var sh = _usersSheet();
    if (_findUserRow(sh, username) > -1) return {ok:false, error:'Username sudah terdaftar, gunakan username lain'};
    var r = (role === 'tindaklanjut') ? 'tindaklanjut' : 'asesor';
    if (r === 'tindaklanjut' && !puDitugaskan) return {ok:false, error:'PU Ditugaskan wajib diisi untuk akun Tindak Lanjut'};
    sh.appendRow([username, namaLengkap || username, passwordHash, 'Ya', dibuatOleh || 'Admin', new Date().toISOString(), '', r, r === 'tindaklanjut' ? puDitugaskan : '']);
    return {ok:true, username: username};
  } catch (e) { return {ok:false, error:String(e)}; }
}
// Admin mengubah Role / PU Ditugaskan akun yang sudah ada (mis. promosikan asesor jadi PIC Tindak Lanjut).
function _setUserRole(username, role, puDitugaskan) {
  try {
    var sh = _usersSheet();
    var row = _findUserRow(sh, username);
    if (row < 0) return {ok:false, error:'Username tidak ditemukan'};
    var r = (role === 'tindaklanjut') ? 'tindaklanjut' : 'asesor';
    if (r === 'tindaklanjut' && !puDitugaskan) return {ok:false, error:'PU Ditugaskan wajib diisi untuk akun Tindak Lanjut'};
    sh.getRange(row, 8).setValue(r); // kolom Role
    sh.getRange(row, 9).setValue(r === 'tindaklanjut' ? puDitugaskan : ''); // kolom PU Ditugaskan
    return {ok:true, username: username, role: r, puDitugaskan: r === 'tindaklanjut' ? puDitugaskan : ''};
  } catch (e) { return {ok:false, error:String(e)}; }
}
// Admin mereset password akun asesor yang lupa password-nya.
function _resetUserPassword(username, passwordHash) {
  try {
    if (!username || !passwordHash) return {ok:false, error:'username dan password baru wajib diisi'};
    var sh = _usersSheet();
    var row = _findUserRow(sh, username);
    if (row < 0) return {ok:false, error:'Username tidak ditemukan'};
    sh.getRange(row, 3).setValue(passwordHash); // kolom Password Hash
    sh.getRange(row, 7).setValue(new Date().toISOString()); // kolom Direset Pada
    return {ok:true, username: username};
  } catch (e) { return {ok:false, error:String(e)}; }
}
// Admin mengaktifkan/menonaktifkan akun (tanpa menghapus barisnya — jejak tetap ada).
function _setUserActive(username, aktif) {
  try {
    var sh = _usersSheet();
    var row = _findUserRow(sh, username);
    if (row < 0) return {ok:false, error:'Username tidak ditemukan'};
    sh.getRange(row, 4).setValue(aktif ? 'Ya' : 'Tidak'); // kolom Aktif
    return {ok:true, username: username, aktif: aktif ? 'Ya' : 'Tidak'};
  } catch (e) { return {ok:false, error:String(e)}; }
}
// Daftar akun untuk ditampilkan di menu admin "Kelola Asesor" — TIDAK menyertakan
// Password Hash sama sekali, walau sudah di-hash, sebagai praktik keamanan berlapis.
function _listUsers() {
  var sh = _usersSheet();
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, HEAD_USERS.length).getValues();
  return vals.map(function(r){
    return {username: r[0], namaLengkap: r[1], aktif: r[3], dibuatOleh: r[4], dibuatPada: r[5], diresetPada: r[6],
            role: r[7] || 'asesor', puDitugaskan: r[8] || ''};
  });
}

function _getSheet() {
  if (SHEET_ID) return SpreadsheetApp.openById(SHEET_ID);
  var ss = SpreadsheetApp.create('Assesment 5R - Data');
  Logger.log('SHEET_ID baru: ' + ss.getId());
  return ss;
}
function _getFolder() {
  if (FOLDER_ID) return DriveApp.getFolderById(FOLDER_ID);
  var f = DriveApp.createFolder('Assesment 5R - Foto');
  Logger.log('FOLDER_ID baru: ' + f.getId());
  return f;
}
// _tab: membuat tab apabila belum ada; apabila tab sudah ada namun header-nya
// belum lengkap (misalnya belum memiliki kolom Tahun/Jenis/Penyebab/Berulang),
// kolom yang belum ada akan ditambahkan secara otomatis di ujung kanan.
function _tab(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
    return sh;
  }
  var lastCol = Math.max(sh.getLastColumn(), 1);
  var cur = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  var changed = false;
  for (var i = 0; i < headers.length; i++) {
    if (cur.indexOf(headers[i]) === -1) {
      cur.push(headers[i]);
      sh.getRange(1, cur.length).setValue(headers[i]);
      changed = true;
    }
  }
  if (changed) sh.setFrozenRows(1);
  return sh;
}
function _countPhotos(photos) {
  var n = 0; if (!photos) return 0;
  for (var k in photos) n += (photos[k]||[]).length;
  return n;
}
function _savePhotos(photos, folder) {
  for (var key in photos) {
    var arr = photos[key] || [];
    for (var i = 0; i < arr.length; i++) {
      var dataUrl = arr[i];
      var m = /^data:(image\/\w+);base64,(.+)$/.exec(dataUrl);
      if (!m) continue;
      var blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1],
                  key.replace(/[^\w]/g,'_') + '_' + (i+1) + '.' + m[1].split('/')[1]);
      folder.createFile(blob);
    }
  }
}
function _json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ============================================================
//  BOOTSTRAP DATABASE BARU (untuk migrasi ke akun Google lain)
// ============================================================
// Di akun Google BARU: buat project Apps Script baru, tempel code.gs ini,
// KOSONGKAN SHEET_ID dan FOLDER_ID di atas (jadi '' keduanya), Save, lalu
// Run fungsi ini SEKALI. Ia membuat Spreadsheet + Folder + seluruh tab, dan
// mencetak ID keduanya di Execution log. Salin ID itu ke konstanta SHEET_ID
// & FOLDER_ID, Save lagi, baru Deploy sebagai Web App.
function bootstrapDatabase() {
  var log = [];
  var ss;
  if (SHEET_ID) { ss = SpreadsheetApp.openById(SHEET_ID); log.push('Pakai Spreadsheet yang sudah ada: ' + ss.getName()); }
  else { ss = SpreadsheetApp.create('Assesment 5R - Data'); log.push('SHEET_ID BARU  = ' + ss.getId()); }

  _tab(ss, SHEET_DATA, HEAD_DATA);
  _tab(ss, SHEET_DETAIL, HEAD_DETAIL);
  _tab(ss, SHEET_TEMUAN, HEAD_TEMUAN);
  _tab(ss, SHEET_SAFETY, HEAD_SAFETY);
  _tab(ss, SHEET_RIWAYAT, HEAD_RIWAYAT);
  _tab(ss, SHEET_USERS, HEAD_USERS);
  log.push('6 tab + header dibuat/diselaraskan.');

  var folder;
  if (FOLDER_ID) { folder = DriveApp.getFolderById(FOLDER_ID); log.push('Pakai Folder yang sudah ada: ' + folder.getName()); }
  else { folder = DriveApp.createFolder('Assesment 5R - Foto'); log.push('FOLDER_ID BARU = ' + folder.getId()); }

  // Sheet1 kosong bawaan Google — hapus bila ada
  var def = ss.getSheetByName('Sheet1') || ss.getSheetByName('Sheet 1');
  if (def && ss.getSheets().length > 1) { ss.deleteSheet(def); log.push('Sheet1 bawaan dihapus.'); }

  Logger.log(log.join('\n'));
  return log.join('\n');
}

// ============================================================
//  RINGKASAN NILAI PER PU (Mid/End/Final) — jalankan MANUAL dari editor
// ============================================================
// Membuat/menyegarkan tab "Ringkasan" berisi rata-rata Nilai Akhir untuk
// Mid Year & End Year (dibaca dari tab Assessment), lalu Final = blending
// sesuai bobot di Kelola Formulir (fallback 35/65 kalau belum pernah diatur).
// Dua bagian: rekap PER LOKASI dulu, baru rekap PER PU (rata-rata semua
// lokasi PU itu) di bawahnya. Kolom Target & Capaian(%) diambil sebagai
// SNAPSHOT (nilai statis, bukan formula) dari config_master.json — target
// aslinya tetap dikelola & diubah lewat Admin app (Kelola Formulir > Target
// Nilai), tab ini murni untuk DILIHAT, bukan diedit manual.
// Aman dijalankan berkali-kali — isi lama ditimpa ulang.
// Filter Tahun/Jenis di B1/B2 bisa diubah manual, formula Mid/End/Final ikut kesesuaikan
// (Target & Capaian tidak ikut filter itu — murni snapshot config saat fungsi dijalankan).
function buatRingkasanNilai() {
  var ss = _getSheet();
  var sh = ss.getSheetByName('Ringkasan');
  if (sh) ss.deleteSheet(sh);
  sh = ss.insertSheet('Ringkasan');

  var cfg = _readConfig() || {};
  var w = cfg.weights || { midYear: 35, endYear: 65 };
  var targets = cfg.targets || {}; // key: "PU::Lokasi" -> angka target

  // ---- daftar kombinasi PU+Lokasi unik, dan daftar PU unik, dari tab Assessment ----
  var src = ss.getSheetByName(SHEET_DATA);
  var combos = [], pus = [];
  if (src && src.getLastRow() > 1) {
    var iPu = HEAD_DATA.indexOf('PU'), iLoc = HEAD_DATA.indexOf('Lokasi');
    var vals = src.getRange(2, 1, src.getLastRow() - 1, src.getLastColumn()).getValues();
    var seenCombo = {}, seenPu = {};
    vals.forEach(function (r) {
      var pu = String(r[iPu] || '').trim();
      var loc = String(r[iLoc] || '').trim();
      if (pu && loc) {
        var key = pu + '||' + loc;
        if (!seenCombo[key]) { seenCombo[key] = true; combos.push({ pu: pu, loc: loc }); }
      }
      if (pu && !seenPu[pu]) { seenPu[pu] = true; pus.push(pu); }
    });
    combos.sort(function (a, b) { return a.pu === b.pu ? a.loc.localeCompare(b.loc) : a.pu.localeCompare(b.pu); });
    pus.sort();
  }

  // ---- header & sel filter ----
  sh.getRange('A1').setValue('Tahun filter').setFontWeight('bold');
  sh.getRange('B1').setValue(new Date().getFullYear());
  sh.getRange('A2').setValue('Jenis filter').setFontWeight('bold');
  sh.getRange('B2').setValue('Resmi');
  sh.getRange('A3').setValue('Bobot Mid (%)').setFontWeight('bold');
  sh.getRange('B3').setValue(w.midYear || 35);
  sh.getRange('A4').setValue('Bobot End (%)').setFontWeight('bold');
  sh.getRange('B4').setValue(w.endYear || 65);

  var tab = "'" + SHEET_DATA + "'"; // nama tab di-quote biar aman kalau ada spasi

  // ---- styling filter cells (label muted, biar senada sama Dashboard) ----
  sh.getRange('A1:A4').setFontColor(DASH_COLOR.muted);
  sh.getRange('B1:B4').setBackground('#ffffff').setBorder(true, true, true, true, false, false, DASH_COLOR.line, SpreadsheetApp.BorderStyle.SOLID);

  // ============================================================
  //  BAGIAN 1: REKAP PER LOKASI
  // ============================================================
  var locTitleRow = 6;
  sh.getRange(locTitleRow, 1, 1, 7).merge()
    .setValue('PER LOKASI')
    .setBackground(DASH_COLOR.dark).setFontColor('#ffffff')
    .setFontWeight('bold').setFontSize(11).setHorizontalAlignment('left')
    .setBorder(true, true, false, true, false, false, DASH_COLOR.dark, SpreadsheetApp.BorderStyle.SOLID);
  sh.setRowHeight(locTitleRow, 24);
  var locHeaderRow = locTitleRow + 1;
  sh.getRange(locHeaderRow, 1, 1, 7).setValues([['PU', 'Lokasi', 'Mid', 'End', 'Final', 'Target', 'Capaian (%)']])
    .setBackground(DASH_COLOR.mid).setFontColor('#ffffff').setFontWeight('bold')
    .setHorizontalAlignment('center');
  // Simpan target per-lokasi yang dipakai, dipetakan lewat baris, untuk dipakai
  // ulang menghitung Target rata-rata per PU di Bagian 2 (meniru targetPU() di app.js:
  // rata-rata target lokasi yang > 0 saja).
  var targetByPu = {}; // { pu: [target1, target2, ...] (hanya yang > 0) }
  var locCapaiCells = [];
  combos.forEach(function (c, i) {
    var row = locHeaderRow + 1 + i;
    var tVal = Number(targets[c.pu + '::' + c.loc]) || 0;
    if (tVal > 0) { (targetByPu[c.pu] = targetByPu[c.pu] || []).push(tVal); }
    sh.getRange(row, 1).setValue(c.pu);
    sh.getRange(row, 2).setValue(c.loc);
    sh.getRange(row, 3).setFormula(
      '=IFERROR(AVERAGEIFS(' + tab + '!J:J,' + tab + '!E:E,A' + row + ',' + tab + '!F:F,B' + row + ',' + tab + '!G:G,"Mid*",' + tab + '!N:N,$B$1,' + tab + '!O:O,$B$2),0)'
    );
    sh.getRange(row, 4).setFormula(
      '=IFERROR(AVERAGEIFS(' + tab + '!J:J,' + tab + '!E:E,A' + row + ',' + tab + '!F:F,B' + row + ',' + tab + '!G:G,"End*",' + tab + '!N:N,$B$1,' + tab + '!O:O,$B$2),0)'
    );
    sh.getRange(row, 5).setFormula(
      '=IF(AND(C' + row + '>0,D' + row + '>0),C' + row + '*$B$3/100+D' + row + '*$B$4/100,IF(D' + row + '>0,D' + row + '*$B$4/100,C' + row + '*$B$3/100))'
    );
    sh.getRange(row, 6).setValue(tVal || '');
    if (tVal > 0) {
      sh.getRange(row, 7).setFormula('=IFERROR(ROUND(E' + row + '/F' + row + '*100,1),"")');
      locCapaiCells.push(sh.getRange(row, 7));
    }
    sh.getRange(row, 1, 1, 7).setBackground(i % 2 === 1 ? DASH_COLOR.bg : '#ffffff');
  });
  var locLastDataRow = locHeaderRow + combos.length;
  sh.getRange(locHeaderRow, 1, combos.length + 1, 7)
    .setBorder(true, true, true, true, true, true, DASH_COLOR.line, SpreadsheetApp.BorderStyle.SOLID)
    .setVerticalAlignment('middle');
  sh.getRange(locHeaderRow + 1, 3, combos.length, 5).setHorizontalAlignment('center');

  // ============================================================
  //  BAGIAN 2: REKAP PER PU (rata-rata seluruh lokasi PU tsb)
  // ============================================================
  var puTitleRow = locLastDataRow + 3; // jeda 2 baris kosong dari tabel Lokasi
  sh.getRange(puTitleRow, 1, 1, 6).merge()
    .setValue('PER PU')
    .setBackground(DASH_COLOR.dark).setFontColor('#ffffff')
    .setFontWeight('bold').setFontSize(11).setHorizontalAlignment('left')
    .setBorder(true, true, false, true, false, false, DASH_COLOR.dark, SpreadsheetApp.BorderStyle.SOLID);
  sh.setRowHeight(puTitleRow, 24);
  var puHeaderRow = puTitleRow + 1;
  sh.getRange(puHeaderRow, 1, 1, 6).setValues([['PU', 'Mid', 'End', 'Final', 'Target', 'Capaian (%)']])
    .setBackground(DASH_COLOR.mid).setFontColor('#ffffff').setFontWeight('bold')
    .setHorizontalAlignment('center');
  var puCapaiCells = [];
  pus.forEach(function (pu, i) {
    var row = puHeaderRow + 1 + i;
    var tArr = targetByPu[pu] || [];
    var tPu = tArr.length ? (tArr.reduce(function (a, b) { return a + b; }, 0) / tArr.length) : 0;
    sh.getRange(row, 1).setValue(pu);
    sh.getRange(row, 2).setFormula(
      '=IFERROR(AVERAGEIFS(' + tab + '!J:J,' + tab + '!E:E,A' + row + ',' + tab + '!G:G,"Mid*",' + tab + '!N:N,$B$1,' + tab + '!O:O,$B$2),0)'
    );
    sh.getRange(row, 3).setFormula(
      '=IFERROR(AVERAGEIFS(' + tab + '!J:J,' + tab + '!E:E,A' + row + ',' + tab + '!G:G,"End*",' + tab + '!N:N,$B$1,' + tab + '!O:O,$B$2),0)'
    );
    sh.getRange(row, 4).setFormula(
      '=IF(AND(B' + row + '>0,C' + row + '>0),B' + row + '*$B$3/100+C' + row + '*$B$4/100,IF(C' + row + '>0,C' + row + '*$B$4/100,B' + row + '*$B$3/100))'
    );
    sh.getRange(row, 5).setValue(tPu ? Math.round(tPu * 100) / 100 : '');
    if (tPu > 0) {
      sh.getRange(row, 6).setFormula('=IFERROR(ROUND(D' + row + '/E' + row + '*100,1),"")');
      puCapaiCells.push(sh.getRange(row, 6));
    }
    sh.getRange(row, 1, 1, 6).setBackground(i % 2 === 1 ? DASH_COLOR.bg : '#ffffff');
  });
  sh.getRange(puHeaderRow, 1, pus.length + 1, 6)
    .setBorder(true, true, true, true, true, true, DASH_COLOR.line, SpreadsheetApp.BorderStyle.SOLID)
    .setVerticalAlignment('middle');
  sh.getRange(puHeaderRow + 1, 2, pus.length, 5).setHorizontalAlignment('center');

  // ---- conditional formatting Capaian% (merah <80, amber 80-99.9, hijau >=100) ----
  var allCapaiCells = locCapaiCells.concat(puCapaiCells);
  if (allCapaiCells.length) {
    var rules = sh.getConditionalFormatRules();
    rules.push(SpreadsheetApp.newConditionalFormatRule()
      .whenNumberLessThan(80).setBackground('#FBEEEC').setFontColor(DASH_COLOR.red)
      .setRanges(allCapaiCells).build());
    rules.push(SpreadsheetApp.newConditionalFormatRule()
      .whenNumberBetween(80, 99.999).setBackground('#FEF9EC').setFontColor('#9A6B00')
      .setRanges(allCapaiCells).build());
    rules.push(SpreadsheetApp.newConditionalFormatRule()
      .whenNumberGreaterThanOrEqualTo(100).setBackground('#EAF5EC').setFontColor(DASH_COLOR.mid)
      .setRanges(allCapaiCells).build());
    sh.setConditionalFormatRules(rules);
  }

  sh.setFrozenRows(locHeaderRow);
  sh.autoResizeColumns(1, 7);
  Logger.log('Ringkasan dibuat: ' + combos.length + ' lokasi, ' + pus.length + ' PU (target diambil dari config_master.json)');
  return 'OK — ' + combos.length + ' lokasi, ' + pus.length + ' PU: ' + pus.join(', ');
}

// ============================================================
//  DASHBOARD VISUAL — KPI card, tabel Per PU, radar 5R Mid vs End — MANUAL
// ============================================================
// Tab TERPISAH dari "Ringkasan" ('Dashboard'), murni tampilan visual untuk
// analisis cepat: KPI card (Nasional + per PU) dengan warna traffic-light
// sesuai capaian target, tabel Per PU rapi, dan radar chart 5R (Ringkas/
// Rapi/Resik/Rawat/Rajin) membandingkan Mid Year vs End Year per PU.
// Filter Tahun/Jenis ada di B4/B5 — ubah kapan saja, seluruh formula ikut
// menyesuaikan (radar TIDAK ikut menyesuaikan otomatis karena datanya statis
// snapshot saat fungsi dijalankan — jalankan ulang fungsi ini kalau filter
// tahun/jenis berubah dan mau radar ikut update).
// Target diambil snapshot dari config_master.json (sama seperti di Ringkasan)
// — tetap diubah lewat Admin app > Kelola Formulir > Target Nilai, BUKAN di sini.
// Palet warna disamakan dengan tampilan app (hijau tua Pertamina Lubricants).
var DASH_COLOR = {
  dark: '#0B3D2E', mid: '#1E7A5A', lime: '#39B54A',
  amber: '#E8A317', red: '#C0392B', bg: '#EEF1EE',
  line: '#D6DED8', muted: '#6B7A72'
};
var DASH_ASPEK = ['Ringkas', 'Rapi', 'Resik', 'Rawat', 'Rajin'];

// Dipanggil otomatis dari doPost (setiap kali config di-sinkronkan admin ATAU sesi
// assessment baru berhasil disimpan) supaya tab Ringkasan & Dashboard SELALU
// up-to-date tanpa perlu dijalankan manual dari editor lagi. Dibungkus try/catch
// SENGAJA — kalau bagian regenerasi tabel/chart ini gagal karena sebab apa pun,
// respons sync ke app.js (asesor/admin) TETAP berhasil; error-nya cuma tercatat
// di log, tidak menggagalkan permintaan yang sedang diproses.
function _refreshRingkasanDashboard() {
  try { buatRingkasanNilai(); } catch (e) { Logger.log('Auto-refresh Ringkasan gagal: ' + e); }
  try { buatDashboard(); } catch (e) { Logger.log('Auto-refresh Dashboard gagal: ' + e); }
  // Ringkasan Temuan/Safety pakai formula live — cukup buat sekali bila tab belum ada
  try {
    var _ss = _getSheet();
    if (!_ss.getSheetByName('Ringkasan Temuan') || !_ss.getSheetByName('Ringkasan Safety')) {
      buatRingkasanTemuan();
    }
  } catch (e) { Logger.log('Setup Ringkasan Temuan gagal: ' + e); }
}

// Jalankan SEKALI (dari editor, pilih fungsi ini di dropdown) SEBELUM buatDashboard()
// pertama kali dipakai, KALAU sudah ada data lama di tab Assessment/Detail dari
// sebelum kolom 'Periode' ditambahkan. Mengisi kolom Periode di tab Detail dengan
// mencocokkan ID Sesi ke tab Assessment (yang Periode-nya sudah ada dari awal).
// Aman dijalankan berkali-kali (idempoten) — baris yang Periode-nya sudah terisi dilewati.
function backfillPeriodeDetail() {
  var ss = _getSheet();
  var shA = ss.getSheetByName(SHEET_DATA);
  var shD = ss.getSheetByName(SHEET_DETAIL);
  if (!shA || !shD) return 'Tab Assessment/Detail belum ada';
  _tab(ss, SHEET_DETAIL, HEAD_DETAIL); // pastikan kolom Periode sudah ada

  var lastA = shA.getLastRow();
  if (lastA < 2) return 'Tab Assessment kosong, tidak ada yang bisa di-backfill';
  var headA = shA.getRange(1, 1, 1, shA.getLastColumn()).getValues()[0];
  var iIdA = headA.indexOf('ID Sesi'), iPerA = headA.indexOf('Periode');
  var valsA = shA.getRange(2, 1, lastA - 1, shA.getLastColumn()).getValues();
  var periodeBySesi = {};
  valsA.forEach(function (r) { periodeBySesi[r[iIdA]] = r[iPerA] || ''; });

  var lastD = shD.getLastRow();
  if (lastD < 2) return 'Tab Detail kosong, tidak ada yang bisa di-backfill';
  var headD = shD.getRange(1, 1, 1, shD.getLastColumn()).getValues()[0];
  var iIdD = headD.indexOf('ID Sesi'), iPerD = headD.indexOf('Periode');
  var rngD = shD.getRange(2, 1, lastD - 1, shD.getLastColumn());
  var valsD = rngD.getValues();
  var filled = 0;
  for (var r = 0; r < valsD.length; r++) {
    if (valsD[r][iPerD]) continue; // sudah terisi, lewati
    var per = periodeBySesi[valsD[r][iIdD]];
    if (per) { valsD[r][iPerD] = per; filled++; }
  }
  rngD.setValues(valsD);
  Logger.log('Backfill Periode di tab Detail: ' + filled + ' baris terisi dari ' + valsD.length + ' baris total.');
  return 'OK — ' + filled + ' baris Detail terisi Periode-nya.';
}

function buatDashboard() {
  var ss = _getSheet();
  var old = ss.getSheetByName('Dashboard');
  if (old) ss.deleteSheet(old);
  var sh = ss.insertSheet('Dashboard', 0); // taruh di paling depan (tab pertama)
  sh.setTabColor(DASH_COLOR.dark);

  var cfg = _readConfig() || {};
  var w = cfg.weights || { midYear: 35, endYear: 65 };
  var wMid = Number(w.midYear) || 35, wEnd = Number(w.endYear) || 65;
  var targets = cfg.targets || {};

  // ---- daftar PU unik dari tab Assessment ----
  var src = ss.getSheetByName(SHEET_DATA);
  var pus = [];
  if (src && src.getLastRow() > 1) {
    var iPu = HEAD_DATA.indexOf('PU');
    var vals = src.getRange(2, iPu + 1, src.getLastRow() - 1, 1).getValues();
    var seen = {};
    vals.forEach(function (r) {
      var pu = String(r[0] || '').trim();
      if (pu && !seen[pu]) { seen[pu] = true; pus.push(pu); }
    });
    pus.sort();
  }

  var tabA = "'" + SHEET_DATA + "'";
  var tabD = "'" + SHEET_DETAIL + "'";
  var nCards = pus.length + 1; // +1 kartu Nasional
  var totalCols = Math.max(9, nCards * 3);

  // ============================================================
  //  JUDUL
  // ============================================================
  sh.getRange(1, 1, 1, totalCols).merge()
    .setValue('DASHBOARD NILAI ASSESSMENT 5R')
    .setBackground(DASH_COLOR.dark).setFontColor('#ffffff')
    .setFontWeight('bold').setFontSize(16)
    .setHorizontalAlignment('center').setVerticalAlignment('middle');
  sh.setRowHeight(1, 36);
  sh.getRange(2, 1, 1, totalCols).merge()
    .setValue('Direktorat Operasi — PT Pertamina Lubricants · diperbarui ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'GMT+7', 'dd MMM yyyy HH:mm'))
    .setBackground(DASH_COLOR.mid).setFontColor('#ffffff')
    .setFontStyle('italic').setFontSize(9).setHorizontalAlignment('center');
  sh.setRowHeight(2, 22);

  sh.getRange('A4').setValue('Tahun filter').setFontWeight('bold').setFontColor(DASH_COLOR.muted);
  sh.getRange('B4').setValue(new Date().getFullYear());
  sh.getRange('A5').setValue('Jenis filter').setFontWeight('bold').setFontColor(DASH_COLOR.muted);
  sh.getRange('B5').setValue('Resmi');

  // ============================================================
  //  KPI CARD: NASIONAL + PER PU
  // ============================================================
  var rTitle = 7, rValue = 8, rTarget = 9, rCapai = 10;
  var cw = 3; // lebar tiap kartu, dalam kolom
  var finalCellAddr = []; // kumpulan alamat cell Final tiap PU (buat hitung Nasional)
  var capaiCells = []; // kumpulan Range Capaian% (buat conditional formatting)

  pus.forEach(function (pu, i) {
    var c0 = 1 + (i + 1) * cw; // geser 1 slot ke kanan, slot pertama buat Nasional
    var rTitleRange = sh.getRange(rTitle, c0, 1, cw).merge();
    rTitleRange.setValue(pu).setBackground(DASH_COLOR.dark).setFontColor('#ffffff')
      .setFontWeight('bold').setFontSize(10).setHorizontalAlignment('center');

    var valRange = sh.getRange(rValue, c0, 1, cw).merge();
    var mF = 'IFERROR(AVERAGEIFS(' + tabA + '!J:J,' + tabA + '!E:E,"' + pu + '",' + tabA + '!G:G,"Mid*",' + tabA + '!N:N,$B$4,' + tabA + '!O:O,$B$5),0)';
    var eF = 'IFERROR(AVERAGEIFS(' + tabA + '!J:J,' + tabA + '!E:E,"' + pu + '",' + tabA + '!G:G,"End*",' + tabA + '!N:N,$B$4,' + tabA + '!O:O,$B$5),0)';
    valRange.setFormula('=ROUND(IF(AND(' + mF + '>0,' + eF + '>0),' + mF + '*' + wMid + '/100+' + eF + '*' + wEnd + '/100,IF(' + eF + '>0,' + eF + '*' + wEnd + '/100,' + mF + '*' + wMid + '/100)),2)');
    valRange.setFontSize(22).setFontWeight('bold').setHorizontalAlignment('center')
      .setBackground('#ffffff').setBorder(true, true, false, true, false, false, DASH_COLOR.line, SpreadsheetApp.BorderStyle.SOLID);
    finalCellAddr.push(valRange.getCell(1, 1).getA1Notation());

    var tArr = Object.keys(targets).filter(function (k) { return k.indexOf(pu + '::') === 0; })
      .map(function (k) { return Number(targets[k]) || 0; }).filter(function (v) { return v > 0; });
    var tPu = tArr.length ? Math.round((tArr.reduce(function (a, b) { return a + b; }, 0) / tArr.length) * 100) / 100 : 0;

    var tgtRange = sh.getRange(rTarget, c0, 1, cw).merge();
    tgtRange.setValue(tPu > 0 ? ('Target: ' + tPu) : 'Target belum diatur')
      .setFontSize(9).setFontColor(DASH_COLOR.muted).setHorizontalAlignment('center')
      .setBackground('#ffffff').setBorder(false, true, false, true, false, false, DASH_COLOR.line, SpreadsheetApp.BorderStyle.SOLID);

    var capRange = sh.getRange(rCapai, c0, 1, cw).merge();
    if (tPu > 0) {
      capRange.setFormula('=ROUND(' + valRange.getCell(1, 1).getA1Notation() + '/' + tPu + '*100,1)&"% capaian"');
      capaiCells.push(sh.getRange(rCapai, c0)); // sel angka mentahnya sebenarnya teks gabungan — lihat catatan di bawah
    } else {
      capRange.setValue('—');
    }
    capRange.setFontSize(10).setFontWeight('bold').setHorizontalAlignment('center')
      .setBackground('#ffffff').setBorder(false, true, true, true, false, false, DASH_COLOR.line, SpreadsheetApp.BorderStyle.SOLID);
  });

  // ---- kartu NASIONAL (kolom paling kiri, dihitung dari rata-rata semua kartu PU) ----
  var nc0 = 1;
  sh.getRange(rTitle, nc0, 1, cw).merge().setValue('NASIONAL')
    .setBackground(DASH_COLOR.lime).setFontColor('#ffffff')
    .setFontWeight('bold').setFontSize(10).setHorizontalAlignment('center');
  var nasValRange = sh.getRange(rValue, nc0, 1, cw).merge();
  if (finalCellAddr.length) {
    nasValRange.setFormula('=ROUND(AVERAGE(' + finalCellAddr.join(',') + '),2)');
  } else {
    nasValRange.setValue(0);
  }
  nasValRange.setFontSize(24).setFontWeight('bold').setHorizontalAlignment('center')
    .setBackground('#ffffff').setBorder(true, true, false, true, false, false, DASH_COLOR.lime, SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  sh.getRange(rTarget, nc0, 1, cw).merge().setValue('Rata-rata seluruh PU')
    .setFontSize(9).setFontColor(DASH_COLOR.muted).setHorizontalAlignment('center')
    .setBackground('#ffffff').setBorder(false, true, false, true, false, false, DASH_COLOR.lime, SpreadsheetApp.BorderStyle.SOLID_MEDIUM);
  sh.getRange(rCapai, nc0, 1, cw).merge().setValue('')
    .setBackground('#ffffff').setBorder(false, true, true, true, false, false, DASH_COLOR.lime, SpreadsheetApp.BorderStyle.SOLID_MEDIUM);

  sh.setRowHeights(rTitle, 4, 24);
  sh.setRowHeight(rValue, 32);

  // ============================================================
  //  TABEL PER PU (rapi, header hijau tua + zebra striping)
  // ============================================================
  var tblTitleRow = rCapai + 3;
  sh.getRange(tblTitleRow, 1).setValue('RINGKASAN PER PU').setFontWeight('bold').setFontSize(12).setFontColor(DASH_COLOR.dark);
  var tblHeaderRow = tblTitleRow + 1;
  var tblHeader = ['PU', 'Mid', 'End', 'Final', 'Target', 'Capaian (%)'];
  sh.getRange(tblHeaderRow, 1, 1, tblHeader.length).setValues([tblHeader])
    .setBackground(DASH_COLOR.dark).setFontColor('#ffffff').setFontWeight('bold');
  var capaianNumCells = [];
  pus.forEach(function (pu, i) {
    var row = tblHeaderRow + 1 + i;
    var mF = 'IFERROR(AVERAGEIFS(' + tabA + '!J:J,' + tabA + '!E:E,A' + row + ',' + tabA + '!G:G,"Mid*",' + tabA + '!N:N,$B$4,' + tabA + '!O:O,$B$5),0)';
    var eF = 'IFERROR(AVERAGEIFS(' + tabA + '!J:J,' + tabA + '!E:E,A' + row + ',' + tabA + '!G:G,"End*",' + tabA + '!N:N,$B$4,' + tabA + '!O:O,$B$5),0)';
    sh.getRange(row, 1).setValue(pu);
    sh.getRange(row, 2).setFormula('=ROUND(' + mF + ',2)');
    sh.getRange(row, 3).setFormula('=ROUND(' + eF + ',2)');
    sh.getRange(row, 4).setFormula('=ROUND(IF(AND(B' + row + '>0,C' + row + '>0),B' + row + '*' + wMid + '/100+C' + row + '*' + wEnd + '/100,IF(C' + row + '>0,C' + row + '*' + wEnd + '/100,B' + row + '*' + wMid + '/100)),2)');
    var tArr = Object.keys(targets).filter(function (k) { return k.indexOf(pu + '::') === 0; })
      .map(function (k) { return Number(targets[k]) || 0; }).filter(function (v) { return v > 0; });
    var tPu = tArr.length ? Math.round((tArr.reduce(function (a, b) { return a + b; }, 0) / tArr.length) * 100) / 100 : 0;
    sh.getRange(row, 5).setValue(tPu || '');
    if (tPu > 0) {
      sh.getRange(row, 6).setFormula('=ROUND(D' + row + '/' + tPu + '*100,1)');
      capaianNumCells.push(sh.getRange(row, 6));
    }
    if (i % 2 === 1) sh.getRange(row, 1, 1, tblHeader.length).setBackground(DASH_COLOR.bg);
  });
  sh.getRange(tblHeaderRow, 1, pus.length + 1, tblHeader.length)
    .setBorder(true, true, true, true, true, true, DASH_COLOR.line, SpreadsheetApp.BorderStyle.SOLID);

  // conditional formatting: Capaian% -> merah <80, amber 80-99.9, hijau >=100
  if (capaianNumCells.length) {
    var rules = sh.getConditionalFormatRules();
    rules.push(SpreadsheetApp.newConditionalFormatRule()
      .whenNumberLessThan(80).setBackground('#FBEEEC').setFontColor(DASH_COLOR.red)
      .setRanges(capaianNumCells).build());
    rules.push(SpreadsheetApp.newConditionalFormatRule()
      .whenNumberBetween(80, 99.999).setBackground('#FEF9EC').setFontColor('#9A6B00')
      .setRanges(capaianNumCells).build());
    rules.push(SpreadsheetApp.newConditionalFormatRule()
      .whenNumberGreaterThanOrEqualTo(100).setBackground('#EAF5EC').setFontColor(DASH_COLOR.mid)
      .setRanges(capaianNumCells).build());
    sh.setConditionalFormatRules(rules);
  }

  // ============================================================
  //  DATA PENDUKUNG RADAR (zona terpisah, jangan dihapus) + CHART
  // ============================================================
  var dataZoneRow = tblHeaderRow + pus.length + 4;
  sh.getRange(dataZoneRow, 1).setValue('DATA PENDUKUNG RADAR — JANGAN DIHAPUS/DIUBAH (dipakai chart di atas)')
    .setFontStyle('italic').setFontColor(DASH_COLOR.muted).setFontSize(9);

  var chartAnchorRow = tblHeaderRow + pus.length + 3; // radar dimulai sejajar area setelah tabel
  var chartsPerRow = 2, chartW = 420, chartH = 260;
  var blockRow = dataZoneRow + 2;

  pus.forEach(function (pu, i) {
    // ---- tabel data kecil: Aspek | Mid | End ----
    var hdrRow = blockRow;
    sh.getRange(hdrRow, 1, 1, 3).setValues([['Aspek (' + pu + ')', 'Mid', 'End']]).setFontWeight('bold').setFontSize(9);
    DASH_ASPEK.forEach(function (asp, j) {
      var row = hdrRow + 1 + j;
      sh.getRange(row, 1).setValue(asp);
      sh.getRange(row, 2).setFormula(
        '=IFERROR(AVERAGEIFS(' + tabD + '!I:I,' + tabD + '!B:B,"' + pu + '",' + tabD + '!E:E,"' + asp + '",' + tabD + '!J:J,$B$4,' + tabD + '!K:K,$B$5,' + tabD + '!L:L,"Mid*"),0)'
      );
      sh.getRange(row, 3).setFormula(
        '=IFERROR(AVERAGEIFS(' + tabD + '!I:I,' + tabD + '!B:B,"' + pu + '",' + tabD + '!E:E,"' + asp + '",' + tabD + '!J:J,$B$4,' + tabD + '!K:K,$B$5,' + tabD + '!L:L,"End*"),0)'
      );
    });
    var dataRange = sh.getRange(hdrRow, 1, 6, 3);

    // ---- radar chart ----
    var chart = sh.newChart()
      .setChartType(Charts.ChartType.RADAR)
      .addRange(dataRange)
      .setOption('title', 'Radar 5R — ' + pu + ' (Mid vs End)')
      .setOption('titleTextStyle', { color: DASH_COLOR.dark, fontSize: 12, bold: true })
      .setOption('colors', [DASH_COLOR.amber, DASH_COLOR.mid])
      .setOption('width', chartW).setOption('height', chartH)
      .setPosition(chartAnchorRow + Math.floor(i / chartsPerRow) * 15, 1 + (i % chartsPerRow) * 6, 0, 0)
      .build();
    sh.insertChart(chart);

    blockRow = hdrRow + 7; // jeda 1 baris antar blok data PU berikutnya
  });

  sh.autoResizeColumns(1, totalCols);
  Logger.log('Dashboard dibuat: ' + pus.length + ' PU, ' + pus.length + ' radar chart.');
  return 'OK — Dashboard dibuat untuk ' + pus.length + ' PU: ' + pus.join(', ');
}

// ============================================================
//  PEMBERSIHAN DATA (jalankan MANUAL dari editor — TIDAK otomatis)
// ============================================================
// cleanseData(): HAPUS SELURUH baris data assessment/temuan/detail/safety/riwayat
// (header baris 1 dipertahankan) + buang semua subfolder foto ke Trash Drive.
// TIDAK menyentuh: tab Users, file config_master.json (form induk), header.
// Foto masuk Trash Drive (bisa dipulihkan ±30 hari) — kosongkan Trash manual bila yakin.
function cleanseData() {
  var ss = _getSheet();
  var tabs = [SHEET_DATA, SHEET_DETAIL, SHEET_TEMUAN, SHEET_SAFETY, SHEET_RIWAYAT];
  var log = [];
  tabs.forEach(function(name){
    var sh = ss.getSheetByName(name);
    if (!sh) { log.push(name + ': tab tidak ada, dilewati'); return; }
    var last = sh.getLastRow();
    if (last > 1) { sh.deleteRows(2, last - 1); log.push(name + ': ' + (last - 1) + ' baris data dihapus'); }
    else { log.push(name + ': sudah kosong'); }
  });
  var folder = _getFolder();
  var subs = folder.getFolders();
  var nf = 0;
  while (subs.hasNext()) { subs.next().setTrashed(true); nf++; }
  log.push('Drive: ' + nf + ' subfolder foto dibuang ke Trash');
  Logger.log(log.join('\n'));
  return log.join('\n');
}
// cleanseFotoStandar(): kosongkan galeri Foto Standar & notifikasinya di config_master.json,
// lalu naikkan versi config agar seluruh asesor menerima pembaruan. OPSIONAL.
function cleanseFotoStandar() {
  var cfg = _readConfig() || {};
  cfg.fotoStandar = {};
  cfg.fotoStandarNotif = [];
  cfg.version = (cfg.version || 1) + 1;
  _writeConfig(cfg);
  Logger.log('fotoStandar & notif dikosongkan. Versi config -> ' + cfg.version);
  return 'ok, versi -> ' + cfg.version;
}
// cleanseUsers(): HAPUS semua akun asesor di tab Users (header dipertahankan).
// Pakai hanya bila akun-akun lama semuanya akun uji. OPSIONAL.
function cleanseUsers() {
  var sh = _usersSheet();
  var last = sh.getLastRow();
  if (last > 1) { sh.deleteRows(2, last - 1); Logger.log((last - 1) + ' akun dihapus'); return (last - 1) + ' akun dihapus'; }
  Logger.log('Users sudah kosong'); return 'kosong';
}

// ============================================================
//  MULTI-TAHUN: MIGRASI & RINGKASAN TREN
// ============================================================

// Jalankan SEKALI dari editor (pilih "migrateHeaders" pada menu drop-down, lalu Run).
// - Menambahkan kolom Tahun, Jenis, Penyebab, dan Berulang apabila belum ada.
// - Mengisi baris lama yang kosong: Tahun = TAHUN_DEFAULT, Jenis = 'Resmi',
//   Berulang = 'Tidak' (nilai baku yang aman untuk data historis).
// Aman dijalankan berulang kali (idempoten).
function migrateHeaders() {
  var ss = _getSheet();
  var targets = [ [SHEET_DATA, HEAD_DATA], [SHEET_DETAIL, HEAD_DETAIL], [SHEET_TEMUAN, HEAD_TEMUAN], [SHEET_SAFETY, HEAD_SAFETY] ];
  var log = [];
  targets.forEach(function(pair){
    var name = pair[0], wantHeader = pair[1];
    var sh = ss.getSheetByName(name);
    if (!sh) { log.push(name + ': tab belum ada, dilewati'); return; }

    _tab(ss, name, wantHeader); // pastikan header lengkap

    var header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var iTahun = header.indexOf('Tahun');
    var iJenis = header.indexOf('Jenis');
    var iBerulang = header.indexOf('Berulang');
    var lastRow = sh.getLastRow();
    if (lastRow < 2) { log.push(name + ': header siap, tidak ada baris lama'); return; }

    var n = lastRow - 1;
    if (iTahun > -1) {
      var rngT = sh.getRange(2, iTahun+1, n, 1);
      var vT = rngT.getValues();
      for (var r = 0; r < n; r++) if (vT[r][0] === '' || vT[r][0] === null) vT[r][0] = TAHUN_DEFAULT;
      rngT.setValues(vT);
    }
    if (iJenis > -1) {
      var rngJ = sh.getRange(2, iJenis+1, n, 1);
      var vJ = rngJ.getValues();
      for (var r2 = 0; r2 < n; r2++) if (vJ[r2][0] === '' || vJ[r2][0] === null) vJ[r2][0] = 'Resmi';
      rngJ.setValues(vJ);
    }
    if (iBerulang > -1) {
      var rngB = sh.getRange(2, iBerulang+1, n, 1);
      var vB = rngB.getValues();
      for (var r3 = 0; r3 < n; r3++) if (vB[r3][0] === '' || vB[r3][0] === null) vB[r3][0] = 'Tidak';
      rngB.setValues(vB);
    }
    log.push(name + ': ' + n + ' baris lama diperbarui');
  });
  Logger.log(log.join('\n'));
  return log.join('\n');
}

// Ringkasan rata-rata Nilai Akhir per Tahun/PU/Jenis (untuk grafik tren).
function getTrendSummary() {
  var ss = _getSheet();
  var sh = ss.getSheetByName(SHEET_DATA);
  if (!sh || sh.getLastRow() < 2) return [];
  var data = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  var head = data[0];
  var iPU = head.indexOf('PU'),
      iNilai = head.indexOf('Nilai Akhir'),
      iTahun = head.indexOf('Tahun'),
      iJenis = head.indexOf('Jenis');
  var acc = {};
  for (var r = 1; r < data.length; r++) {
    var row = data[r];
    var th = (iTahun > -1 ? row[iTahun] : '') || TAHUN_DEFAULT;
    var pu = (iPU > -1 ? row[iPU] : '') || '';
    var jn = (iJenis > -1 ? row[iJenis] : '') || 'Resmi';
    var nv = parseFloat(iNilai > -1 ? row[iNilai] : '');
    if (isNaN(nv)) continue;
    var k = th + '|' + pu + '|' + jn;
    if (!acc[k]) acc[k] = { tahun: th, pu: pu, jenis: jn, sum: 0, n: 0 };
    acc[k].sum += nv; acc[k].n += 1;
  }
  var out = [];
  Object.keys(acc).forEach(function(k){
    var a = acc[k];
    out.push({ tahun: a.tahun, pu: a.pu, jenis: a.jenis,
               rata2: Math.round(a.sum / a.n * 100) / 100, jumlah: a.n });
  });
  return out;
}

// Debug: cetak isi cfg.targets & cfg.weights yang benar-benar tersimpan di
// config_master.json, plus daftar PU+Lokasi yang ada di tab Assessment —
// biar gampang lihat apakah key target-nya cocok persis sama nama Lokasi.
function cekTargets() {
  var cfg = _readConfig();
  if (!cfg) { Logger.log('config_master.json TIDAK DITEMUKAN / kosong.'); return; }
  Logger.log('weights = ' + JSON.stringify(cfg.weights || {}));
  Logger.log('targets = ' + JSON.stringify(cfg.targets || {}));

  var ss = _getSheet();
  var src = ss.getSheetByName(SHEET_DATA);
  if (src && src.getLastRow() > 1) {
    var iPu = HEAD_DATA.indexOf('PU'), iLoc = HEAD_DATA.indexOf('Lokasi');
    var vals = src.getRange(2, 1, src.getLastRow() - 1, src.getLastColumn()).getValues();
    var seen = {};
    vals.forEach(function (r) {
      var key = String(r[iPu] || '') + '::' + String(r[iLoc] || '');
      seen[key] = true;
    });
    Logger.log('Kombinasi PU::Lokasi di tab Assessment = ' + JSON.stringify(Object.keys(seen)));
  }
}

// Perbaikan sekali-pakai (bisa dijalankan berkali-kali, idempoten): daftar key
// target yang "yatim" karena nama lokasinya beda dikit dari yang benar-benar
// tersimpan di data assessment — dipindahkan ke key yang benar biar kebaca oleh
// Ringkasan/Dashboard. Tambahkan pasangan baru ke MAPPING kalau nanti ketemu
// kasus serupa lagi (cek dulu pakai cekTargets() untuk tau key mana yang salah).
var TARGET_KEY_FIXES = {
  'PUG::FL01 - FL04': 'PUG::FL01-FL04',
  'PUJ::Kantin & Endurock Cafe PUJ': 'PUJ::Kantin & Endurock',
  'PUJ::Pos Security 1': 'PUJ::Post Security'
};
function fixTargetKeyMismatches() {
  var cfg = _readConfig() || {};
  cfg.targets = cfg.targets || {};
  var log = [], berubah = false;
  for (var keyLama in TARGET_KEY_FIXES) {
    var keyBenar = TARGET_KEY_FIXES[keyLama];
    if (!Object.prototype.hasOwnProperty.call(cfg.targets, keyLama)) {
      log.push('"' + keyLama + '" tidak ditemukan — dilewati (sudah diperbaiki / belum pernah diisi).');
      continue;
    }
    var nilai = cfg.targets[keyLama];
    cfg.targets[keyBenar] = nilai;
    delete cfg.targets[keyLama];
    berubah = true;
    log.push('Dipindahkan: "' + keyLama + '" (' + nilai + ') -> "' + keyBenar + '"');
  }
  if (berubah) {
    cfg.version = (cfg.version || 1) + 1;
    _writeConfig(cfg);
    _refreshRingkasanDashboard();
    log.push('Ringkasan & Dashboard di-refresh ulang.');
  }
  Logger.log(log.join('\n'));
  return log.join('\n');
}
// Alias lama, tetap ada biar kalau masih dipanggil dari suatu tempat tidak error.
function fixTargetKeyFL01FL04() { return fixTargetKeyMismatches(); }

// ============================================================
//  PEMBERSIHAN DATA TARGET (per Tahun + Periode) — buat trial berulang
// ============================================================
// EDIT DUA VARIABEL INI DULU sebelum Run (Apps Script tidak bisa terima
// parameter langsung dari tombol Run di editor):
//   CLEANSE_TAHUN   -> tahun yang mau dibersihkan, mis. 2026
//   CLEANSE_PERIODE -> 'Mid' atau 'End' (dicocokkan sebagai awalan kata pada
//                      kolom Periode, jadi "Mid Year 2026" ikut kena "Mid")
// Menghapus HANYA baris yang cocok Tahun+Periode itu, di tab: Assessment,
// Detail, Temuan (di-join lewat ID Sesi karena Temuan tidak punya kolom
// Tahun), SafetyFindings, dan RiwayatStatus (di-join lewat ID Temuan).
// TIDAK disentuh sama sekali: tab Users, config_master.json (form induk/
// target/bobot), dan foto-foto di folder Drive (beda dari cleanseData()
// versi penuh yang membuang SEMUA subfolder foto — di sini foto dibiarkan,
// hapus manual dari Drive kalau memang perlu, karena pencocokan otomatis
// folder foto ke sesi tertentu berisiko salah hapus).
// Aman dijalankan berkali-kali; kalau tidak ada yang cocok, tidak menghapus apa pun.
var CLEANSE_TAHUN = 2026;
var CLEANSE_PERIODE = 'Mid'; // 'Mid' atau 'End'

function cleanseDataByPeriode() {
  var tahun = CLEANSE_TAHUN, periodeKata = CLEANSE_PERIODE;
  if (!tahun || !periodeKata) return 'Isi dulu CLEANSE_TAHUN dan CLEANSE_PERIODE di atas fungsi ini.';
  var ss = _getSheet();
  var log = [];
  var sesiDihapus = {}; // {ID Sesi: true} — dikumpulkan dari Assessment, dipakai buat filter Temuan

  // ---- Assessment ----
  var shA = ss.getSheetByName(SHEET_DATA);
  if (shA && shA.getLastRow() > 1) {
    var headA = shA.getRange(1, 1, 1, shA.getLastColumn()).getValues()[0];
    var iIdA = headA.indexOf('ID Sesi'), iTahunA = headA.indexOf('Tahun'), iPerA = headA.indexOf('Periode');
    var valsA = shA.getRange(2, 1, shA.getLastRow() - 1, shA.getLastColumn()).getValues();
    var n = 0;
    for (var r = valsA.length - 1; r >= 0; r--) {
      var cocokTahun = String(valsA[r][iTahunA]) === String(tahun);
      var cocokPeriode = String(valsA[r][iPerA] || '').toLowerCase().indexOf(periodeKata.toLowerCase()) === 0;
      if (cocokTahun && cocokPeriode) {
        sesiDihapus[valsA[r][iIdA]] = true;
        shA.deleteRow(r + 2);
        n++;
      }
    }
    log.push('Assessment: ' + n + ' baris dihapus');
  }

  // ---- Detail (punya kolom Tahun & Periode sendiri) ----
  var shD = ss.getSheetByName(SHEET_DETAIL);
  if (shD && shD.getLastRow() > 1) {
    var headD = shD.getRange(1, 1, 1, shD.getLastColumn()).getValues()[0];
    var iTahunD = headD.indexOf('Tahun'), iPerD = headD.indexOf('Periode');
    var valsD = shD.getRange(2, 1, shD.getLastRow() - 1, shD.getLastColumn()).getValues();
    var n = 0;
    for (var r = valsD.length - 1; r >= 0; r--) {
      var cocokTahun = String(valsD[r][iTahunD]) === String(tahun);
      var cocokPeriode = String(valsD[r][iPerD] || '').toLowerCase().indexOf(periodeKata.toLowerCase()) === 0;
      if (cocokTahun && cocokPeriode) { shD.deleteRow(r + 2); n++; }
    }
    log.push('Detail: ' + n + ' baris dihapus');
  }

  // ---- Temuan (tidak punya Tahun -> filter via ID Sesi yang sudah dihapus) ----
  var idTemuanDihapus = [];
  var shT = ss.getSheetByName(SHEET_TEMUAN);
  if (shT && shT.getLastRow() > 1) {
    var headT = shT.getRange(1, 1, 1, shT.getLastColumn()).getValues()[0];
    var iIdTemuan = headT.indexOf('ID Temuan'), iSesiT = headT.indexOf('ID Sesi');
    var valsT = shT.getRange(2, 1, shT.getLastRow() - 1, shT.getLastColumn()).getValues();
    var n = 0;
    for (var r = valsT.length - 1; r >= 0; r--) {
      if (sesiDihapus[valsT[r][iSesiT]]) {
        idTemuanDihapus.push(valsT[r][iIdTemuan]);
        shT.deleteRow(r + 2);
        n++;
      }
    }
    log.push('Temuan: ' + n + ' baris dihapus (via ID Sesi)');
  }

  // ---- SafetyFindings (punya Tahun & Periode sendiri) ----
  var shS = ss.getSheetByName(SHEET_SAFETY);
  if (shS && shS.getLastRow() > 1) {
    var headS = shS.getRange(1, 1, 1, shS.getLastColumn()).getValues()[0];
    var iTahunS = headS.indexOf('Tahun'), iPerS = headS.indexOf('Periode');
    var valsS = shS.getRange(2, 1, shS.getLastRow() - 1, shS.getLastColumn()).getValues();
    var n = 0;
    for (var r = valsS.length - 1; r >= 0; r--) {
      var cocokTahun = String(valsS[r][iTahunS]) === String(tahun);
      var cocokPeriode = String(valsS[r][iPerS] || '').toLowerCase().indexOf(periodeKata.toLowerCase()) === 0;
      if (cocokTahun && cocokPeriode) { shS.deleteRow(r + 2); n++; }
    }
    log.push('SafetyFindings: ' + n + ' baris dihapus');
  }

  // ---- RiwayatStatus (filter via ID Temuan yang sudah dihapus) ----
  var shR = ss.getSheetByName(SHEET_RIWAYAT);
  if (shR && shR.getLastRow() > 1 && idTemuanDihapus.length) {
    var idSet = {};
    idTemuanDihapus.forEach(function (id) { idSet[id] = true; });
    var valsR = shR.getRange(2, 1, shR.getLastRow() - 1, shR.getLastColumn()).getValues();
    var n = 0;
    for (var r = valsR.length - 1; r >= 0; r--) {
      if (idSet[valsR[r][0]]) { shR.deleteRow(r + 2); n++; }
    }
    log.push('RiwayatStatus: ' + n + ' baris dihapus (via ID Temuan)');
  }

  log.push('CATATAN: Users & config_master.json (target/bobot) TIDAK disentuh. Foto di Drive juga TIDAK ikut dihapus otomatis — hapus manual dari folder Drive kalau perlu.');
  _refreshRingkasanDashboard();
  Logger.log(log.join('\n'));
  return log.join('\n');
}

// ---- dropdown validasi sheet (jalankan sekali dari editor) ----
function pasangDropdownValidasi() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var statusVals   = ['Open','Menunggu Verifikasi','Close'];
  var penyebabVals = ['Faktor Manusia','Faktor Mesin/Peralatan','Faktor Material','Faktor Metode','Faktor Lingkungan','Lainnya'];
  var dihubungiVals= ['Ya',''];

  function colLetter(idx) { // idx = 0-based column index
    var s = '';
    idx++;
    while (idx > 0) { s = String.fromCharCode(64 + (idx % 26 || 26)) + s; idx = Math.floor((idx - 1) / 26); }
    return s;
  }

  function applyDV(sh, colIdx, vals, last) {
    if (colIdx < 0) return;
    var col = colLetter(colIdx);
    var range = sh.getRange(col + '2:' + col + last);
    var rule = SpreadsheetApp.newDataValidation()
      .requireValueInList(vals, true)
      .setAllowInvalid(false)
      .build();
    range.setDataValidation(rule);
  }

  // ---- Temuan ----
  var shT = ss.getSheetByName(SHEET_TEMUAN);
  if (shT) {
    var headT = shT.getRange(1, 1, 1, shT.getLastColumn()).getValues()[0];
    var last = Math.max(shT.getLastRow(), 2);
    applyDV(shT, headT.indexOf('Status'),    statusVals,    last);
    applyDV(shT, headT.indexOf('Penyebab'),  penyebabVals,  last);
    applyDV(shT, headT.indexOf('Dihubungi'), dihubungiVals, last);
  }

  // ---- SafetyFindings ----
  var shS = ss.getSheetByName(SHEET_SAFETY);
  if (shS) {
    var headS = shS.getRange(1, 1, 1, shS.getLastColumn()).getValues()[0];
    var lastS = Math.max(shS.getLastRow(), 2);
    applyDV(shS, headS.indexOf('Status'),    statusVals,    lastS);
    applyDV(shS, headS.indexOf('Dihubungi'), dihubungiVals, lastS);
  }

  Logger.log('Dropdown validasi terpasang di Temuan dan SafetyFindings.');
}

// Hapus semua data validation dari sheet yang tidak seharusnya punya validasi
// Jalankan SEKALI dari editor jika ada error "melanggar aturan validasi" saat submit
function clearValidasiSheet() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var targets = [SHEET_DATA, SHEET_DETAIL, 'Assessment', 'Detail'];
  targets.forEach(function(name) {
    var sh = ss.getSheetByName(name);
    if (!sh) return;
    var range = sh.getDataRange();
    range.clearDataValidations();
    Logger.log('Validasi dibersihkan dari: ' + name);
  });
  Logger.log('Selesai. Jalankan pasangDropdownValidasi() untuk pasang ulang validasi yang benar.');
}

// ---- generator PPT temuan (jalankan dari editor kapan diperlukan) ----
var PPT_FILTER_PERIODE = '';   // kosong = semua periode; isi mis. 'End Year 2026'

function generatePPTTemuan() {
  var ss     = SpreadsheetApp.openById(SHEET_ID);
  var folder = DriveApp.getFolderById(FOLDER_ID);
  var tgl    = _fmtTgl(new Date());
  var pres   = SlidesApp.create('Laporan Temuan 5R & Safety — ' + tgl);

  // hapus slide kosong bawaan
  pres.getSlides().forEach(function(s){ s.remove(); });

  // ---- Cover ----
  var cover = pres.appendSlide(SlidesApp.PredefinedLayout.BLANK);
  cover.getBackground().setSolidFill('#1F5C3A');
  var tbCover = cover.insertTextBox(
    'Laporan Tindak Lanjut Temuan\n5R & Safety\n\n' + tgl +
    (PPT_FILTER_PERIODE ? '\nPeriode: ' + PPT_FILTER_PERIODE : ''),
    80, 160, 560, 200);
  var tsCover = tbCover.getText().getTextStyle();
  tsCover.setFontSize(26).setBold(true).setForegroundColor('#FFFFFF');
  tbCover.getText().getParagraphStyle()
    .setParagraphAlignment(SlidesApp.ParagraphAlignment.CENTER);

  // ---- kumpul data — SEMUA status ----
  var data5R     = _bacaRows(ss, 'Temuan');
  var dataSafety = _bacaRows(ss, 'SafetyFindings');

  // ---- bagian 5R ----
  _bagianPPT(pres, 'Temuan 5R', data5R);
  // ---- bagian Safety ----
  _bagianPPT(pres, 'Temuan Safety (K3)', dataSafety);

  // simpan ke folder Drive
  var file = DriveApp.getFileById(pres.getId());
  folder.addFile(file);
  DriveApp.getRootFolder().removeFile(file);

  Logger.log('PPT selesai dibuat: ' + pres.getUrl());
  return pres.getUrl();
}

function _fmtTgl(d) {
  var dd = ('0' + d.getDate()).slice(-2);
  var mm = ('0' + (d.getMonth()+1)).slice(-2);
  var yy = d.getFullYear();
  return dd + '-' + mm + '-' + yy;
}

// Baca semua baris (semua status), filter opsional by PPT_FILTER_PERIODE
function _bacaRows(ss, tabName) {
  var sh = ss.getSheetByName(tabName);
  if (!sh) return {};
  var vals = sh.getDataRange().getValues();
  if (vals.length < 2) return {};
  var head = vals[0];

  var iStatus    = head.indexOf('Status');
  var iPeriode   = head.indexOf('Periode');
  var iPU        = head.indexOf('PU');
  var iLokasi    = head.indexOf('Lokasi');
  var iArea      = head.indexOf('Area');
  var iAsesor    = head.indexOf('Asesor');
  var iTemuan    = head.indexOf('Deskripsi');
  var iKategori  = head.indexOf('Kategori');
  var iPenyebab  = head.indexOf('Penyebab');
  var iSaran     = head.indexOf('Saran');
  var iTindakan  = head.indexOf('Deskripsi Perbaikan');
  var iTglPer    = head.indexOf('Tgl Perbaikan');
  var iBefore    = head.indexOf('Foto Temuan (DataURL)');
  var iAfter     = head.indexOf('Foto Perbaikan (DataURL)');
  var iVerif     = head.indexOf('Verifikator');
  var iCatatan   = head.indexOf('Catatan Verifikasi');
  var iTglTemuan = head.indexOf('Tanggal Temuan');

  var byPU = {};
  for (var r = 1; r < vals.length; r++) {
    var row = vals[r];
    if (!row[iStatus]) continue; // skip baris kosong
    if (PPT_FILTER_PERIODE && row[iPeriode] !== PPT_FILTER_PERIODE) continue;
    var pu = row[iPU] || '(PU tidak diketahui)';
    if (!byPU[pu]) byPU[pu] = [];
    byPU[pu].push({
      pu:        row[iPU]       || '',
      lokasi:    iLokasi >= 0   ? (row[iLokasi]    || '') : '',
      area:      iArea >= 0     ? (row[iArea]       || '') : '',
      asesor:    iAsesor >= 0   ? (row[iAsesor]     || '') : '',
      periode:   row[iPeriode]  || '',
      status:    row[iStatus]   || '',
      temuan:    row[iTemuan]   || '',
      kategori:  row[iKategori] || '',
      penyebab:  iPenyebab >= 0 ? (row[iPenyebab]  || '') : '',
      saran:     iSaran >= 0    ? (row[iSaran]      || '') : '',
      tindakan:  iTindakan >= 0 ? (row[iTindakan]   || '') : '',
      tglPer:    iTglPer >= 0   ? (row[iTglPer]     || '') : '',
      before:    iBefore >= 0   ? (row[iBefore]     || '') : '',
      after:     iAfter >= 0    ? (row[iAfter]      || '') : '',
      verif:     iVerif >= 0    ? (row[iVerif]      || '') : '',
      catatan:   iCatatan >= 0  ? (row[iCatatan]    || '') : '',
      tglTemuan: iTglTemuan >= 0? (row[iTglTemuan]  || '') : ''
    });
  }
  return byPU;
}

function _bagianPPT(pres, sectionTitle, byPU) {
  var puList = Object.keys(byPU).sort();
  if (!puList.length) return;
  _slideDivider(pres, sectionTitle, '#1F5C3A');
  puList.forEach(function(pu) {
    _slideDivider(pres, pu, '#2E7D52');
    byPU[pu].forEach(function(item) {
      _slideTemuan(pres, item);
    });
  });
}

function _slideDivider(pres, label, bgColor) {
  var sl = pres.appendSlide(SlidesApp.PredefinedLayout.BLANK);
  sl.getBackground().setSolidFill(bgColor);
  var tb = sl.insertTextBox(label, 40, 210, 640, 100);
  var ts = tb.getText().getTextStyle();
  ts.setFontSize(30).setBold(true).setForegroundColor('#FFFFFF');
  tb.getText().getParagraphStyle()
    .setParagraphAlignment(SlidesApp.ParagraphAlignment.CENTER);
}

// Layout slide (720 × 540 pt):
// [0-36]   Header bar hijau — PU · Lokasi · Area · Kategori + status badge kanan
// [38-56]  Info: Asesor | Periode | Tgl Temuan
// [58-96]  Deskripsi temuan
// [98-116] Penyebab
// [118-146] Saran Tindak Lanjut
// [150-340] Foto (Before 1 | Before 2 | After)
// [345-430] TTD — Verifikator | Tanggal | Catatan
function _slideTemuan(pres, item) {
  var sl = pres.appendSlide(SlidesApp.PredefinedLayout.BLANK);
  sl.getBackground().setSolidFill('#FFFFFF');

  // ── Header bar ───────────────────────────────────────────────
  var headerText = (item.pu || '') +
    (item.lokasi   ? ' — ' + item.lokasi   : '') +
    (item.area     ? ' | ' + item.area     : '') +
    (item.kategori ? ' | ' + item.kategori : '');
  var hdr = sl.insertTextBox(headerText, 0, 0, 590, 36);
  hdr.getFill().setSolidFill('#1F5C3A');
  hdr.getText().getTextStyle()
    .setFontSize(11).setBold(true).setForegroundColor('#FFFFFF');
  hdr.getText().getParagraphStyle()
    .setParagraphAlignment(SlidesApp.ParagraphAlignment.LEFT);
  hdr.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);

  // Status badge (kanan header)
  var statusColor = item.status === 'Close'   ? '#16A34A' :
                    item.status === 'Menunggu Verifikasi' ? '#D97706' : '#DC2626';
  var badge = sl.insertTextBox(item.status || 'Open', 592, 4, 124, 28);
  badge.getFill().setSolidFill(statusColor);
  badge.getText().getTextStyle()
    .setFontSize(10).setBold(true).setForegroundColor('#FFFFFF');
  badge.getText().getParagraphStyle()
    .setParagraphAlignment(SlidesApp.ParagraphAlignment.CENTER);
  badge.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);

  // ── Info baris ───────────────────────────────────────────────
  var tglTemuan = item.tglTemuan ? String(item.tglTemuan).slice(0, 10) : '';
  var infoText = 'Asesor: ' + (item.asesor || '—') +
    '   |   Periode: ' + (item.periode || '—') +
    (tglTemuan ? '   |   Tgl Temuan: ' + tglTemuan : '');
  var info = sl.insertTextBox(infoText, 8, 38, 704, 18);
  info.getText().getTextStyle().setFontSize(9).setForegroundColor('#555555');

  // ── Deskripsi temuan ─────────────────────────────────────────
  var deskLabel = sl.insertTextBox('Temuan:', 8, 58, 704, 14);
  deskLabel.getText().getTextStyle()
    .setFontSize(9).setBold(true).setForegroundColor('#1F5C3A');
  var desk = sl.insertTextBox(item.temuan || '—', 8, 72, 704, 26);
  desk.getText().getTextStyle().setFontSize(10).setForegroundColor('#1A1A1A');

  // ── Penyebab ─────────────────────────────────────────────────
  var pLabel = sl.insertTextBox('Penyebab:', 8, 100, 150, 14);
  pLabel.getText().getTextStyle()
    .setFontSize(9).setBold(true).setForegroundColor('#B45309');
  var pVal = sl.insertTextBox(item.penyebab || '—', 162, 100, 550, 14);
  pVal.getText().getTextStyle().setFontSize(9).setForegroundColor('#444444');

  // ── Saran TL ─────────────────────────────────────────────────
  var sLabel = sl.insertTextBox('Saran Tindak Lanjut:', 8, 116, 160, 14);
  sLabel.getText().getTextStyle()
    .setFontSize(9).setBold(true).setForegroundColor('#1D4ED8');
  var sVal = sl.insertTextBox(item.saran || item.tindakan || '—', 172, 116, 540, 26);
  sVal.getText().getTextStyle().setFontSize(9).setForegroundColor('#444444');

  // ── Garis pemisah ────────────────────────────────────────────
  var line = sl.insertLine(
    SlidesApp.LineCategory.STRAIGHT,
    8, 145, 712, 145);
  line.getLineFill().setSolidFill('#D1D5DB');

  // ── Foto ─────────────────────────────────────────────────────
  // Before 1 | Before 2 | After — masing2 fit dalam kotak 225×190
  _sisipGambarMuat(sl, item.before, 8,   150, 225, 185, 'Before');
  _sisipGambarMuat(sl, '',          238,  150, 225, 185, 'Before 2');  // placeholder (1 foto saja yg tersimpan)
  _sisipGambarMuat(sl, item.after,  468,  150, 244, 185, 'After');

  // ── TTD section ──────────────────────────────────────────────
  // Verifikator box
  var vBox = sl.insertTextBox(
    'Verifikator\n\n' + (item.verif || '') + '\n\n\n\n_______________________\nTanda Tangan',
    8, 340, 220, 130);
  vBox.getFill().setSolidFill('#F9FAFB');
  vBox.getText().getTextStyle().setFontSize(9).setForegroundColor('#374151');
  vBox.getText().getRuns()[0].getTextStyle().setBold(true);

  // Tanggal verifikasi box
  var tBox = sl.insertTextBox(
    'Tanggal Verifikasi\n\n\n\n_______________________',
    238, 340, 220, 130);
  tBox.getFill().setSolidFill('#F9FAFB');
  tBox.getText().getTextStyle().setFontSize(9).setForegroundColor('#374151');
  tBox.getText().getRuns()[0].getTextStyle().setBold(true);

  // Catatan verifikasi / keterangan after
  var cText = (item.catatan ? 'Catatan: ' + item.catatan : '') +
              (item.tglPer  ? (item.catatan ? '\n' : '') + 'Tgl Selesai: ' + String(item.tglPer).slice(0,10) : '');
  if (cText) {
    var cBox = sl.insertTextBox(cText, 468, 340, 244, 130);
    cBox.getFill().setSolidFill('#F0FDF4');
    cBox.getText().getTextStyle().setFontSize(9).setForegroundColor('#374151');
  }
}

// Sisipkan gambar dari dataURL, Drive ID, atau URL biasa
function _sisipGambarMuat(slide, urlOrId, x, y, w, h, label) {
  var lb = slide.insertTextBox(label, x, y - 16, w, 16);
  lb.getText().getTextStyle()
    .setFontSize(8).setBold(true).setForegroundColor('#6B7280');

  if (!urlOrId) {
    var ph = slide.insertTextBox('—', x, y, w, h);
    ph.getFill().setSolidFill('#F3F4F6');
    ph.getText().getTextStyle().setFontSize(9).setForegroundColor('#9CA3AF');
    ph.getText().getParagraphStyle()
      .setParagraphAlignment(SlidesApp.ParagraphAlignment.CENTER);
    ph.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);
    return;
  }

  try {
    var blob;
    if (urlOrId.indexOf('data:') === 0) {
      // dataURL (base64) — langsung decode jadi Blob
      var parts   = urlOrId.split(',');
      var mime    = parts[0].match(/data:([^;]+)/)[1];
      blob = Utilities.newBlob(Utilities.base64Decode(parts[1]), mime, 'foto.jpg');
    } else {
      // coba Drive ID atau URL
      try {
        var fileId = urlOrId;
        var match  = urlOrId.match(/[-\w]{25,}/);
        if (match) fileId = match[0];
        blob = DriveApp.getFileById(fileId).getBlob();
      } catch(eDrive) {
        var resp = UrlFetchApp.fetch(urlOrId, {muteHttpExceptions: true});
        if (resp.getResponseCode() === 200) {
          blob = resp.getBlob();
        } else {
          throw new Error('HTTP ' + resp.getResponseCode());
        }
      }
    }
    slide.insertImage(blob, x, y, w, h);
  } catch(e) {
    var errPh = slide.insertTextBox('(Foto gagal dimuat)', x, y, w, h);
    errPh.getFill().setSolidFill('#FEF2F2');
    errPh.getText().getTextStyle().setFontSize(9).setForegroundColor('#EF4444');
    errPh.getText().getParagraphStyle()
      .setParagraphAlignment(SlidesApp.ParagraphAlignment.CENTER);
    errPh.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);
  }
}

// ---- fungsi pemeriksaan manual (jalankan dari editor bila diperlukan) ----
function cekID() {
  Logger.log('SHEET_ID  = [' + SHEET_ID + ']');
  Logger.log('FOLDER_ID = [' + FOLDER_ID + ']');
  try { Logger.log('Spreadsheet ditemukan: ' + SpreadsheetApp.openById(SHEET_ID).getName()); }
  catch(e){ Logger.log('SHEET ERROR: ' + e); }
  try { Logger.log('Folder ditemukan: ' + DriveApp.getFolderById(FOLDER_ID).getName()); }
  catch(e){ Logger.log('FOLDER ERROR: ' + e); }
}

// ============================================================
//  RINGKASAN TEMUAN — formula live (QUERY + COUNTIFS), selalu up-to-date
// ============================================================
// Tab ini murni VIEW berbasis formula — tidak perlu di-refresh setiap sync.
// Data diambil langsung dari tab Temuan / SafetyFindings via QUERY formula,
// urutan Open → Menunggu Verifikasi → Close (memanfaatkan sort abjad DESC:
// "Open" > "Menunggu Verifikasi" > "Close" secara alfabetis).
// Scorecard KPI (Total/Open/Menunggu/Close) dan rekap per-PU menggunakan
// COUNTIFS — ikut update otomatis setiap isi tab Temuan berubah.
// Jalankan "buatRingkasanTemuan" dari editor SEKALI untuk setup awal (atau
// bila ada PU baru yang perlu masuk ke scorecard per-PU).

// Kolom yang ditampilkan di Ringkasan Temuan (urutan = urutan kolom output)
var RT_KOLOM = [
  'Status','PU','Lokasi','Area','Kategori','Deskripsi','Penyebab',
  'Target','Deskripsi Perbaikan','Tgl Perbaikan','Dihubungi',
  'Verifikator','Berulang','Tanggal Temuan','Update Terakhir',
  'Catatan Verifikasi','Saran','Skor','Periode','Asesor','ID Temuan','Folder Foto'
];
// Kolom yang ditampilkan di Ringkasan Safety (tanpa foto DataURL, tanpa kolom tak ada)
var RT_SAFETY_KOLOM = [
  'Status','PU','Lokasi','Kategori','Lokasi Titik','Deskripsi',
  'Deskripsi Perbaikan','Tgl Perbaikan','Dihubungi',
  'Verifikator','Tanggal Temuan','Update Terakhir',
  'Catatan Verifikasi','Periode','Tahun','Asesor','ID Safety','Folder Foto'
];

// Pemetaan kolom sumber → huruf kolom di sheet (sesuai HEAD_TEMUAN / HEAD_SAFETY)
// RT_KOLOM → HEAD_TEMUAN: Status=O, PU=C, Lokasi=D, Area=G, Kategori=H, Deskripsi=J,
//   Penyebab=R, Target=L, Deskripsi Perbaikan=M, Tgl Perbaikan=N, Dihubungi=AA,
//   Verifikator=P, Berulang=S, Tanggal Temuan=AB, Update Terakhir=Z,
//   Catatan Verifikasi=Y, Saran=K, Skor=I, Periode=E, Asesor=F, ID Temuan=A, Folder Foto=Q
var RT_TEMUAN_SELECT  = 'O,C,D,G,H,J,R,L,M,N,AA,P,S,AB,Z,Y,K,I,E,F,A,Q';
var RT_TEMUAN_STATUS  = 'O';   // kolom Status di tab Temuan
var RT_TEMUAN_PU      = 'C';   // kolom PU di tab Temuan
var RT_TEMUAN_LASTCOL = 'AB';  // kolom terakhir HEAD_TEMUAN

// RT_SAFETY_KOLOM → HEAD_SAFETY: Status=M, PU=C, Lokasi=D, Kategori=I,
//   Lokasi Titik=J, Deskripsi=K, Deskripsi Perbaikan=N, Tgl Perbaikan=O,
//   Dihubungi=V, Verifikator=P, Tanggal Temuan=L, Update Terakhir=U,
//   Catatan Verifikasi=T, Periode=E, Tahun=F, Asesor=G, ID Safety=A, Folder Foto=S
var RT_SAFETY_SELECT  = 'M,C,D,I,J,K,N,O,V,P,L,U,T,E,F,G,A,S';
var RT_SAFETY_STATUS  = 'M';
var RT_SAFETY_PU      = 'C';
var RT_SAFETY_LASTCOL = 'V';

function buatRingkasanTemuan() {
  var ss = _getSheet();
  _buatTabRingkasanTemuan(ss, 'Ringkasan Temuan', SHEET_TEMUAN, RT_KOLOM,
    'Temuan 5R', RT_TEMUAN_SELECT, RT_TEMUAN_STATUS, RT_TEMUAN_PU, RT_TEMUAN_LASTCOL);
  _buatTabRingkasanTemuan(ss, 'Ringkasan Safety', SHEET_SAFETY, RT_SAFETY_KOLOM,
    'Temuan Safety (K3)', RT_SAFETY_SELECT, RT_SAFETY_STATUS, RT_SAFETY_PU, RT_SAFETY_LASTCOL);
  Logger.log('Ringkasan Temuan & Safety (formula-based) selesai dibuat.');
  return 'OK';
}

function _buatTabRingkasanTemuan(ss, tabName, srcName, kolomList, label, selectCols, statusCol, puCol, lastCol) {
  // Baca daftar PU unik dari sumber (untuk scorecard per-PU — COUNTIFS tetap live)
  var shSrc = ss.getSheetByName(srcName);
  var pus = [];
  if (shSrc && shSrc.getLastRow() > 1) {
    var srcHead = shSrc.getRange(1,1,1,shSrc.getLastColumn()).getValues()[0];
    var iPU0 = srcHead.indexOf('PU');
    if (iPU0 >= 0) {
      var puVals = shSrc.getRange(2, iPU0+1, shSrc.getLastRow()-1, 1).getValues();
      var seenPU = {};
      puVals.forEach(function(r){ var p=String(r[0]||'').trim(); if(p&&!seenPU[p]){seenPU[p]=true;pus.push(p);} });
      pus.sort();
    }
  }

  // Buat ulang tab (setup sekali, lalu formula yang kerja)
  var oldSh = ss.getSheetByName(tabName);
  if (oldSh) ss.deleteSheet(oldSh);
  var sh = ss.insertSheet(tabName);
  sh.setTabColor(DASH_COLOR.mid);

  var nCols = kolomList.length;
  var src = "'" + srcName + "'";
  var srcRange = src + '!A2:' + lastCol;

  // ---- Baris 1: Judul ----
  sh.getRange(1,1,1,nCols).merge()
    .setValue(label.toUpperCase() + ' — Ringkasan Tindak Lanjut')
    .setBackground(DASH_COLOR.dark).setFontColor('#ffffff')
    .setFontWeight('bold').setFontSize(13).setHorizontalAlignment('left').setVerticalAlignment('middle');
  sh.setRowHeight(1, 30);

  sh.getRange(2,1,1,nCols).merge()
    .setValue('Data live dari tab ' + srcName + ' · Diperbarui otomatis · Urutan: Open → Menunggu Verifikasi → Close')
    .setBackground(DASH_COLOR.bg).setFontColor(DASH_COLOR.muted).setFontSize(9).setFontStyle('italic');
  sh.setRowHeight(2, 16);

  // ---- KPI Cards (baris 3-5): Total | Open | Menunggu Verifikasi | Close ----
  var kW = Math.floor(nCols / 4);
  var kpiDef = [
    { label:'TOTAL',               bg:DASH_COLOR.dark, formula:'=COUNTA('+src+'!'+puCol+'2:'+puCol+')' },
    { label:'OPEN',                bg:DASH_COLOR.red,  formula:'=COUNTIF('+src+'!'+statusCol+'2:'+statusCol+',"Open")' },
    { label:'MENUNGGU VERIFIKASI', bg:'#9A6B00',       formula:'=COUNTIF('+src+'!'+statusCol+'2:'+statusCol+',"Menunggu Verifikasi")' },
    { label:'CLOSE',               bg:DASH_COLOR.mid,  formula:'=COUNTIF('+src+'!'+statusCol+'2:'+statusCol+',"Close")' }
  ];
  for (var k = 0; k < 4; k++) {
    var c0 = k*kW+1, w = (k===3)?(nCols-3*kW):kW;
    var d = kpiDef[k];
    sh.getRange(3,c0,1,w).merge().setValue(d.label)
      .setBackground(d.bg).setFontColor('#ffffff').setFontWeight('bold').setFontSize(9).setHorizontalAlignment('center');
    sh.getRange(4,c0,1,w).merge().setFormula(d.formula)
      .setFontSize(24).setFontWeight('bold').setHorizontalAlignment('center').setBackground('#ffffff')
      .setBorder(false,true,false,true,false,false,DASH_COLOR.line,SpreadsheetApp.BorderStyle.SOLID);
    sh.getRange(5,c0,1,w).merge().setValue('')
      .setBackground('#ffffff').setBorder(false,true,true,true,false,false,DASH_COLOR.line,SpreadsheetApp.BorderStyle.SOLID);
  }
  sh.setRowHeight(3,20); sh.setRowHeight(4,38); sh.setRowHeight(5,4);

  // ---- Rekap per-PU (baris 6 dst) ----
  sh.getRange(6,1,1,nCols).merge()
    .setValue('REKAP PER PU')
    .setBackground(DASH_COLOR.bg).setFontColor(DASH_COLOR.dark).setFontWeight('bold').setFontSize(10)
    .setVerticalAlignment('middle');
  sh.setRowHeight(6, 20);

  var puHdrVals = ['PU','Total','Open','Menunggu Verifikasi','Close'];
  sh.getRange(7,1,1,puHdrVals.length).setValues([puHdrVals])
    .setBackground(DASH_COLOR.mid).setFontColor('#ffffff').setFontWeight('bold').setFontSize(9)
    .setHorizontalAlignment('center').setVerticalAlignment('middle');
  sh.setRowHeight(7, 20);

  pus.forEach(function(pu, i) {
    var row = 8 + i;
    sh.getRange(row,1).setValue(pu).setFontWeight('bold').setFontColor(DASH_COLOR.dark);
    // Total: COUNTIF PU (dari baris 2 ke bawah, skip header)
    sh.getRange(row,2).setFormula('=COUNTIF('+src+'!'+puCol+'2:'+puCol+',"'+pu+'")');
    // Per-status: COUNTIFS PU + Status
    sh.getRange(row,3).setFormula('=COUNTIFS('+src+'!'+puCol+'2:'+puCol+',"'+pu+'",'+src+'!'+statusCol+'2:'+statusCol+',"Open")');
    sh.getRange(row,4).setFormula('=COUNTIFS('+src+'!'+puCol+'2:'+puCol+',"'+pu+'",'+src+'!'+statusCol+'2:'+statusCol+',"Menunggu Verifikasi")');
    sh.getRange(row,5).setFormula('=COUNTIFS('+src+'!'+puCol+'2:'+puCol+',"'+pu+'",'+src+'!'+statusCol+'2:'+statusCol+',"Close")');
    sh.getRange(row,1,1,5)
      .setBorder(true,true,true,true,true,true,DASH_COLOR.line,SpreadsheetApp.BorderStyle.SOLID)
      .setFontSize(9).setHorizontalAlignment('center').setVerticalAlignment('middle');
    sh.getRange(row,1).setHorizontalAlignment('left');
    if (i%2===1) sh.getRange(row,1,1,5).setBackground(DASH_COLOR.bg);
    sh.setRowHeight(row, 18);
  });
  // Warna teks per-kolom status di scorecard per-PU
  if (pus.length) {
    sh.getRange(8,3,pus.length,1).setFontColor(DASH_COLOR.red);   // Open = merah
    sh.getRange(8,4,pus.length,1).setFontColor('#9A6B00');         // Menunggu = amber
    sh.getRange(8,5,pus.length,1).setFontColor(DASH_COLOR.mid);   // Close = hijau
  }

  // ---- Header kolom data ----
  var hdrRow = 8 + pus.length + 2; // jeda 1 baris kosong setelah per-PU
  sh.getRange(hdrRow,1,1,nCols).setValues([kolomList])
    .setBackground(DASH_COLOR.mid).setFontColor('#ffffff').setFontWeight('bold').setFontSize(10)
    .setHorizontalAlignment('center').setVerticalAlignment('middle');
  sh.setRowHeight(hdrRow, 24);
  sh.setFrozenRows(hdrRow);

  // ---- Formula QUERY — selalu live, urutan Open→Menunggu→Close via ORDER BY DESC ----
  // "Open" > "Menunggu Verifikasi" > "Close" secara abjad DESC → urutan yang kita mau ✓
  var dataRow = hdrRow + 1;
  var q = 'SELECT ' + selectCols + ' WHERE A IS NOT NULL ORDER BY ' + statusCol + ' DESC, ' + puCol + ', D';
  var formula = '=IFERROR(QUERY(' + srcRange + ',"' + q + '",0),"Belum ada data.")';
  sh.getRange(dataRow, 1).setFormula(formula);

  // ---- Conditional formatting: warna seluruh baris berdasarkan kolom Status (col A) ----
  var cfRows = 2000;
  var rules = sh.getConditionalFormatRules();
  rules.push(SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=$A'+dataRow+'="Open"')
    .setBackground('#FBEEEC').setFontColor(DASH_COLOR.red)
    .setRanges([sh.getRange(dataRow,1,cfRows,nCols)]).build());
  rules.push(SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=$A'+dataRow+'="Menunggu Verifikasi"')
    .setBackground('#FEF9EC').setFontColor('#9A6B00')
    .setRanges([sh.getRange(dataRow,1,cfRows,nCols)]).build());
  rules.push(SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=$A'+dataRow+'="Close"')
    .setBackground('#EAF5EC').setFontColor(DASH_COLOR.mid)
    .setRanges([sh.getRange(dataRow,1,cfRows,nCols)]).build());
  sh.setConditionalFormatRules(rules);

  // ---- Lebar kolom: auto-resize lalu cap kolom teks panjang ----
  sh.autoResizeColumns(1, Math.min(nCols, 12));
  ['Deskripsi','Deskripsi Perbaikan','Catatan Verifikasi','Saran'].forEach(function(col){
    var ci = kolomList.indexOf(col);
    if (ci >= 0) {
      sh.setColumnWidth(ci+1, 210);
      sh.getRange(dataRow, ci+1, cfRows, 1).setWrap(true);
    }
  });

  Logger.log(tabName + ' (formula-based) dibuat. PU: [' + pus.join(', ') + ']');
}
