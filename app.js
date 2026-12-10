/* ===== Assesment 5R — app logic (vanilla JS, offline-first, localStorage) =====
   + UPDATE: Multi-Tahun & Jenis (Resmi/Internal) + filter & tren di Dashboard Nilai
   Perubahan ditandai komentar  // [MT]  (Multi-Tahun) */
'use strict';

const LS_KEY='asesmen5r_v1';
const AUTH_KEY='asesmen5r_auth';
// Admin password (Fase 1: disimpan di kode; ganti sesuai kebutuhan)
const ADMIN_PASS='admin5r';

// (P-simplifikasi) Role "followup" (tim TL per-PU) DIHAPUS — Admin sekarang jadi
// satu-satunya yang menangani Tindak Lanjut seluruh PU (lihat diskusi: satu pintu).
// Admin mengonfirmasi ke asesor secara manual (WA/telepon) sebelum menutup temuan.
// (P-uid) ASESOR_PASS DIHAPUS — asesor sekarang login dengan akun individual
// (username + password sendiri, diverifikasi ke server). Lihat _loginUser di code.gs.

/* ===== FASE 2: Sync ke Google (Apps Script) =====
   Isi SYNC_URL dengan URL Web App hasil deploy Apps Script.
   SYNC_SECRET harus SAMA dengan SHARED_SECRET di Code.gs.
   Kalau SYNC_URL kosong, fitur sync nonaktif (app tetap jalan offline). */
const SYNC_URL_DEFAULT='https://script.google.com/macros/s/AKfycbyllauMds4c5yFYcmG1PwvC-3UrucyhzvnXYCMFKGcX-KToTnerdpz-q8L-SOL-Vv9fjA/exec';
/* Override untuk DEV di localhost — set sekali di Console:
     localStorage.setItem('dev_sync_url','https://script.google.com/macros/s/.../exec')
   atau lewat query ?sync=... . Di production (tanpa override) tetap pakai default. */
const SYNC_URL=(function(){
  try{
    var q=new URLSearchParams(location.search).get('sync');
    if(q){localStorage.setItem('dev_sync_url',q);return q;}
    var d=localStorage.getItem('dev_sync_url');
    if(d&&/^https?:/.test(d))return d;
  }catch(e){}
  return SYNC_URL_DEFAULT;
})();
const SYNC_SECRET='ganti-rahasia-ini-123';

/* [MT] daftar tahun untuk dropdown: 2024 s/d tahun berjalan + 1 */
function tahunOptions(sel){
  var y=new Date().getFullYear(), o='';
  for(var t=2024;t<=y+1;t++){o+='<option '+(String(t)===String(sel)?'selected':(t===y&&sel==null?'selected':''))+'>'+t+'</option>';}
  return o;
}

/* ---------- Store ---------- */
function loadStore(){
  const SEED_VER=SEED_DATA.version||1;
  try{
    const r=localStorage.getItem(LS_KEY);
    if(r){
      const st=JSON.parse(r);
      const curVer=(st.config&&st.config.version)||1;
      if(SEED_VER>curVer){
        st.config=JSON.parse(JSON.stringify(SEED_DATA));
        st.sessions=st.sessions||[];
        try{localStorage.setItem(LS_KEY,JSON.stringify(st));}catch(e){}
        setTimeout(()=>toast('Klausul telah diperbarui ke versi terbaru'),400);
      }
      return st;
    }
  }catch(e){}
  // seed from SEED_DATA
  const s={
    config:JSON.parse(JSON.stringify(SEED_DATA)), // areaChecks, interview, matrix, grading, version
    sessions:[] // saved assessments
  };
  return s;
}
function saveStore(){try{localStorage.setItem(LS_KEY,JSON.stringify(STORE));}catch(e){toastError('Gagal menyimpan: kemungkinan penyimpanan penuh');}}
let STORE=loadStore();

/* ---------- Auth ---------- */
function getAuth(){try{return JSON.parse(localStorage.getItem(AUTH_KEY))||null;}catch(e){return null;}}
function setAuth(a){localStorage.setItem(AUTH_KEY,JSON.stringify(a));}
function logout(){
  if(_unsavedDrafts()&&!confirm(`${_unsavedDraftsMsg()}\n\nDraf tetap tersimpan di perangkat ini, tapi belum diterima server. Tetap keluar?`))return;
  localStorage.removeItem(AUTH_KEY);DRAFT=null;render();
}

/* ---------- App state ---------- */
let VIEW='home';          // home | assess | report | admin
const FITUR_FOTO_ACUAN_AKTIF=false; // saklar tampilkan/sembunyikan galeri Foto Acuan/Standar saat assess (data galeri tetap aman, cuma disembunyikan)
let DRAFT=null;           // current assessment in progress
let ADMIN_TAB='area';     // area | items | matrix | sessions

/* ---------- Helpers ---------- */
const $=s=>document.querySelector(s);
const app=()=>$('#app');
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
function toast(msg){const t=document.createElement('div');t.className='toast';t.textContent=msg;document.body.appendChild(t);setTimeout(()=>t.remove(),3500);}
function toastError(msg){const t=document.createElement('div');t.className='toast toast-error';const txt=document.createElement('span');txt.textContent=msg;const x=document.createElement('button');x.textContent='×';x.style.cssText='background:none;border:none;color:inherit;font-size:18px;line-height:1;cursor:pointer;margin-left:10px;padding:0;opacity:.8';x.onclick=()=>t.remove();t.appendChild(txt);t.appendChild(x);document.body.appendChild(t);}
function gradeFor(score){
  if(score==null||isNaN(score))return{label:'—',color:'#6B7A72'};
  for(const g of STORE.config.grading){if(score>=g.min&&score<=g.max+0.0001)return g;}
  return score>=5?STORE.config.grading[STORE.config.grading.length-1]:STORE.config.grading[0];
}
const ASPECTS=['Ringkas','Rapi','Resik','Rawat'];
/* [P10] Label tampilan Jenis — value internal tetap 'Resmi'/'Internal' agar konsisten dengan data lama */
function jenisLabel(j){return j==='Resmi'?'Asesmen Direktorat Operasi':j==='SafetyOnly'?'Safety Only (HSSE)':(j||'');}

/* ---------- Scoring ----------
   Item biasa: per aspek 3 kriteria Ya/Tidak -> jumlah Ya: 3->4,2->3,1->2,0->1
   Interview: nilai langsung 1-5
*/
function aspectScore(yesCount){return Math.min(4,Math.max(1,yesCount+1));}

function computeReport(draft){
  // gather all aspect scores across selected areas + interview
  const rows=[]; // {area, aspek, score}
  let sum=0,n=0;
  draft.areas.forEach(areaId=>{
    const area=STORE.config.areaChecks.find(a=>a.id===areaId);if(!area)return;
    ASPECTS.forEach(asp=>{
      const krit=area.aspects[asp];if(!krit||!krit.length)return;
      let yes=0,answered=0;const detail=[];
      krit.forEach((q,i)=>{const v=draft.answers[`${areaId}|${asp}|${i}`];if(v==='ya')yes++;if(v)answered++;detail.push({q,v:v||null});});
      const sc=aspectScore(yes);
      rows.push({area:area.name,aspek:asp,score:sc,answered,total:krit.length,detail});
      sum+=sc;n++;
    });
  });
  // interview items (form-level, once per session)
  draft.interviewVals=draft.interviewVals||{};
  STORE.config.interview.forEach((it,idx)=>{
    const v=draft.interviewVals[idx];
    if(v){rows.push({area:it.area,aspek:it.aspek,score:v,interview:true});sum+=v;n++;}
  });
  const avg=n?sum/n:null;
  // per-5R aggregate for radar
  const per5={};['Ringkas','Rapi','Resik','Rawat','Rajin'].forEach(k=>per5[k]=[]);
  rows.forEach(r=>{
    const key=r.interview?'Rajin':r.aspek;
    if(per5[key])per5[key].push(r.score);
  });
  const radar={};Object.keys(per5).forEach(k=>{const a=per5[k];radar[k]=a.length?a.reduce((x,y)=>x+y,0)/a.length:0;});
  return {rows,avg,grade:gradeFor(avg),radar,n};
}

function draftProgress(draft){
  let total=0,done=0;
  draft.areas.forEach(areaId=>{
    const area=STORE.config.areaChecks.find(a=>a.id===areaId);if(!area)return;
    ASPECTS.forEach(asp=>{(area.aspects[asp]||[]).forEach((_,i)=>{total++;if(draft.answers[`${areaId}|${asp}|${i}`])done++;});});
  });
  STORE.config.interview.forEach((it,idx)=>{total++;if(draft.interviewVals&&draft.interviewVals[idx])done++;});
  return{total,done,pct:total?Math.round(done/total*100):0};
}

/* ---------- Photo handling (kompres agresif biar hemat storage) ---------- */
/* ===== (P-cropper) CROP FOTO WAJIB SEBELUM DIUNGGAH =====
   Setiap kali pengguna memilih foto (dari kamera atau galeri), foto tidak langsung
   dikompres — ditampilkan dulu dalam modal crop dengan bingkai rasio 4:3 terkunci
   (mengikuti proporsi tampilan Foto Acuan/Standar pada layar assess), agar pengguna
   dapat memastikan bagian foto yang relevan tidak terpotong akibat perbedaan rasio
   kamera antar perangkat. Proses ini WAJIB — tidak ada opsi "Lewati".
   Setelah dikonfirmasi, hasil crop diteruskan ke callback yang sama seperti sebelumnya
   (handlePhoto / handlePhotoStandar) sehingga kompresi & penyimpanan tetap konsisten. */
const CROP_RATIO = 4/3; // lebar:tinggi
let _cropState = null;
function openCropper(file, onCropped){
  const reader = new FileReader();
  reader.onload = e => {
    const img = new Image();
    img.onload = () => {
      _cropState = { img, scale: 1, minScale: 1, offX: 0, offY: 0, onCropped, dragging:false, lastX:0, lastY:0 };
      renderCropperModal();
    };
    img.src = e.target.result;
  };
  reader.readAsDataURL(file);
}
/* Cropper dirender ke container TERPISAH (#cropper-root, dibuat otomatis kalau belum
   ada) — BUKAN ke #modal-root — supaya bisa tampil DI ATAS modal lain yang sedang
   terbuka (misal modal Tambah/Ubah Temuan) tanpa menghapus/menimpa modal tersebut. */
function _cropperRoot(){
  let el = document.getElementById('cropper-root');
  if(!el){ el = document.createElement('div'); el.id='cropper-root'; document.body.appendChild(el); }
  return el;
}
function renderCropperModal(){
  const cs = _cropState; if(!cs) return;
  // Ukuran bingkai crop di layar (CSS px), rasio 4:3 tetap, lebar menyesuaikan viewport
  const frameW = Math.min(360, window.innerWidth - 48);
  const frameH = frameW / CROP_RATIO;
  // Skala minimum: gambar harus menutupi seluruh bingkai (object-fit: cover)
  const s = Math.max(frameW / cs.img.width, frameH / cs.img.height);
  cs.minScale = s;
  if(cs.scale < s) cs.scale = s;
  cs.frameW = frameW; cs.frameH = frameH;
  _cropperRoot().innerHTML = `<div class="modal-bg" style="align-items:center;z-index:300">
    <div class="modal" style="max-width:${frameW+40}px;text-align:center">
      <h3 style="margin-bottom:4px">Atur Bagian Foto</h3>
      <p class="hint" style="margin-bottom:12px">Geser untuk memposisikan, gunakan penggeser untuk memperbesar. Bingkai hijau adalah bagian foto yang akan disimpan.</p>
      <div id="crop-frame" style="position:relative;width:${frameW}px;height:${frameH}px;margin:0 auto;overflow:hidden;border-radius:10px;border:3px solid var(--lime);background:#111;touch-action:none;cursor:grab">
        <img id="crop-img" src="${cs.img.src}" style="position:absolute;left:0;top:0;transform-origin:0 0;user-select:none;pointer-events:none">
      </div>
      <input id="crop-zoom" type="range" min="0" max="100" style="width:100%;margin-top:14px" oninput="cropZoom(this.value)">
      <div style="display:flex;gap:10px;margin-top:14px">
        <button class="btn btn-ghost" style="flex:1" onclick="cancelCropper()">Batalkan</button>
        <button class="btn btn-primary" style="flex:1" onclick="confirmCropper()">Gunakan Foto Ini</button>
      </div>
    </div>
  </div>`;
  // posisi awal: tengah
  cs.offX = (frameW - cs.img.width*cs.scale)/2;
  cs.offY = (frameH - cs.img.height*cs.scale)/2;
  updateCropTransform();
  const zoomRange = $('#crop-zoom');
  const maxScale = cs.minScale*3;
  zoomRange.value = Math.round(((cs.scale-cs.minScale)/(maxScale-cs.minScale))*100);
  attachCropDragHandlers();
}
function updateCropTransform(){
  const cs=_cropState; if(!cs) return;
  // clamp supaya bingkai selalu tertutup gambar
  const w=cs.img.width*cs.scale, h=cs.img.height*cs.scale;
  cs.offX = Math.min(0, Math.max(cs.frameW-w, cs.offX));
  cs.offY = Math.min(0, Math.max(cs.frameH-h, cs.offY));
  const el=$('#crop-img');
  if(el) el.style.transform = `translate(${cs.offX}px,${cs.offY}px) scale(${cs.scale})`;
}
function cropZoom(val){
  const cs=_cropState; if(!cs) return;
  const maxScale = cs.minScale*3;
  const newScale = cs.minScale + (maxScale-cs.minScale)*(val/100);
  // zoom terpusat ke tengah bingkai
  const cx=cs.frameW/2, cy=cs.frameH/2;
  const relX=(cx-cs.offX)/cs.scale, relY=(cy-cs.offY)/cs.scale;
  cs.scale=newScale;
  cs.offX=cx-relX*cs.scale; cs.offY=cy-relY*cs.scale;
  updateCropTransform();
}
function attachCropDragHandlers(){
  const frame=$('#crop-frame'); const cs=_cropState; if(!frame||!cs) return;
  const start=(x,y)=>{cs.dragging=true;cs.lastX=x;cs.lastY=y;frame.style.cursor='grabbing';};
  const move=(x,y)=>{
    if(!cs.dragging) return;
    cs.offX += x-cs.lastX; cs.offY += y-cs.lastY;
    cs.lastX=x; cs.lastY=y;
    updateCropTransform();
  };
  const end=()=>{cs.dragging=false;frame.style.cursor='grab';};
  frame.onmousedown=e=>start(e.clientX,e.clientY);
  window.addEventListener('mousemove',e=>move(e.clientX,e.clientY));
  window.addEventListener('mouseup',end);
  frame.ontouchstart=e=>{const t=e.touches[0];start(t.clientX,t.clientY);};
  frame.ontouchmove=e=>{const t=e.touches[0];move(t.clientX,t.clientY);e.preventDefault();};
  frame.ontouchend=end;
}
function closeCropper(){_cropperRoot().innerHTML='';}
function cancelCropper(){_cropState=null;closeCropper();}
function confirmCropper(){
  const cs=_cropState; if(!cs) return;
  // Render hasil crop ke canvas beresolusi tetap (960x720, rasio 4:3) sebelum
  // diteruskan ke callback (yang akan mengompresnya lebih lanjut sesuai konteks).
  const outW=960, outH=outW/CROP_RATIO;
  const cv=document.createElement('canvas'); cv.width=outW; cv.height=outH;
  const ctx=cv.getContext('2d');
  // faktor skala dari koordinat layar crop ke koordinat canvas output
  const k = outW/cs.frameW;
  ctx.drawImage(cs.img, cs.offX*k, cs.offY*k, cs.img.width*cs.scale*k, cs.img.height*cs.scale*k);
  cv.toBlob(blob=>{
    const croppedFile = new File([blob], 'cropped.jpg', {type:'image/jpeg'});
    const cb=cs.onCropped;
    _cropState=null; closeCropper();
    cb(croppedFile);
  }, 'image/jpeg', 0.9);
}
function handlePhoto(file,cb){
  if(!storageOK()){toastError('Penyimpanan hampir penuh — mohon lakukan pencadangan dan hapus data lama terlebih dahulu');return;}
  const reader=new FileReader();
  reader.onload=e=>{
    const img=new Image();
    img.onload=()=>{
      const max=720;let{width:w,height:h}=img;          // turun dari 900 -> 720
      if(w>h&&w>max){h=h*max/w;w=max;}else if(h>max){w=w*max/h;h=max;}
      const cv=document.createElement('canvas');cv.width=w;cv.height=h;
      cv.getContext('2d').drawImage(img,0,0,w,h);
      const url=cv.toDataURL('image/jpeg',0.5);          // kualitas 0.6 -> 0.5
      cb(url);
    };
    img.src=e.target.result;
  };
  reader.readAsDataURL(file);
}
/* (P-concern3) Kompresi lebih agresif KHUSUS foto standar/acuan — foto ini disebar ke
   SEMUA asesor lewat STORE.config (bukan cuma tersimpan lokal 1 device seperti foto
   assessment), jadi ukurannya perlu ditekan lebih jauh (400px, kualitas rendah) supaya
   tidak ikut menggerus kuota localStorage 5MB milik setiap asesor. */
function handlePhotoStandar(file,cb){
  const reader=new FileReader();
  reader.onload=e=>{
    const img=new Image();
    img.onload=()=>{
      const max=400;let{width:w,height:h}=img;
      if(w>h&&w>max){h=h*max/w;w=max;}else if(h>max){w=w*max/h;h=max;}
      const cv=document.createElement('canvas');cv.width=w;cv.height=h;
      cv.getContext('2d').drawImage(img,0,0,w,h);
      const url=cv.toDataURL('image/jpeg',0.35);
      cb(url);
    };
    img.src=e.target.result;
  };
  reader.readAsDataURL(file);
}
/* Perkirakan ukuran total fotoStandar (bytes) — ditampilkan ke admin di tab Foto Standar
   supaya sadar berapa besar kontribusinya ke kuota localStorage seluruh asesor. */
function fotoStandarUsage(){
  const fs=STORE.config.fotoStandar||{};
  let bytes=0;
  Object.keys(fs).forEach(areaId=>Object.keys(fs[areaId]).forEach(asp=>{
    const perPU=fs[areaId][asp]||{};
    Object.keys(perPU).forEach(pu=>{
      (perPU[pu]||[]).forEach(g=>{bytes+=((g&&g.url)||'').length;});
    });
  }));
  return bytes;
}
/* perkiraan sisa storage: localStorage limit ~5MB. Cek pemakaian sekarang. */
function storageUsage(){
  let bytes=0;try{for(const k in localStorage){if(localStorage.hasOwnProperty(k))bytes+=(localStorage[k].length+k.length)*2;}}catch(e){}
  return bytes; // approx bytes
}
function storageOK(){return storageUsage()<4.3*1024*1024;} // sisakan buffer dari ~5MB

/* main render dispatch defined in app2.js */
window.addEventListener('DOMContentLoaded',()=>{render();checkRemoteConfig();});

/* ===== FITUR 3: tarik config terbaru dari Google (kalau online) =====
   (P-syncstatus) Status sync formulir disimpan global (SYNC_STATUS) supaya bisa
   ditampilkan sebagai indikator jelas di Home — bukan cuma toast sekilas yang
   gampang kelewatan. Status: 'checking' | 'synced' | 'failed' | 'disabled'.
   Kalau gagal, asesor WAJIB coba lagi sebelum bisa memulai assessment baru
   (lihat startAssess()), supaya tidak diam-diam pakai formulir/target yang basi.
   PENTING: selalu pakai render() (bukan renderHome() langsung) dan cek getAuth()
   dulu — checkRemoteConfig() bisa terpanggil dari DOMContentLoaded SEBELUM user
   login, saat VIEW masih default 'home' tapi belum ada sesi auth sama sekali. */
let SYNC_STATUS={state:'checking',lastCheckedAt:null,version:null,error:null};
function _refreshHomeIfNeeded(){
  if(VIEW==='home'&&getAuth())render(); // hanya re-render kalau memang sudah login & lagi di Home
}
async function checkRemoteConfig(){
  if(!SYNC_URL){SYNC_STATUS={state:'disabled',lastCheckedAt:new Date().toISOString(),version:STORE.config.version||1,error:null};_refreshHomeIfNeeded();return;}
  SYNC_STATUS.state='checking';
  _refreshHomeIfNeeded();
  // JANGAN timpa kalau admin punya editan lokal yang belum di-sync
  if(STORE.config&&STORE.config._dirty){
    SYNC_STATUS={state:'synced',lastCheckedAt:new Date().toISOString(),version:STORE.config.version||1,error:null,localDirty:true};
    _refreshHomeIfNeeded();
    return;
  }
  try{
    const res=await fetch(SYNC_URL+'?action=config');
    const out=await res.json();
    if(!out.ok||!out.config){
      // belum ada config master di Google sama sekali — bukan kegagalan, cuma belum pernah di-push
      SYNC_STATUS={state:'synced',lastCheckedAt:new Date().toISOString(),version:STORE.config.version||1,error:null};
      _refreshHomeIfNeeded();
      return;
    }
    const remoteVer=out.config.version||0;
    const localVer=(STORE.config&&STORE.config.version)||0;
    if(remoteVer>localVer){
      STORE.config=out.config;
      saveStore();
      toast('📋 Form audit diperbarui ke versi '+remoteVer);
    }
    SYNC_STATUS={state:'synced',lastCheckedAt:new Date().toISOString(),version:STORE.config.version||1,error:null};
    _refreshHomeIfNeeded();
  }catch(e){
    SYNC_STATUS={state:'failed',lastCheckedAt:new Date().toISOString(),version:STORE.config.version||1,error:e.message};
    _refreshHomeIfNeeded();
  }
}
function retrySyncConfig(){checkRemoteConfig();}

/* ================= RENDER ================= */
function render(){
  const auth=getAuth();
  if(!auth){renderLogin();return;}
  // (P-tl-uid) Akun PIC Tindak Lanjut dikunci total ke layar Tindak Lanjut — gak ada akses ke
  // Beranda/menu admin lain, apapun VIEW yang ditarget.
  if(auth.role==='tindaklanjut'){renderTindakLanjut();return;}
  const _ap=app();if(_ap){_ap.style.maxWidth='';_ap.classList.toggle('kalibrasi-theme',!!(DRAFT&&DRAFT.isKalibrasi&&(VIEW==='assess'||VIEW==='report')));}
  if(VIEW==='kalibrasi'){renderKalibrasiPicker();return;}
  if(VIEW==='panduan'){renderPanduan();return;}
  if(VIEW==='tindaklanjut'&&auth.role==='admin'){renderTindakLanjut();return;}
  if(VIEW==='admin'&&auth.role==='admin'){renderAdmin();return;}
  if(VIEW==='assess'&&DRAFT){renderAssess();return;}
  if(VIEW==='report'&&DRAFT){renderReport();return;}
  if(VIEW==='findings'&&DRAFT){renderFindings();return;}
  if(VIEW==='present'&&DRAFT){renderPresent();return;}
  if(VIEW==='dashboard'){renderDashboard();return;}
  if(VIEW==='dashnilai'){renderDashNilai();return;}
  if(VIEW==='dashsafety'){renderDashSafety();return;}
  if(VIEW==='temuansaya'&&auth.role==='asesor'){renderTemuanSaya();return;}
  renderHome();
}

/* ---------- LOGIN ---------- */
let loginRole='asesor';
function renderLogin(){
  app().innerHTML=`
  <div class="login-hero">
    <img src="${LOGO_5R}" alt="5R Komitmen Kita" class="login-logo5r">
    <h1>Assesment 5R</h1>
    <div class="tag">Audit Ringkas · Rapi · Resik · Rawat · Rajin — Direktorat Operasi</div>
    <div class="seg">
      <button class="${loginRole==='asesor'?'on':''}" onclick="loginRole='asesor';renderLogin()">Asesor</button>
      <button class="${loginRole==='tindaklanjut'?'on':''}" onclick="loginRole='tindaklanjut';renderLogin()">Tindak Lanjut</button>
      <button class="${loginRole==='admin'?'on':''}" onclick="loginRole='admin';renderLogin()">Admin</button>
    </div>
    <div id="login-err"></div>
    ${loginRole!=='admin'?`
      <label class="field"><span class="lbl">Username</span>
        <input class="input" id="li-user" placeholder="Username" autocomplete="username"></label>
      <label class="field"><span class="lbl">Kata Sandi</span>
        <input class="input" id="li-pass" type="password" placeholder="••••••" autocomplete="current-password"></label>
      <p class="hint" style="color:rgba(255,255,255,.55);margin-top:-8px">Belum punya akun? Hubungi admin untuk didaftarkan.</p>
    `:`
      <label class="field"><span class="lbl">Kata Sandi Administrator</span>
        <input class="input" id="li-pass" type="password" placeholder="••••••"></label>
    `}
    <button class="btn btn-amber btn-block" style="margin-top:6px" id="li-submit" onclick="doLogin()">Masuk</button>
    <div class="login-footer">
      <span class="cap">Dipersembahkan oleh</span>
      <img src="${LOGO_PL}" alt="Pertamina Lubricants" class="login-pl">
    </div>
  </div>`;
}
/* (P-uid) Hash SHA-256 memakai Web Crypto API bawaan browser — tidak perlu library
   tambahan. Password ASLI tidak pernah dikirim ke jaringan/disimpan di mana pun;
   yang dikirim dan dibandingkan hanya hash-nya. */
async function sha256Hex(text){
  const enc=new TextEncoder().encode(text);
  const buf=await crypto.subtle.digest('SHA-256',enc);
  return Array.from(new Uint8Array(buf)).map(b=>b.toString(16).padStart(2,'0')).join('');
}
async function doLogin(){
  const pass=($('#li-pass')||{}).value||'';
  const err=$('#login-err');
  if(loginRole==='admin'){
    if(pass!==ADMIN_PASS){err.innerHTML='<div class="login-err">Kata Sandi Administrator salah.</div>';return;}
    setAuth({role:'admin',name:'Admin'});VIEW='home';render();checkRemoteConfig();
    return;
  }
  // (P-uid) Login asesor: verifikasi username+password ke server (wajib online sekali di awal)
  const username=($('#li-user')||{}).value.trim();
  if(!username){err.innerHTML='<div class="login-err">Username wajib diisi.</div>';return;}
  if(!pass){err.innerHTML='<div class="login-err">Kata sandi wajib diisi.</div>';return;}
  if(!SYNC_URL){err.innerHTML='<div class="login-err">Sinkronisasi belum diaktifkan pada aplikasi ini — login asesor memerlukan koneksi ke server.</div>';return;}
  const btn=$('#li-submit');if(btn){btn.disabled=true;btn.textContent='Memeriksa…';}
  err.innerHTML='';
  try{
    const passwordHash=await sha256Hex(pass);
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({secret:SYNC_SECRET,type:'login',username,passwordHash})});
    const out=await res.json();
    if(out.ok){
      // Role sesungguhnya ditentukan server (bukan dipercaya dari segmen yang diklik di layar login)
      if(out.role==='tindaklanjut'){
        setAuth({role:'tindaklanjut',name:out.namaLengkap||username,username,pu:out.puDitugaskan||''});
        VIEW='tindaklanjut';render();
      }else{
        setAuth({role:'asesor',name:out.namaLengkap||username,username});
        VIEW='home';render();checkRemoteConfig();refreshAsrPending();
      }
    }else{
      err.innerHTML='<div class="login-err">'+esc(out.error||'Login gagal.')+'</div>';
      if(btn){btn.disabled=false;btn.textContent='Masuk';}
    }
  }catch(e){
    err.innerHTML='<div class="login-err">Gagal terhubung ke server. Periksa koneksi internet Anda dan coba lagi.</div>';
    if(btn){btn.disabled=false;btn.textContent='Masuk';}
  }
}

/* ---------- TOPBAR ---------- */
function topbar(title,sub){
  const auth=getAuth();
  return `<div class="topbar">
    <button class="hb-btn" onclick="openDrawer()" title="Menu">☰</button>
    <img src="${LOGO_5R}" alt="5R" class="topbar-logo">
    <div><div class="ttl">${esc(title)}</div><div class="sub">${esc(sub||'')}</div></div>
    <div class="right">
      <span class="chip">${esc(_roleLabel(auth.role))}</span>
      <button class="icon-btn" onclick="openPanduan()" title="Panduan Penggunaan" style="font-weight:800;border:1.5px solid rgba(255,255,255,.4);border-radius:50%;width:24px;height:24px;font-size:13px;line-height:1">?</button>
      <button class="icon-btn" onclick="logout()" title="Keluar">⏻</button>
    </div></div>`;
}
function _roleLabel(r){return r==='asesor'?'asesor':r==='admin'?'admin':r==='tindaklanjut'?'tindak lanjut':(r||'');}
function openDrawer(){
  const auth=getAuth();if(!auth)return;
  const dft=loadDraft();
  const mr=$('#modal-root');
  mr.innerHTML=`<div class="drawer-bg" id="drawer-bg" onclick="closeDrawer()"></div>
  <div class="drawer" id="drawer">
    <div class="drawer-head">
      <div class="nm">${esc(auth.name||'Pengguna')}</div>
      <div class="rl">${esc(auth.role)}</div>
    </div>
    <div class="drawer-nav">
      ${auth.role==='tindaklanjut'?`
      <p class="hint" style="padding:0 14px;margin-bottom:6px">Akun ini dikunci khusus untuk Tindak Lanjut Temuan PU ${esc(auth.pu||'')}.</p>
      `:`
      <button class="drawer-item" onclick="drawerGo('home')"><span class="di-ic">🏠</span> Beranda</button>
      ${auth.role==='admin'?`<button class="drawer-item" onclick="drawerGo('tindaklanjut')"><span class="di-ic">🛠️</span> Tindak Lanjut Temuan</button>`:''}
      ${auth.role==='asesor'?`<button class="drawer-item" onclick="drawerGo('temuansaya')"><span class="di-ic">✅</span> Temuan Saya${_asrPending?` <span style="background:var(--red);color:#fff;font-size:11px;font-weight:800;padding:1px 8px;border-radius:99px;margin-left:4px">${_asrPending}</span>`:''}</button>`:''}
      <button class="drawer-item" onclick="drawerGo('dashnilai')"><span class="di-ic">📊</span> Dashboard Nilai</button>
      <button class="drawer-item" onclick="drawerGo('dashsafety')"><span class="di-ic">⚠️</span> Dashboard Safety (K3)</button>
      <button class="drawer-item" onclick="drawerGo('dashboard')"><span class="di-ic">🔍</span> Dashboard Temuan</button>
      ${dft?`<button class="drawer-item" onclick="drawerResume()"><span class="di-ic">📝</span> Lanjutkan Konsep Tersimpan</button>`:''}
      ${auth.role==='admin'?`<button class="drawer-item" onclick="drawerGo('admin')"><span class="di-ic">⚙️</span> Kelola Formulir & Butir Audit</button>`:''}
      `}
      <button class="drawer-item" onclick="closeDrawer();openPanduan()"><span class="di-ic">📘</span> Panduan Penggunaan</button>
      <button class="drawer-item danger" onclick="closeDrawer();logout()"><span class="di-ic">🚪</span> Keluar</button>
    </div>
    <div class="drawer-foot">Assesment 5R · Direktorat Operasi</div>
  </div>`;
  requestAnimationFrame(()=>{$('#drawer-bg').classList.add('on');$('#drawer').classList.add('on');});
}
function closeDrawer(){
  const bg=$('#drawer-bg'),dr=$('#drawer');
  if(bg)bg.classList.remove('on');if(dr)dr.classList.remove('on');
  setTimeout(()=>{const mr=$('#modal-root');if(mr)mr.innerHTML='';},250);
}
function drawerGo(view){
  closeDrawer();
  if(view==='admin'&&getAuth().role!=='admin')return;
  if(_unsavedDrafts()&&!confirm(`${_unsavedDraftsMsg()}\n\nTetap pindah halaman?`))return;
  VIEW=view;render();
}
/* Jumlah draf lokal yang belum diunggah (modul Tindak Lanjut
   + perubahan Kelola Formulir/Target yang belum "Sinkronkan ke Seluruh Asesor") */
function _unsavedDrafts(){
  var n=0;
  try{n+=Object.keys(TL_DRAFT||{}).length;}catch(e){}
  try{if(STORE.config&&STORE.config._dirty)n+=1;}catch(e){}
  return n;
}
/* Rincian per-sumber, biar popup peringatan jelas menyebut menu mana yang
   perubahannya belum dikirim — bukan cuma "ada X perubahan" yang membingungkan. */
function _unsavedDraftsDetail(){
  var parts=[];
  try{var n=Object.keys(TL_DRAFT||{}).length;if(n)parts.push(n+' di Tindak Lanjut Temuan');}catch(e){}
  try{if(STORE.config&&STORE.config._dirty)parts.push('perubahan di Kelola Formulir (belum "Sinkronkan ke Seluruh Asesor")');}catch(e){}
  return parts;
}
function _unsavedDraftsMsg(){
  var d=_unsavedDraftsDetail();
  if(!d.length)return '';
  return 'Ada perubahan belum dikirim ke Google:\n• '+d.join('\n• ');
}
window.addEventListener('beforeunload',function(e){
  if(_unsavedDrafts()){e.preventDefault();e.returnValue='';}
});
function drawerResume(){closeDrawer();resumeDraft();}

/* ---------- HOME ---------- */
let homePU=null,homeLoc=null,homePeriode=null,homeTahun=null,homeJenis=null;
function renderHome(){
  const auth=getAuth();
  const pus=Object.keys(STORE.config.matrix);
  if(!homePU)homePU=pus[0];
  const locs=Object.keys(STORE.config.matrix[homePU]||{});
  if(!homeLoc||!locs.includes(homeLoc))homeLoc=locs[0]||null;
  const _curYear=new Date().getFullYear();
  if(!homeTahun)homeTahun=_curYear;
  if(!homeJenis)homeJenis='Resmi';
  if(!homePeriode)homePeriode='End Year';
  const dft=loadDraft();
  const resumeHtml=dft?`<div class="card" style="border:2px solid var(--amber);background:#FFF8EA">
      <div style="font-weight:800;font-family:Archivo;margin-bottom:4px">Lanjutkan Penilaian yang Belum Selesai?</div>
      <p class="hint" style="margin-bottom:12px">Terdapat penilaian yang belum selesai: <b>${esc(dft.pu)} — ${esc(dft.loc)}</b> (${draftProgress(dft).pct}% terisi).</p>
      <div style="display:flex;gap:10px">
        <button class="btn btn-amber" style="flex:1" onclick="resumeDraft()">Lanjutkan</button>
        <button class="btn btn-ghost btn-sm" onclick="discardDraft()">Batalkan</button>
      </div></div>`:'';

  // (P-syncstatus) Indikator status sync formulir — beda tampilan asesor vs admin
  const jamCek=SYNC_STATUS.lastCheckedAt?new Date(SYNC_STATUS.lastCheckedAt).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'}):'—';
  let syncBanner='';
  if(SYNC_STATUS.state==='checking'){
    syncBanner=`<div class="card" style="background:#F4F8F5;display:flex;align-items:center;gap:10px">
      <span style="font-size:18px">⏳</span><div style="font-size:13px;color:var(--muted)">Memeriksa pembaruan formulir dari Google…</div></div>`;
  }else if(SYNC_STATUS.state==='failed'){
    syncBanner=`<div class="card" style="background:#FBEEEC;border-color:#E6B0AA">
      <div style="display:flex;gap:10px;align-items:flex-start;margin-bottom:10px">
        <span style="font-size:20px">⚠️</span>
        <div><div style="font-weight:800;font-size:14px;color:var(--red);margin-bottom:4px">Gagal Memuat Pembaruan Formulir</div>
        <div style="font-size:12px;color:var(--muted)">Aplikasi tidak berhasil memeriksa versi formulir terbaru dari Google (kemungkinan tidak ada sinyal internet). Untuk memastikan Anda menilai dengan klausul dan target yang benar, mohon:<br>
        1) Periksa koneksi internet perangkat Anda.<br>
        2) Ketuk tombol "Coba Sinkron Ulang" di bawah.<br>
        3) Jika masih gagal, hubungi admin sebelum melanjutkan penilaian baru.</div></div>
      </div>
      <button class="btn btn-primary btn-block btn-sm" onclick="retrySyncConfig()">🔄 Coba Sinkron Ulang</button>
    </div>`;
  }else if(SYNC_STATUS.state==='disabled'){
    syncBanner=`<div class="card" style="background:var(--concrete)"><div style="font-size:12px;color:var(--muted)">Mode luring — sinkronisasi formulir belum diaktifkan pada aplikasi ini.</div></div>`;
  }else{
    syncBanner=`<div class="card" style="padding:10px 14px;display:flex;align-items:center;gap:8px">
      <span style="color:var(--lime);font-weight:800">✓</span>
      <div style="font-size:12px;color:var(--muted)">Formulir terbaru (v${STORE.config.version||1}) · terakhir diperiksa ${jamCek}</div>
    </div>`;
  }

  // (P-syncstatus) Banner besar khusus admin: ada perubahan formulir yang BELUM di-push ke asesor
  const adminDirtyBanner=(auth.role==='admin'&&STORE.config&&STORE.config._dirty)?`<div class="card" style="background:#FEF9EC;border:2px solid var(--amber)">
    <div style="display:flex;gap:10px;align-items:flex-start;margin-bottom:10px">
      <span style="font-size:22px">⚠️</span>
      <div><div style="font-weight:800;font-size:15px;color:#9A6B00;margin-bottom:4px">Ada Perubahan Formulir Belum Disinkronkan</div>
      <div style="font-size:13px;color:var(--muted)">Anda mengubah Area Pemeriksaan, klausul, Formulir per Lokasi, atau Target Nilai, tetapi BELUM mengirimkannya ke seluruh asesor. Selama belum disinkronkan, asesor masih menggunakan formulir versi lama (v${STORE.config.version||1}). <span style="font-weight:700">(Catatan: perubahan pada Foto Standar/Galeri sudah otomatis tersinkron secara langsung dan tidak memerlukan langkah ini.)</span></div></div>
    </div>
    <button class="btn btn-amber btn-block" onclick="pushConfig()">Sinkronkan Sekarang ke Seluruh Asesor</button>
  </div>`:'';

  // (P-syncstatus) Asesor WAJIB berhasil sync sebelum bisa memulai assessment baru
  const blokirMulai=(auth.role==='asesor'&&SYNC_STATUS.state==='failed');

  app().innerHTML=topbar('Assesment 5R','Selamat datang, '+auth.name)+`
  <div class="wrap">
    ${_panduanSeen()?'':`<div class="card" style="border:1.5px solid var(--green-400);display:flex;align-items:center;gap:12px">
      <span style="font-size:22px">📘</span>
      <div style="flex:1"><div style="font-weight:700;font-size:13px">Panduan Penggunaan</div>
      <div style="font-size:12px;color:var(--muted)">Langkah kerja sesuai peran Anda tersedia di sini.</div></div>
      <button class="btn btn-primary btn-sm" onclick="openPanduan()">Buka</button>
      <button class="icon-btn" style="color:var(--muted);font-size:18px" onclick="_panduanDismiss()" title="Sembunyikan">×</button>
    </div>`}
    ${adminDirtyBanner}
    ${(auth.role==='asesor'&&_asrPending)?`<div class="card" style="background:#FEF9EC;border:2px solid var(--amber);cursor:pointer" onclick="VIEW='temuansaya';render()">
      <div style="font-weight:800;font-size:14px;color:#9A6B00">🔔 ${_asrPending} temuan menunggu verifikasi Anda</div>
      <div style="font-size:12px;color:var(--muted);margin-top:2px">Tim Tindak Lanjut sudah mengunggah bukti perbaikan. Ketuk untuk memverifikasi. ›</div>
    </div>`:''}
    ${syncBanner}
    ${resumeHtml}
    <div class="card">
      <h2>Mulai Penilaian</h2>
      <p class="hint">Pilih periode, tahun, jenis penilaian, Production Unit, dan lokasi yang akan dinilai.</p>
      ${blokirMulai?`<div class="login-err" style="background:var(--red);margin-bottom:14px">Penilaian baru dikunci sampai formulir berhasil disinkronkan. Lihat peringatan di atas.</div>`:''}
      <div style="display:flex;gap:10px;${blokirMulai?'opacity:.4;pointer-events:none':''}">
        <label class="field" style="flex:1"><span class="lbl">Tahun</span>
          <select class="input" id="h-tahun" onchange="homeTahun=parseInt(this.value,10);updatePeriodeLabel(this.value)">${tahunOptions(homeTahun)}</select></label>
        <label class="field" style="flex:1"><span class="lbl">Jenis</span>
          <select class="input" id="h-jenis" onchange="homeJenis=this.value">
            <option value="Resmi" ${homeJenis==='Resmi'?'selected':''}>Asesmen Direktorat Operasi</option>
            <option value="Internal" ${homeJenis==='Internal'?'selected':''}>Internal</option>
            <option value="SafetyOnly" ${homeJenis==='SafetyOnly'?'selected':''}>Safety Only (HSSE)</option>
          </select></label>
      </div>
      <div style="${blokirMulai?'opacity:.4;pointer-events:none':''}">
      <label class="field"><span class="lbl">Periode</span>
        <select class="input" id="h-periode" onchange="homePeriode=this.value">
          <option value="Mid Year" id="h-periode-mid" ${homePeriode==='Mid Year'?'selected':''}>Mid Year ${homeTahun}</option>
          <option value="End Year" id="h-periode-end" ${homePeriode==='End Year'?'selected':''}>End Year ${homeTahun}</option>
        </select></label>
      <label class="field"><span class="lbl">Production Unit</span>
        <select class="input" id="h-pu" onchange="homePU=this.value;renderHome()">
          ${pus.map(p=>`<option ${p===homePU?'selected':''}>${esc(p)}</option>`).join('')}
        </select></label>
      <label class="field"><span class="lbl">Lokasi / Area</span>
        <select class="input" id="h-loc" onchange="homeLoc=this.value">
          ${locs.map(l=>`<option ${l===homeLoc?'selected':''}>${esc(l)}</option>`).join('')}
        </select></label>
      </div>
      <button class="btn btn-primary btn-block" onclick="startAssess()" ${blokirMulai?'disabled style="opacity:.4"':''}>Mulai →</button>
    </div>

    ${STORE.sessions.length?`<div class="card">
      <h2>Riwayat Penilaian Tersimpan</h2>
      <p class="hint">${STORE.sessions.length} penilaian tersimpan pada perangkat ini.</p>
      ${STORE.sessions.slice().reverse().slice(0,8).map(s=>{
        const g=gradeFor(s.avg);
        return `<div class="area-item" onclick="openSession('${s.id}')">
          <div style="flex:1"><div class="nm">${s.isKalibrasi?'<span style="background:#5B21B6;color:#fff;font-size:10px;font-weight:800;padding:2px 7px;border-radius:99px;margin-right:6px">🎯 KALIBRASI</span>':''}${esc(s.pu)} — ${esc(s.loc)}</div>
          <div class="st">${esc(s.periode||"")}${s.tahun?' '+esc(s.tahun):''}${s.jenis?' · '+esc(jenisLabel(s.jenis)):''} · ${esc(s.date)} · ${esc(s.asesor)}</div></div>
          <span class="badge done" style="background:${g.color}">${s.avg?s.avg.toFixed(2):'—'}</span>
          <button class="btn btn-ghost btn-sm" style="color:var(--red);border-color:#E6B0AA;padding:2px 8px;font-size:11px;margin-left:6px" onclick="event.stopPropagation();deleteSession('${s.id}')">Hapus</button></div>`;
      }).join('')}
      <button class="btn btn-ghost btn-block btn-sm" style="margin-top:8px;color:var(--red);border-color:#E6B0AA" onclick="clearMyData()">Hapus Data pada Perangkat Ini</button>
    </div>`:''}

    ${SYNC_URL?`<button class="btn btn-ghost btn-block" style="margin-bottom:10px;border-color:#C4B5FD;color:#5B21B6" onclick="VIEW='kalibrasi';render()">🎯 Kalibrasi Hasil Penilaian</button>`:''}
    ${auth.role==='admin'?`<button class="btn btn-ghost btn-block" style="margin-bottom:10px" onclick="VIEW='admin';render()">⚙ Kelola Formulirulir & Butir Audit</button>`:''}
    <button class="btn btn-ghost btn-block" style="margin-bottom:10px" onclick="VIEW='dashnilai';render()">Dashboard Nilai</button>
    <button class="btn btn-ghost btn-block" style="margin-bottom:10px" onclick="VIEW='dashsafety';render()">Dashboard Safety (K3)</button>
    <button class="btn btn-ghost btn-block" onclick="VIEW='dashboard';render()">Dashboard Analisis Temuan</button>
  </div>`;
}

/* ========================= PANDUAN PENGGUNAAN (per peran) ========================= */
let PANDUAN_FROM='home';
function _panduanSeen(){try{return localStorage.getItem('panduan_seen')==='1';}catch(e){return false;}}
function _panduanDismiss(){try{localStorage.setItem('panduan_seen','1');}catch(e){}renderHome();}
function openPanduan(){
  if(VIEW==='panduan')return;
  PANDUAN_FROM=VIEW||'home';
  try{localStorage.setItem('panduan_seen','1');}catch(e){}
  VIEW='panduan';render();
}
function panduanFlowSVG(role){
  // role: 'asesor' | 'admin' — kotak yang jadi tugasnya disorot
  const hi='#0B3D2E', dim='#9DB0A6', lime='#39B54A';
  const c1=(role==='asesor')?hi:dim, c2=(role==='admin')?hi:dim;
  function box(y,c,t1,t2){return `
    <rect x="40" y="${y}" width="240" height="46" rx="9" fill="#fff" stroke="${c}" stroke-width="${c===hi?2.5:1.5}"/>
    <text x="160" y="${y+19}" text-anchor="middle" font-size="12" font-weight="700" fill="${c}">${t1}</text>
    <text x="160" y="${y+35}" text-anchor="middle" font-size="10.5" fill="#6B7A72">${t2}</text>`;}
  function arrow(y){return `<line x1="160" y1="${y}" x2="160" y2="${y+18}" stroke="#9DB0A6" stroke-width="1.5" marker-end="url(#ar)"/>`;}
  return `<svg viewBox="0 0 320 210" style="width:100%;max-width:340px;display:block;margin:6px auto">
    <defs><marker id="ar" markerWidth="8" markerHeight="8" refX="5" refY="4" orient="auto"><path d="M0 0 L6 4 L0 8 z" fill="#9DB0A6"/></marker></defs>
    ${box(8,c1,'1 · ASESOR','Menilai 5R & mencatat temuan')}
    ${arrow(54)}
    ${box(80,c2,'2 · ADMIN','Perbaikan + konfirmasi WA ke asesor')}
    ${arrow(126)}
    <rect x="40" y="152" width="240" height="46" rx="9" fill="#EAF5EC" stroke="${lime}" stroke-width="1.5"/>
    <text x="160" y="171" text-anchor="middle" font-size="12" font-weight="800" fill="#0B3D2E">SELESAI</text>
    <text x="160" y="187" text-anchor="middle" font-size="10" fill="#1E7A5A">Status: Close (setelah Admin konfirmasi ke asesor)</text>
  </svg>`;
}
function _panduanRole(role){
  if(role==='admin')return{
    judul:'Peran Anda: Administrator',
    ring:'Anda mengelola formulir & akun asesor, DAN menangani seluruh Tindak Lanjut temuan (5R maupun Safety) untuk semua Production Unit — satu pintu, tidak ada akun tim tindak lanjut terpisah.',
    langkah:[
      '<b>Kelola Formulir & Butir Audit</b> — atur area pemeriksaan, formulir per lokasi, foto standar, dan target nilai. Setelah mengubah, tekan "Sinkronkan Formulir ke Seluruh Asesor" agar perubahan diterima seluruh asesor.',
      '<b>Kelola Asesor</b> — daftarkan akun asesor baru, reset kata sandi, serta mengaktifkan atau menonaktifkan akun.',
      '<b>Tindak Lanjut Temuan</b> — buka temuan (5R atau Safety) dari PU mana pun. Isi Penyebab/Target Penyelesaian (khusus 5R), Deskripsi Perbaikan, Tanggal, dan Foto After.',
      'Set status <b>Menunggu Verifikasi</b> setelah perbaikan selesai — temuan otomatis masuk ke inbox "Temuan Saya" milik asesor pembuat untuk disetujui/ditolak langsung lewat app (Admin/tim TL tidak bisa langsung Close sendiri).',
      '<b>Memantau</b> — Dashboard Nilai, Dashboard Safety (K3), dan Dashboard Analisis Temuan. Perhatikan penanda "temuan mandek lebih dari 7 hari".'
    ],
    faq:[
      ['Siapa yang menutup temuan?','Asesor pembuat temuan itu sendiri — lewat menu "Temuan Saya", setelah tim TL mengirim status Menunggu Verifikasi.'],
      ['Asesor bisa menutup sendiri temuannya?','Bisa. Asesor melihat foto before/after lewat menu "Temuan Saya" lalu menekan Setujui (jadi Close) atau Tolak (balik ke Open + wajib isi alasan, tim TL akan merevisi).'],
      ['Bagaimana menghapus data uji sebelum penggunaan resmi?','Melalui editor Apps Script — jalankan fungsi cleanseData atau cleanseDataByPeriode (bisa difilter per Tahun+Periode). Lihat dokumen DEPLOY_V2.']
    ]
  };
  return{ // asesor
    judul:'Peran Anda: Asesor',
    ring:'Anda melakukan penilaian 5R di lapangan, mencatat temuan beserta buktinya, lalu memverifikasi bahwa perbaikan yang dikerjakan tim tindak lanjut telah sesuai.',
    langkah:[
      'Pada Beranda, tentukan periode, tahun, jenis penilaian, Production Unit, dan lokasi, kemudian tekan <b>Mulai</b>. Jawab setiap klausul dengan Ya atau Tidak.',
      'Setiap aspek bernilai rendah otomatis menjadi temuan. Untuk aspek yang memiliki jawaban <b>Tidak</b>, isi keterangan temuan dan lampirkan foto (wajib).',
      'Temuan keselamatan (K3) dapat dicatat kapan saja melalui tombol <b>⚠ Temuan Safety</b> pada kotak area. Foto wajib dilampirkan.',
      'Setelah seluruh area selesai, buka halaman Hasil dan tekan <b>Kirim ke Google</b>. Sesi terkunci setelah terkirim.',
      'Buka menu <b>Temuan Saya</b> untuk memantau status. Status <b>Menunggu Verifikasi</b> berarti tim Tindak Lanjut sudah mengerjakan perbaikan — cek foto before/after lalu tekan <b>Setujui</b> (temuan ditutup) atau <b>Tolak</b> (balik ke Open, isi alasan supaya tim TL tahu apa yang perlu direvisi).'
    ],
    faq:[
      ['Foto wajib untuk apa saja?','Untuk setiap aspek yang memiliki jawaban "Tidak", dan untuk setiap temuan keselamatan (K3).'],
      ['Mengapa temuan saya masih terbuka?','Perbaikan belum dikerjakan Admin, atau Admin belum sempat menghubungi Anda untuk konfirmasi.'],
      ['Apa itu "draf"?','Perubahan disimpan lebih dulu pada perangkat Anda. Data baru masuk ke sistem setelah Anda menekan "Kirim ke Google".']
    ]
  };
}
function renderPanduan(){
  const auth=getAuth();
  const role=auth.role;
  const P=_panduanRole(role);
  app().innerHTML=topbar('Panduan Penggunaan',_roleLabel(role))+`
  <div class="wrap">
    <div class="card">
      <h2 style="font-size:17px">Alur Penanganan Temuan</h2>
      <p class="hint">Kotak berwarna gelap menandai tahap yang menjadi tanggung jawab Anda.</p>
      ${panduanFlowSVG(role)}
    </div>
    <div class="card">
      <h2 style="font-size:16px">${P.judul}</h2>
      <p style="font-size:13px;color:var(--ink);line-height:1.5">${P.ring}</p>
    </div>
    <div class="card">
      <h2 style="font-size:16px">Langkah Kerja</h2>
      <ol style="margin:0;padding-left:20px;font-size:13px;line-height:1.6">
        ${P.langkah.map(s=>`<li style="margin-bottom:8px">${s}</li>`).join('')}
      </ol>
    </div>
    <div class="card">
      <h2 style="font-size:16px">Pertanyaan Umum</h2>
      ${P.faq.map(f=>`<div style="margin-bottom:10px">
        <div style="font-size:13px;font-weight:700">${esc(f[0])}</div>
        <div style="font-size:12.5px;color:var(--muted);line-height:1.5">${esc(f[1])}</div>
      </div>`).join('')}
    </div>
    <div class="card" style="background:var(--concrete)">
      <h2 style="font-size:15px">Akun & Cara Masuk</h2>
      <table class="rep" style="font-size:12.5px"><tbody>
        <tr><td style="font-weight:700">Asesor</td><td>Nama pengguna dan kata sandi masing-masing (didaftarkan administrator).</td></tr>
        <tr><td style="font-weight:700">Tim Tindak Lanjut</td><td>Pilih tab "Tindak Lanjut" saat masuk. Akun per Production Unit: <b>tl-pug</b>, <b>tl-puc</b>, <b>tl-puj</b> — kata sandi sama dengan nama pengguna.</td></tr>
        <tr><td style="font-weight:700">Administrator</td><td>Pilih tab "Admin" saat masuk, lalu masukkan kata sandi administrator.</td></tr>
      </tbody></table>
    </div>
  </div>
  <div class="botbar"><button class="btn btn-primary btn-block" onclick="closePanduan()">Kembali</button></div>`;
}
function closePanduan(){
  let v=PANDUAN_FROM||'home';
  if(v==='panduan')v='home';
  VIEW=v;render();
}

/* [P11] label opsi Periode mengikuti tahun yang dipilih di field Tahun (bukan hardcode tahun berjalan) */
function updatePeriodeLabel(tahun){
  const mid=$('#h-periode-mid'),end=$('#h-periode-end');
  if(mid)mid.textContent='Mid Year '+tahun;
  if(end)end.textContent='End Year '+tahun;
}
function deleteSession(id){
  const s=STORE.sessions.find(x=>x.id===id);
  if(!s)return;
  const label=`${s.pu} — ${s.loc} (${s.periode||''} ${s.tahun||''})`.trim();
  const warn=s.synced?'':`\n\n⚠️ Sesi ini BELUM terkirim ke Google. Data akan hilang permanen.`;
  if(!confirm(`Hapus sesi penilaian berikut?\n\n${label}${warn}`))return;
  STORE.sessions=STORE.sessions.filter(x=>x.id!==id);
  saveStore();renderHome();toast('Sesi penilaian telah dihapus');
}
function clearMyData(){
  const unsynced=STORE.sessions.filter(s=>!s.synced).length;
  if(unsynced>0){
    if(!confirm(`⚠️ PERINGATAN: ada ${unsynced} assessment yang BELUM terkirim ke Google.\n\nKalau dihapus sekarang, data itu HILANG PERMANEN dan tidak bisa dikembalikan.\n\nDisarankan kirim dulu (☁) sebelum hapus. Tetap hapus?`))return;
    if(!confirm(`Yakin? ${unsynced} data yang belum terkirim akan benar-benar hilang.`))return;
  }else{
    if(!confirm('Hapus seluruh data penilaian pada perangkat ini? Seluruh data telah tersinkron ke Google sehingga aman untuk dihapus.'))return;
  }
  STORE.sessions=[];
  clearDraft();
  saveStore();
  toast('Data pada perangkat ini telah dihapus');
  renderHome();
}

function startAssess(){
  const auth=getAuth();
  if(auth.role==='asesor'&&SYNC_STATUS.state==='failed'){
    toastError('⛔ Penilaian baru dikunci — formulir belum berhasil disinkronkan. Coba sinkron ulang dari Beranda.');
    return;
  }
  const pu=$('#h-pu').value, loc=$('#h-loc').value, periode=$('#h-periode').value;
  const tahun=parseInt(($('#h-tahun')||{}).value,10)||new Date().getFullYear();  // [MT]
  const jenis=($('#h-jenis')||{}).value||'Resmi';                                // [MT]
  // ANTI-DOUBLE: 1 PU+Lokasi+Periode+Tahun+Jenis cuma boleh sekali (cek data di HP ini) [MT]
  const dup=STORE.sessions.find(s=>s.pu===pu&&s.loc===loc&&(s.periode||'')===(periode||'')&&(s.tahun||'')===tahun&&(s.jenis||'Resmi')===jenis);
  if(dup){
    toast(`⛔ ${loc} (${pu}) ${periode} ${tahun} [${jenisLabel(jenis)}] sudah dinilai. Tidak boleh dobel.`);
    return;
  }
  const isSafetyOnly = jenis === 'SafetyOnly';
  const areas = isSafetyOnly ? [] : (STORE.config.matrix[pu]||{})[loc]||[];
  // map area names -> ids
  const areaIds=areas.map(nm=>{const a=STORE.config.areaChecks.find(x=>x.name===nm);return a?a.id:null;}).filter(Boolean);
  DRAFT={id:'s'+Date.now(),pu,loc,periode,tahun,jenis,asesor:getAuth().name,asesorUsername:getAuth().username||'',date:new Date().toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'}),
    areas:areaIds,answers:{},interviewVals:{},photos:{},photosTemuan:{},notes:{},penyebab:{},saran:{},safetyFindings:[],curArea:0};
  VIEW = isSafetyOnly ? 'findings' : 'assess';
  render();
}
function openSession(id){
  const s=STORE.sessions.find(x=>x.id===id);if(!s)return;
  DRAFT=JSON.parse(JSON.stringify(s));
  VIEW=s.synced?'report':(s.jenis==='SafetyOnly'?'findings':'report');
  render();
}
function resumeDraft(){const d=loadDraft();if(!d){toastError('Konsep penilaian tidak ditemukan');renderHome();return;}DRAFT=d;VIEW='assess';render();}

/* ========================= KALIBRASI (tarik sesi lama, revisi Ya/Tidak, submit ulang) =========================
   Mode ini HANYA menyentuh jawaban klausul (Ya/Tidak) + wawancara. Temuan & temuan safety SENGAJA
   ditarik & dikirim balik APA ADANYA (tanpa diedit) — wajib, karena backend menghapus-tulis-ulang
   baris Temuan per ID Sesi: kalau tidak dikirim balik, temuan lama akan hilang begitu resubmit. */
let KALIB_FILTER={periode:'',pu:'',loc:'',asesor:''};
let KALIB_LIST=null;
async function renderKalibrasiPicker(){
  const auth=getAuth();const isAdmin=auth&&auth.role==='admin';
  app().innerHTML=topbar('Kalibrasi Hasil Penilaian','Muat sesi sebelumnya untuk direvisi, kemudian kirim ulang')+`
  <div class="wrap">
    <div class="note" style="background:#F3E8FF;border:1px solid #C4B5FD;color:#5B21B6;border-radius:10px;padding:10px 12px;font-size:12.5px;margin-bottom:14px">
      ⚠️ Fitur ini digunakan khusus untuk merevisi jawaban klausul (Ya/Tidak) dan hasil wawancara, misalnya apabila terdapat sanggahan dari pihak yang diaudit. Temuan yang telah tercatat tidak akan diubah melalui fitur ini. Setelah dikirim ulang, data akan menggantikan hasil penilaian sebelumnya pada sesi yang sama.
    </div>
    ${isAdmin?`<div class="card">
      <h2>Cari Sesi</h2>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">
        <select class="input" style="flex:1;min-width:120px" onchange="KALIB_FILTER.periode=this.value;renderKalibList()">
          <option value="">Semua Periode</option><option value="Mid Year">Mid Year</option><option value="End Year">End Year</option>
        </select>
        <select class="input" style="flex:1;min-width:120px" id="kalib-pu-sel" onchange="KALIB_FILTER.pu=this.value;renderKalibList()"><option value="">Semua PU</option></select>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <select class="input" style="flex:1;min-width:120px" id="kalib-loc-sel" onchange="KALIB_FILTER.loc=this.value;renderKalibList()"><option value="">Semua Lokasi</option></select>
        <select class="input" style="flex:1;min-width:120px" id="kalib-asesor-sel" onchange="KALIB_FILTER.asesor=this.value;renderKalibList()"><option value="">Semua Asesor</option></select>
      </div>
    </div>`:`<p class="hint" style="margin-bottom:10px">Daftar berikut hanya menampilkan sesi penilaian yang Anda kerjakan.</p>`}
    <div id="kalib-list"><div class="empty"><div class="ic">⏳</div>Memuat daftar sesi…</div></div>
  </div>`;
  if(!SYNC_URL){$('#kalib-list').innerHTML='<div class="empty">Sinkronisasi belum diaktifkan.</div>';return;}
  try{
    const res=await fetch(SYNC_URL+'?action=list&secret='+encodeURIComponent(SYNC_SECRET));
    const out=await res.json();
    if(!out.ok){$('#kalib-list').innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal: ${esc(out.error||'unknown')}</div>`;return;}
    KALIB_LIST=out.assessments||[];
    if(!isAdmin){
      // asesor: cuma boleh liat & kalibrasi sesi miliknya sendiri (dicocokkan via username, bukan nama — lebih akurat)
      // dibandingkan tanpa peduli besar/kecil huruf — data lama bisa saja tersimpan beda kapitalisasi
      // dari username akun saat ini (lihat juga perbaikan di _loginUser di code.gs)
      KALIB_LIST=KALIB_LIST.filter(x=>String(x['Asesor Username']||'').toLowerCase()===String(auth.username||'').toLowerCase());
    }else{
      const pus=[...new Set(KALIB_LIST.map(x=>x['PU']).filter(Boolean))];
      const locs=[...new Set(KALIB_LIST.map(x=>x['Lokasi']).filter(Boolean))];
      const asesors=[...new Set(KALIB_LIST.map(x=>x['Asesor']).filter(Boolean))];
      $('#kalib-pu-sel').innerHTML='<option value="">Semua PU</option>'+pus.map(p=>`<option>${esc(p)}</option>`).join('');
      $('#kalib-loc-sel').innerHTML='<option value="">Semua Lokasi</option>'+locs.map(l=>`<option>${esc(l)}</option>`).join('');
      $('#kalib-asesor-sel').innerHTML='<option value="">Semua Asesor</option>'+asesors.map(a=>`<option>${esc(a)}</option>`).join('');
    }
    renderKalibList();
  }catch(e){$('#kalib-list').innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal mengambil data. Periksa sinyal.<br><button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="renderKalibrasiPicker()">Coba Lagi</button></div>`;}
}
function renderKalibList(){
  const b=$('#kalib-list');if(!b||!KALIB_LIST)return;
  const isAdmin=getAuth().role==='admin';
  let rows=KALIB_LIST;
  if(isAdmin){
    if(KALIB_FILTER.periode)rows=rows.filter(x=>String(x['Periode']||'').indexOf(KALIB_FILTER.periode)===0);
    if(KALIB_FILTER.pu)rows=rows.filter(x=>x['PU']===KALIB_FILTER.pu);
    if(KALIB_FILTER.loc)rows=rows.filter(x=>x['Lokasi']===KALIB_FILTER.loc);
    if(KALIB_FILTER.asesor)rows=rows.filter(x=>x['Asesor']===KALIB_FILTER.asesor);
  }
  if(!rows.length){b.innerHTML='<div class="empty"><div class="ic">📋</div>Tidak ada sesi yang cocok dengan filter.</div>';return;}
  b.innerHTML=rows.slice().reverse().slice(0,40).map(x=>{
    const g=gradeFor(Number(x['Nilai Akhir'])||0);
    return `<div class="list-row"><div class="nm">${esc(x['PU']||'')} — ${esc(x['Lokasi']||'')}
      <div style="font-size:12px;color:var(--muted);font-weight:400">${esc(x['Periode']||'')} ${esc(x['Tahun']||'')} · ${esc(x['Asesor']||'')} · ${esc(x['Tanggal']||'')}</div></div>
      <span class="badge done" style="background:${g.color};color:#fff;font-family:Archivo;font-weight:800;padding:6px 11px;border-radius:9px">${x['Nilai Akhir']?Number(x['Nilai Akhir']).toFixed(2):'—'}</span>
      <button class="btn btn-primary btn-sm" style="margin-left:6px" onclick="tarikSesiKalibrasi('${esc(x['ID Sesi'])}')">Tarik</button></div>`;
  }).join('');
}
async function tarikSesiKalibrasi(id){
  if(!confirm('Muat sesi ini untuk dikalibrasi? Jawaban klausul (Ya/Tidak) akan ditampilkan pada formulir dan dapat direvisi. Temuan yang telah tercatat tidak akan diubah.'))return;
  toast('Memuat data sesi…');
  try{
    const res=await fetch(SYNC_URL+'?action=sessionDetail&id='+encodeURIComponent(id)+'&secret='+encodeURIComponent(SYNC_SECRET));
    const out=await res.json();
    if(!out.ok){toastError('Gagal memuat sesi: '+(out.error||'unknown'));return;}
    const s=out.session||{};
    const answers={};const areaIdsSet=new Set();const unmatched=[];
    (out.detail||[]).forEach(row=>{
      const areaTxt=norm2(row['Area']),aspekTxt=norm2(row['Aspek']),klausulTxt=norm2(row['Klausul']);
      const jawabanTxt=norm2(row['Jawaban']);
      const area=STORE.config.areaChecks.find(a=>norm2(a.name)===areaTxt);
      if(!area){unmatched.push(row);return;}
      const asp=ASPECTS.find(a=>norm2(a)===aspekTxt);
      if(!asp||!area.aspects[asp]){unmatched.push(row);return;}
      const idx=area.aspects[asp].findIndex(q=>norm2(q)===klausulTxt);
      if(idx===-1){unmatched.push(row);return;}
      let val=null;
      if(jawabanTxt==='ya')val='ya';else if(jawabanTxt==='tidak')val='tidak';
      if(!val)return;
      answers[`${area.id}|${asp}|${idx}`]=val;
      areaIdsSet.add(area.id);
    });
    const mapFinding=f=>({id:f['ID Temuan'],area:f['Area']||'',areaId:f['Area ID']||'',kategori:f['Kategori']||'',skor:f['Skor']||'',
      deskripsi:f['Deskripsi']||'',penyebab:f['Penyebab']||'',saran:f['Saran']||'',target:f['Target']||'',
      deskPerbaikan:f['Deskripsi Perbaikan']||'',tglPerbaikan:f['Tgl Perbaikan']||'',status:f['Status']||'Open',
      verifikator:f['Verifikator']||'',foto:f['Foto Temuan (DataURL)']||'',fotoPerbaikan:f['Foto Perbaikan (DataURL)']||''});
    const mapSafety=sf=>({id:sf['ID Safety'],kategori:sf['Kategori']||'',lokasi:sf['Lokasi Titik']||'',
      deskripsi:sf['Deskripsi']||'',foto:sf['Foto Temuan (DataURL)']||'',tanggal:sf['Tanggal Temuan']||''});
    DRAFT={
      id:s['ID Sesi'], // WAJIB sama persis — supaya backend nimpa di tempat, bukan bikin baris baru
      pu:s['PU']||'',loc:s['Lokasi']||'',periode:s['Periode']||'',tahun:s['Tahun']||new Date().getFullYear(),
      jenis:s['Jenis']||'Resmi',asesor:s['Asesor']||getAuth().name,asesorUsername:s['Asesor Username']||getAuth().username||'',
      date:s['Tanggal']||new Date().toLocaleDateString('id-ID',{day:'2-digit',month:'short',year:'numeric'}),
      areas:[...areaIdsSet],answers,interviewVals:{},photos:{},photosTemuan:{},notes:{},penyebab:{},saran:{},
      findings:(out.findings||[]).map(mapFinding),safetyFindings:(out.safetyFindings||[]).map(mapSafety),
      curArea:0,isKalibrasi:true,_nilaiAwal:s['Nilai Akhir']!=null&&s['Nilai Akhir']!==''?Number(s['Nilai Akhir']):null,
      _unmatchedCount:unmatched.length
    };
    if(unmatched.length)toast(`⚠️ ${unmatched.length} klausul tidak dapat dicocokkan dengan formulir saat ini (kemungkinan teks klausul telah berubah) — data lainnya berhasil dimuat`);
    else toast('✓ Sesi berhasil dimuat untuk kalibrasi');
    VIEW='assess';render();
  }catch(e){toastError('Gagal memuat sesi. Periksa sinyal. '+e.message);}
}
function norm2(s){return String(s==null?'':s).trim().toLowerCase().replace(/\s+/g,' ');}
function discardDraft(){if(!confirm('Batalkan isian yang belum selesai? Tidak bisa dikembalikan.'))return;clearDraft();renderHome();toast('Konsep penilaian telah dibatalkan');}

/* ---------- ASSESS ---------- */
function renderAssess(){
  const d=DRAFT;
  d.safetyFindings=d.safetyFindings||[];
  const prog=draftProgress(d);
  // area navigation: list of selected areas + a final "interview" step
  const totalSteps=d.areas.length+1; // +1 for interview step at end
  const step=d.curArea;
  const live=liveScore(d);
  const lg=gradeFor(live.avg);
  app().innerHTML=topbar(d.loc,d.pu+' · '+(d.periode||'')+' · '+d.asesor)+
   (d.isKalibrasi?`<div style="background:#5B21B6;color:#fff;text-align:center;padding:7px 10px;font-size:12px;font-weight:800;letter-spacing:.03em">🎯 MODE KALIBRASI — merevisi sesi penilaian sebelumnya, temuan tidak diubah</div>`:'')+`
   <div class="spine">
     <div class="bar"><div class="fill" style="width:${prog.pct}%"></div></div>
     <div class="meta">
       <span>${prog.done}/${prog.total} terisi</span>
       <span id="live-score" style="font-weight:800;color:${lg.color}">${live.avg?'Total '+live.avg.toFixed(2)+' · '+lg.label:'Total —'}</span>
       <span id="save-ind" class="save-ind">✓ Tersimpan</span>
     </div>
   </div>
   <div class="wrap" id="assess-body"></div>
   <div class="botbar">
     <button class="btn btn-ghost" style="flex:.5" onclick="navArea(-1)" ${step===0?'disabled style="opacity:.4;flex:.5"':''}>‹ Balik</button>
     ${step<totalSteps-1
       ?`<button class="btn btn-primary" onclick="navArea(1)">Lanjut ›</button>`
       :`<button class="btn btn-amber" onclick="finishAssess()">Lihat Hasil ✓</button>`}
   </div>`;
  renderAssessBody();
}
/* nilai total berjalan (rata-rata seluruh aspek dan interview yang sudah terisi) */
function liveScore(d){
  let sum=0,n=0;
  d.areas.forEach(areaId=>{
    const area=STORE.config.areaChecks.find(a=>a.id===areaId);if(!area)return;
    ASPECTS.forEach(asp=>{
      const krit=area.aspects[asp];if(!krit||!krit.length)return;
      const anyAns=krit.some((_,i)=>d.answers[`${areaId}|${asp}|${i}`]);
      if(!anyAns)return;
      let yes=0;krit.forEach((_,i)=>{if(d.answers[`${areaId}|${asp}|${i}`]==='ya')yes++;});
      sum+=aspectScore(yes);n++;
    });
  });
  (d.interviewVals?Object.values(d.interviewVals):[]).forEach(v=>{if(v){sum+=v;n++;}});
  return{avg:n?sum/n:null,n};
}
function renderAssessBody(){
  const d=DRAFT, step=d.curArea, body=$('#assess-body');
  // step 0 = interview (di AWAL)
  if(step===0){
    body.innerHTML=`<div class="card"><h2>Wawancara Operator dan Supervisor</h2>
      <p class="hint">Dilaksanakan pada tahap awal. Berikan nilai 1 (paling rendah) sampai 5 (paling baik) sesuai kondisi sebenarnya.</p></div>`
      + STORE.config.interview.map((it,idx)=>{
        const val=d.interviewVals[idx]||0;
        return `<div class="card">
          <div class="aspect-head"><span class="tag5r t-Rajin">RAJIN</span> ${esc(it.area)} — ${esc(it.aspek)}</div>
          <p class="hint" style="margin-bottom:10px">Acuan penilaian — pilih nilai yang paling sesuai dengan kondisi di lapangan:</p>
          <div style="margin-bottom:12px">
            ${it.rubrik.map((r,i)=>`<div style="display:flex;gap:8px;padding:7px 0;${i<it.rubrik.length-1?'border-bottom:1px solid var(--line)':''};${val===i+1?'background:#EAF5EC;border-radius:8px;padding-left:8px;padding-right:8px':''}">
              <span style="font-family:Archivo;font-weight:800;color:${val===i+1?'var(--green)':'var(--muted)'};flex-shrink:0;width:16px">${i+1}</span>
              <span style="font-size:12.5px;color:${val===i+1?'var(--ink)':'var(--muted)'}">${esc(r)}</span>
            </div>`).join('')}
          </div>
          <div class="scale">${[1,2,3,4,5].map(n=>`<button class="${val===n?'on':''}" onclick="setInterview(${idx},${n})">${n}</button>`).join('')}</div>
        </div>`;
      }).join('')
      + (d.areas.length===0?`<div class="card"><h2>Belum Terdapat Area Penilaian</h2>
      <p class="hint">Tambahkan area yang akan dinilai di lapangan.</p>
      <button class="btn btn-primary btn-block" onclick="showAddArea()">+ Tambah Area Pemeriksaan</button></div>`:'');
    return;
  }
  const areaIdx=step-1; // area dimulai step 1
  const areaId=d.areas[areaIdx];
  const area=STORE.config.areaChecks.find(a=>a.id===areaId);
  if(!area){body.innerHTML='<div class="empty">Area tidak ditemukan.</div>';return;}
  let html=`<div class="card" style="background:var(--green);color:#fff;border:none">
    <div style="font-size:12px;opacity:.7;font-weight:700;letter-spacing:.05em">AREA ${areaIdx+1} DARI ${d.areas.length}</div>
    <h2 style="color:#fff;margin-top:4px">${esc(area.name)}</h2>
    <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">
      <button class="btn btn-sm" style="background:rgba(255,255,255,.15);color:#fff" onclick="removeAreaFromSession('${areaId}')">✕ Tidak Ditemukan di Lapangan</button>
      <button class="btn btn-sm" style="background:rgba(255,255,255,.15);color:#fff" onclick="showAddArea()">+ Tambah Area Lain</button>
      ${d.locked?'':`<button class="btn btn-sm" style="background:var(--red);color:#fff" onclick="openSafetyFinding(null)">⚠ Temuan Safety${(d.safetyFindings&&d.safetyFindings.length)?` · ${d.safetyFindings.length}`:''}</button>`}
    </div>
    </div>`;
  ASPECTS.forEach(asp=>{
    const krit=area.aspects[asp];if(!krit||!krit.length)return;
    let yes=0;krit.forEach((_,i)=>{if(d.answers[`${areaId}|${asp}|${i}`]==='ya')yes++;});
    const anyAns=krit.some((_,i)=>d.answers[`${areaId}|${asp}|${i}`]);
    html+=`<div class="aspect"><div class="aspect-head">
      <span class="tag5r t-${asp}">${asp.toUpperCase()}</span>
      <span class="aspect-score">${anyAns?'Nilai '+aspectScore(yes):''}</span></div>`;
    // (P-galeri) Galeri foto standar/acuan PU ini — ditampilkan sebagai carousel
    // (bukan 1 foto statis) sebelum klausul aspek ini sebagai panduan asesor
    const galeriAcuan=FITUR_FOTO_ACUAN_AKTIF?fotoStandarGaleriFor(areaId,asp,d.pu):[];
    if(galeriAcuan.length){
      const gkey=`${areaId}_${asp}`.replace(/[^\w]/g,'_');
      if(!window._galeriIdx)window._galeriIdx={};
      if(window._galeriIdx[gkey]==null)window._galeriIdx[gkey]=0;
      const idx=Math.min(window._galeriIdx[gkey],galeriAcuan.length-1);
      const foto=galeriAcuan[idx];
      html+=`<div style="margin-bottom:10px">
        <div style="position:relative">
          <img src="${foto.url}" style="width:100%;max-height:280px;object-fit:cover;border-radius:10px;border:1px solid var(--line);display:block;cursor:zoom-in" onclick="zoomFotoAcuan(this.src)">
          ${galeriAcuan.length>1?`
          <button onclick="galeriNav('${gkey}',-1,${galeriAcuan.length})" style="position:absolute;left:4px;top:50%;transform:translateY(-50%);background:rgba(11,61,46,.75);color:#fff;border-radius:50%;width:28px;height:28px;font-weight:800">‹</button>
          <button onclick="galeriNav('${gkey}',1,${galeriAcuan.length})" style="position:absolute;right:4px;top:50%;transform:translateY(-50%);background:rgba(11,61,46,.75);color:#fff;border-radius:50%;width:28px;height:28px;font-weight:800">›</button>
          <div style="position:absolute;bottom:4px;right:6px;background:rgba(11,61,46,.75);color:#fff;font-size:10px;font-weight:700;padding:1px 7px;border-radius:99px">${idx+1}/${galeriAcuan.length}</div>`:''}
        </div>
        <div style="font-size:11px;color:var(--muted);font-weight:700;margin-top:4px">📷 Foto Acuan/Standar — ${asp} (${esc(d.pu)})</div>
      </div>`;
    }
    krit.forEach((q,i)=>{
      const key=`${areaId}|${asp}|${i}`;const v=d.answers[key];
      html+=`<div class="crit"><div class="q">${esc(q)}</div>
        <div class="yn">
          <button class="ya ${v==='ya'?'on':''}" onclick="setAns('${key}','ya')"><span class="ic">✓</span>Ya</button>
          <button class="tidak ${v==='tidak'?'on':''}" onclick="setAns('${key}','tidak')"><span class="ic">✕</span>Tidak</button>
        </div></div>`;
    });
    // Foto Good Condition DIHAPUS (mengurangi berat payload sinkronisasi).
    // Sekarang HANYA Foto Temuan/Not Good — dan WAJIB diisi bila ada klausul "Tidak"
    // (berpasangan dengan Keterangan Temuan).
    const akey=`${areaId}|${asp}`;
    d.photosTemuan=d.photosTemuan||{};
    const photosTemuan=d.photosTemuan[akey]||[];
    const adaTidak=krit.some((_,i)=>d.answers[`${areaId}|${asp}|${i}`]==='tidak');
    const notePenuh=(d.notes[akey]||'').trim().length>0;
    const notePerlu=adaTidak&&!notePenuh;
    const fotoTemuanPerlu=adaTidak&&photosTemuan.length<1;
    d.penyebab=d.penyebab||{};d.saran=d.saran||{};
    const penyebabVal=d.penyebab[akey]||'';
    const saranVal=d.saran[akey]||'';
    const penyebabPerlu=adaTidak&&!penyebabVal;
    const saranPerlu=adaTidak&&!saranVal.trim();
    const PENYEBAB_OPTS=['Faktor Manusia','Faktor Mesin/Peralatan','Faktor Material','Faktor Metode','Faktor Lingkungan','Lainnya'];
    const anyPerlu=notePerlu||fotoTemuanPerlu||penyebabPerlu||saranPerlu;
    if(d.isKalibrasi){
      // mode kalibrasi: detail temuan (keterangan/foto/penyebab/saran) disembunyikan total —
      // gak diurus di sini, biar gak kebawa kesan wajib diisi ulang
      html+=`</div>`;
      return;
    }
    html+=`<div class="finding" id="temuan-${akey.replace(/[^\w]/g,'_')}" data-akey="${akey}" data-need="temuan" style="${anyPerlu?'border-color:var(--red)':''}">
      <div class="finding-lbl">Keterangan Temuan — ${asp} ${adaTidak?`<span style="color:${notePerlu?'var(--red)':'var(--muted)'};font-weight:700">(wajib diisi — terdapat klausul "Tidak")</span>`:'<span style="color:var(--muted);font-weight:400">(opsional)</span>'}</div>
      <textarea class="note-input" style="${notePerlu?'border-color:var(--red)':''}" placeholder="Jelaskan temuan ${asp.toLowerCase()}…" oninput="d_setNote('${akey}',this.value)">${esc(d.notes[akey]||'')}</textarea>
      <div class="finding-lbl" style="margin-top:10px">Foto Temuan / Not Good — ${asp} <span style="color:${fotoTemuanPerlu?'var(--red)':'var(--muted)'};font-weight:700">(${photosTemuan.length}/5${adaTidak?(fotoTemuanPerlu?' · wajib minimal 1':''):' · opsional'})</span></div>
      <div class="photo-row">
        ${photosTemuan.map((p,i)=>`<img src="${p}" class="photo-thumb" onclick="rmPhotoTemuan('${akey}',${i})">`).join('')}
        ${photosTemuan.length<5?`<label class="photo-add" style="${fotoTemuanPerlu?'border-color:var(--red)':''}">+<input type="file" accept="image/*" style="display:none" onchange="addPhotoTemuan('${akey}',this)"></label>`:''}
      </div>
      ${adaTidak?`
      <div class="finding-lbl" style="margin-top:10px">Penyebab (Root Cause) <span style="color:${penyebabPerlu?'var(--red)':'var(--muted)'};font-weight:700">(wajib)</span></div>
      <select class="note-input" style="${penyebabPerlu?'border-color:var(--red)':''}" onchange="d_setPenyebab('${akey}',this.value)">
        <option value="">— Pilih penyebab —</option>
        ${PENYEBAB_OPTS.map(o=>`<option value="${o}" ${penyebabVal===o?'selected':''}>${o}</option>`).join('')}
      </select>
      <div class="finding-lbl" style="margin-top:10px">Saran Tindak Lanjut <span style="color:${saranPerlu?'var(--red)':'var(--muted)'};font-weight:700">(wajib)</span></div>
      <textarea class="note-input" style="${saranPerlu?'border-color:var(--red)':''}" placeholder="Tuliskan rencana tindak lanjut…" oninput="d_setSaran('${akey}',this.value)">${esc(saranVal)}</textarea>
      `:''}
    </div>`;
    html+=`</div>`;
  });
  body.innerHTML=html;
}
function isLocked(){return !!(DRAFT&&DRAFT.locked);}
function lockBlock(){toastError('Sesi telah terkunci karena sudah dikirim ke Google. Perubahan tidak dapat dilakukan.');}
function unlockSession(){
  const auth=getAuth();if(!auth||auth.role!=='admin'){toastError('Hanya administrator yang dapat membuka kunci sesi');return;}
  if(!confirm('Buka kunci sesi ini untuk melakukan koreksi? Setelah diperbarui, sesi WAJIB disinkronkan ulang ke Google agar data tetap konsisten.'))return;
  DRAFT.locked=false;
  const i=STORE.sessions.findIndex(s=>s.id===DRAFT.id);
  if(i>=0)STORE.sessions[i].locked=false;
  saveStore();render();toast('Kunci telah dibuka — mohon lakukan sinkronisasi ulang setelah pembaruan selesai');
}
function setAns(key,val){if(isLocked())return lockBlock();DRAFT.answers[key]=DRAFT.answers[key]===val?undefined:val;saveDraftLite();renderAssessBody();updateSpine();}
function setInterview(idx,n){if(isLocked())return lockBlock();DRAFT.interviewVals[idx]=DRAFT.interviewVals[idx]===n?0:n;saveDraftLite();renderAssessBody();updateSpine();}
function d_setNote(areaId,v){
  if(isLocked())return;
  DRAFT.notes[areaId]=v;saveDraftLite();
  _updateFindingBorder(areaId);
}
function d_setPenyebab(areaId,v){
  if(isLocked())return;
  DRAFT.penyebab=DRAFT.penyebab||{};DRAFT.penyebab[areaId]=v;saveDraftLite();
  _updateFindingBorder(areaId);
}
function d_setSaran(areaId,v){
  if(isLocked())return;
  DRAFT.saran=DRAFT.saran||{};DRAFT.saran[areaId]=v;saveDraftLite();
  _updateFindingBorder(areaId);
}
function _updateFindingBorder(areaId){
  const box=document.getElementById('temuan-'+areaId.replace(/[^\w]/g,'_'));if(!box)return;
  const note=(DRAFT.notes[areaId]||'').trim();
  const fotoTemuan=(DRAFT.photosTemuan&&DRAFT.photosTemuan[areaId])||[];
  const penyebab=(DRAFT.penyebab&&DRAFT.penyebab[areaId])||'';
  const saran=(DRAFT.saran&&DRAFT.saran[areaId]||'').trim();
  const ok=note&&fotoTemuan.length>=1&&penyebab&&saran;
  if(ok)box.style.borderColor='';
}
function updateSpine(){const p=draftProgress(DRAFT);const f=$('.spine .fill');if(f){f.style.width=p.pct+'%';const m=$('.spine .meta span');if(m)m.textContent=`${p.done}/${p.total} terisi`;}
  const ls=$('#live-score');if(ls){const lv=liveScore(DRAFT);const g=gradeFor(lv.avg);ls.style.color=g.color;ls.textContent=lv.avg?'Total '+lv.avg.toFixed(2)+' · '+g.label:'Total —';}}
/* [P2] Cek kelengkapan wajib (foto min 1 + temuan wajib jika ada "Tidak") untuk area pada step saat ini.
   Mengembalikan elemen pertama yang belum lengkap, atau null jika sudah lengkap. */
function validateCurrentStep(){
  const d=DRAFT,step=d.curArea;
  if(step===0)return null; // step interview tidak divalidasi di sini
  const areaId=d.areas[step-1];
  const area=STORE.config.areaChecks.find(a=>a.id===areaId);
  if(!area)return null;
  for(const asp of ASPECTS){
    const krit=area.aspects[asp];if(!krit||!krit.length)continue;
    const akey=`${areaId}|${asp}`;
    // Semua klausul WAJIB dijawab (Ya atau Tidak)
    for(let i=0;i<krit.length;i++){
      const key=`${areaId}|${asp}|${i}`;
      if(!d.answers[key]){
        const btn=document.querySelector(`button[onclick="setAns('${key}','ya')"]`);
        const el=btn?btn.closest('.crit'):null;
        if(el)return el;
      }
    }
    if(d.isKalibrasi)continue; // mode kalibrasi: cuma revisi Ya/Tidak, detail temuan (foto/penyebab/saran) tidak wajib
    const adaTidak=krit.some((_,i)=>d.answers[`${areaId}|${asp}|${i}`]==='tidak');
    const note=(d.notes[akey]||'').trim();
    const fotoTemuan=(d.photosTemuan&&d.photosTemuan[akey])||[];
    const penyebab=(d.penyebab&&d.penyebab[akey])||'';
    const saran=(d.saran&&d.saran[akey]||'').trim();
    // Foto, keterangan, penyebab, saran WAJIB bila ada klausul "Tidak"
    if(adaTidak&&(!note||fotoTemuan.length<1||!penyebab||!saran)){
      const el=document.getElementById('temuan-'+akey.replace(/[^\w]/g,'_'));
      if(el)return el;
    }
  }
  return null;
}
function spotlightElement(el){
  el.scrollIntoView({behavior:'smooth',block:'center'});
  el.style.transition='none';
  el.style.boxShadow='0 0 0 3px var(--red)';
  el.style.borderColor='var(--red)';
  setTimeout(()=>{el.style.transition='box-shadow .6s';el.style.boxShadow='none';},900);
}
function navArea(dir){
  if(dir>0){
    const bad=validateCurrentStep();
    if(bad){
      toastError('⚠️ Semua klausul wajib dijawab dan temuan wajib dilengkapi (foto, keterangan, penyebab, saran) sebelum lanjut');
      spotlightElement(bad);
      return;
    }
  }
  DRAFT.curArea=Math.max(0,Math.min(DRAFT.areas.length,DRAFT.curArea+dir));saveDraftLite();window.scrollTo(0,0);renderAssess();
}

/* ---- Dinamika area saat assessment (concern 4) ---- */
function removeAreaFromSession(areaId){
  if(isLocked())return lockBlock();
  const area=STORE.config.areaChecks.find(a=>a.id===areaId);
  if(!confirm(`Hapus area "${area?area.name:''}" dari penilaian ini? (tidak menghapus data induk formulir)`))return;
  // clear answers/photos/notes for this area
  Object.keys(DRAFT.answers).forEach(k=>{if(k.startsWith(areaId+'|'))delete DRAFT.answers[k];});
  Object.keys(DRAFT.photos).forEach(k=>{if(k.startsWith(areaId+'|')||k===areaId)delete DRAFT.photos[k];});
  Object.keys(DRAFT.notes).forEach(k=>{if(k.startsWith(areaId+'|')||k===areaId)delete DRAFT.notes[k];});
  DRAFT.areas=DRAFT.areas.filter(id=>id!==areaId);
  // step area = index+1; clamp ke step terakhir yang valid (areas.length)
  if(DRAFT.curArea>DRAFT.areas.length)DRAFT.curArea=Math.max(0,DRAFT.areas.length);
  saveDraftLite();renderAssess();toast('Area telah dihapus dari sesi ini');
}
function showAddArea(){
  const avail=STORE.config.areaChecks.filter(a=>!DRAFT.areas.includes(a.id));
  if(!avail.length){toast('Seluruh area telah ditambahkan');return;}
  $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
    <h3>Tambah Area ke Penilaian</h3>
    <p class="hint">Pilih area yang ditemukan pada saat pemeriksaan lapangan.</p>
    ${avail.map(a=>`<div class="list-row"><div class="nm">${esc(a.name)}</div>
      <button class="btn btn-primary btn-sm" onclick="addAreaToSession('${a.id}')">+ Tambah</button></div>`).join('')}
    <button class="btn btn-ghost btn-block" style="margin-top:10px" onclick="closeModal()">Tutup</button>
  </div></div>`;
}
function addAreaToSession(areaId){
  if(isLocked())return lockBlock();
  if(!DRAFT.areas.includes(areaId))DRAFT.areas.push(areaId);
  DRAFT.curArea=DRAFT.areas.length; // step = area index(N-1)+1 = N, jump ke area baru
  saveDraftLite();closeModal();renderAssess();toast('Area telah ditambahkan');
}
function addPhoto(areaId,inp){if(isLocked())return lockBlock();const f=inp.files[0];if(!f)return;if((DRAFT.photos[areaId]||[]).length>=5){toast('Maksimal 5 foto untuk setiap aspek');return;}inp.value='';openCropper(f,cropped=>{handlePhoto(cropped,url=>{(DRAFT.photos[areaId]=DRAFT.photos[areaId]||[]).push(url);saveDraftLite();renderAssessBody();});});}
function rmPhoto(areaId,i){if(isLocked())return lockBlock();if(confirm('Hapus foto ini?')){DRAFT.photos[areaId].splice(i,1);saveDraftLite();renderAssessBody();}}
/* (P-galeri) Foto Temuan/Not Good — field terpisah dari Foto Good Condition, disimpan di DRAFT.photosTemuan */
function addPhotoTemuan(areaId,inp){if(isLocked())return lockBlock();const f=inp.files[0];if(!f)return;DRAFT.photosTemuan=DRAFT.photosTemuan||{};if((DRAFT.photosTemuan[areaId]||[]).length>=5){toast('Maksimal 5 foto untuk setiap aspek');return;}inp.value='';openCropper(f,cropped=>{handlePhoto(cropped,url=>{(DRAFT.photosTemuan[areaId]=DRAFT.photosTemuan[areaId]||[]).push(url);saveDraftLite();renderAssessBody();});});}
function rmPhotoTemuan(areaId,i){if(isLocked())return lockBlock();if(confirm('Hapus foto ini?')){DRAFT.photosTemuan[areaId].splice(i,1);saveDraftLite();renderAssessBody();}}

/* ---------- Auto-save draft ---------- */
const DRAFT_KEY='asesmen5r_draft';
let saveTimer=null;
function saveDraftLite(){
  if(!DRAFT)return;
  try{
    localStorage.setItem(DRAFT_KEY,JSON.stringify(DRAFT));
    flashSaved();
  }catch(e){
    // storage penuh
    toastError('Penyimpanan penuh — mohon kurangi jumlah foto atau lakukan pencadangan terlebih dahulu');
  }
}
function flashSaved(){
  const el=$('#save-ind');if(!el)return;
  el.textContent='✓ Tersimpan';el.classList.add('on');
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>{el.classList.remove('on');},1400);
}
function clearDraft(){try{localStorage.removeItem(DRAFT_KEY);}catch(e){}}
function loadDraft(){try{const r=localStorage.getItem(DRAFT_KEY);return r?JSON.parse(r):null;}catch(e){return null;}}

/* ---------- Temuan (findings) ----------
   Auto-suggest dari aspek yang ada jawaban "Tidak" (kriteria gagal).
   Tiap temuan: area, kategori 5R, deskripsi, saran, status, foto, dll. Bisa diedit/tambah/hapus.
*/
const R5MAP={'Ringkas':'R1','Rapi':'R2','Resik':'R3','Rawat':'R4','Rajin':'R5'};
function generateFindings(draft){
  const out=[];
  draft.areas.forEach(areaId=>{
    const area=STORE.config.areaChecks.find(a=>a.id===areaId);if(!area)return;
    ASPECTS.forEach(asp=>{
      const krit=area.aspects[asp];if(!krit||!krit.length)return;
      // hitung skor aspek
      let yes=0;krit.forEach((_,i)=>{if(draft.answers[`${areaId}|${asp}|${i}`]==='ya')yes++;});
      const skor=aspectScore(yes);
      if(skor>3)return; // aspek skor ≤3 (di bawah target Silver) otomatis jadi temuan
      out.push({
        id:'f'+Date.now()+Math.random().toString(36).slice(2,6),
        area:area.name, areaId:area.id, kategori:asp, r5:R5MAP[asp],
        skor,
        deskripsi:(draft.notes&&draft.notes[`${areaId}|${asp}`])||'',
        foto:(draft.photosTemuan&&draft.photosTemuan[`${areaId}|${asp}`]&&draft.photosTemuan[`${areaId}|${asp}`][0])||'',
        penyebab:(draft.penyebab&&draft.penyebab[`${areaId}|${asp}`])||'',
        saran:(draft.saran&&draft.saran[`${areaId}|${asp}`])||'',
        target:String(new Date().getFullYear()),
        fotoPerbaikan:'', deskPerbaikan:'', tglPerbaikan:'',
        status:'Open', verifikator:'', auto:true
      });
    });
  });
  return out;
}
function finishAssess(){
  const bad=validateCurrentStep();
  if(bad){
    toastError('⚠️ Lengkapi temuan yang wajib diisi (foto, keterangan, penyebab, saran) sebelum melihat hasil');
    spotlightElement(bad);
    return;
  }
  const rep=computeReport(DRAFT);
  DRAFT.avg=rep.avg;DRAFT.finishedAt=new Date().toISOString();
  // hasilkan temuan hanya jika belum ada (agar perubahan manual tidak tertimpa)
  if(!DRAFT.findings)DRAFT.findings=generateFindings(DRAFT);
  // upsert into sessions
  const i=STORE.sessions.findIndex(s=>s.id===DRAFT.id);
  const rec=JSON.parse(JSON.stringify(DRAFT));
  if(i>=0)STORE.sessions[i]=rec;else STORE.sessions.push(rec);
  saveStore();clearDraft();VIEW='report';render();
}
function saveDraftSession(){
  // simpan perubahan temuan ke sessions (dipakai saat edit temuan dari report)
  const i=STORE.sessions.findIndex(s=>s.id===DRAFT.id);
  if(i>=0)STORE.sessions[i]=JSON.parse(JSON.stringify(DRAFT));
  saveStore();
}

/* ===== FASE 2: kirim sesi ke Google Apps Script ===== */
function buildSyncPayload(rec){
  const rep=computeReport(rec);
  const detail=[];
  rec.areas.forEach(areaId=>{
    const area=STORE.config.areaChecks.find(a=>a.id===areaId);if(!area)return;
    ASPECTS.forEach(asp=>{
      const krit=area.aspects[asp];if(!krit||!krit.length)return;
      let yes=0;krit.forEach((_,i)=>{if(rec.answers[`${areaId}|${asp}|${i}`]==='ya')yes++;});
      const skor=aspectScore(yes);
      krit.forEach((q,i)=>{
        const v=rec.answers[`${areaId}|${asp}|${i}`];
        detail.push({area:area.name,aspek:asp,no:i+1,klausul:q,
          jawaban:v==='ya'?'Ya':v==='tidak'?'Tidak':'belum',skor});
      });
    });
  });
  // [MT] pastikan tahun & jenis ikut terkirim ke Code.gs (kolom Tahun/Jenis)
  const recOut=Object.assign({},rec,{
    tahun:(rec.tahun!=null&&rec.tahun!==''?rec.tahun:new Date().getFullYear()),
    jenis:(rec.jenis||'Resmi'),
    photos:{}, // Foto Good Condition dihapus — jangan kirim, biar payload ringan
    safetyFindings:[] // dikirim terpisah di top-level payload, jangan dobel di record
  });
  return {secret:SYNC_SECRET,configVersion:(STORE.config.version||1),
    predikat:rep.grade.label,record:recOut,detail,
    safetyFindings:(rec.safetyFindings||[]).map(s=>({
      id:s.id,kategori:s.kategori||'',lokasi:s.lokasi||'',
      deskripsi:s.deskripsi||'',foto:s.foto||'',tanggal:s.tanggal||''
    })),
    findings:(rec.findings||[]).map(f=>({
      id:f.id,area:f.area,areaId:f.areaId||'',kategori:f.kategori,skor:f.skor||'',
      deskripsi:f.deskripsi||'',penyebab:f.penyebab||'',saran:f.saran||'',target:f.target||'',
      deskPerbaikan:f.deskPerbaikan||'',tglPerbaikan:f.tglPerbaikan||'',
      status:f.status||'Open',verifikator:f.verifikator||'',
      foto:f.foto||'',fotoPerbaikan:f.fotoPerbaikan||''
    }))};
}
/* POST ke Apps Script — WAJIB pakai fetch() sebagai "simple request"
   (method POST + Content-Type text/plain, tanpa header lain & tanpa
   xhr.upload listener). Kalau pakai XHR dengan xhr.upload.onprogress,
   browser memaksa CORS preflight (OPTIONS) yang TIDAK didukung Apps Script
   → "Permintaan CORS tidak berhasil". Karena itu progress upload per-persen
   tidak tersedia; onProgress dipanggil bertahap saja. */
function xhrPostProgress(url,bodyStr,onProgress){
  if(onProgress)onProgress(5);
  return fetch(url,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:bodyStr})
    .then(function(r){ if(onProgress)onProgress(85); return r.text(); },
          function(){ throw new Error('Gagal terhubung ke server'); })
    .then(function(t){
      if(onProgress)onProgress(100);
      try{return JSON.parse(t);}catch(e){throw new Error('Respons tidak valid dari server');}
    });
}
/* [P7] Modal progress sinkronisasi */
function showSyncProgress(label){
  $('#modal-root').innerHTML=`<div class="modal-bg"><div class="modal" style="text-align:center;padding:30px 22px">
    <div style="font-weight:800;font-family:Archivo;margin-bottom:14px">${esc(label)}</div>
    <div class="bar" style="height:10px;background:#DCE4DF;border-radius:99px;overflow:hidden;margin-bottom:8px">
      <div id="sync-prog-fill" style="height:100%;width:0%;background:var(--lime);border-radius:99px;transition:width .15s"></div>
    </div>
    <div id="sync-prog-pct" style="font-size:13px;color:var(--muted);font-weight:700">Menyiapkan data…</div>
  </div></div>`;
}
function updateSyncProgress(pct){
  const f=$('#sync-prog-fill'),p=$('#sync-prog-pct');
  if(f)f.style.width=pct+'%';
  if(p)p.textContent=pct+'% terkirim';
}
function hideSyncProgress(){closeModal();}
function _confirmSyncThenSend(id){
  const rec=STORE.sessions.find(s=>s.id===id);if(!rec)return;
  const nTemuan=(rec.findings||[]).length;
  const nSafety=(rec.safetyFindings||[]).length;
  const temuanInfo=nTemuan?`<b>${nTemuan} temuan 5R</b>`:'<span style="color:var(--muted)">tidak ada temuan 5R</span>';
  const safetyInfo=nSafety?` dan <b>${nSafety} temuan safety</b>`:'';
  $('#modal-root').innerHTML=`<div class="modal-bg"><div class="modal" style="text-align:center;max-width:360px">
    <div style="font-size:32px;margin-bottom:8px">📋</div>
    <div style="font-weight:800;font-family:Archivo;font-size:16px;margin-bottom:10px">Konfirmasi Pengiriman Data</div>
    <div style="font-size:13px;color:var(--text);margin-bottom:6px;text-align:left">Sesi penilaian ini tercatat ${temuanInfo}${safetyInfo}.</div>
    <div style="font-size:13px;color:var(--muted);margin-bottom:16px;text-align:left">Sebelum mengirim, pastikan Anda telah meninjau menu <b>Kelola Temuan</b> dan memverifikasi hal berikut:<br><br>
    ✔ Deskripsi setiap temuan telah diisi dengan benar dan lengkap<br>
    ✔ Foto temuan telah dilampirkan<br>
    ✔ Saran tindak lanjut telah diisi</div>
    <div style="display:flex;gap:10px">
      <button class="btn btn-ghost" style="flex:1" onclick="closeModal();VIEW='findings';render()">Tinjau Temuan</button>
      <button class="btn btn-primary" style="flex:1" onclick="closeModal();syncSession('${id}')">Kirim Data</button>
    </div>
  </div></div>`;
}
async function syncSession(id){
  if(!SYNC_URL){alert('Alamat sinkronisasi (SYNC_URL) belum diatur.');return;}
  const rec=STORE.sessions.find(s=>s.id===id);
  if(!rec){alert('Sesi tidak ditemukan.');return;}
  showSyncProgress('Mengirim Data ke Google…');
  try{
    const out=await xhrPostProgress(SYNC_URL,JSON.stringify(buildSyncPayload(rec)),updateSyncProgress);
    hideSyncProgress();
    if(out.ok){
      rec.synced=true;rec.syncedAt=new Date().toISOString();rec.locked=true;
      rec.syncCount=out.syncCount||((rec.syncCount||0)+1);saveStore();
      const dup=out.duplicateWarning;
      const dupHtml=dup?`<div style="margin-top:12px;padding:10px 12px;background:#FEF3CD;border-radius:8px;border-left:3px solid var(--amber);font-size:13px;text-align:left">
        <b>⚠️ Peringatan Data Ganda</b><br>Kombinasi <b>${esc(dup.pu)} — ${esc(dup.loc)} · ${esc(dup.periode)} ${esc(dup.tahun)}</b> sudah pernah dinilai oleh asesor lain: <b>${esc(dup.asesorLain)}</b>.<br>Mohon koordinasikan dengan admin.
      </div>`:'';
      $('#modal-root').innerHTML=`<div class="modal-bg"><div class="modal" style="text-align:center;max-width:360px">
        <div style="font-size:36px;margin-bottom:8px">✅</div>
        <div style="font-weight:800;font-family:Archivo;font-size:17px;margin-bottom:4px">Berhasil Dikirim!</div>
        <div style="color:var(--muted);font-size:13px;margin-bottom:4px">${esc(rec.pu)} — ${esc(rec.loc)}</div>
        <div style="font-size:13px;margin-bottom:2px">Foto terkirim: <b>${out.photos||0}</b></div>
        <div style="font-size:12px;color:var(--muted);margin-bottom:12px">Sesi ini kini terkunci dan hanya dapat dibaca.</div>
        ${dupHtml}
        <div style="display:flex;gap:10px;margin-top:18px">
          <button class="btn btn-ghost" style="flex:1" onclick="closeModal();render()">Lihat Hasil</button>
          <button class="btn btn-primary" style="flex:1" onclick="closeModal();VIEW='home';DRAFT=null;render()">Kembali ke Beranda</button>
        </div>
      </div></div>`;
      if(VIEW==='admin')renderAdmin();
    }else alert('GAGAL mengirim data.\n\nPenyebab: '+(out.error||'tidak diketahui'));
  }catch(e){hideSyncProgress();alert('GAGAL mengirim data. Mohon periksa sinyal atau koneksi internet.\n\nRincian: '+e.message);}
}
async function syncAllUnsynced(){
  if(!SYNC_URL){alert('Alamat sinkronisasi (SYNC_URL) belum diatur.');return;}
  const pending=STORE.sessions.filter(s=>!s.synced);
  if(!pending.length){alert('Seluruh data telah tersinkron ke Google.');return;}
  if(!confirm('Kirim '+pending.length+' penilaian yang belum tersinkron ke Google?'))return;
  showSyncProgress(`Mengirim ${pending.length} Sesi ke Google…`);
  let ok=0,gagal=0;const dups=[];
  for(let i=0;i<pending.length;i++){
    const s=pending[i];
    try{
      const out=await xhrPostProgress(SYNC_URL,JSON.stringify(buildSyncPayload(s)),pct=>{
        // progress gabungan: sesi selesai + progress sesi berjalan, dibagi total sesi
        updateSyncProgress(Math.round((i*100+pct)/pending.length));
        const p=$('#sync-prog-pct');if(p)p.textContent=`Sesi ${i+1}/${pending.length} · ${pct}%`;
      });
      if(out.ok){
        s.synced=true;s.syncedAt=new Date().toISOString();s.locked=true;s.syncCount=out.syncCount||((s.syncCount||0)+1);ok++;
        if(out.duplicateWarning)dups.push(Object.assign({loc:s.loc,pu:s.pu},out.duplicateWarning));
      }
      else gagal++;
    }catch(e){gagal++;}
  }
  hideSyncProgress();
  saveStore();renderAdmin();
  const dupMsg=dups.length?`\n\n⚠️ ${dups.length} KOMBINASI GANDA TERDETEKSI:\n`+dups.map(x=>`• ${esc(x.pu)} — ${esc(x.loc)} · ${esc(x.periode)} ${esc(x.tahun)} (asesor lain: ${esc(x.asesorLain)})`).join('\n'):'';
  alert('PENGIRIMAN SELESAI\n\nBerhasil: '+ok+'\nGagal: '+gagal+(gagal?'\n\nData yang gagal terkirim dapat dicoba kembali.':'')+dupMsg);
}

/* ---------- REPORT ---------- */
function renderReport(){
  const d=DRAFT, rep=computeReport(d), g=rep.grade;
  d.safetyFindings=d.safetyFindings||[];
  const auth=getAuth();const isAdmin=auth&&auth.role==='admin';
  const isSafetyOnly=d.jenis==='SafetyOnly';
  const lockBanner=d.locked?`<div class="card" style="background:#FEF9EC;border-color:#F5DFA0;display:flex;align-items:center;gap:12px">
    <span style="font-size:22px">🔒</span>
    <div style="flex:1"><div style="font-weight:800;font-size:14px">Sesi Terkunci</div>
    <div style="font-size:12px;color:var(--muted)">Telah dikirim ke Google${d.syncCount?` (${d.syncCount}×)`:''}${d.syncedAt?' · '+new Date(d.syncedAt).toLocaleString('id-ID'):''}. Perubahan dinonaktifkan.</div></div>
    ${isAdmin?`<button class="btn btn-sm btn-amber" onclick="unlockSession()">Buka Kunci</button>`:''}
  </div>`:'';
  const kalibBanner=d.isKalibrasi?`<div class="card" style="background:#F3E8FF;border-color:#C4B5FD">
    <div style="font-weight:800;font-size:14px;color:#5B21B6">🎯 Hasil Kalibrasi</div>
    <div style="font-size:12.5px;color:var(--muted);margin-top:2px">${d._nilaiAwal!=null?`Nilai sebelumnya: <b>${d._nilaiAwal.toFixed(2)}</b> → Nilai baru: <b style="color:#5B21B6">${rep.avg?rep.avg.toFixed(2):'—'}</b>`:'Nilai baru: <b style="color:#5B21B6">'+(rep.avg?rep.avg.toFixed(2):'—')+'</b>'}</div>
    <div style="font-size:11.5px;color:var(--muted);margin-top:4px">Temuan yang telah tercatat tidak diubah melalui mode ini. Pengiriman ulang akan menggantikan hasil penilaian sebelumnya pada sesi yang sama.</div>
  </div>`:'';
  app().innerHTML=topbar('Hasil Penilaian',d.pu+' · '+d.loc)+`
  <div class="wrap">
    ${kalibBanner}
    ${lockBanner}
    ${isSafetyOnly?`
    <div class="card" style="display:flex;align-items:center;gap:14px;background:var(--accent-light)">
      <span style="font-size:28px">🦺</span>
      <div><div style="font-weight:800;font-size:15px">Safety Only (HSSE)</div>
      <div style="font-size:12px;color:var(--muted)">${esc(d.periode||'')}${d.tahun?' '+esc(d.tahun):''} · ${esc(d.loc)} · ${esc(d.date)} · ${esc(d.asesor)}</div></div>
    </div>`:`
    <div class="predikat-hero" style="background:linear-gradient(135deg,${g.color},${shade(g.color,-18)})">
      <div class="score">${rep.avg?rep.avg.toFixed(2):'—'}</div>
      <div class="lbl">${esc(g.label)}</div>
      <div class="sub">${esc(d.periode||"")}${d.tahun?' '+esc(d.tahun):''}${d.jenis?' · '+esc(jenisLabel(d.jenis)):''} · ${esc(d.loc)} · ${esc(d.date)} · ${esc(d.asesor)}</div>
    </div>
    <div class="radar-wrap">
      <div style="font-weight:800;font-family:Archivo;margin-bottom:10px">Profil 5R</div>
      ${radarSVG(rep.radar)}
    </div>
    <div class="card">
      <h2>Rincian Nilai</h2>
      <p class="hint">Ketuk salah satu baris untuk melihat klausul yang menentukan nilai tersebut.</p>
      <table class="rep"><thead><tr><th>Area</th><th>Aspek</th><th class="num">Nilai</th></tr></thead><tbody>
      ${rep.rows.map((r,ri)=>{
        const expandable=!r.interview&&r.detail&&r.detail.length;
        const head=`<tr class="rep-head${expandable?' tappable':''}"${expandable?` onclick="toggleDetail(${ri})"`:''}>
          <td>${esc(r.area)}</td>
          <td>${esc(r.aspek)}${r.interview?' <span style="font-size:10px;color:var(--amber)">●interview</span>':''}${expandable?` <span class="exp-caret" id="caret-${ri}">▸</span>`:''}</td>
          <td class="num" style="color:${gradeFor(r.score).color}">${r.score}</td></tr>`;
        if(!expandable)return head;
        const body=`<tr class="rep-detail hidden" id="detail-${ri}"><td colspan="3" style="padding:0 8px 12px">
          ${r.detail.map(d=>{
            const ic=d.v==='ya'?'<span style="color:var(--lime);font-weight:800">✓</span>':d.v==='tidak'?'<span style="color:var(--red);font-weight:800">✗</span>':'<span style="color:var(--muted)">–</span>';
            const tag=d.v==='ya'?'Ya':d.v==='tidak'?'Tidak':'belum';
            const col=d.v==='ya'?'var(--lime)':d.v==='tidak'?'var(--red)':'var(--muted)';
            return `<div class="klausul-row"><span class="kl-ic">${ic}</span><span class="kl-q">${esc(d.q)}</span><span class="kl-tag" style="color:${col}">${tag}</span></div>`;
          }).join('')}
        </td></tr>`;
        return head+body;
      }).join('')}
      </tbody></table>
    </div>`}
    ${reportNotes(d)}
    ${findingsCard(d)}
    ${safetyCard(d)}
    <div class="card">
      <h2>Ekspor Data</h2>
      <p class="hint">Simpan hasil penilaian untuk keperluan laporan atau kearsipan.</p>
      <button class="btn btn-ghost btn-block" style="margin-bottom:10px" onclick="exportCSV()">Unduh sebagai CSV (Excel)</button>
      ${(d.findings&&d.findings.length)||(d.safetyFindings&&d.safetyFindings.length)?`<button class="btn btn-primary btn-block" style="margin-bottom:10px" onclick="VIEW='present';render()">Ringkasan Temuan</button>`:''}
      <button class="btn btn-ghost btn-block" onclick="window.print()">Cetak atau Simpan sebagai PDF</button>
      ${(d.markedDone&&!d.synced)?`<button class="btn btn-ghost btn-block" style="margin-top:10px;color:var(--muted);font-size:12px" onclick="exitReportWithoutSync()">Keluar tanpa mengirim ke Google</button>`:''}
    </div>
  </div>
  <div class="botbar">
    <button class="btn btn-ghost" onclick="VIEW=isSafetyOnly?'findings':'assess';render()">‹ Ubah</button>
    ${d.markedDone||d.synced
      ?(d.synced
        ?`<button class="btn btn-primary" onclick="VIEW='home';DRAFT=null;render()">Selesai · Keluar</button>`
        :`<button class="btn btn-primary" onclick="_confirmSyncThenSend('${d.id}')" ${!SYNC_URL?'disabled style="opacity:.4"':''}>Kirim ke Google</button>`)
      :`<button class="btn btn-primary" onclick="markReportDone('${d.id}')">Selesai</button>`}
  </div>`;
}
/* [P8] "Selesai" hanya menandai siap-kirim (tidak langsung keluar) — mengaktifkan tombol Kirim ke Google */
function markReportDone(id){
  const i=STORE.sessions.findIndex(s=>s.id===id);
  if(i>=0){STORE.sessions[i].markedDone=true;saveStore();}
  if(DRAFT&&DRAFT.id===id)DRAFT.markedDone=true;
  render();
  toast(SYNC_URL?'Ditandai selesai — silakan kirim ke Google':'Ditandai selesai');
}
function exitReportWithoutSync(){
  if(!confirm('Keluar tanpa mengirim ke Google? Data tetap tersimpan pada perangkat ini dan dapat dikirim kemudian dari Kelola Formulir → Data Tersimpan.'))return;
  VIEW='home';DRAFT=null;render();
}
/* (P9) expand/collapse detail per-lokasi di tabel KPI Dashboard Nilai */
function toggleDNDetail(pi){
  const row=document.getElementById('dn-detail-'+pi),caret=document.getElementById('dn-caret-'+pi);
  if(!row)return;
  // classList.toggle('hidden') mengembalikan TRUE kalau class 'hidden' DITAMBAHKAN
  // (artinya baris baru saja DISEMBUNYIKAN) — bukan kalau baris jadi terbuka.
  // 'nowHidden' dinamai sesuai artinya yang sebenarnya supaya tidak lagi tertukar.
  const nowHidden=row.classList.toggle('hidden');
  if(caret)caret.textContent=nowHidden?'▸':'▾';
}
function toggleDetail(ri){
  const row=document.getElementById('detail-'+ri),caret=document.getElementById('caret-'+ri);
  if(!row)return;
  const open=row.classList.toggle('hidden');
  if(caret)caret.textContent=open?'▸':'▾';
}
function reportNotes(d){
  const items=[];
  const keys=new Set([...Object.keys(d.notes||{}),...Object.keys(d.photosTemuan||{}),...Object.keys(d.photos||{})]);
  keys.forEach(k=>{
    const note=(d.notes||{})[k], photos=((d.photosTemuan||{})[k])||((d.photos||{})[k])||[];
    if(!note&&!photos.length)return;
    // key format: areaId|aspek  (or legacy areaId)
    const parts=k.split('|');
    const a=STORE.config.areaChecks.find(x=>x.id===parts[0]);
    const label=(a?a.name:parts[0])+(parts[1]?' — '+parts[1]:'');
    items.push({label,note,photos});
  });
  if(!items.length)return '';
  return `<div class="card"><h2>Temuan dan Dokumentasi Foto</h2>
    ${items.map(it=>`<div style="margin-bottom:14px">
      <div style="font-weight:700;font-size:14px;margin-bottom:4px">${esc(it.label)}</div>
      ${it.note?`<div style="font-size:13px;color:var(--muted);margin-bottom:6px">${esc(it.note)}</div>`:''}
      <div class="photo-row">${it.photos.map(p=>`<img src="${p}" class="photo-thumb">`).join('')}</div>
    </div>`).join('')}</div>`;
}
function shade(hex,pct){
  const n=parseInt(hex.slice(1),16);let r=(n>>16)+pct,g=((n>>8)&255)+pct,b=(n&255)+pct;
  r=Math.max(0,Math.min(255,r));g=Math.max(0,Math.min(255,g));b=Math.max(0,Math.min(255,b));
  return '#'+((r<<16)|(g<<8)|b).toString(16).padStart(6,'0');
}
function radarSVG(radar){
  const keys=['Ringkas','Rapi','Resik','Rawat','Rajin'];
  const cx=140,cy=130,R=95,N=keys.length;
  function pt(i,r){const ang=-Math.PI/2+i*2*Math.PI/N;return[cx+r*Math.cos(ang),cy+r*Math.sin(ang)];}
  let grid='';
  [1,2,3,4,5].forEach(lv=>{
    const pts=keys.map((_,i)=>pt(i,R*lv/5).join(',')).join(' ');
    grid+=`<polygon points="${pts}" fill="none" stroke="#D6DED8" stroke-width="1"/>`;
  });
  let axes='',labels='';
  keys.forEach((k,i)=>{
    const[x,y]=pt(i,R);axes+=`<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="#D6DED8"/>`;
    const[lx,ly]=pt(i,R+20);
    labels+=`<text x="${lx}" y="${ly}" font-size="11" font-weight="700" fill="#14201B" text-anchor="middle" dominant-baseline="middle">${k}</text>
      <text x="${lx}" y="${ly+12}" font-size="10" fill="#1E7A5A" text-anchor="middle">${(radar[k]||0).toFixed(1)}</text>`;
  });
  const dataPts=keys.map((k,i)=>pt(i,R*(radar[k]||0)/5).join(',')).join(' ');
  return `<svg viewBox="0 0 280 270" style="width:100%;max-width:320px;display:block;margin:0 auto">
    ${grid}${axes}
    <polygon points="${dataPts}" fill="rgba(57,181,74,.25)" stroke="#1E7A5A" stroke-width="2.5"/>
    ${keys.map((k,i)=>{const[x,y]=pt(i,R*(radar[k]||0)/5);return `<circle cx="${x}" cy="${y}" r="3.5" fill="#0B3D2E"/>`;}).join('')}
    ${labels}
  </svg>`;
}
function exportCSV(){
  const d=DRAFT,rep=computeReport(d);
  let rows=[['Periode',d.periode||''],['Tahun',d.tahun||''],['Jenis',d.jenis||'Resmi'],['Production Unit',d.pu],['Lokasi',d.loc],['Asesor',d.asesor],['Tanggal',d.date],['Nilai Akhir',rep.avg?rep.avg.toFixed(2):''],['Predikat',rep.grade.label],[],['Area','Aspek','Nilai','Catatan']];
  rep.rows.forEach(r=>rows.push([r.area,r.aspek+(r.interview?' (interview)':''),r.score,'']));
  rows.push([]);rows.push(['Rincian Klausul']);rows.push(['Area','Aspek','Klausul','Jawaban']);
  rep.rows.forEach(r=>{if(r.detail)r.detail.forEach(dt=>rows.push([r.area,r.aspek,dt.q,dt.v==='ya'?'Ya':dt.v==='tidak'?'Tidak':'belum dijawab']));});
  rows.push([]);rows.push(['Temuan']);
  Object.keys(d.notes||{}).forEach(k=>{if(d.notes[k]){const parts=k.split('|');const a=STORE.config.areaChecks.find(x=>x.id===parts[0]);rows.push([(a?a.name:parts[0])+(parts[1]?' — '+parts[1]:''),d.notes[k]]);}});
  if((d.safetyFindings||[]).length){
    rows.push([]);rows.push(['Temuan Safety (K3)']);rows.push(['Kategori','Lokasi','Deskripsi']);
    d.safetyFindings.forEach(s=>rows.push([s.kategori||'',s.lokasi||'',s.deskripsi||'']));
  }
  const csv=rows.map(r=>r.map(c=>`"${String(c==null?'':c).replace(/"/g,'""')}"`).join(',')).join('\n');
  const blob=new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);
  a.download=`Assesment5R_${d.pu}_${d.loc}_${d.date}.csv`.replace(/[^\w.\-]/g,'_');a.click();
  toast('Berkas CSV telah diunduh');
}

/* ---------- ADMIN CMS ---------- */
function adminLeave(){
  if(STORE.config&&STORE.config._dirty&&!confirm('Ada perubahan Kelola Formulir yang BELUM dikirim ke Google (belum "Sinkronkan ke Seluruh Asesor"). Kalau keluar sekarang, perubahan tetap tersimpan di perangkat ini tapi asesor lain belum menerimanya. Tetap keluar?'))return;
  VIEW='home';render();
}
function renderAdmin(){
  app().innerHTML=topbar('Kelola Formulir','Mode Administrator')+`
  <div class="wrap">
    <div class="adm-tab">
      <button class="${ADMIN_TAB==='area'?'on':''}" onclick="ADMIN_TAB='area';renderAdmin()">Area Pemeriksaan</button>
      <button class="${ADMIN_TAB==='matrix'?'on':''}" onclick="ADMIN_TAB='matrix';renderAdmin()">Formulir per Lokasi</button>
      <button class="${ADMIN_TAB==='fotostandar'?'on':''}" onclick="ADMIN_TAB='fotostandar';renderAdmin()">Foto Standar</button>
      <button class="${ADMIN_TAB==='target'?'on':''}" onclick="ADMIN_TAB='target';renderAdmin()">Target Nilai</button>
      <button class="${ADMIN_TAB==='users'?'on':''}" onclick="ADMIN_TAB='users';renderAdmin()">Kelola Asesor</button>
      <button class="${ADMIN_TAB==='sessions'?'on':''}" onclick="ADMIN_TAB='sessions';renderAdmin()">Data Tersimpan</button>
      <button class="${ADMIN_TAB==='data'?'on':''}" onclick="ADMIN_TAB='data';renderAdmin()">Pencadangan</button>
    </div>
    <div id="adm-body"></div>
  </div>
  <div class="botbar"><button class="btn btn-primary btn-block" onclick="adminLeave()">‹ Kembali ke Beranda</button></div>`;
  const b=$('#adm-body');
  if(ADMIN_TAB==='area')b.innerHTML=admArea();
  else if(ADMIN_TAB==='matrix')b.innerHTML=admMatrix();
  else if(ADMIN_TAB==='fotostandar')b.innerHTML=admFotoStandar();
  else if(ADMIN_TAB==='target')b.innerHTML=admTarget();
  else if(ADMIN_TAB==='monitoring'){ADMIN_TAB='area';renderAdmin();return;} // dipindah ke modul Tindak Lanjut
  else if(ADMIN_TAB==='users'){b.innerHTML='<div class="empty"><div class="ic">⏳</div>Memuat daftar asesor…</div>';loadUserList();}
  else if(ADMIN_TAB==='sessions')b.innerHTML=admSessions();
  else b.innerHTML=admData();
}
function admArea(){
  return `<div class="card"><h2>Master Area Pemeriksaan</h2>
    <p class="hint">${STORE.config.areaChecks.length} area. Ketuk untuk mengubah aspek dan kriteria (Ya/Tidak).</p>
    <button class="btn btn-amber btn-sm" onclick="editArea(null)">+ Tambah Area Pemeriksaan</button></div>
    ${STORE.config.areaChecks.map(a=>{
      const nItems=ASPECTS.reduce((s,asp)=>s+((a.aspects[asp]||[]).length),0);
      return `<div class="list-row"><div class="nm">${esc(a.name)}<div style="font-size:12px;color:var(--muted);font-weight:400">${nItems} kriteria</div></div>
        <button class="btn btn-ghost btn-sm" onclick="editArea('${a.id}')">Ubah</button>
        <button class="btn btn-danger btn-sm" onclick="delArea('${a.id}')">Hapus</button></div>`;
    }).join('')}
    ${syncConfigBtn()}`;
}
function syncConfigBtn(){
  if(!SYNC_URL)return '';
  const dirty=STORE.config&&STORE.config._dirty;
  return `<div class="card" style="background:${dirty?'#FEF9EC':'#F4F8F5'};${dirty?'border-color:#F5DFA0':''}">
    ${dirty?'<p class="hint" style="margin-bottom:8px;color:#9A6B00;font-weight:700">Terdapat perubahan yang BELUM disinkronkan. Asesor belum menerima versi terbaru.</p>':`<p class="hint" style="margin-bottom:8px">Formulir telah tersinkron. Versi saat ini: <b>v${STORE.config.version||1}</b>.</p>`}
    <button class="btn btn-primary btn-block" onclick="pushConfig()">Sinkronkan Formulir ke Seluruh Asesor</button>
  </div>`;
}
function editArea(id){
  const area=id?STORE.config.areaChecks.find(a=>a.id===id):{id:'new'+Date.now(),name:'',aspects:{Ringkas:[''],Rapi:[''],Resik:[''],Rawat:['']}};
  const isNew=!id;
  let html=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
    <h3>${isNew?'Tambah':'Ubah'} Area Pemeriksaan</h3>
    <label class="field"><span class="lbl">Nama Area Pemeriksaan</span>
      <input class="input" id="ea-name" value="${esc(area.name)}" placeholder="contoh: Papan 5R / STK"></label>`;
  ASPECTS.forEach(asp=>{
    const krit=area.aspects[asp]||[];
    html+=`<div style="margin-bottom:14px"><div class="aspect-head"><span class="tag5r t-${asp}">${asp.toUpperCase()}</span></div>
      <div id="ea-${asp}">`;
    krit.forEach((k,i)=>{html+=critRow(asp,i,k);});
    html+=`</div><button class="btn btn-ghost btn-sm" onclick="addCrit('${asp}')">+ Tambah Kriteria</button></div>`;
  });
  html+=`<div style="display:flex;gap:10px;margin-top:8px">
    <button class="btn btn-ghost" style="flex:1" onclick="closeModal()">Batalkan</button>
    <button class="btn btn-primary" style="flex:1" onclick="saveArea('${area.id}',${isNew})">Simpan</button></div>
    </div></div>`;
  $('#modal-root').innerHTML=html;
}
function critRow(asp,i,val){return `<div style="display:flex;gap:6px;margin-bottom:6px" data-crit="${asp}">
  <textarea class="note-input" style="flex:1;height:46px;margin-top:0" placeholder="Kriteria ${i+1}">${esc(val||'')}</textarea>
  <button class="btn btn-danger btn-sm" onclick="this.parentNode.remove()">✕</button></div>`;}
function addCrit(asp){const wrap=$('#ea-'+asp);const div=document.createElement('div');div.innerHTML=critRow(asp,wrap.children.length,'');wrap.appendChild(div.firstChild);}
function saveArea(id,isNew){
  const name=$('#ea-name').value.trim();if(!name){toastError('Nama area wajib diisi');return;}
  const aspects={};
  ASPECTS.forEach(asp=>{aspects[asp]=Array.from(document.querySelectorAll(`#ea-${asp} textarea`)).map(t=>t.value.trim()).filter(Boolean);});
  if(isNew){STORE.config.areaChecks.push({id:id,name,aspects});}
  else{const a=STORE.config.areaChecks.find(x=>x.id===id);a.name=name;a.aspects=aspects;}
  STORE.config._dirty=true;saveStore();closeModal();renderAdmin();toast('Area telah tersimpan');
}
function delArea(id){if(!confirm('Hapus area pemeriksaan ini? Butir penilaian terkait akan turut terhapus.'))return;
  STORE.config.areaChecks=STORE.config.areaChecks.filter(a=>a.id!==id);
  // remove from matrix
  Object.keys(STORE.config.matrix).forEach(pu=>Object.keys(STORE.config.matrix[pu]).forEach(loc=>{
    STORE.config.matrix[pu][loc]=STORE.config.matrix[pu][loc].filter(nm=>{const a=STORE.config.areaChecks.find(x=>x.name===nm);return !!a;});
  }));
  STORE.config._dirty=true;saveStore();renderAdmin();toast('Area telah dihapus');
}
function closeModal(){$('#modal-root').innerHTML='';}

function admMatrix(){
  const pus=Object.keys(STORE.config.matrix);
  if(!window._mxPU)window._mxPU=pus[0];
  const pu=window._mxPU;const locs=Object.keys(STORE.config.matrix[pu]||{});
  return `<div class="card"><h2>Formulir per Lokasi</h2>
    <p class="hint">Atur area pemeriksaan yang berlaku pada setiap lokasi. Tanda centang berarti area tersebut dinilai pada lokasi itu.</p>
    <label class="field"><span class="lbl">Production Unit</span>
      <select class="input" onchange="window._mxPU=this.value;renderAdmin()">${pus.map(p=>`<option ${p===pu?'selected':''}>${esc(p)}</option>`).join('')}</select></label>
    <button class="btn btn-amber btn-sm" onclick="addLoc()">+ Tambah Lokasi</button>
    </div>
    ${locs.map(loc=>`<div class="card"><div style="display:flex;align-items:center;margin-bottom:10px">
      <h2 style="margin:0;font-size:16px">${esc(loc)}</h2>
      <button class="btn btn-danger btn-sm" style="margin-left:auto" onclick="delLoc('${esc(loc)}')">Hapus Lokasi</button></div>
      ${STORE.config.areaChecks.map(a=>{
        const on=(STORE.config.matrix[pu][loc]||[]).includes(a.name);
        return `<label style="display:flex;align-items:center;gap:10px;padding:7px 0;font-size:14px">
          <input type="checkbox" ${on?'checked':''} style="width:20px;height:20px" onchange="toggleArea('${pu}','${esc(loc)}','${a.id}',this.checked)">
          ${esc(a.name)}</label>`;
      }).join('')}
    </div>`).join('')}
    ${syncConfigBtn()}`;
}
function toggleArea(pu,loc,areaId,on){
  const a=STORE.config.areaChecks.find(x=>x.id===areaId);if(!a)return;
  let arr=STORE.config.matrix[pu][loc]||[];
  if(on){if(!arr.includes(a.name))arr.push(a.name);}else{arr=arr.filter(n=>n!==a.name);}
  STORE.config.matrix[pu][loc]=arr;
  STORE.config._dirty=true; // tandai ada perubahan lokal belum di-sync
  saveStore();
}
/* Standar penamaan lokasi — mencegah mismatch antara nama di form vs data yang
   tersinkron ke server (pernah kejadian: "FL01 - FL04" vs "FL01-FL04" bikin
   Target Nilai lokasi itu tidak pernah kebaca di rekap karena key-nya beda). */
function addLoc(){
  const nm=prompt('Nama lokasi baru:\n\nStandar penamaan (wajib):\n• Tanpa spasi ganda\n• Tanpa spasi di sekitar tanda "-" — tulis "FL01-FL04", BUKAN "FL01 - FL04"\n• Tidak boleh sama dengan lokasi yang sudah ada');
  if(!nm)return;
  const trimmed=nm.trim();
  if(!trimmed){toast('Nama lokasi tidak boleh kosong');return;}
  if(/\s{2,}/.test(trimmed)){alert('Nama lokasi tidak boleh mengandung spasi ganda.\n\nContoh benar : "FL01-FL04"\nContoh salah  : "FL01  FL04"');return;}
  if(/\s-|-\s/.test(trimmed)){alert('Nama lokasi tidak boleh ada spasi di sekitar tanda "-".\n\nContoh benar : "FL01-FL04"\nContoh salah  : "FL01 - FL04"');return;}
  const existing=Object.keys(STORE.config.matrix[window._mxPU]||{});
  if(existing.some(l=>l.toLowerCase()===trimmed.toLowerCase())){alert('Lokasi "'+trimmed+'" sudah ada (dicek tanpa membedakan huruf besar/kecil). Gunakan nama lain atau edit lokasi yang sudah ada.');return;}
  STORE.config.matrix[window._mxPU][trimmed]=[];STORE.config._dirty=true;saveStore();renderAdmin();
}
function delLoc(loc){if(!confirm('Hapus Lokasi '+loc+'?'))return;delete STORE.config.matrix[window._mxPU][loc];STORE.config._dirty=true;saveStore();renderAdmin();}

/* ===== (P4) FOTO STANDAR / ACUAN per Area + Aspek =====
   Disimpan di STORE.config.fotoStandar = { [areaId]: { [aspek]: dataUrl } }
   Disebarkan ke seluruh asesor lewat mekanisme pushConfig() yang sudah ada. */
/* (P-galeri) Struktur baru: fotoStandar[areaId][aspek][pu] = [ {url, source, sourceLabel, tanggal}, ... maks 3 ]
   Mengembalikan array foto (bisa kosong) untuk PU spesifik yang sedang di-assess. */
function fotoStandarGaleriFor(areaId,asp,pu){
  const fs=STORE.config.fotoStandar||{};
  return (fs[areaId]&&fs[areaId][asp]&&fs[areaId][asp][pu])||[];
}
function galeriNav(gkey,dir,total){
  if(!window._galeriIdx)window._galeriIdx={};
  let idx=(window._galeriIdx[gkey]||0)+dir;
  if(idx<0)idx=total-1;
  if(idx>=total)idx=0;
  window._galeriIdx[gkey]=idx;
  renderAssessBody();
}
function zoomFotoAcuan(src){
  $('#modal-root').innerHTML=`<div class="modal-bg" onclick="closeModal()" style="align-items:center">
    <img src="${src}" style="max-width:92vw;max-height:85vh;border-radius:12px" onclick="event.stopPropagation()">
  </div>`;
}
/* ===== (P-galeri) GALERI FOTO STANDAR PER-PU =====
   Berbeda dari tab admin lain, di sini upload/hapus foto LANGSUNG memanggil
   server (bukan menyimpan ke STORE.config._dirty dulu) — karena logic FIFO
   (galeri maks 3 foto per PU) dijalankan di backend agar konsisten meski
   beberapa admin/asesor menambah foto bersamaan dari device berbeda. */
function admFotoStandar(){
  try{
    if(!STORE.config.areaChecks||!STORE.config.areaChecks.length){
      return `<div class="card"><h2>Foto Standar / Acuan Klausul</h2><p class="hint">Belum ada Area Pemeriksaan yang terdaftar. Tambahkan area terlebih dahulu di tab "Area Pemeriksaan".</p></div>`;
    }
    if(!STORE.config.matrix||!Object.keys(STORE.config.matrix).length){
      return `<div class="card"><h2>Foto Standar / Acuan Klausul</h2><p class="hint">Belum ada Production Unit/Lokasi yang terdaftar. Lengkapi terlebih dahulu di tab "Formulir per Lokasi".</p></div>`;
    }
    if(!window._fsArea||!STORE.config.areaChecks.find(a=>a.id===window._fsArea))window._fsArea=STORE.config.areaChecks[0].id;
    if(!window._fsPU||!STORE.config.matrix[window._fsPU])window._fsPU=Object.keys(STORE.config.matrix)[0];
    const area=STORE.config.areaChecks.find(a=>a.id===window._fsArea);
    const fsKB=(fotoStandarUsage()/1024).toFixed(0);
    const notifBelumDibaca=(STORE.config.fotoStandarNotif||[]).filter(n=>!n.dibaca);
    return `<div class="card"><h2>Foto Standar / Acuan Klausul</h2>
    <p class="hint">Kelola galeri foto acuan (maksimal 3 foto per Production Unit per aspek) yang akan tampil kepada asesor sebagai carousel panduan penilaian. Foto standar ini BERBEDA untuk setiap PU — misalnya foto 5R Board PUJ dapat berbeda dari PUC atau PUG.</p>
    <p class="hint" style="margin-bottom:0">Perkiraan ukuran total: <b>~${fsKB} KB</b> — ikut tersebar ke penyimpanan setiap asesor saat formulir disinkronkan.</p>
    </div>
    ${notifBelumDibaca.length?`<div class="card" style="background:#FFF8EA;border:2px solid var(--amber)">
      <div style="display:flex;gap:10px;align-items:flex-start;margin-bottom:8px">
        <span style="font-size:20px">🔔</span>
        <div><div style="font-weight:800;font-size:14px;color:#9A6B00;margin-bottom:6px">${notifBelumDibaca.length} Foto Standar Otomatis Tergantikan (FIFO)</div>
        ${notifBelumDibaca.slice(-5).map(n=>`<div style="font-size:12px;color:var(--muted);margin-bottom:4px">• ${esc(n.pesan)}</div>`).join('')}
        </div>
      </div>
      <button class="btn btn-ghost btn-sm" onclick="markGaleriNotifDibaca()">Tandai Sudah Dibaca</button>
    </div>`:''}
    <div class="card">
    <label class="field" style="margin-bottom:10px"><span class="lbl">Production Unit</span>
      <select class="input" onchange="window._fsPU=this.value;renderAdmin()">
        ${Object.keys(STORE.config.matrix).map(pu=>`<option ${pu===window._fsPU?'selected':''}>${esc(pu)}</option>`).join('')}
      </select></label>
    <label class="field" style="margin:0"><span class="lbl">Area Pemeriksaan</span>
      <select class="input" onchange="window._fsArea=this.value;renderAdmin()">
        ${STORE.config.areaChecks.map(a=>`<option value="${a.id}" ${a.id===window._fsArea?'selected':''}>${esc(a.name)}</option>`).join('')}
      </select></label>
    </div>
    ${area?ASPECTS.map(asp=>{
      if(!area.aspects[asp]||!area.aspects[asp].length)return '';
      const galeri=fotoStandarGaleriFor(area.id,asp,window._fsPU);
      return `<div class="card">
        <div class="aspect-head"><span class="tag5r t-${asp}">${asp.toUpperCase()}</span>
          <span class="aspect-score" style="font-size:12px">${galeri.length}/3</span></div>
        <div class="photo-row">
          ${galeri.map(g=>`<div style="position:relative"><img src="${g.url}" class="photo-thumb" style="width:90px;height:90px" onclick="zoomFotoAcuan('${g.url}')">
            <button onclick="event.stopPropagation();deleteGaleriFoto('${area.id}','${asp}','${esc(window._fsPU)}','${g.url.replace(/'/g,"\\'")}')" style="position:absolute;top:-6px;right:-6px;background:var(--red);color:#fff;border-radius:50%;width:20px;height:20px;font-size:11px;font-weight:800;line-height:1">✕</button>
            <div style="position:absolute;bottom:2px;left:2px;right:2px;background:rgba(11,61,46,.75);color:#fff;font-size:8px;padding:1px 4px;border-radius:4px;text-align:center">${g.source==='admin'?'Manual':g.source==='temuan'?'Temuan':'Asesmen'}</div>
          </div>`).join('')}
          ${galeri.length<3?`<label class="photo-add" style="width:90px;height:90px">+<input type="file" accept="image/*" style="display:none" onchange="addFotoStandar('${area.id}','${asp}',this)"></label>`:''}
        </div>
        <p class="hint" style="margin-top:6px;margin-bottom:0">${galeri.length>=3?'Galeri penuh (maks 3). Hapus salah satu foto untuk menambah yang baru — atau biarkan, sistem akan otomatis menggantikan foto terlama saat foto baru masuk dari asesmen/closing temuan.':'Ketuk ✕ pada foto untuk menghapus.'}</p>
      </div>`;
    }).join(''):''}`;
  }catch(e){
    return `<div class="card"><h2>Foto Standar / Acuan Klausul</h2>
      <p class="hint" style="color:var(--red)">Terjadi kesalahan saat memuat data foto standar. Kemungkinan data lama pada perangkat ini menggunakan format yang sudah usang.</p>
      <p class="hint">Rincian teknis: ${esc(e.message||String(e))}</p>
      <button class="btn btn-amber btn-block" onclick="if(confirm('Reset seluruh data Foto Standar pada perangkat ini? Tindakan ini tidak dapat dibatalkan, namun galeri di server (Google Sheets/Drive) tidak terpengaruh.')){STORE.config.fotoStandar={};STORE.config.fotoStandarNotif=[];saveStore();renderAdmin();}">Reset Data Foto Standar Lokal</button>
    </div>`;
  }
}
async function addFotoStandar(areaId,asp,inp){
  const f=inp.files[0];if(!f)return;
  const pu=window._fsPU;
  inp.value='';
  openCropper(f,cropped=>{
  handlePhotoStandar(cropped,async url=>{
    toast('Mengunggah…');
    try{
      const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
        body:JSON.stringify({secret:SYNC_SECRET,type:'uploadGaleriFoto',areaId,aspek:asp,pu,dataUrl:url})});
      const out=await res.json();
      if(out.ok){
        STORE.config.fotoStandar=STORE.config.fotoStandar||{};
        STORE.config.fotoStandar[areaId]=STORE.config.fotoStandar[areaId]||{};
        STORE.config.fotoStandar[areaId][asp]=STORE.config.fotoStandar[areaId][asp]||{};
        const galeri=STORE.config.fotoStandar[areaId][asp][pu]||[];
        if(galeri.length>=3)galeri.shift();
        galeri.push({url,source:'admin',sourceLabel:'unggahan manual admin',tanggal:new Date().toISOString()});
        STORE.config.fotoStandar[areaId][asp][pu]=galeri;
        STORE.config.version=out.configVersion||STORE.config.version;
        saveStore();renderAdmin();toast('Foto standar telah disimpan');
      }else alert('GAGAL mengunggah.\n\nPenyebab: '+(out.error||'tidak diketahui'));
    }catch(e){alert('GAGAL mengunggah. Mohon periksa sinyal.\n\nRincian: '+e.message);}
  });
  });
}
async function deleteGaleriFoto(areaId,asp,pu,url){
  if(!confirm('Hapus foto standar ini dari galeri?'))return;
  toast('Menghapus…');
  try{
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({secret:SYNC_SECRET,type:'deleteGaleriFoto',areaId,aspek:asp,pu,url})});
    const out=await res.json();
    if(out.ok){
      const galeri=(STORE.config.fotoStandar[areaId]&&STORE.config.fotoStandar[areaId][asp]&&STORE.config.fotoStandar[areaId][asp][pu])||[];
      const idx=galeri.findIndex(g=>g.url===url);
      if(idx>-1)galeri.splice(idx,1);
      STORE.config.version=out.configVersion||STORE.config.version;
      saveStore();renderAdmin();toast('Foto standar telah dihapus');
    }else alert('GAGAL menghapus.\n\nPenyebab: '+(out.error||'tidak diketahui'));
  }catch(e){alert('GAGAL menghapus. Mohon periksa sinyal.\n\nRincian: '+e.message);}
}
async function markGaleriNotifDibaca(){
  try{
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({secret:SYNC_SECRET,type:'markGaleriNotifDibaca'})});
    const out=await res.json();
    if(out.ok){(STORE.config.fotoStandarNotif||[]).forEach(n=>n.dibaca=true);saveStore();renderAdmin();}
  }catch(e){toastError('Gagal menandai notifikasi. Coba lagi nanti.');}
}

/* ===== TARGET per LOKASI/ZONA (key: PU::lokasi) ===== */
function targetLoc(pu,loc){const t=STORE.config.targets||{};return t[pu+'::'+loc]||0;}
function targetPU(pu){
  const locs=Object.keys(STORE.config.matrix[pu]||{});
  const vals=locs.map(l=>targetLoc(pu,l)).filter(v=>v>0);
  return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;
}
function targetNasional(){
  const pus=Object.keys(STORE.config.matrix);
  const vals=pus.map(targetPU).filter(v=>v!=null);
  return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:null;
}
function admTarget(){
  STORE.config.targets=STORE.config.targets||{};
  STORE.config.weights=STORE.config.weights||{midYear:35,endYear:65};
  const w=STORE.config.weights;
  const totalW=(Number(w.midYear)||0)+(Number(w.endYear)||0);
  const wOk=totalW===100;
  const pus=Object.keys(STORE.config.matrix);
  const nas=targetNasional();
  let html=`<div class="card"><h2>Bobot Nilai Akhir</h2>
    <p class="hint">Nilai akhir dihitung dari (Mid Year × bobot) ditambah (End Year × bobot). Total bobot harus 100%.</p>
    <div style="display:flex;gap:10px">
      <label class="field" style="flex:1"><span class="lbl">Bobot Mid Year (%)</span>
        <input class="input" type="number" min="0" max="100" step="1" value="${w.midYear}" style="text-align:center"
          onchange="setWeight('midYear',this.value)"></label>
      <label class="field" style="flex:1"><span class="lbl">Bobot End Year (%)</span>
        <input class="input" type="number" min="0" max="100" step="1" value="${w.endYear}" style="text-align:center"
          onchange="setWeight('endYear',this.value)"></label>
    </div>
    <div style="padding:10px;border-radius:10px;text-align:center;font-weight:700;font-size:13px;background:${wOk?'#EAF5EC':'#FBEEEC'};color:${wOk?'var(--green)':'var(--red)'}">
      ${wOk?'Total bobot 100% — telah sesuai':'Total bobot = '+totalW+'% — harus 100%. Mohon diperbaiki sebelum digunakan.'}
    </div>
  </div>
  <div class="card"><h2>Target Nilai per Lokasi</h2>
    <p class="hint">Atur target nilai (1–5) pada setiap lokasi/zona. Target PU dan Nasional dihitung otomatis sebagai rata-rata lokasi.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px">
      ${pus.map(pu=>{const tp=targetPU(pu);return `<div style="flex:1;min-width:90px;text-align:center;padding:10px;background:var(--concrete);border-radius:10px">
        <div style="font-family:Archivo;font-weight:800;font-size:20px;color:var(--green)">${tp?tp.toFixed(2):'—'}</div>
        <div style="font-size:10px;color:var(--muted);font-weight:700">${esc(pu)}</div></div>`;}).join('')}
      <div style="flex:1;min-width:90px;text-align:center;padding:10px;background:var(--green);border-radius:10px">
        <div style="font-family:Archivo;font-weight:800;font-size:20px;color:#fff">${nas?nas.toFixed(2):'—'}</div>
        <div style="font-size:10px;color:rgba(255,255,255,.8);font-weight:700">NASIONAL</div></div>
    </div>
  </div>`;
  pus.forEach(pu=>{
    const locs=Object.keys(STORE.config.matrix[pu]||{});
    if(!locs.length)return;
    const nKosong=locs.filter(l=>!(targetLoc(pu,l)>0)).length;
    html+=`<div class="card"><h2 style="font-size:16px">${esc(pu)} · target PU ${targetPU(pu)?targetPU(pu).toFixed(2):'—'}${nKosong?` <span style="font-size:11px;font-weight:800;color:var(--amber)">(${nKosong} belum diisi)</span>`:''}</h2>`;
    locs.forEach(loc=>{
      const val=targetLoc(pu,loc);
      const kosong=!(val>0);
      html+=`<div class="list-row" style="${kosong?'border-color:var(--amber);background:#FFF9EC':''}"><div class="nm">${esc(loc)}${kosong?' <span style="font-size:10px;font-weight:800;color:var(--amber);text-transform:uppercase;letter-spacing:.04em">• belum diisi</span>':''}</div>
        <input class="input" type="number" min="1" max="5" step="0.01" value="${val||''}" placeholder="—" style="width:80px;text-align:center;${kosong?'border-color:var(--amber)':''}"
          onchange="setTarget('${esc(pu)}','${esc(loc)}',this.value)"></div>`;
    });
    html+=`</div>`;
  });
  html+=`<div class="card">
    <p class="hint">Setelah atur target, sebarkan ke semua asesor lewat tab Pencadangan → Sinkronkan Form.</p>
    ${SYNC_URL?`<button class="btn btn-primary btn-block" onclick="pushConfig()">Sinkronkan Target dan Formulir ke Seluruh Asesor</button>`:''}
  </div>`;
  return html;
}
function setTarget(pu,loc,v){
  const n=parseFloat(v);
  if(isNaN(n)||n<1||n>5){toast('Target harus berada pada rentang 1–5');renderAdmin();return;}
  STORE.config.targets[pu+'::'+loc]=Math.round(n*100)/100;
  STORE.config._dirty=true;
  saveStore();renderAdmin();
}
function setWeight(which,v){
  const n=parseFloat(v);
  if(isNaN(n)||n<0||n>100){toast('Bobot harus berada pada rentang 0–100');renderAdmin();return;}
  STORE.config.weights=STORE.config.weights||{midYear:35,endYear:65};
  STORE.config.weights[which]=Math.round(n);
  STORE.config._dirty=true;
  saveStore();renderAdmin();
}

/* ===== (P5) MONITORING TEMUAN — menu admin khusus (data Cloud) untuk melengkapi
   Target Penyelesaian, Deskripsi Tindak Lanjut, Tanggal, Status, dan Verifikator.
   Field ini SENGAJA dipisah dari modal asesor (editFinding) agar asesor hanya
   bertanggung jawab sampai "Saran Tindak Lanjut" — finalisasi & follow-up dikelola
   admin di sini, memakai identitas login admin (getAuth().name) sebagai uid. ===== */
let _monitoringData=null;
let MONITOR_FILTER={status:'Open',pu:''};
async function loadMonitoringTemuan(){
  const b=$('#adm-body');if(!b)return;
  if(!SYNC_URL){b.innerHTML='<div class="empty">Sinkronisasi belum diaktifkan.</div>';return;}
  try{
    const res=await fetch(SYNC_URL+'?action=findings&secret='+encodeURIComponent(SYNC_SECRET));
    const out=await res.json();
    if(!out.ok){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal: ${esc(out.error||'unknown')}</div>`;return;}
    _monitoringData=out.findings||[];
    renderMonitoringTemuan();
  }catch(e){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal mengambil data. Mohon periksa sinyal.<br><button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="loadMonitoringTemuan()">Coba Lagi</button></div>`;}
}
function renderMonitoringTemuan(){
  const b=$('#adm-body');if(!b)return;
  let rows=_monitoringData||[];
  const pus=[...new Set(rows.map(x=>x['PU']).filter(Boolean))];
  if(MONITOR_FILTER.status)rows=rows.filter(x=>(x['Status']||'Open')===MONITOR_FILTER.status);
  if(MONITOR_FILTER.pu)rows=rows.filter(x=>x['PU']===MONITOR_FILTER.pu);
  b.innerHTML=`<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <h2 style="margin:0">Monitoring Temuan</h2>
      <button class="btn btn-ghost btn-sm" onclick="loadMonitoringTemuan()">Perbarui</button>
    </div>
    <p class="hint">Lengkapi target penyelesaian, deskripsi tindak lanjut, tanggal, status, dan verifikator untuk setiap temuan yang telah tersinkron. Setiap perubahan status tercatat pada jejak audit.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <select class="input" style="flex:1;min-width:110px" onchange="MONITOR_FILTER.status=this.value;renderMonitoringTemuan()">
        <option value="Open" ${MONITOR_FILTER.status==='Open'?'selected':''}>Status: Terbuka</option>
        <option value="Close" ${MONITOR_FILTER.status==='Close'?'selected':''}>Status: Selesai</option>
        <option value="" ${MONITOR_FILTER.status===''?'selected':''}>Seluruh Status</option>
      </select>
      <select class="input" style="flex:1;min-width:110px" onchange="MONITOR_FILTER.pu=this.value;renderMonitoringTemuan()">
        <option value="">Seluruh PU</option>${pus.map(p=>`<option ${p===MONITOR_FILTER.pu?'selected':''}>${esc(p)}</option>`).join('')}</select>
    </div>
  </div>
  ${rows.length?rows.map(x=>monitoringRow(x)).join(''):'<div class="empty"><div class="ic">✓</div>Tidak terdapat temuan untuk kombinasi penyaring ini.</div>'}`;
}
function monitoringRow(x){
  const stColor=x['Status']==='Close'?'var(--green-400)':'var(--red)';
  const id=x['ID Temuan'];
  return `<div class="card" style="padding:14px">
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap">
      <span class="tag5r t-${x['Kategori']}">${(x['Kategori']||'').toUpperCase()}</span>
      <span style="margin-left:auto;font-size:11px;font-weight:800;padding:3px 10px;border-radius:99px;color:#fff;background:${stColor}">${esc(x['Status']||'Open')}</span>
    </div>
    <div style="font-weight:700;font-size:13px;margin-bottom:2px">${esc(x['PU']||'')} — ${esc(x['Lokasi']||'')} · ${esc(x['Area']||'')}</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:8px">${esc(x['Deskripsi']||'')}</div>
    ${x['Saran']?`<div style="font-size:12px;color:var(--green-400);margin-bottom:8px">↳ Saran asesor: ${esc(x['Saran'])}</div>`:''}
    <label class="field"><span class="lbl">Target Penyelesaian</span><input class="input" id="mn-target-${id}" value="${esc(x['Target']||'')}" placeholder="contoh: 2026"></label>
    <label class="field"><span class="lbl">Deskripsi Tindak Lanjut</span><textarea class="input" id="mn-deskp-${id}" style="min-height:44px">${esc(x['Deskripsi Perbaikan']||'')}</textarea></label>
    <label class="field"><span class="lbl">Tanggal Penyelesaian</span><input class="input" id="mn-tglp-${id}" type="date" value="${esc((x['Tgl Perbaikan']||'').slice(0,10))}"></label>
    <label class="field"><span class="lbl">Status</span><select class="input" id="mn-status-${id}">
      <option ${x['Status']==='Open'?'selected':''}>Open</option><option ${x['Status']==='Close'?'selected':''}>Close</option></select></label>
    <label class="field"><span class="lbl">Verifikator</span><input class="input" id="mn-verif-${id}" value="${esc(x['Verifikator']||'')}" placeholder="Nama Verifikator"></label>
    <div style="display:flex;gap:8px">
      <button class="btn btn-ghost btn-sm" style="flex:1" onclick="lihatRiwayatStatus('${esc(id)}')">Riwayat Status</button>
      <button class="btn btn-primary btn-sm" style="flex:1" onclick="saveMonitoringItem('${esc(id)}')">Simpan</button>
    </div>
  </div>`;
}
async function saveMonitoringItem(id){
  const fields={
    Target:$('#mn-target-'+id).value.trim(),
    'Deskripsi Perbaikan':$('#mn-deskp-'+id).value.trim(),
    'Tgl Perbaikan':$('#mn-tglp-'+id).value,
    Status:$('#mn-status-'+id).value,
    Verifikator:$('#mn-verif-'+id).value.trim()
  };
  toast('Sedang menyimpan…');
  try{
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({secret:SYNC_SECRET,type:'updateFinding',findingId:id,fields,verifikator:getAuth().name||'Admin'})});
    const out=await res.json();
    if(out.ok){
      const t=(_monitoringData||[]).find(x=>x['ID Temuan']===id);
      if(t)Object.assign(t,fields);
      toast('Tersimpan');renderMonitoringTemuan();
    }else alert('GAGAL menyimpan.\n\nPenyebab: '+(out.error||'tidak diketahui'));
  }catch(e){alert('GAGAL menyimpan. Mohon periksa sinyal.\n\nRincian: '+e.message);}
}

/* ===== (P-uid) KELOLA ASESOR — admin daftarkan/reset/nonaktifkan akun asesor =====
   Password TIDAK PERNAH terlihat oleh admin setelah dibuat — hanya bisa di-reset
   ke password baru, tidak bisa "dilihat kembali" (konsisten dengan hash SHA-256). */
let _userListData=null;
async function loadUserList(){
  const b=$('#adm-body');if(!b)return;
  if(!SYNC_URL){b.innerHTML='<div class="empty">Sinkronisasi belum diaktifkan — kelola asesor memerlukan koneksi ke server.</div>';return;}
  try{
    const res=await fetch(SYNC_URL+'?action=listUsers&secret='+encodeURIComponent(SYNC_SECRET));
    const out=await res.json();
    if(!out.ok){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal: ${esc(out.error||'unknown')}</div>`;return;}
    _userListData=out.users||[];
    renderUserList();
  }catch(e){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal mengambil data. Mohon periksa sinyal.<br><button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="loadUserList()">Coba Lagi</button></div>`;}
}
function renderUserList(){
  const b=$('#adm-body');if(!b)return;
  const users=_userListData||[];
  b.innerHTML=`<div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
      <h2 style="margin:0">Kelola Akun Asesor</h2>
      <button class="btn btn-ghost btn-sm" onclick="loadUserList()">Perbarui</button>
    </div>
    <p class="hint">Setiap asesor/PIC Tindak Lanjut memerlukan akun (username + password) untuk masuk ke aplikasi. Password tidak pernah bisa dilihat kembali oleh admin — hanya dapat direset ke password baru.</p>
    <button class="btn btn-amber btn-block" onclick="showRegisterUser()">+ Daftarkan Akun Baru</button>
  </div>
  ${users.length?users.map(u=>{
    const isTL=u.role==='tindaklanjut';
    return `<div class="list-row">
      <div class="nm">${esc(u.namaLengkap||u.username)}${isTL?` <span style="background:#5B21B6;color:#fff;font-size:10px;font-weight:800;padding:2px 7px;border-radius:99px">TL · ${esc(u.puDitugaskan||'?')}</span>`:''}
        <div style="font-size:12px;color:var(--muted);font-weight:400">@${esc(u.username)} · ${u.aktif==='Ya'?'<span style="color:var(--lime);font-weight:700">Aktif</span>':'<span style="color:var(--red);font-weight:700">Nonaktif</span>'}</div>
      </div>
      <button class="btn btn-ghost btn-sm" onclick="showSetUserRole('${esc(u.username)}','${esc(u.role||'asesor')}','${esc(u.puDitugaskan||'')}')">Peran</button>
      <button class="btn btn-ghost btn-sm" onclick="showResetPassword('${esc(u.username)}')">Reset Sandi</button>
      <button class="btn ${u.aktif==='Ya'?'btn-danger':'btn-ghost'} btn-sm" onclick="toggleUserActive('${esc(u.username)}',${u.aktif!=='Ya'})">${u.aktif==='Ya'?'Nonaktifkan':'Aktifkan'}</button>
    </div>`;
  }).join(''):'<div class="empty"><div class="ic">👤</div>Belum ada akun terdaftar.</div>'}`;
}
function _puOptionsHTML(selected){
  const pus=Object.keys(STORE.config.matrix||{});
  return pus.map(p=>`<option ${p===selected?'selected':''}>${esc(p)}</option>`).join('');
}
function showRegisterUser(){
  $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
    <h3>Daftarkan Akun Baru</h3>
    <label class="field"><span class="lbl">Peran</span>
      <select class="input" id="ru-role" onchange="$('#ru-pu-wrap').style.display=this.value==='tindaklanjut'?'block':'none'">
        <option value="asesor">Asesor</option>
        <option value="tindaklanjut">PIC Tindak Lanjut</option>
      </select></label>
    <div id="ru-pu-wrap" style="display:none">
      <label class="field"><span class="lbl">PU Ditugaskan</span>
        <select class="input" id="ru-pu"><option value="">— Pilih PU —</option>${_puOptionsHTML('')}</select></label>
      <p class="hint" style="margin-top:-8px">Akun ini hanya akan bisa menindaklanjuti temuan milik PU ini.</p>
    </div>
    <label class="field"><span class="lbl">Nama Lengkap</span><input class="input" id="ru-nama" placeholder="Nama Lengkap"></label>
    <label class="field"><span class="lbl">Username</span><input class="input" id="ru-user" placeholder="Username (bebas, tanpa spasi)" autocomplete="off"></label>
    <label class="field"><span class="lbl">Password Awal</span><input class="input" id="ru-pass" type="text" placeholder="Password awal untuk akun ini"></label>
    <p class="hint" style="margin-top:-8px">Sampaikan username dan password ini secara langsung kepada pemilik akun.</p>
    <div id="ru-err"></div>
    <div style="display:flex;gap:10px;margin-top:8px">
      <button class="btn btn-ghost" style="flex:1" onclick="closeModal()">Batalkan</button>
      <button class="btn btn-primary" style="flex:1" id="ru-submit" onclick="registerNewUser()">Daftarkan</button>
    </div>
  </div></div>`;
}
async function registerNewUser(){
  const nama=$('#ru-nama').value.trim(), username=$('#ru-user').value.trim(), pass=$('#ru-pass').value;
  const role=$('#ru-role').value, puDitugaskan=(role==='tindaklanjut')?$('#ru-pu').value:'';
  const err=$('#ru-err');
  if(!username||!pass){err.innerHTML='<p class="hint" style="color:var(--red)">Username dan password wajib diisi.</p>';return;}
  if(/\s/.test(username)){err.innerHTML='<p class="hint" style="color:var(--red)">Username tidak boleh mengandung spasi.</p>';return;}
  if(role==='tindaklanjut'&&!puDitugaskan){err.innerHTML='<p class="hint" style="color:var(--red)">PU Ditugaskan wajib dipilih untuk akun PIC Tindak Lanjut.</p>';return;}
  const btn=$('#ru-submit');btn.disabled=true;btn.textContent='Memproses…';
  try{
    const passwordHash=await sha256Hex(pass);
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({secret:SYNC_SECRET,type:'registerUser',username,namaLengkap:nama,passwordHash,dibuatOleh:getAuth().name||'Admin',role,puDitugaskan})});
    const out=await res.json();
    if(out.ok){closeModal();toast('Akun berhasil didaftarkan');loadUserList();}
    else{err.innerHTML='<p class="hint" style="color:var(--red)">'+esc(out.error||'Gagal mendaftarkan akun')+'</p>';btn.disabled=false;btn.textContent='Daftarkan';}
  }catch(e){err.innerHTML='<p class="hint" style="color:var(--red)">Gagal terhubung ke server.</p>';btn.disabled=false;btn.textContent='Daftarkan';}
}
function showSetUserRole(username,curRole,curPu){
  $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
    <h3>Ubah Peran — @${esc(username)}</h3>
    <label class="field"><span class="lbl">Peran</span>
      <select class="input" id="sr-role" onchange="$('#sr-pu-wrap').style.display=this.value==='tindaklanjut'?'block':'none'">
        <option value="asesor" ${curRole==='asesor'?'selected':''}>Asesor</option>
        <option value="tindaklanjut" ${curRole==='tindaklanjut'?'selected':''}>PIC Tindak Lanjut</option>
      </select></label>
    <div id="sr-pu-wrap" style="display:${curRole==='tindaklanjut'?'block':'none'}">
      <label class="field"><span class="lbl">PU Ditugaskan</span>
        <select class="input" id="sr-pu"><option value="">— Pilih PU —</option>${_puOptionsHTML(curPu)}</select></label>
    </div>
    <div id="sr-err"></div>
    <div style="display:flex;gap:10px;margin-top:8px">
      <button class="btn btn-ghost" style="flex:1" onclick="closeModal()">Batalkan</button>
      <button class="btn btn-primary" style="flex:1" id="sr-submit" onclick="doSetUserRole('${esc(username)}')">Simpan</button>
    </div>
  </div></div>`;
}
async function doSetUserRole(username){
  const role=$('#sr-role').value, puDitugaskan=(role==='tindaklanjut')?$('#sr-pu').value:'';
  const err=$('#sr-err');
  if(role==='tindaklanjut'&&!puDitugaskan){err.innerHTML='<p class="hint" style="color:var(--red)">PU Ditugaskan wajib dipilih untuk akun PIC Tindak Lanjut.</p>';return;}
  const btn=$('#sr-submit');btn.disabled=true;btn.textContent='Memproses…';
  try{
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({secret:SYNC_SECRET,type:'setUserRole',username,role,puDitugaskan})});
    const out=await res.json();
    if(out.ok){closeModal();toast('Peran akun diperbarui');loadUserList();}
    else{err.innerHTML='<p class="hint" style="color:var(--red)">'+esc(out.error||'Gagal mengubah peran')+'</p>';btn.disabled=false;btn.textContent='Simpan';}
  }catch(e){err.innerHTML='<p class="hint" style="color:var(--red)">Gagal terhubung ke server.</p>';btn.disabled=false;btn.textContent='Simpan';}
}
function showResetPassword(username){
  $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
    <h3>Reset Password — @${esc(username)}</h3>
    <label class="field"><span class="lbl">Password Baru</span><input class="input" id="rp-pass" type="text" placeholder="Password baru untuk asesor ini"></label>
    <p class="hint" style="margin-top:-8px">Sampaikan password baru ini secara langsung kepada asesor yang bersangkutan.</p>
    <div id="rp-err"></div>
    <div style="display:flex;gap:10px;margin-top:8px">
      <button class="btn btn-ghost" style="flex:1" onclick="closeModal()">Batalkan</button>
      <button class="btn btn-primary" style="flex:1" id="rp-submit" onclick="doResetPassword('${esc(username)}')">Reset</button>
    </div>
  </div></div>`;
}
async function doResetPassword(username){
  const pass=$('#rp-pass').value;
  const err=$('#rp-err');
  if(!pass){err.innerHTML='<p class="hint" style="color:var(--red)">Password baru wajib diisi.</p>';return;}
  const btn=$('#rp-submit');btn.disabled=true;btn.textContent='Memproses…';
  try{
    const passwordHash=await sha256Hex(pass);
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({secret:SYNC_SECRET,type:'resetPassword',username,passwordHash})});
    const out=await res.json();
    if(out.ok){closeModal();toast('Password telah direset');loadUserList();}
    else{err.innerHTML='<p class="hint" style="color:var(--red)">'+esc(out.error||'Gagal mereset password')+'</p>';btn.disabled=false;btn.textContent='Reset';}
  }catch(e){err.innerHTML='<p class="hint" style="color:var(--red)">Gagal terhubung ke server.</p>';btn.disabled=false;btn.textContent='Reset';}
}
async function toggleUserActive(username,aktif){
  if(!confirm((aktif?'Aktifkan':'Nonaktifkan')+' akun @'+username+'?'))return;
  toast('Memproses…');
  try{
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({secret:SYNC_SECRET,type:'setUserActive',username,aktif})});
    const out=await res.json();
    if(out.ok){toast('Status akun diperbarui');loadUserList();}
    else alert('GAGAL.\n\nPenyebab: '+(out.error||'tidak diketahui'));
  }catch(e){alert('GAGAL. Mohon periksa sinyal.\n\nRincian: '+e.message);}
}

function admSessions(){
  if(!STORE.sessions.length)return `<div class="empty"><div class="ic">📋</div>Belum terdapat penilaian yang tersimpan.</div>`;
  const pending=STORE.sessions.filter(s=>!s.synced).length;
  const syncBar=SYNC_URL?`<button class="btn btn-primary btn-block btn-sm" style="margin-bottom:12px" onclick="syncAllUnsynced()">Kirim Seluruh Data ke Google${pending?` (${pending} belum tersinkron)`:' ✓'}</button>`:'';
  return syncBar+STORE.sessions.slice().reverse().map(s=>{const g=gradeFor(s.avg);
    const sync=s.synced?'<span style="font-size:10px;color:var(--lime);font-weight:700">Tersinkron</span>':'<span style="font-size:10px;color:var(--amber);font-weight:700">Belum Tersinkron</span>';
    return `<div class="list-row"><div class="nm">${s.isKalibrasi?'<span style="background:#5B21B6;color:#fff;font-size:10px;font-weight:800;padding:2px 7px;border-radius:99px;margin-right:6px">🎯 KALIBRASI</span>':''}${esc(s.pu)} — ${esc(s.loc)}<div style="font-size:12px;color:var(--muted);font-weight:400">${esc(s.periode||"")}${s.tahun?' '+esc(s.tahun):''}${s.jenis?' · '+esc(jenisLabel(s.jenis)):''} · ${esc(s.date)} · ${esc(s.asesor)} · ${sync}</div></div>
      <span class="badge done" style="background:${g.color};color:#fff;font-family:Archivo;font-weight:800;padding:6px 11px;border-radius:9px">${s.avg?s.avg.toFixed(2):'—'}</span>
      ${SYNC_URL?`<button class="btn btn-ghost btn-sm" onclick="syncSession('${s.id}')">☁</button>`:''}
      <button class="btn btn-ghost btn-sm" onclick="openSession('${s.id}')">Buka</button>
      <button class="btn btn-danger btn-sm" onclick="delSession('${s.id}')">✕</button></div>`;
  }).join('');
}
function delSession(id){if(!confirm('Hapus data penilaian ini?'))return;STORE.sessions=STORE.sessions.filter(s=>s.id!==id);saveStore();renderAdmin();}

/* ===== FITUR 2: Pemantauan Menyeluruh (tarik dari Google) ===== */
let PANTAU_FILTER={pu:'',asesor:''};
async function loadPantau(){
  const b=$('#adm-body');if(!b)return;
  try{
    const res=await fetch(SYNC_URL+'?action=list&secret='+encodeURIComponent(SYNC_SECRET));
    const out=await res.json();
    if(!out.ok){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal: ${esc(out.error||'unknown')}</div>`;return;}
    window._pantauData=out.assessments||[];
    renderPantau();
  }catch(e){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal mengambil data. Mohon periksa sinyal.<br><button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="loadPantau()">Coba Lagi</button></div>`;}
}
function renderPantau(){
  const b=$('#adm-body');if(!b)return;
  let rows=window._pantauData||[];
  const pus=[...new Set(rows.map(x=>x['PU']).filter(Boolean))];
  const asesors=[...new Set(rows.map(x=>x['Asesor']).filter(Boolean))];
  if(PANTAU_FILTER.pu)rows=rows.filter(x=>x['PU']===PANTAU_FILTER.pu);
  if(PANTAU_FILTER.asesor)rows=rows.filter(x=>x['Asesor']===PANTAU_FILTER.asesor);
  const total=rows.length;
  const avg=total?(rows.reduce((s,x)=>s+(Number(x['Nilai Akhir'])||0),0)/total):0;
  b.innerHTML=`
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
        <h2 style="margin:0">Pemantauan Menyeluruh</h2>
        <button class="btn btn-ghost btn-sm" onclick="loadPantau()">Perbarui</button>
      </div>
      <p class="hint">Data dari seluruh asesor yang telah dikirim ke Google.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <select class="input" style="flex:1;min-width:120px" onchange="PANTAU_FILTER.pu=this.value;renderPantau()">
          <option value="">Seluruh PU</option>${pus.map(p=>`<option ${p===PANTAU_FILTER.pu?'selected':''}>${esc(p)}</option>`).join('')}</select>
        <select class="input" style="flex:1;min-width:120px" onchange="PANTAU_FILTER.asesor=this.value;renderPantau()">
          <option value="">Seluruh Asesor</option>${asesors.map(a=>`<option ${a===PANTAU_FILTER.asesor?'selected':''}>${esc(a)}</option>`).join('')}</select>
      </div>
    </div>
    <div style="display:flex;gap:8px;margin-bottom:14px">
      <div class="card" style="flex:1;text-align:center;margin:0;padding:16px">
        <div style="font-family:Archivo;font-weight:800;font-size:28px;color:var(--green)">${total}</div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">PENILAIAN</div></div>
      <div class="card" style="flex:1;text-align:center;margin:0;padding:16px">
        <div style="font-family:Archivo;font-weight:800;font-size:28px;color:${gradeFor(avg).color}">${avg?avg.toFixed(2):'—'}</div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">RATA-RATA</div></div>
    </div>
    ${total===0?'<div class="empty"><div class="ic">📊</div>Belum terdapat data yang tersinkron.</div>':
    rows.slice().reverse().map(x=>{const g=gradeFor(Number(x['Nilai Akhir'])||0);
      return `<div class="list-row"><div class="nm">${esc(x['PU']||'')} — ${esc(x['Lokasi']||'')}
        <div style="font-size:12px;color:var(--muted);font-weight:400">${esc(x['Periode']||'')} · ${esc(x['Tanggal']||'')} · ${esc(x['Asesor']||'')}${x['Sync Count']?' · sync '+x['Sync Count']+'×':''}</div></div>
        ${x['Folder Foto']?`<a href="${x['Folder Foto']}" target="_blank" class="btn btn-ghost btn-sm">📷</a>`:''}
        <span class="badge done" style="background:${g.color};color:#fff;font-family:Archivo;font-weight:800;padding:6px 11px;border-radius:9px">${x['Nilai Akhir']?Number(x['Nilai Akhir']).toFixed(2):'—'}</span></div>`;
    }).join('')}`;
}

function admData(){
  const used=storageUsage(),pct=Math.min(100,Math.round(used/(5*1024*1024)*100));
  const mb=(used/1024/1024).toFixed(2);
  const barColor=pct>85?'var(--red)':pct>60?'var(--amber)':'var(--lime)';
  return `<div class="card"><h2>Penyimpanan pada Perangkat</h2>
    <p class="hint">Terpakai kurang lebih ${mb} MB dari sekitar 5 MB (${pct}%). Foto merupakan penyumbang penggunaan ruang terbesar.</p>
    <div class="bar" style="height:10px;background:#DCE4DF;border-radius:99px;overflow:hidden;margin-bottom:6px"><div style="height:100%;width:${pct}%;background:${barColor};border-radius:99px"></div></div>
    ${pct>85?'<div class="login-err" style="background:var(--red)">Hampir penuh! Pencadangan lalu hapus data lama.</div>':''}
  </div>
  <div class="card"><h2>Pencadangan & Restore</h2>
    <p class="hint">Data tersimpan di perangkat ini saja. Pencadangan berkala agar tidak hilang.</p>
    <button class="btn btn-ghost btn-block" style="margin-bottom:10px" onclick="backupData()">⬇ Unduh Pencadangan (JSON)</button>
    <label class="btn btn-ghost btn-block" style="margin-bottom:10px">⬆ Pulihkan dari Pencadangan<input type="file" accept=".json" style="display:none" onchange="restoreData(this)"></label>
    <button class="btn btn-ghost btn-block" style="margin-bottom:10px" onclick="syncSeed()">Perbarui Klausul dari Data Awal (aman, data tetap tersimpan)</button>
    <button class="btn btn-danger btn-block" onclick="resetData()">Kembalikan ke Data Awal</button>
  </div>
  ${SYNC_URL?`<div class="card"><h2>Sinkronisasi Formulir (Daring)</h2>
    <p class="hint">Sebarkan perubahan area dan klausul ke SELURUH asesor. Pembaruan akan diterima saat aplikasi dibuka dalam keadaan daring. Versi formulir saat ini: <b>v${STORE.config.version||1}</b>.</p>
    <button class="btn btn-primary btn-block" onclick="pushConfig()">Sinkronkan Formulir ke Seluruh Asesor</button>
    <p class="hint" style="margin-top:8px;margin-bottom:0">Pastikan formulir sudah benar sebelum disinkronkan — perubahan akan langsung berlaku bagi seluruh pengguna. Versi akan naik secara otomatis setiap kali disinkronkan.</p>
  </div>`:''}`;
}
function pushConfig(){
  if(!SYNC_URL){alert('Alamat sinkronisasi (SYNC_URL) belum diatur.');return;}
  if(!confirm('Sinkronkan formulir ke seluruh asesor? Versi formulir akan dinaikkan dan disebarkan. Pastikan formulir telah benar.'))return;
  // Kirim dulu dengan versi CALON (belum disimpan ke STORE) — _dirty baru dihapus
  // dan versi baru dikunci SETELAH server benar-benar konfirmasi berhasil. Kalau
  // gagal/sinyal putus, _dirty TETAP true supaya admin tidak salah kira sudah tersinkron.
  const versiCalon=(STORE.config.version||1)+1;
  const payload=Object.assign({},STORE.config,{version:versiCalon});
  delete payload._dirty;
  toast('Sedang mengirim formulir ke Google…');
  fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
    body:JSON.stringify({secret:SYNC_SECRET,type:'config',config:payload})})
    .then(r=>r.json()).then(out=>{
      if(out.ok){
        STORE.config.version=out.version||versiCalon;
        delete STORE.config._dirty;
        saveStore();
        alert('BERHASIL\n\nFormulir dan target telah disinkronkan ke versi '+(out.version||versiCalon)+'.\n\nSeluruh asesor akan menerima pembaruan saat membuka aplikasi dalam keadaan daring.');
        renderAdmin();
      }else{
        alert('GAGAL menyinkronkan formulir.\n\nPenyebab: '+(out.error||'tidak diketahui')+'\n\nPerubahan Anda TETAP tersimpan di perangkat ini (belum hilang) — silakan coba kirim lagi.');
      }
    }).catch(e=>alert('GAGAL mengirim data. Mohon periksa sinyal atau koneksi internet.\n\nRincian: '+e.message+'\n\nPerubahan Anda TETAP tersimpan di perangkat ini — silakan coba kirim lagi.'));
}
function backupData(){const blob=new Blob([JSON.stringify(STORE)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='backup_asesmen5r_'+new Date().toISOString().slice(0,10)+'.json';a.click();toast('Pencadangan diunduh');}
function restoreData(inp){const f=inp.files[0];if(!f)return;const r=new FileReader();r.onload=e=>{try{STORE=JSON.parse(e.target.result);saveStore();toast('Data telah dipulihkan');renderAdmin();}catch(err){toastError('Berkas cadangan tidak valid');}};r.readAsText(f);}
function resetData(){if(!confirm('Kembalikan seluruh data ke kondisi awal? Penilaian yang tersimpan akan hilang.'))return;localStorage.removeItem(LS_KEY);STORE=loadStore();saveStore();renderAdmin();toast('Data telah dikembalikan ke kondisi awal');}
function syncSeed(){
  if(!confirm('Perbarui daftar area dan klausul ke versi data awal terbaru? Penilaian yang tersimpan TIDAK akan dihapus.'))return;
  STORE.config=JSON.parse(JSON.stringify(SEED_DATA));
  STORE.sessions=STORE.sessions||[];
  saveStore();renderAdmin();toast('Klausul telah diperbarui dari data awal');
}

/* ---------- Warning sebelum nutup halaman saat mengisi ---------- */
/* ============ TEMUAN & TINDAK LANJUT ============ */
function findingsCard(d){
  const f=d.findings||[];
  const open=f.filter(x=>x.status==='Open').length, close=f.filter(x=>x.status==='Close').length;
  const pctClose=f.length?Math.round(close/f.length*100):0;
  if(d.isKalibrasi){
    return `<div class="card">
      <h2>Temuan dan Tindak Lanjut</h2>
      <p class="hint">${f.length} temuan tercatat pada sesi ini, ditampilkan tanpa perubahan. Temuan tidak diperbarui melalui mode kalibrasi.</p>
      <div style="display:flex;gap:8px">
        <div style="flex:1;text-align:center;padding:12px;background:#FBEEEC;border-radius:10px">
          <div style="font-family:Archivo;font-weight:800;font-size:22px;color:var(--red)">${open}</div>
          <div style="font-size:11px;color:var(--muted);font-weight:700">TERBUKA</div></div>
        <div style="flex:1;text-align:center;padding:12px;background:#EAF5EC;border-radius:10px">
          <div style="font-family:Archivo;font-weight:800;font-size:22px;color:var(--green-400)">${close}</div>
          <div style="font-size:11px;color:var(--muted);font-weight:700">SELESAI</div></div>
      </div>
    </div>`;
  }
  return `<div class="card">
    <h2>Temuan dan Tindak Lanjut</h2>
    <p class="hint">${f.length} temuan, terbentuk otomatis dari aspek bernilai ≤3 (di bawah target). Dapat diubah, ditambah, atau dihapus.</p>
    <div style="display:flex;gap:8px;margin-bottom:12px">
      <div style="flex:1;text-align:center;padding:12px;background:#FBEEEC;border-radius:10px">
        <div style="font-family:Archivo;font-weight:800;font-size:22px;color:var(--red)">${open}</div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">TERBUKA</div></div>
      <div style="flex:1;text-align:center;padding:12px;background:#EAF5EC;border-radius:10px">
        <div style="font-family:Archivo;font-weight:800;font-size:22px;color:var(--green-400)">${close}</div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">SELESAI</div></div>
      <div style="flex:1;text-align:center;padding:12px;background:var(--concrete);border-radius:10px">
        <div style="font-family:Archivo;font-weight:800;font-size:22px;color:var(--green)">${pctClose}%</div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">% SELESAI</div></div>
    </div>
    <button class="btn btn-ghost btn-block btn-sm" style="margin-bottom:8px" onclick="regenTemuan()">Buat Ulang Temuan dari Nilai (menimpa temuan otomatis)</button>
    <button class="btn btn-primary btn-block" onclick="VIEW='findings';render()">Kelola Temuan →</button>
  </div>`;
}
function regenTemuan(){
  if(isLocked())return lockBlock();
  if(!confirm('Buat ulang temuan otomatis dari aspek bernilai ≤3? Temuan yang ditambahkan atau diubah secara manual akan tetap dipertahankan.'))return;
  const auto=generateFindings(DRAFT);
  const manual=(DRAFT.findings||[]).filter(f=>!f.auto); // simpan yang manual
  DRAFT.findings=auto.concat(manual);
  saveDraftSession();render();toast('Temuan telah diperbarui berdasarkan nilai');
}

function renderFindings(){
  const d=DRAFT;const f=d.findings||[];
  d.safetyFindings=d.safetyFindings||[];
  app().innerHTML=topbar('Temuan 5R',d.loc+' · '+(d.periode||''))+`
  <div class="wrap">
    <div class="card">
      <h2>Daftar Temuan 5R</h2>
      <p class="hint">${f.length} temuan. Ketuk untuk mengubah rincian, tindak lanjut, dan status.</p>
      <button class="btn btn-amber btn-block" onclick="editFinding(null)">+ Tambah Temuan Manual</button>
    </div>
    ${f.length?f.map(x=>findingRow(x)).join(''):'<div class="empty"><div class="ic">✓</div>Belum terdapat temuan.</div>'}
    ${safetyCard(d)}
  </div>
  <div class="botbar"><button class="btn btn-primary btn-block" onclick="VIEW='report';render()">‹ Kembali ke Hasil</button></div>`;
}
function findingRow(x){
  const stColor=x.status==='Close'?'var(--green-400)':'var(--red)';
  const berulangTag=x.berulang==='Ya'?`<span style="font-size:9px;font-weight:800;background:var(--amber);color:#fff;padding:2px 8px;border-radius:99px">BERULANG</span>`:'';
  return `<div class="card" style="padding:14px" onclick="editFinding('${x.id}')">
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap">
      <span class="tag5r t-${x.kategori}">${(x.kategori||'').toUpperCase()}</span>
      ${berulangTag}
      <span style="margin-left:auto;font-size:11px;font-weight:800;padding:3px 10px;border-radius:99px;color:#fff;background:${stColor}">${esc(x.status)}</span>
    </div>
    <div style="font-weight:700;font-size:13px;margin-bottom:3px">${esc(x.area)}</div>
    <div style="font-size:13px;color:var(--muted)">${esc(x.deskripsi||'(tanpa deskripsi)')}</div>
    ${x.penyebab?`<div style="font-size:11px;color:var(--muted);margin-top:4px">Penyebab: <b>${esc(x.penyebab)}</b></div>`:''}
    ${x.saran?`<div style="font-size:12px;color:var(--green-400);margin-top:6px">↳ ${esc(x.saran)}</div>`:''}
  </div>`;
}
function editFinding(id){
  const d=DRAFT;
  const isNew=!id;
  const x=id?d.findings.find(f=>f.id===id):{id:'f'+Date.now()+Math.random().toString(36).slice(2,6),area:d.areas.length?(STORE.config.areaChecks.find(a=>a.id===d.areas[0])||{}).name||'':'',kategori:'Ringkas',r5:'R1',deskripsi:'',foto:'',penyebab:'',saran:'',target:String(new Date().getFullYear()),fotoPerbaikan:'',deskPerbaikan:'',tglPerbaikan:'',status:'Open',verifikator:''};
  const areaOpts=STORE.config.areaChecks.map(a=>`<option ${a.name===x.area?'selected':''}>${esc(a.name)}</option>`).join('');
  const katOpts=['Ringkas','Rapi','Resik','Rawat','Rajin'].map(k=>`<option ${k===x.kategori?'selected':''}>${k}</option>`).join('');
  const penyebabOpts=['','Kurang training','SOP tidak jelas','Alat/sarana rusak','Kelalaian operator','Lainnya']
    .map(p=>`<option value="${esc(p)}" ${p===x.penyebab?'selected':''}>${p===''?'— Pilih penyebab —':esc(p)}</option>`).join('');
  const berulangBadge=x.auto&&x.berulang==='Ya'?`<span style="font-size:9px;font-weight:800;background:var(--amber);color:#fff;padding:2px 8px;border-radius:99px;margin-left:6px">TEMUAN BERULANG</span>`:'';
  /* (P5) Modal asesor DIPANGKAS sampai "Saran Tindak Lanjut" saja.
     Target Penyelesaian, Tanggal, Status, dan Verifikator dipindah ke menu
     admin "Monitoring Temuan" (data Cloud) — lihat monitoringTemuanTab(). */
  $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
    <h3>${isNew?'Tambah':'Ubah'} Temuan ${berulangBadge}</h3>
    <div style="font-size:11px;font-weight:800;color:var(--green);letter-spacing:.05em;margin-bottom:8px">A · HASIL TEMUAN</div>
    <label class="field"><span class="lbl">Area Pemeriksaan</span><select class="input" id="ef-area">${areaOpts}</select></label>
    <label class="field"><span class="lbl">Kategori 5R</span><select class="input" id="ef-kat">${katOpts}</select></label>
    <label class="field"><span class="lbl">Deskripsi Temuan</span><textarea class="input" id="ef-desk" style="min-height:60px">${esc(x.deskripsi||'')}</textarea></label>
    <label class="field"><span class="lbl">Dokumentasi Foto Temuan</span>
      <div class="photo-row">${x.foto?`<img src="${x.foto}" class="photo-thumb" onclick="efRmPhoto('foto')">`:`<label class="photo-add">+<input type="file" accept="image/*" style="display:none" onchange="efAddPhoto('foto',this)"></label>`}</div>
    </label>
    <div style="font-size:11px;font-weight:800;color:var(--amber);letter-spacing:.05em;margin:14px 0 8px">B · SARAN TINDAK LANJUT</div>
    <label class="field"><span class="lbl">Penyebab (Root Cause)</span><select class="input" id="ef-penyebab">${penyebabOpts}</select></label>
    <p class="hint" style="margin-top:-8px;margin-bottom:12px">Pilih penyebab yang paling mendasari temuan ini. Membantu Direktorat melihat pola penyebab secara nasional, agar tindak lanjut mencegah temuan berulang.</p>
    <label class="field"><span class="lbl">Saran Tindak Lanjut</span><textarea class="input" id="ef-saran" style="min-height:50px">${esc(x.saran||'')}</textarea></label>
    <p class="hint" style="margin-top:-8px">Target penyelesaian, tanggal, status, dan verifikasi dikelola oleh admin melalui menu Monitoring Temuan setelah data tersinkron ke Google.</p>
    <div style="display:flex;gap:10px;margin-top:8px">
      ${isNew?'':`<button class="btn btn-danger" onclick="delFinding('${x.id}')">Hapus</button>`}
      <button class="btn btn-ghost" style="flex:1" onclick="closeModal()">Batalkan</button>
      <button class="btn btn-primary" style="flex:1" onclick="saveFinding('${x.id}',${isNew})">Simpan</button>
    </div>
  </div></div>`;
  window._efPhoto={foto:x.foto||'',fotoPerbaikan:x.fotoPerbaikan||''};
}
function efAddPhoto(field,inp){const f=inp.files[0];if(!f)return;inp.value='';openCropper(f,cropped=>{handlePhoto(cropped,url=>{window._efPhoto[field]=url;
  // refresh just that photo-row by re-rendering modal preview
  const row=document.querySelector(`#modal-root [onchange*="efAddPhoto('${field}'"]`)?.closest('.photo-row')
    || document.querySelector(`#modal-root [onclick="efRmPhoto('${field}')"]`)?.closest('.photo-row');
  if(row)row.innerHTML=`<img src="${url}" class="photo-thumb" onclick="efRmPhoto('${field}')">`;});});}
function efRmPhoto(field){window._efPhoto[field]='';const lbl=document.querySelector(`[onclick="efRmPhoto('${field}')"]`);if(lbl)lbl.parentNode.innerHTML=`<label class="photo-add">+<input type="file" accept="image/*" style="display:none" onchange="efAddPhoto('${field}',this)"></label>`;}
function saveFinding(id,isNew){
  if(isLocked())return lockBlock();
  const desk=($('#ef-desk').value||'').trim();
  if(!desk){toastError('Deskripsi temuan wajib diisi');$('#ef-desk').focus();return;}
  const d=DRAFT;d.findings=d.findings||[];
  const kat=$('#ef-kat').value;
  const prev=id?d.findings.find(f=>f.id===id):null;
  const areaName=$('#ef-area').value;
  const areaObj=STORE.config.areaChecks.find(a=>a.name===areaName);
  const obj={id,area:areaName,areaId:areaObj?areaObj.id:((prev&&prev.areaId)||''),kategori:kat,r5:R5MAP[kat],
    deskripsi:desk,foto:window._efPhoto.foto||'',
    penyebab:$('#ef-penyebab').value,
    saran:$('#ef-saran').value.trim(),
    // (P5) field tindak lanjut lanjutan dipertahankan dari nilai sebelumnya (dikelola admin di Cloud),
    // bukan lagi dari input asesor di modal ini
    target:(prev&&prev.target)||x_defaultTarget(),
    deskPerbaikan:(prev&&prev.deskPerbaikan)||'',tglPerbaikan:(prev&&prev.tglPerbaikan)||'',
    fotoPerbaikan:(prev&&prev.fotoPerbaikan)||'',
    status:(prev&&prev.status)||'Open',verifikator:(prev&&prev.verifikator)||'',auto:false};
  if(isNew)d.findings.push(obj);
  else{const i=d.findings.findIndex(f=>f.id===id);if(i>=0)d.findings[i]={...d.findings[i],...obj};}
  saveDraftSession();closeModal();renderFindings();toast('Temuan telah tersimpan');
}
function x_defaultTarget(){return String(new Date().getFullYear());}
function delFinding(id){if(isLocked())return lockBlock();if(!confirm('Hapus temuan ini?'))return;DRAFT.findings=DRAFT.findings.filter(f=>f.id!==id);saveDraftSession();closeModal();renderFindings();toast('Temuan telah dihapus');}

/* ---------- RINGKASAN TEMUAN (presentasi cepat di lokasi, sebelum laporan final) ----------
   Dirender langsung dari DRAFT (foto sudah ada di memori/localStorage sejak difoto —
   tidak menambah pemakaian storage sama sekali, cuma layout tampilan berbeda: foto besar,
   fit buat ditunjukin ke pihak yang diaudit saat closing meeting, atau dicetak/disimpan PDF
   dengan foto yang jelas terlihat (beda dari print tampilan Kelola Temuan yang thumbnail-nya kecil). */
function renderPresent(){
  const d=DRAFT;
  const findings=d.findings||[];
  const safety=d.safetyFindings||[];
  const total=findings.length+safety.length;
  app().innerHTML=topbar('Ringkasan Temuan','Presentasi Cepat · '+d.pu+' · '+d.loc)+`
  <div class="wrap present-print">
    <div class="present-toolbar" style="flex-direction:column;gap:8px">
      <button class="btn btn-ghost btn-block" onclick="VIEW='report';render()">‹ Kembali ke Hasil</button>
      <div style="display:flex;gap:8px">
        <button class="btn btn-ghost" style="flex:1" onclick="window.print()">🖶 Simpan PDF</button>
        <button class="btn btn-primary" style="flex:1" id="btn-export-ppt" onclick="exportPresentPPT()">📊 Unduh PPT</button>
      </div>
    </div>
    ${total===0?'<div class="empty"><div class="ic">✓</div>Belum ada temuan untuk ditampilkan.</div>':''}
    ${findings.map(_presentFindingCard).join('')}
    ${safety.map(_presentSafetyCard).join('')}
  </div>
  <div class="botbar"><button class="btn btn-ghost btn-block" onclick="VIEW='report';render()">‹ Kembali ke Hasil</button></div>`;
}
function _presentFindingCard(f){
  const stColor=f.status==='Close'?'var(--green-400)':'var(--red)';
  // Temuan otomatis cuma simpan 1 foto di f.foto (lihat generateFindings), padahal asesor
  // bisa upload s/d 5 foto before per temuan — ambil semua dari DRAFT.photosTemuan biar
  // halaman ini nampilin seluruh dokumentasi, bukan cuma foto pertama.
  const key=(f.areaId||'')+'|'+(f.kategori||'');
  const beforePhotos=(DRAFT.photosTemuan&&DRAFT.photosTemuan[key]&&DRAFT.photosTemuan[key].length)?DRAFT.photosTemuan[key]:(f.foto?[f.foto]:[]);
  const cells=beforePhotos.map((p,i)=>`<div class="ph-cap" data-cap="${beforePhotos.length>1?'SEBELUM '+(i+1):'SEBELUM'}"><img src="${p}"></div>`);
  if(f.fotoPerbaikan)cells.push(`<div class="ph-cap" data-cap="SESUDAH"><img src="${f.fotoPerbaikan}"></div>`);
  const photosHtml=cells.length?`<div class="present-photos">${cells.join('')}</div>`:`<div class="present-photos"><div class="ph-empty">Tidak ada foto</div></div>`;
  return `<div class="present-card">
    <div class="ph-head">
      <span class="tag5r t-${f.kategori}">${esc((f.kategori||'').toUpperCase())}</span>
      <span style="font-weight:700;font-size:13px">${esc(f.area||'')}</span>
      <span class="ph-status" style="background:${stColor}">${esc(f.status||'Open')}</span>
    </div>
    ${photosHtml}
    <div class="present-body">
      <div class="pb-row"><div class="pb-lbl">Deskripsi Temuan</div>${esc(f.deskripsi||'—')}</div>
      ${f.penyebab?`<div class="pb-row"><div class="pb-lbl">Penyebab</div>${esc(f.penyebab)}</div>`:''}
      ${f.saran?`<div class="pb-row"><div class="pb-lbl">Saran Tindak Lanjut</div>${esc(f.saran)}</div>`:''}
    </div>
  </div>`;
}
function _presentSafetyCard(s){
  return `<div class="present-card">
    <div class="ph-head">
      <span class="tag5r" style="background:var(--red);color:#fff">SAFETY</span>
      <span style="font-weight:700;font-size:13px">${esc(s.kategori||'')}</span>
    </div>
    <div class="present-photos">${s.foto?`<div class="ph-cap" data-cap="FOTO"><img src="${s.foto}"></div>`:'<div class="ph-empty">Tidak ada foto</div>'}</div>
    <div class="present-body">
      ${s.lokasi?`<div class="pb-row"><div class="pb-lbl">Lokasi</div>${esc(s.lokasi)}</div>`:''}
      <div class="pb-row"><div class="pb-lbl">Deskripsi</div>${esc(s.deskripsi||'—')}</div>
    </div>
  </div>`;
}

/* ---------- Unduh Ringkasan Temuan sebagai .pptx (client-side, tanpa Google/OAuth) ----------
   PptxGenJS dimuat lazy dari CDN hanya saat tombol dipencet (bukan saat app dibuka) supaya
   app tetap ringan & offline-first. Sekali kebuka dengan internet, browser cache file-nya,
   jadi dipakai lagi berikutnya walau offline. */
const PPTXGENJS_CDN='https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js';
function _loadScriptOnce(src){
  return new Promise((resolve,reject)=>{
    if(window.PptxGenJS)return resolve();
    const existing=document.querySelector(`script[src="${src}"]`);
    if(existing){existing.addEventListener('load',()=>resolve());existing.addEventListener('error',()=>reject(new Error('load failed')));return;}
    const s=document.createElement('script');
    s.src=src;s.onload=()=>resolve();s.onerror=()=>reject(new Error('load failed'));
    document.head.appendChild(s);
  });
}
async function exportPresentPPT(){
  const btn=$('#btn-export-ppt');
  const orig=btn?btn.textContent:'';
  if(btn){btn.disabled=true;btn.textContent='Menyiapkan…';}
  try{
    await _loadScriptOnce(PPTXGENJS_CDN);
    const d=DRAFT;
    const pptx=new PptxGenJS();
    pptx.layout='LAYOUT_4x3'; // 10 x 7.5 inci

    const cover=pptx.addSlide();
    cover.background={color:'0B3D2E'};
    cover.addText('Ringkasan Temuan',{x:0.5,y:2.3,w:9,h:1,fontSize:30,bold:true,color:'FFFFFF',align:'center',fontFace:'Arial'});
    cover.addText(`${d.pu||''} — ${d.loc||''}`,{x:0.5,y:3.3,w:9,h:0.6,fontSize:18,color:'FFFFFF',align:'center',fontFace:'Arial'});
    cover.addText(`${d.periode||''} ${d.tahun||''} · ${d.date||''} · ${d.asesor||''}`,{x:0.5,y:4.0,w:9,h:0.5,fontSize:12,color:'D6DED8',align:'center',fontFace:'Arial'});

    (d.findings||[]).forEach(f=>_pptFindingSlide(pptx,f));
    (d.safetyFindings||[]).forEach(s=>_pptSafetySlide(pptx,s));

    const fname=`Ringkasan_Temuan_${(d.pu||'').replace(/[^\w]+/g,'')}_${(d.loc||'').replace(/[^\w]+/g,'')}_${Date.now()}.pptx`;
    await pptx.writeFile({fileName:fname});
    toast('PPT berhasil diunduh');
  }catch(e){
    toastError('Gagal membuat PPT. Pastikan Anda terhubung internet (sekali saja untuk memuat library-nya).');
  }finally{
    if(btn){btn.disabled=false;btn.textContent=orig;}
  }
}
function _pptFindingSlide(pptx,f){
  const slide=pptx.addSlide();
  slide.background={color:'FFFFFF'};
  slide.addShape(pptx.ShapeType.rect,{x:0,y:0,w:10,h:0.6,fill:{color:'0B3D2E'}});
  slide.addText(`${f.area||''} · ${(f.kategori||'').toUpperCase()}`,{x:0.2,y:0,w:7.8,h:0.6,fontSize:14,bold:true,color:'FFFFFF',valign:'middle',fontFace:'Arial'});
  const stColor=f.status==='Close'?'1E7A5A':f.status==='Menunggu Verifikasi'?'E8A317':'C0392B';
  slide.addShape(pptx.ShapeType.roundRect,{x:8.1,y:0.12,w:1.7,h:0.36,fill:{color:stColor},rectRadius:0.06});
  slide.addText(f.status||'Open',{x:8.1,y:0.12,w:1.7,h:0.36,fontSize:10,bold:true,color:'FFFFFF',align:'center',valign:'middle',fontFace:'Arial'});

  const key=(f.areaId||'')+'|'+(f.kategori||'');
  const beforePhotos=(DRAFT.photosTemuan&&DRAFT.photosTemuan[key]&&DRAFT.photosTemuan[key].length)?DRAFT.photosTemuan[key]:(f.foto?[f.foto]:[]);
  const photos=beforePhotos.slice(); // semua foto before (maks 5) — ditampilkan semua, bukan dipotong
  if(f.fotoPerbaikan)photos.push(f.fotoPerbaikan); // after ikut masuk grid yang sama, bukan slot terpisah
  const n=photos.length;
  if(n){
    // Grid dinamis: dikit foto = kotak gede (fit area penuh), banyak foto = kebagi rapi.
    // Kolom dipilih per jumlah biar gak timpang (4 foto -> 2x2, bukan 3+1 yang pincang).
    const COLS_BY_N={1:1,2:2,3:3,4:2,5:3,6:3};
    const cols=COLS_BY_N[n]||3, rows=Math.ceil(n/cols);
    const areaX=0.2, areaY=0.75, areaW=9.6, areaH=3.55, gap=0.08;
    const cellW=(areaW-gap*(cols-1))/cols, cellH=(areaH-gap*(rows-1))/rows;
    photos.forEach((p,i)=>{
      const col=i%cols, row=Math.floor(i/cols);
      const x=areaX+col*(cellW+gap), y2=areaY+row*(cellH+gap);
      try{slide.addImage({data:p,x,y:y2,w:cellW,h:cellH,sizing:{type:'contain',w:cellW,h:cellH}});}catch(e){}
    });
  }
  let y=4.5;
  slide.addText([{text:'Deskripsi: ',options:{bold:true,color:'0B3D2E'}},{text:f.deskripsi||'—'}],{x:0.2,y,w:9.6,h:0.5,fontSize:11,valign:'top',fontFace:'Arial'});
  y+=0.55;
  if(f.penyebab){slide.addText([{text:'Penyebab: ',options:{bold:true,color:'B45309'}},{text:f.penyebab}],{x:0.2,y,w:9.6,h:0.4,fontSize:11,fontFace:'Arial'});y+=0.45;}
  if(f.saran){slide.addText([{text:'Saran Tindak Lanjut: ',options:{bold:true,color:'1D4ED8'}},{text:f.saran}],{x:0.2,y,w:9.6,h:0.6,fontSize:11,valign:'top',fontFace:'Arial'});}
}
function _pptSafetySlide(pptx,s){
  const slide=pptx.addSlide();
  slide.background={color:'FFFFFF'};
  slide.addShape(pptx.ShapeType.rect,{x:0,y:0,w:10,h:0.6,fill:{color:'C0392B'}});
  slide.addText(`SAFETY · ${s.kategori||''}`,{x:0.2,y:0,w:9.6,h:0.6,fontSize:14,bold:true,color:'FFFFFF',valign:'middle',fontFace:'Arial'});
  if(s.foto){
    try{slide.addImage({data:s.foto,x:0.2,y:0.8,w:9.6,h:3.3,sizing:{type:'contain',w:9.6,h:3.3}});}catch(e){}
  }
  let y=4.3;
  if(s.lokasi){slide.addText([{text:'Lokasi: ',options:{bold:true,color:'0B3D2E'}},{text:s.lokasi}],{x:0.2,y,w:9.6,h:0.4,fontSize:11,fontFace:'Arial'});y+=0.45;}
  slide.addText([{text:'Deskripsi: ',options:{bold:true,color:'0B3D2E'}},{text:s.deskripsi||'—'}],{x:0.2,y,w:9.6,h:0.6,fontSize:11,valign:'top',fontFace:'Arial'});
}

/* ---------- Ekspor PPT Before/After dari modul Tindak Lanjut (admin & akun PIC Tindak Lanjut) ----------
   Data di _tlFindings/_tlSafety SENGAJA tidak membawa foto (dibuang demi payload listing yang
   ringan) — jadi di sini foto ditarik ulang per-baris, on-demand, cuma untuk baris yang sedang
   diekspor (sesuai filter PU/Status/tab yang aktif), lalu disusun jadi 1 file .pptx client-side. */
async function _tlFetchPhotos(rows,isSafety){
  return Promise.all(rows.map(async x=>{
    const id=tlId(x);
    if(!x['_adaFotoTemuan']&&!x['_adaFotoPerbaikan']&&!x['Folder Foto'])return Object.assign({},x,{_foto:'',_fotoP:''});
    try{
      const url=isSafety
        ? SYNC_URL+'?action=safetyPhotos&safetyId='+encodeURIComponent(id)+'&secret='+encodeURIComponent(SYNC_SECRET)
        : SYNC_URL+'?action=findingPhotos&findingId='+encodeURIComponent(id)+'&secret='+encodeURIComponent(SYNC_SECRET);
      const r=await fetch(url).then(res=>res.json());
      return Object.assign({},x,{_foto:r.foto||'',_fotoP:r.fotoPerbaikan||''});
    }catch(e){return Object.assign({},x,{_foto:'',_fotoP:''});}
  }));
}
async function exportTLPPT(){
  const btn=$('#tl-export-btn');
  const orig=btn?btn.textContent:'';
  const rows=tlRows();
  if(!rows.length){toastError('Tidak ada temuan untuk diekspor pada filter ini');return;}
  if(btn){btn.disabled=true;btn.textContent='Menyiapkan…';}
  try{
    await _loadScriptOnce(PPTXGENJS_CDN);
    const isSafety=TL.tab==='safety';
    const withPhotos=await _tlFetchPhotos(rows,isSafety);

    const pptx=new PptxGenJS();
    pptx.layout='LAYOUT_4x3';
    const cover=pptx.addSlide();
    cover.background={color:'0B3D2E'};
    const judul=isSafety?'Tindak Lanjut Temuan Safety (K3)':'Tindak Lanjut Temuan 5R';
    cover.addText(judul,{x:0.5,y:2.3,w:9,h:1,fontSize:28,bold:true,color:'FFFFFF',align:'center',fontFace:'Arial'});
    cover.addText(TL.pu||'Seluruh PU',{x:0.5,y:3.3,w:9,h:0.6,fontSize:16,color:'FFFFFF',align:'center',fontFace:'Arial'});
    cover.addText(new Date().toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric'}),{x:0.5,y:4.0,w:9,h:0.5,fontSize:12,color:'D6DED8',align:'center',fontFace:'Arial'});

    withPhotos.forEach(x=>_pptTLSlide(pptx,x,isSafety));

    const fname=`TindakLanjut_${(TL.pu||'SemuaPU').replace(/[^\w]+/g,'')}_${Date.now()}.pptx`;
    await pptx.writeFile({fileName:fname});
    toast('PPT berhasil diunduh');
  }catch(e){
    toastError('Gagal membuat PPT. Pastikan Anda terhubung internet (sekali saja untuk memuat library-nya).');
  }finally{
    if(btn){btn.disabled=false;btn.textContent=orig;}
  }
}
function _pptTLSlide(pptx,x,isSafety){
  const slide=pptx.addSlide();
  slide.background={color:'FFFFFF'};
  slide.addShape(pptx.ShapeType.rect,{x:0,y:0,w:10,h:0.6,fill:{color:'0B3D2E'}});
  const lokasiTxt=isSafety?(x['Lokasi Titik']||''):(x['Area']||'');
  const headerText=`${x['PU']||''} — ${x['Lokasi']||''}${lokasiTxt?' · '+lokasiTxt:''}${x['Kategori']?' · '+x['Kategori']:''}`;
  slide.addText(headerText,{x:0.2,y:0,w:7.8,h:0.6,fontSize:13,bold:true,color:'FFFFFF',valign:'middle',fontFace:'Arial'});
  const st=x['Status']||'Open';
  const stColor=st==='Close'?'1E7A5A':st==='Menunggu Verifikasi'?'E8A317':'C0392B';
  slide.addShape(pptx.ShapeType.roundRect,{x:8.1,y:0.12,w:1.7,h:0.36,fill:{color:stColor},rectRadius:0.06});
  slide.addText(st,{x:8.1,y:0.12,w:1.7,h:0.36,fontSize:10,bold:true,color:'FFFFFF',align:'center',valign:'middle',fontFace:'Arial'});

  const slots=[[x['_foto']||'','SEBELUM',0.2],[x['_fotoP']||'','SESUDAH',5.1]];
  slots.forEach(function(s){
    const foto=s[0],label=s[1],x0=s[2];
    const ay=0.75,bw=4.7,bh=3.3;
    slide.addText(label,{x:x0,y:ay-0.28,w:bw,h:0.26,fontSize:9,bold:true,color:'6B7280',fontFace:'Arial'});
    if(foto){
      try{slide.addImage({data:foto,x:x0,y:ay,w:bw,h:bh,sizing:{type:'contain',w:bw,h:bh}});}catch(e){}
    }else{
      slide.addShape(pptx.ShapeType.rect,{x:x0,y:ay,w:bw,h:bh,fill:{color:'F3F4F6'},line:{color:'D6DED8'}});
      slide.addText('(Tidak ada foto)',{x:x0,y:ay,w:bw,h:bh,fontSize:10,color:'9CA3AF',align:'center',valign:'middle',fontFace:'Arial'});
    }
  });

  let y=4.25;
  slide.addText([{text:'Deskripsi: ',options:{bold:true,color:'0B3D2E'}},{text:x['Deskripsi']||'—'}],{x:0.2,y,w:9.6,h:0.45,fontSize:10,valign:'top',fontFace:'Arial'});
  y+=0.5;
  slide.addText([{text:'Tindak Lanjut: ',options:{bold:true,color:'1D4ED8'}},{text:x['Deskripsi Perbaikan']||'—'}],{x:0.2,y,w:9.6,h:0.45,fontSize:10,valign:'top',fontFace:'Arial'});
  y+=0.5;
  const tglP=x['Tgl Perbaikan']?String(x['Tgl Perbaikan']).slice(0,10):'—';
  slide.addText(`Tanggal Selesai: ${tglP}   |   Verifikator: ${x['Verifikator']||'—'}`,{x:0.2,y,w:9.6,h:0.3,fontSize:9,color:'6B7280',fontFace:'Arial'});
}

/* ---------- Ekspor Before/After sebagai PDF (via cetak browser) — reuse tampilan & CSS
   .present-* yang sudah ada dari fitur Ringkasan Temuan, supaya tidak bikin infrastruktur baru. ---------- */
async function exportTLPDF(){
  const btn=$('#tl-pdf-btn');
  const orig=btn?btn.textContent:'';
  const rows=tlRows();
  if(!rows.length){toastError('Tidak ada temuan untuk dicetak pada filter ini');return;}
  if(btn){btn.disabled=true;btn.textContent='Menyiapkan…';}
  try{
    const isSafety=TL.tab==='safety';
    _tlPrintData=await _tlFetchPhotos(rows,isSafety);
    _tlPrintIsSafety=isSafety;
    drawTLPrint();
  }catch(e){
    toastError('Gagal menyiapkan data cetak.');
  }finally{
    if(btn){btn.disabled=false;btn.textContent=orig;}
  }
}
let _tlPrintData=null,_tlPrintIsSafety=false;
function drawTLPrint(){
  const b=$('#tl-body');if(!b||!_tlPrintData)return;
  b.innerHTML=`
  <div class="present-toolbar" style="flex-direction:column;gap:8px">
    <button class="btn btn-ghost btn-block" onclick="drawTL()">‹ Kembali ke Daftar</button>
    <button class="btn btn-primary btn-block" onclick="window.print()">🖨️ Cetak / Simpan sebagai PDF</button>
  </div>
  <div class="wrap present-print">
    ${_tlPrintData.map(x=>_tlPrintCardHTML(x,_tlPrintIsSafety)).join('')}
  </div>`;
}
function _tlPrintCardHTML(x,isSafety){
  const st=x['Status']||'Open';
  const stColor=st==='Close'?'var(--green-400)':st==='Menunggu Verifikasi'?'var(--amber)':'var(--red)';
  const lokasiTxt=isSafety?(x['Lokasi Titik']||''):(x['Area']||'');
  const before=x['_foto'],after=x['_fotoP'];
  return `<div class="present-card">
    <div class="ph-head">
      <b>${esc(x['PU']||'')} — ${esc(x['Lokasi']||'')}${lokasiTxt?' · '+esc(lokasiTxt):''}</b>
      <span class="ph-status" style="background:${stColor}">${esc(st)}</span>
    </div>
    <div class="present-photos">
      ${before?`<div class="ph-cap" data-cap="SEBELUM"><img src="${before}"></div>`:'<div class="ph-empty">Tidak ada foto sebelum</div>'}
      ${after?`<div class="ph-cap" data-cap="SESUDAH"><img src="${after}"></div>`:'<div class="ph-empty">Tidak ada foto sesudah</div>'}
    </div>
    <div class="present-body">
      <div class="pb-row"><div class="pb-lbl">Deskripsi</div>${esc(x['Deskripsi']||'—')}</div>
      <div class="pb-row"><div class="pb-lbl">Tindak Lanjut</div>${esc(x['Deskripsi Perbaikan']||'—')}</div>
      <div class="pb-row"><div class="pb-lbl">Tanggal Selesai / Verifikator</div>${esc((x['Tgl Perbaikan']||'').slice(0,10)||'—')} · ${esc(x['Verifikator']||'—')}</div>
    </div>
  </div>`;
}

/* ============ TEMUAN SAFETY (K3) — bisa dicatat kapan saja selama assessment ============
   Terpisah dari temuan 5R. Disimpan di DRAFT.safetyFindings = [ {id, deskripsi,
   lokasi, kategori, foto, tanggal} ]. Tombol mengambang (FAB) merah muncul di setiap
   langkah penilaian; isinya kondisional — hanya tersimpan kalau memang diisi. */
const SAFETY_KATEGORI=['Unsafe Condition','Unsafe Action','Housekeeping','APD / PPE','Potensi Kebakaran','Ergonomi','Lainnya'];
function _persistDraft(){ if(VIEW==='assess')saveDraftLite(); else saveDraftSession(); }
function openSafetyFinding(id){
  if(isLocked())return lockBlock();
  const d=DRAFT; d.safetyFindings=d.safetyFindings||[];
  const isNew=!id;
  const curArea=(!isNew?null:(d.curArea>0&&d.areas[d.curArea-1]?(STORE.config.areaChecks.find(a=>a.id===d.areas[d.curArea-1])||{}).name||'':''));
  const x=id?d.safetyFindings.find(s=>s.id===id):{id:'sf'+Date.now()+Math.random().toString(36).slice(2,6),deskripsi:'',lokasi:curArea||'',kategori:'Unsafe Condition',foto:'',tanggal:new Date().toISOString()};
  const katOpts=SAFETY_KATEGORI.map(k=>`<option ${k===x.kategori?'selected':''}>${esc(k)}</option>`).join('');
  window._sfPhoto=x.foto||'';
  $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
    <h3>${isNew?'Catat':'Ubah'} Temuan Safety (K3)</h3>
    <p class="hint">Catat kondisi/tindakan tidak aman yang ditemukan di lapangan. Tidak memengaruhi nilai 5R.</p>
    <label class="field"><span class="lbl">Kategori Bahaya</span><select class="input" id="sf-kat">${katOpts}</select></label>
    <label class="field"><span class="lbl">Lokasi / Titik</span><input class="input" id="sf-lok" value="${esc(x.lokasi||'')}" placeholder="mis. Area Janitor, tangga blending"></label>
    <label class="field"><span class="lbl">Deskripsi Temuan <span style="color:var(--red)">*</span></span><textarea class="input" id="sf-desk" style="min-height:70px" placeholder="Jelaskan bahaya / kondisi tidak aman…">${esc(x.deskripsi||'')}</textarea></label>
    <label class="field"><span class="lbl">Foto <span style="color:var(--red)">*</span></span>
      <div class="photo-row" id="sf-photo-row">${x.foto?`<img src="${x.foto}" class="photo-thumb" onclick="sfRmPhoto()">`:`<label class="photo-add">+<input type="file" accept="image/*" style="display:none" onchange="sfAddPhoto(this)"></label>`}</div>
    </label>
    <div style="display:flex;gap:10px;margin-top:8px">
      ${isNew?'':`<button class="btn btn-danger" onclick="delSafetyFinding('${x.id}')">Hapus</button>`}
      <button class="btn btn-ghost" style="flex:1" onclick="closeModal()">Batalkan</button>
      <button class="btn btn-primary" style="flex:1" onclick="saveSafetyFinding('${x.id}',${isNew})">Simpan</button>
    </div>
  </div></div>`;
}
function sfAddPhoto(inp){const f=inp.files[0];if(!f)return;inp.value='';openCropper(f,cropped=>{handlePhoto(cropped,url=>{window._sfPhoto=url;const row=$('#sf-photo-row');if(row)row.innerHTML=`<img src="${url}" class="photo-thumb" onclick="sfRmPhoto()">`;});});}
function sfRmPhoto(){window._sfPhoto='';const row=$('#sf-photo-row');if(row)row.innerHTML=`<label class="photo-add">+<input type="file" accept="image/*" style="display:none" onchange="sfAddPhoto(this)"></label>`;}
function saveSafetyFinding(id,isNew){
  if(isLocked())return lockBlock();
  const d=DRAFT; d.safetyFindings=d.safetyFindings||[];
  const deskripsi=($('#sf-desk').value||'').trim();
  if(!deskripsi){toastError('Deskripsi temuan safety wajib diisi');return;}
  if(!window._sfPhoto){toastError('Foto temuan safety wajib dilampirkan');return;}
  const obj={id,deskripsi,lokasi:($('#sf-lok').value||'').trim(),kategori:$('#sf-kat').value,foto:window._sfPhoto||'',tanggal:new Date().toISOString()};
  if(isNew)d.safetyFindings.push(obj);
  else{const i=d.safetyFindings.findIndex(s=>s.id===id);if(i>=0)d.safetyFindings[i]={...d.safetyFindings[i],...obj};}
  _persistDraft();closeModal();render();toast('Temuan safety tersimpan');
}
function delSafetyFinding(id){
  if(isLocked())return lockBlock();
  if(!confirm('Hapus temuan safety ini?'))return;
  DRAFT.safetyFindings=(DRAFT.safetyFindings||[]).filter(s=>s.id!==id);
  _persistDraft();closeModal();render();toast('Temuan safety dihapus');
}
function safetyCard(d){
  const list=d.safetyFindings||[];
  return `<div class="card">
    <h2>Temuan Safety (K3)</h2>
    <p class="hint">${list.length} temuan safety dicatat selama penilaian. Tidak memengaruhi nilai 5R.</p>
    ${list.map(s=>`<div class="list-row" style="align-items:flex-start;cursor:pointer" onclick="openSafetyFinding('${s.id}')">
      ${s.foto?`<img src="${s.foto}" style="width:46px;height:46px;border-radius:8px;object-fit:cover;flex-shrink:0">`:''}
      <div style="flex:1">
        <div style="font-size:11px;font-weight:800;color:var(--red);letter-spacing:.03em">${esc(s.kategori||'')}</div>
        <div style="font-size:13px;font-weight:600;margin:2px 0">${esc(s.deskripsi||'')}</div>
        ${s.lokasi?`<div style="font-size:11px;color:var(--muted)">📍 ${esc(s.lokasi)}</div>`:''}
      </div>
    </div>`).join('')}
    ${d.locked?'':`<button class="btn btn-ghost btn-block btn-sm" style="margin-top:6px" onclick="openSafetyFinding(null)">+ Tambah Temuan Safety</button>`}
  </div>`;
}

/* ============ DASHBOARD SAFETY (K3) — admin, narik cloud ============ */
let _dashSafetyData=null;
let SF_FILTER={status:'Open',pu:'',kategori:''};
function renderDashSafety(){
  app().innerHTML=topbar('Dashboard Safety (K3)','Temuan Keselamatan — Data dari Google')+`
  <div class="wrap" id="sf-body">
    <div class="empty"><div class="ic">⏳</div>Sedang mengambil data dari Google…</div>
  </div>
  <div class="botbar"><button class="btn btn-primary btn-block" onclick="VIEW='home';render()">‹ Beranda</button></div>`;
  loadDashSafety();
}
async function loadDashSafety(){
  const b=$('#sf-body');if(!b)return;
  if(!SYNC_URL){b.innerHTML='<div class="empty">Sinkronisasi belum diaktifkan.</div>';return;}
  try{
    const res=await fetch(SYNC_URL+'?action=safetyFindings&secret='+encodeURIComponent(SYNC_SECRET));
    const out=await res.json();
    if(!out.ok){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal: ${esc(out.error||'unknown')}</div>`;return;}
    _dashSafetyData=out.safety||[];
    drawDashSafety();
  }catch(e){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal mengambil data. Mohon periksa sinyal.<br><button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="loadDashSafety()">Coba Lagi</button></div>`;}
}
function drawDashSafety(){
  const b=$('#sf-body');if(!b)return;
  const all=_dashSafetyData||[];
  if(!all.length){b.innerHTML='<div class="empty"><div class="ic">⚠️</div>Belum terdapat temuan safety yang tersinkron.</div>';return;}
  const pus=[...new Set(all.map(x=>x['PU']).filter(Boolean))].sort();
  const kats=[...new Set(all.map(x=>x['Kategori']).filter(Boolean))].sort();
  const total=all.length;
  const open=all.filter(x=>(x['Status']||'Open')==='Open').length;
  const close=total-open;
  const pctClose=total?Math.round(close/total*100):0;
  // rekap per kategori
  const perKat={};all.forEach(x=>{const k=x['Kategori']||'(lainnya)';perKat[k]=perKat[k]||{t:0,o:0};perKat[k].t++;if((x['Status']||'Open')==='Open')perKat[k].o++;});
  // rekap per PU
  const perPU={};all.forEach(x=>{const k=x['PU']||'(?)';perPU[k]=perPU[k]||{t:0,o:0};perPU[k].t++;if((x['Status']||'Open')==='Open')perPU[k].o++;});

  let rows=all.slice();
  if(SF_FILTER.status)rows=rows.filter(x=>(x['Status']||'Open')===SF_FILTER.status);
  if(SF_FILTER.pu)rows=rows.filter(x=>x['PU']===SF_FILTER.pu);
  if(SF_FILTER.kategori)rows=rows.filter(x=>x['Kategori']===SF_FILTER.kategori);

  b.innerHTML=`
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
      <h2 style="margin:0">Ringkasan</h2>
      <button class="btn btn-ghost btn-sm" onclick="loadDashSafety()">Perbarui</button>
    </div>
    <div style="display:flex;gap:8px;margin-bottom:12px">
      <div style="flex:1;text-align:center;padding:12px;background:var(--concrete);border-radius:10px">
        <div style="font-family:Archivo;font-weight:800;font-size:22px">${total}</div><div style="font-size:11px;color:var(--muted);font-weight:700">TOTAL</div></div>
      <div style="flex:1;text-align:center;padding:12px;background:#FBEEEC;border-radius:10px">
        <div style="font-family:Archivo;font-weight:800;font-size:22px;color:var(--red)">${open}</div><div style="font-size:11px;color:var(--muted);font-weight:700">TERBUKA</div></div>
      <div style="flex:1;text-align:center;padding:12px;background:#EAF5EC;border-radius:10px">
        <div style="font-family:Archivo;font-weight:800;font-size:22px;color:var(--green-400)">${close}</div><div style="font-size:11px;color:var(--muted);font-weight:700">SELESAI</div></div>
      <div style="flex:1;text-align:center;padding:12px;background:var(--concrete);border-radius:10px">
        <div style="font-family:Archivo;font-weight:800;font-size:22px;color:var(--green)">${pctClose}%</div><div style="font-size:11px;color:var(--muted);font-weight:700">% SELESAI</div></div>
    </div>
    <div style="font-size:12px;font-weight:800;color:var(--muted);margin-bottom:6px">PER KATEGORI</div>
    ${Object.keys(perKat).sort().map(k=>`<div style="display:flex;justify-content:space-between;font-size:13px;padding:4px 0;border-bottom:1px solid var(--line)">
      <span>${esc(k)}</span><span style="font-weight:700">${perKat[k].o} terbuka / ${perKat[k].t}</span></div>`).join('')}
    <div style="font-size:12px;font-weight:800;color:var(--muted);margin:12px 0 6px">PER PRODUCTION UNIT</div>
    ${Object.keys(perPU).sort().map(k=>`<div style="display:flex;justify-content:space-between;font-size:13px;padding:4px 0;border-bottom:1px solid var(--line)">
      <span>${esc(k)}</span><span style="font-weight:700">${perPU[k].o} terbuka / ${perPU[k].t}</span></div>`).join('')}
  </div>
  <div class="card">
    <h2 style="margin:0 0 10px">Daftar Temuan Safety</h2>
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <select class="input" style="flex:1;min-width:100px" onchange="SF_FILTER.status=this.value;drawDashSafety()">
        <option value="Open" ${SF_FILTER.status==='Open'?'selected':''}>Status: Terbuka</option>
        <option value="Close" ${SF_FILTER.status==='Close'?'selected':''}>Status: Selesai</option>
        <option value="" ${SF_FILTER.status===''?'selected':''}>Seluruh Status</option>
      </select>
      <select class="input" style="flex:1;min-width:100px" onchange="SF_FILTER.pu=this.value;drawDashSafety()">
        <option value="">Seluruh PU</option>${pus.map(p=>`<option ${p===SF_FILTER.pu?'selected':''}>${esc(p)}</option>`).join('')}</select>
      <select class="input" style="flex:1;min-width:100px" onchange="SF_FILTER.kategori=this.value;drawDashSafety()">
        <option value="">Seluruh Kategori</option>${kats.map(p=>`<option ${p===SF_FILTER.kategori?'selected':''}>${esc(p)}</option>`).join('')}</select>
    </div>
  </div>
  ${rows.length?rows.map(x=>safetyMonRow(x)).join(''):'<div class="empty"><div class="ic">✓</div>Tidak ada temuan untuk filter ini.</div>'}`;
}
function safetyMonRow(x){
  const id=x['ID Safety'];
  const st=x['Status']||'Open';
  const stColor=st==='Close'?'var(--green-400)':'var(--red)';
  // Dashboard Safety = VIEW-ONLY untuk semua. Penutupan dilakukan di modul Tindak Lanjut.
  return `<div class="card" style="padding:14px">
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap">
      <span style="font-size:11px;font-weight:800;color:#fff;background:var(--red);padding:3px 9px;border-radius:6px">${esc(x['Kategori']||'')}</span>
      <span style="margin-left:auto;font-size:11px;font-weight:800;padding:3px 10px;border-radius:99px;color:#fff;background:${stColor}">${esc(st)}</span>
    </div>
    <div style="font-weight:700;font-size:13px;margin-bottom:2px">${esc(x['PU']||'')} — ${esc(x['Lokasi']||'')}${x['Lokasi Titik']?' · '+esc(x['Lokasi Titik']):''}</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:6px">${esc(x['Deskripsi']||'')}</div>
    <div style="font-size:11px;color:var(--muted);margin-bottom:8px">Asesor: ${esc(x['Asesor']||'-')} · ${esc((x['Tanggal Temuan']||'').slice(0,10))}</div>
    ${(x['_adaFotoTemuan']||x['Folder Foto'])?`<button class="btn btn-ghost btn-sm" style="margin-bottom:10px" onclick="viewSafetyPhoto('${esc(id)}')">Lihat Foto Temuan${x['_adaFotoPerbaikan']?' & Perbaikan':''}</button>`:''}
    ${x['Deskripsi Perbaikan']?`<div style="font-size:12px;margin-bottom:4px"><b>Tindak lanjut:</b> ${esc(x['Deskripsi Perbaikan'])}</div>`:''}
    ${x['Tgl Perbaikan']?`<div style="font-size:11px;color:var(--muted)">Selesai: ${esc((x['Tgl Perbaikan']||'').slice(0,10))}</div>`:''}
    ${x['Verifikator']?`<div style="font-size:11px;color:var(--muted)">Verifikator: ${esc(x['Verifikator'])}</div>`:''}
    <button class="btn btn-ghost btn-sm btn-block" style="margin-top:8px" onclick="lihatRiwayatStatus('${esc(id)}')">Riwayat Status</button>
  </div>`;
}
// (P-foto-drive) Render daftar foto SEBELUM — bisa lebih dari 1 (hasil fallback folder Drive),
// dan kalau server tetap tidak menemukan apa pun, kasih link folder Drive sebagai jalan terakhir.
function _sebelumFotoHTML(out){
  const list=(out.fotos&&out.fotos.length)?out.fotos:(out.foto?[out.foto]:[]);
  if(!list.length){
    return out.folderUrl
      ? `<p class="hint">Foto temuan ini tidak ditemukan otomatis. <a href="${esc(out.folderUrl)}" target="_blank">Buka folder Drive sesi</a> untuk cek manual.</p>`
      : '<p class="hint">Tidak ada foto temuan.</p>';
  }
  const label=list.length>1?`SEBELUM / TEMUAN (${list.length} foto)`:'SEBELUM / TEMUAN';
  return `<div style="font-size:11px;font-weight:800;color:var(--muted);margin-bottom:4px">${label}</div>`
    +list.map(p=>`<img src="${p}" style="width:100%;border-radius:9px;margin-bottom:8px">`).join('');
}
function _sesudahFotoHTML(out){
  const list=(out.fotoPerbaikanList&&out.fotoPerbaikanList.length)?out.fotoPerbaikanList:(out.fotoPerbaikan?[out.fotoPerbaikan]:[]);
  if(!list.length)return'';
  const label=list.length>1?`SESUDAH / PERBAIKAN (${list.length} foto)`:'SESUDAH / PERBAIKAN';
  return `<div style="font-size:11px;font-weight:800;color:var(--muted);margin:8px 0 4px">${label}</div>`
    +list.map(p=>`<img src="${p}" style="width:100%;border-radius:9px;margin-bottom:8px">`).join('');
}
async function viewFindingPhoto(id){
  toast('Mengambil foto…');
  try{
    const res=await fetch(SYNC_URL+'?action=findingPhotos&secret='+encodeURIComponent(SYNC_SECRET)+'&findingId='+encodeURIComponent(id));
    const out=await res.json();
    if(!out.ok){toastError('Gagal mengambil foto');return;}
    $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
      <h3>Foto Temuan</h3>
      ${_sebelumFotoHTML(out)}
      ${out.fotoPerbaikan?`<div style="font-size:11px;font-weight:800;color:var(--muted);margin-bottom:4px">SESUDAH / PERBAIKAN</div><img src="${out.fotoPerbaikan}" style="width:100%;border-radius:9px">`:''}
      <button class="btn btn-ghost btn-block" style="margin-top:12px" onclick="closeModal()">Tutup</button>
    </div></div>`;
  }catch(e){toastError('Gagal mengambil foto');}
}
async function viewSafetyPhoto(id){
  toast('Mengambil foto…');
  try{
    const res=await fetch(SYNC_URL+'?action=safetyPhotos&secret='+encodeURIComponent(SYNC_SECRET)+'&safetyId='+encodeURIComponent(id));
    const out=await res.json();
    if(!out.ok){toastError('Gagal mengambil foto');return;}
    $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
      <h3>Foto Temuan Safety</h3>
      ${_sebelumFotoHTML(out)}
      ${out.fotoPerbaikan?`<div style="font-size:11px;font-weight:800;color:var(--muted);margin-bottom:4px">SESUDAH / PERBAIKAN</div><img src="${out.fotoPerbaikan}" style="width:100%;border-radius:9px">`:''}
      <button class="btn btn-ghost btn-block" style="margin-top:12px" onclick="closeModal()">Tutup</button>
    </div></div>`;
  }catch(e){toastError('Gagal mengambil foto');}
}

/* ============ MODUL TINDAK LANJUT TEMUAN (tim TL per-PU + admin) ============
   Alur: Open -> (tl-pu isi perbaikan) -> Menunggu Verifikasi -> (asesor pembuat
   verifikasi di "Temuan Saya") -> Close, atau ditolak -> balik Open + catatan.
   tl-pu TIDAK bisa set Close (hanya admin, sebagai override).
   Edit disimpan sebagai DRAF LOKAL (localStorage), lalu di-"Kirim ke Google" batch. */
let TL={tab:'temuan',sel:null,status:'Open',pu:'',view:(function(){try{return localStorage.getItem('tl_viewmode')||'desktop';}catch(e){return 'desktop';}})()};
let _tlFindings=null,_tlSafety=null;
let TL_DRAFT=(function(){try{return JSON.parse(localStorage.getItem('tl_draft'))||{};}catch(e){return {};}})();
function _tlSaveDraft(){try{localStorage.setItem('tl_draft',JSON.stringify(TL_DRAFT));}catch(e){toastError('Penyimpanan penuh — kirim draf ke Google dulu');}}
function tlDirtyCount(){return Object.keys(TL_DRAFT).length;}
function tlDraftSet(id,type,key,val){
  TL_DRAFT[id]=TL_DRAFT[id]||{_type:type};
  TL_DRAFT[id][key]=val;_tlSaveDraft();
  const c=$('#tl-kirim-btn');if(c)c.textContent=`⬆ Kirim ke Google (${tlDirtyCount()})`;
  const m=document.getElementById('tl-mark-'+cssid(id));if(m)m.style.display='inline';
}
function cssid(s){return String(s).replace(/[^\w]/g,'_');}
function tlV(x,key){const d=TL_DRAFT[tlId(x)];if(d&&Object.prototype.hasOwnProperty.call(d,key))return d[key];return x[key]||'';}

function renderTindakLanjut(){
  const auth=getAuth();const isTLAccount=auth&&auth.role==='tindaklanjut';
  if(isTLAccount)TL.pu=auth.pu||''; // selalu dipaksa ke PU akun ini — jangan kebawa filter sesi admin sebelumnya
  app().innerHTML=topbar('Tindak Lanjut Temuan',isTLAccount?('PU '+(auth.pu||'')):'Semua PU')+`
  <div class="wrap" id="tl-body"><div class="empty"><div class="ic">⏳</div>Mengambil data dari Google…</div></div>
  <div class="botbar" style="gap:8px">
    ${isTLAccount?'':'<button class="btn btn-ghost" style="flex:.6" onclick="tlLeave()">‹ Beranda</button>'}
    <button class="btn btn-primary" id="tl-kirim-btn" onclick="tlKirim()">⬆ Kirim ke Google (${tlDirtyCount()})</button>
  </div>`;
  if(TL.view==='desktop'){const a=app();if(a)a.style.maxWidth='1180px';}
  loadTL();
}
function tlLeave(){
  if(tlDirtyCount()&&!confirm(`Ada ${tlDirtyCount()} temuan dengan perubahan yang BELUM dikirim ke Google. Tetap keluar?`))return;
  VIEW='home';render();
}
async function loadTL(){
  const b=$('#tl-body');if(!b)return;
  if(!SYNC_URL){b.innerHTML='<div class="empty">Sinkronisasi belum diaktifkan.</div>';return;}
  const _u=encodeURIComponent(getAuth().username||'');
  try{
    const [rf,rs]=await Promise.all([
      fetch(SYNC_URL+'?action=findings&secret='+encodeURIComponent(SYNC_SECRET)+'&username='+_u).then(r=>r.json()),
      fetch(SYNC_URL+'?action=safetyFindings&secret='+encodeURIComponent(SYNC_SECRET)+'&username='+_u).then(r=>r.json())
    ]);
    _tlFindings=(rf&&rf.ok&&rf.findings)||[];
    _tlSafety=(rs&&rs.ok&&rs.safety)||[];
    drawTL();
  }catch(e){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal mengambil data. Periksa sinyal.<br><button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="loadTL()">Coba Lagi</button></div>`;}
}
function tlId(x){return TL.tab==='temuan'?x['ID Temuan']:x['ID Safety'];}
function tlRows(){
  let rows=(TL.tab==='temuan'?_tlFindings:_tlSafety)||[];
  if(TL.pu)rows=rows.filter(x=>x['PU']===TL.pu);
  if(TL.status)rows=rows.filter(x=>(tlV(x,'Status')||'Open')===TL.status);
  return rows;
}
function _daysSince(iso){if(!iso)return 0;const d=(Date.now()-new Date(iso).getTime())/86400000;return isNaN(d)?0:Math.floor(d);}
function drawTL(){
  const b=$('#tl-body');if(!b)return;
  const isTLAccount=getAuth().role==='tindaklanjut';
  const allRows=(TL.tab==='temuan'?_tlFindings:_tlSafety)||[];
  const puList=[...new Set(allRows.map(x=>x['PU']).filter(Boolean))].sort();
  const rows=tlRows();
  // banner notif: temuan mandek
  const scope=TL.pu?allRows.filter(x=>x['PU']===TL.pu):allRows;
  const openBelum=scope.filter(x=>(x['Status']||'Open')==='Open').length;
  const stuck=scope.filter(x=>x['Status']!=='Close'&&_daysSince(x['Update Terakhir'])>=7).length;

  const bar=`
  ${(openBelum||stuck)?`<div class="card" style="background:#FEF9EC;border-color:#F5DFA0;padding:11px 13px">
    <div style="font-size:12.5px;font-weight:700;color:#9A6B00">
      ${openBelum?`⚠️ ${openBelum} temuan masih Open (belum ditindaklanjuti).`:''}
      ${stuck?`<br>⏱️ ${stuck} temuan mandek &gt; 7 hari.`:''}
    </div></div>`:''}
  <div class="card" style="padding:12px">
    <div class="seg" style="background:var(--concrete);margin:0 0 10px">
      <button class="${TL.tab==='temuan'?'on':''}" style="color:${TL.tab==='temuan'?'#fff':'var(--muted)'};background:${TL.tab==='temuan'?'var(--green)':'transparent'}" onclick="TL.tab='temuan';TL.sel=null;drawTL()">Temuan 5R</button>
      <button class="${TL.tab==='safety'?'on':''}" style="color:${TL.tab==='safety'?'#fff':'var(--muted)'};background:${TL.tab==='safety'?'var(--green)':'transparent'}" onclick="TL.tab='safety';TL.sel=null;drawTL()">Safety (K3)</button>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <select class="input" style="flex:1;min-width:120px" onchange="TL.status=this.value;TL.sel=null;drawTL()">
        <option value="Open" ${TL.status==='Open'?'selected':''}>Status: Terbuka</option>
        <option value="Menunggu Verifikasi" ${TL.status==='Menunggu Verifikasi'?'selected':''}>Menunggu Verifikasi</option>
        <option value="Close" ${TL.status==='Close'?'selected':''}>Selesai</option>
        <option value="" ${TL.status===''?'selected':''}>Seluruh Status</option>
      </select>
      ${isTLAccount?'':`<select class="input" style="flex:1;min-width:120px" onchange="TL.pu=this.value;TL.sel=null;drawTL()">
        <option value="">Seluruh PU</option>${puList.map(p=>`<option ${p===TL.pu?'selected':''}>${esc(p)}</option>`).join('')}</select>`}
      <button class="btn btn-ghost btn-sm" onclick="tlToggleView()">${TL.view==='desktop'?'📱 Ponsel':'🖥️ Desktop'}</button>
      <button class="btn btn-ghost btn-sm" onclick="tlRefresh()">Perbarui</button>
      <button class="btn btn-ghost btn-sm" id="tl-export-btn" onclick="exportTLPPT()">⬇ Before/After (PPT)</button>
      <button class="btn btn-ghost btn-sm" id="tl-pdf-btn" onclick="exportTLPDF()">⬇ Before/After (PDF)</button>
    </div>
    <div style="font-size:12px;color:var(--muted);margin-top:8px">${rows.length} temuan ditampilkan${tlDirtyCount()?` · <b style="color:var(--amber)">${tlDirtyCount()} draf belum dikirim</b>`:''}</div>
  </div>`;

  if(!rows.length){b.innerHTML=bar+'<div class="empty"><div class="ic">✓</div>Tidak ada temuan untuk filter ini.</div>';return;}

  if(TL.view==='desktop'){
    const sel=rows.find(x=>tlId(x)===TL.sel);
    b.innerHTML=bar+`<div style="display:flex;gap:16px;align-items:flex-start">
      <div style="width:330px;flex-shrink:0;max-height:64vh;overflow:auto">${rows.map(x=>tlListItem(x,true)).join('')}</div>
      <div style="flex:1;min-width:0">${sel?tlFormHTML(sel):'<div class="card"><div class="empty" style="padding:30px 16px"><div class="ic">👈</div>Pilih temuan di daftar kiri.</div></div>'}</div>
    </div>`;
    if(sel)_tlAutoLoadFotoInline(sel);
  }else{
    b.innerHTML=bar+rows.map(x=>tlListItem(x,false)).join('');
  }
}
function tlRefresh(){
  if(tlDirtyCount()&&!confirm(`Ada ${tlDirtyCount()} draf belum dikirim. Perbarui data akan tetap menyimpan draf. Lanjut?`))return;
  loadTL();
}
function tlToggleView(){
  TL.view=TL.view==='desktop'?'ponsel':'desktop';
  try{localStorage.setItem('tl_viewmode',TL.view);}catch(e){}
  renderTindakLanjut();
}
function tlListItem(x,desktop){
  const id=tlId(x), st=tlV(x,'Status')||'Open';
  const stc=st==='Close'?'var(--green-400)':st==='Menunggu Verifikasi'?'var(--amber)':'var(--red)';
  const kat=x['Kategori']||'';
  const judul=(x['PU']||'')+' — '+(x['Lokasi']||'')+(x['Area']?' · '+x['Area']:(x['Lokasi Titik']?' · '+x['Lokasi Titik']:''));
  const desk=(x['Deskripsi']||'').slice(0,desktop?70:110);
  const selected=desktop&&id===TL.sel;
  const dirty=!!TL_DRAFT[id];
  return `<div onclick="tlSelect('${esc(id)}')" style="cursor:pointer;background:${selected?'#EAF5EC':'#fff'};border:1px solid ${selected?'var(--green-400)':'var(--line)'};border-radius:10px;padding:11px 12px;margin-bottom:8px">
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px">
      <span style="font-size:10px;font-weight:800;padding:2px 7px;border-radius:5px;color:#fff;background:${TL.tab==='safety'?'var(--red)':'var(--green-400)'}">${esc(kat.toUpperCase())}</span>
      <span id="tl-mark-${cssid(id)}" style="display:${dirty?'inline':'none'};font-size:10px;font-weight:800;color:var(--amber)">● draf</span>
      <span style="margin-left:auto;font-size:10px;font-weight:800;padding:2px 8px;border-radius:99px;color:#fff;background:${stc}">${esc(st)}</span>
    </div>
    <div style="font-size:12.5px;font-weight:700">${esc(judul)}</div>
    <div style="font-size:11.5px;color:var(--muted)">${esc(desk)}${(x['Deskripsi']||'').length>desk.length?'…':''}</div>
  </div>`;
}
function tlSelect(id){
  TL.sel=id;
  if(TL.view==='desktop'){drawTL();}
  else{
    const x=tlRows().find(r=>tlId(r)===id);if(!x)return;
    $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">${tlFormHTML(x)}</div></div>`;
    _tlAutoLoadFotoInline(x);
  }
}
function tlFormHTML(x){
  const id=tlId(x), st=tlV(x,'Status')||'Open', isSafety=TL.tab==='safety';
  const catV=tlV(x,'Catatan Verifikasi');
  const tipe=isSafety?'safety':'temuan';
  const draftFotoRaw=(TL_DRAFT[id]||{})['Foto Perbaikan (DataURL)'];
  const draftFotoArr=Array.isArray(draftFotoRaw)?draftFotoRaw:(draftFotoRaw?[draftFotoRaw]:[]);
  // (P-foto-inline) Foto tampil langsung di form (ukuran proporsional, bukan ikon kecil),
  // di-fetch otomatis on-demand ke #tl-foto-inline-<id> begitu form ini dirender — lihat
  // _tlAutoLoadFotoInline(). Tetap cuma 1 fetch per finding yang dipilih (bukan semua baris),
  // jadi tidak melanggar prinsip hemat payload _listTemuan/_listSafety.
  const adaKemungkinanFoto=x['_adaFotoTemuan']||x['_adaFotoPerbaikan']||x['Folder Foto'];
  const fotoBtn=adaKemungkinanFoto
    ?`<div id="tl-foto-inline-${cssid(id)}" style="margin-bottom:8px"><p class="hint">Memuat foto…</p></div>`
    :'';
  // (P-verif-asesor) TL tidak lagi bisa pilih "Close" sendiri — begitu dikirim, server otomatis
  // menurunkan jadi "Menunggu Verifikasi" dan masuk ke inbox "Temuan Saya" asesor pembuat untuk
  // disetujui/ditolak sendiri (lihat _paksaMenungguJikaTL di code.gs). Admin TIDAK dibatasi ini
  // (dipakai bareng di layar yang sama) — opsi Close tetap muncul untuk admin, atau untuk TL kalau
  // temuan ini KEBETULAN sudah Close dari data lama (supaya statusnya tetap kebaca).
  const isAdminCaller=getAuth().role==='admin';
  const statusOpts=`<option ${st==='Open'?'selected':''}>Open</option><option ${st==='Menunggu Verifikasi'?'selected':''}>Menunggu Verifikasi</option>${(isAdminCaller||st==='Close')?`<option ${st==='Close'?'selected':''}>Close</option>`:''}`;
  return `<div class="card">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
      <h3 style="margin:0;font-size:16px">Tindak Lanjut</h3>
      <span style="margin-left:auto;font-size:11px;font-weight:800;padding:3px 10px;border-radius:99px;color:#fff;background:${st==='Close'?'var(--green-400)':st==='Menunggu Verifikasi'?'var(--amber)':'var(--red)'}">${esc(st)}</span>
    </div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:4px">${esc(x['PU']||'')} — ${esc(x['Lokasi']||'')}${isSafety?(x['Lokasi Titik']?' · '+esc(x['Lokasi Titik']):''):(x['Area']?' · '+esc(x['Area']):'')} · ${esc(x['Asesor']||'')}</div>
    <div style="font-size:11px;color:var(--muted);margin-bottom:8px;display:flex;gap:12px;flex-wrap:wrap">
      <span><b>ID:</b> ${esc(id)}</span>
      ${(x['Tanggal Temuan']||x['Tanggal'])?`<span><b>Tgl:</b> ${esc((x['Tanggal Temuan']||x['Tanggal']||'').slice(0,10))}</span>`:''}
      ${x['Periode']?`<span><b>Periode:</b> ${esc(x['Periode'])}</span>`:''}
    </div>
    <div style="font-size:13px;background:#F7FAF8;border:1px solid var(--line);border-radius:9px;padding:10px;margin-bottom:10px">${esc(x['Deskripsi']||'(tanpa deskripsi)')}${x['Kategori']?` <span style="color:var(--muted)">[${esc(x['Kategori'])}]</span>`:''}</div>
    ${fotoBtn}
    ${!isSafety?`<label class="field"><span class="lbl">Penyebab (Root Cause)</span>
      <select class="input" onchange="tlDraftSet('${esc(id)}','temuan','Penyebab',this.value==='— pilih —'?'':this.value)">${['','Kurang training','SOP tidak jelas','Alat/sarana rusak','Kelalaian operator','Lainnya'].map(p=>`<option ${p===tlV(x,'Penyebab')?'selected':''}>${p||'— pilih —'}</option>`).join('')}</select></label>
    <label class="field"><span class="lbl">Target Penyelesaian</span><input class="input" value="${esc(tlV(x,'Target'))}" oninput="tlDraftSet('${esc(id)}','temuan','Target',this.value)" placeholder="contoh: 2026"></label>`:''}
    <label class="field"><span class="lbl">Deskripsi Tindak Lanjut / Perbaikan</span><textarea class="input" style="min-height:60px" oninput="tlDraftSet('${esc(id)}','${isSafety?'safety':'temuan'}','Deskripsi Perbaikan',this.value)">${esc(tlV(x,'Deskripsi Perbaikan'))}</textarea></label>
    <label class="field"><span class="lbl">Tanggal Penyelesaian</span><input class="input" type="date" value="${esc((tlV(x,'Tgl Perbaikan')||'').slice(0,10))}" onchange="tlDraftSet('${esc(id)}','${isSafety?'safety':'temuan'}','Tgl Perbaikan',this.value)"></label>
    <label class="field"><span class="lbl">Foto Perbaikan (After) <span style="color:var(--muted);font-weight:400">(maks 5)</span></span>
      <div class="photo-row" id="tl-fotop-row">${draftFotoArr.map((p,i)=>`<img src="${p}" class="photo-thumb" onclick="tlRmFotoP('${esc(id)}','${isSafety?'safety':'temuan'}',${i})">`).join('')}${draftFotoArr.length<5?`<label class="photo-add">+<input type="file" accept="image/*" style="display:none" onchange="tlAddFotoP(this,'${esc(id)}','${isSafety?'safety':'temuan'}')"></label>`:''}</div>
      <p class="hint" style="margin-top:4px">Ketuk foto draf untuk menghapusnya. Kosongkan semua bila tidak mengubah foto.</p>
      <div id="tl-hapus-fotop-${cssid(id)}"></div></label>
    <label class="field"><span class="lbl">Status</span><select class="input" onchange="tlDraftSet('${esc(id)}','${tipe}','Status',this.value)">${statusOpts}</select>
      <p class="hint" style="margin-top:4px">Set <b>Menunggu Verifikasi</b> setelah perbaikan selesai — otomatis masuk ke inbox "Temuan Saya" milik asesor pembuat, untuk disetujui (jadi <b>Close</b>) atau ditolak (balik ke <b>Open</b>) langsung lewat app.</p></label>
    <label class="field"><span class="lbl">Catatan Verifikasi / Alasan Dikembalikan</span><textarea class="input" style="min-height:50px" oninput="tlDraftSet('${esc(id)}','${tipe}','Catatan Verifikasi',this.value)" placeholder="Opsional — isi bila dikembalikan ke Open">${esc(catV)}</textarea></label>
    <div style="display:flex;gap:8px;margin-top:6px">
      <button class="btn btn-ghost btn-sm" style="flex:1" onclick="lihatRiwayatStatus('${esc(id)}')">Riwayat Status</button>
      ${TL.view!=='desktop'?`<button class="btn btn-primary btn-sm" style="flex:1" onclick="closeModal();drawTL()">Selesai</button>`:''}
    </div>
    <p class="hint" style="margin-top:6px;text-align:center">Perubahan tersimpan otomatis sebagai draf. Tekan <b>Kirim ke Google</b> di bawah untuk mengunggah.</p>
  </div>`;
}
function drawTLForm(id){
  if(TL.view==='desktop'){drawTL();}
  else{
    const x=tlRows().find(r=>tlId(r)===id);
    if(x){$('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">${tlFormHTML(x)}</div></div>`;_tlAutoLoadFotoInline(x);}
  }
}
// (P-foto-inline) Fetch on-demand foto before/after untuk SATU finding yang sedang
// ditampilkan di form TL, lalu render proporsional (bukan tombol/ikon) ke dalam
// #tl-foto-inline-<id>. Guard race condition: kalau user udah pindah pilihan (desktop)
// atau tutup modal (mobile) sebelum fetch selesai, container ini sudah lenyap dari DOM
// (diganti render baru dengan id berbeda) — jadi getElementById null, aman diabaikan.
async function _tlAutoLoadFotoInline(x){
  const id=tlId(x), isSafety=TL.tab==='safety';
  if(!(x['_adaFotoTemuan']||x['_adaFotoPerbaikan']||x['Folder Foto']))return;
  const elId='tl-foto-inline-'+cssid(id);
  try{
    const url=isSafety
      ? SYNC_URL+'?action=safetyPhotos&safetyId='+encodeURIComponent(id)+'&secret='+encodeURIComponent(SYNC_SECRET)
      : SYNC_URL+'?action=findingPhotos&findingId='+encodeURIComponent(id)+'&secret='+encodeURIComponent(SYNC_SECRET);
    const out=await(await fetch(url)).json();
    const el=document.getElementById(elId);if(!el)return; // sudah pindah/tutup sebelum selesai
    if(!out.ok){el.innerHTML='<p class="hint">Gagal memuat foto.</p>';return;}
    el.innerHTML=_sebelumFotoHTML(out)+_sesudahFotoHTML(out);
    // (P-hapus-foto) Tombol hapus nempel ke hasil fetch SEBENARNYA (cek sel Sheets DAN
    // fallback Drive), bukan ke flag _adaFotoPerbaikan dari listing yang cuma ngecek sel
    // Sheets — supaya tetap muncul walau fotonya kebetulan cuma kesimpen di Drive.
    const elBtn=document.getElementById('tl-hapus-fotop-'+cssid(id));
    if(elBtn)elBtn.innerHTML=out.fotoPerbaikan
      ?`<button class="btn btn-ghost btn-sm btn-block" style="margin-top:6px;color:var(--red)" onclick="tlHapusFotoPerbaikan('${esc(id)}',${isSafety})">🗑 Hapus Foto Perbaikan yang Sudah Terupload</button>`
      :'';
  }catch(e){
    const el=document.getElementById(elId);if(el)el.innerHTML='<p class="hint">Gagal memuat foto.</p>';
  }
}
function tlAddFotoP(inp,id,type){
  const f=inp.files[0];if(!f)return;inp.value='';
  const cur=(TL_DRAFT[id]||{})['Foto Perbaikan (DataURL)'];
  const arr=Array.isArray(cur)?cur:(cur?[cur]:[]);
  if(arr.length>=5){toastError('Maksimal 5 foto perbaikan');return;}
  openCropper(f,cropped=>{handlePhoto(cropped,url=>{
    arr.push(url);
    tlDraftSet(id,type,'Foto Perbaikan (DataURL)',arr);
    drawTLForm(id);
  });});
}
function tlRmFotoP(id,type,idx){
  const cur=(TL_DRAFT[id]||{})['Foto Perbaikan (DataURL)'];
  const arr=Array.isArray(cur)?cur:(cur?[cur]:[]);
  arr.splice(idx,1);
  tlDraftSet(id,type,'Foto Perbaikan (DataURL)',arr);
  drawTLForm(id);
}
// (P-hapus-foto) Hapus foto perbaikan (after) yang SUDAH terupload ke server (salah
// upload, dsb) — langsung ke server (bukan draf), dicatat ke Riwayat Status, bisa dipakai
// akun tindaklanjut (dibatasi scope PU-nya di server) maupun admin (tanpa batas PU).
async function tlHapusFotoPerbaikan(id,isSafety){
  if(!confirm('Hapus foto perbaikan (after) yang sudah terupload untuk temuan ini?\n\nIni langsung menghapus ke server (bukan draf) dan tetap tercatat di Riwayat Status.'))return;
  const auth=getAuth();
  try{
    const body={secret:SYNC_SECRET,type:isSafety?'deleteFotoPerbaikanSafety':'deleteFotoPerbaikan',
      [isSafety?'safetyId':'findingId']:id,username:auth.username||'',admin:auth.role==='admin'};
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(body),redirect:'follow'});
    const out=await res.json();
    if(!out.ok){toastError(out.error||'Gagal menghapus foto');return;}
    toast('Foto perbaikan dihapus');
    loadTL();
  }catch(e){toastError('Gagal menghapus — periksa sinyal');}
}
async function tlKirim(){
  const ids=Object.keys(TL_DRAFT);
  if(!ids.length){toast('Tidak ada draf untuk dikirim');return;}
  if(!confirm(`Kirim ${ids.length} temuan ke Google?`))return;
  const btn=$('#tl-kirim-btn');if(btn){btn.disabled=true;}
  let ok=0,gagal=0;const errLog=[];
  for(const id of ids){
    const d=TL_DRAFT[id];const isSafety=d._type==='safety';
    const fields={};for(const k in d){if(k!=='_type')fields[k]=d[k];}
    if(fields.Status==='Close'&&!fields.Verifikator)fields.Verifikator=getAuth().name||'Admin';
    try{
      const body=isSafety
        ? {secret:SYNC_SECRET,type:'updateSafetyFinding',safetyId:id,fields,verifikator:getAuth().name||'',username:getAuth().username||''}
        : {secret:SYNC_SECRET,type:'updateFinding',findingId:id,fields,verifikator:getAuth().name||'',username:getAuth().username||''};
      const bodyStr=JSON.stringify(body);
      const opts={method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:bodyStr,redirect:'follow'};
      let success=false;
      try{
        const res=await fetch(SYNC_URL,opts);
        const out=await res.json();
        if(out.ok){success=true;}else{errLog.push(id+': '+(out.error||'server error'));console.error('tlKirim server error id='+id,out.error);}
      }catch(corsErr){
        // CORS/network block — fallback ke no-cors (response opaque, assume success)
        console.warn('tlKirim CORS fallback id='+id,corsErr.message);
        try{await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:bodyStr,mode:'no-cors',redirect:'follow'});success=true;}
        catch(e2){errLog.push(id+': '+e2.message);console.error('tlKirim no-cors gagal id='+id,e2);}
      }
      if(success){delete TL_DRAFT[id];_tlSaveDraft();ok++;}else gagal++;
    }catch(e){gagal++;errLog.push(id+': '+e.message);console.error('tlKirim exception id='+id,e);}
    if(btn)btn.textContent=`⬆ Mengirim… (${ok}/${ids.length})`;
  }
  if(btn){btn.disabled=false;btn.textContent=`⬆ Kirim ke Google (${tlDirtyCount()})`;}
  alert(`Selesai.\n\nBerhasil: ${ok}\nGagal: ${gagal}${gagal?'\n\nError:\n'+errLog.join('\n')+'\n\nYang gagal tetap tersimpan sebagai draf.':''}`);
  loadTL();
}

/* ============ DASHBOARD NILAI (narik cloud, admin) ============ */
let _dashNilaiData=null;
let DN_FILTER={tahun:'',jenis:'Resmi'};   // [MT] filter tahun & jenis — default Direktorat Operasi (Internal wajib difilter manual)
let DN_SHOWTREN=false;               // [MT] toggle view tren
function renderDashNilai(){
  app().innerHTML=topbar('Dashboard Nilai','Realisasi terhadap Target — Data dari Google')+`
  <div class="wrap" id="dn-body">
    <div class="empty"><div class="ic">⏳</div>Sedang mengambil data dari Google…</div>
  </div>
  <div class="botbar"><button class="btn btn-primary btn-block" onclick="VIEW='home';render()">‹ Beranda</button></div>`;
  loadDashNilai();
}
async function loadDashNilai(){
  const b=$('#dn-body');if(!b)return;
  if(!SYNC_URL){b.innerHTML='<div class="empty">Sinkronisasi belum diaktifkan.</div>';return;}
  try{
    const res=await fetch(SYNC_URL+'?action=list&secret='+encodeURIComponent(SYNC_SECRET));
    const out=await res.json();
    if(!out.ok){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal: ${esc(out.error||'unknown')}</div>`;return;}
    _dashNilaiData=out.assessments||[];
    drawDashNilai();
  }catch(e){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal mengambil data. Mohon periksa sinyal.<br><button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="loadDashNilai()">Coba Lagi</button></div>`;}
}
/* [MT] baca kolom Tahun (fallback dari Tanggal), dan Jenis (default Resmi) */
function _rowTahun(x){
  var t=x['Tahun'];
  if(t!=null&&t!=='')return String(t).trim();
  var tg=String(x['Tanggal']||'');
  var m=tg.match(/(20\d\d)/);
  return m?m[1]:'';
}
function _rowJenis(x){return (x['Jenis']||'Resmi');}
function drawDashNilai(){
  const b=$('#dn-body');if(!b)return;
  const all=_dashNilaiData||[];
  if(!all.length){b.innerHTML='<div class="empty"><div class="ic">📊</div>Belum terdapat data yang tersinkron.</div>';return;}

  // [MT] opsi filter dari data
  const tahunList=[...new Set(all.map(_rowTahun).filter(Boolean))].sort();
  // [MT] terapkan filter tahun & jenis
  let rows=all.slice();
  if(DN_FILTER.tahun)rows=rows.filter(x=>_rowTahun(x)===DN_FILTER.tahun);
  if(DN_FILTER.jenis)rows=rows.filter(x=>_rowJenis(x)===DN_FILTER.jenis);

  // [MT] panel filter + toggle tren (selalu tampil di atas)
  const filterPanel=`<div class="card">
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end">
      <label class="field" style="flex:1;min-width:110px;margin:0"><span class="lbl">Tahun</span>
        <select class="input" onchange="DN_FILTER.tahun=this.value;drawDashNilai()">
          <option value="">Semua Tahun</option>${tahunList.map(t=>`<option ${t===DN_FILTER.tahun?'selected':''}>${esc(t)}</option>`).join('')}
        </select></label>
      <label class="field" style="flex:1;min-width:110px;margin:0"><span class="lbl">Jenis</span>
        <select class="input" onchange="DN_FILTER.jenis=this.value;drawDashNilai()">
          <option value="">Semua Jenis</option>
          <option value="Resmi" ${DN_FILTER.jenis==='Resmi'?'selected':''}>Asesmen Direktorat Operasi</option>
          <option ${DN_FILTER.jenis==='Internal'?'selected':''}>Internal</option>
        </select></label>
    </div>
    <button class="btn btn-ghost btn-block btn-sm" style="margin-top:10px" onclick="DN_SHOWTREN=!DN_SHOWTREN;drawDashNilai()">${DN_SHOWTREN?'Sembunyikan Tren Antar-Tahun':'Lihat Tren Antar-Tahun'}</button>
    ${DN_SHOWTREN?trenAntarTahun(all):''}
  </div>`;

  if(!rows.length){b.innerHTML=filterPanel+'<div class="empty"><div class="ic">📊</div>Tidak terdapat data untuk kombinasi penyaring ini.</div>';return;}

  const w=STORE.config.weights||{midYear:35,endYear:65};
  const wMid=(Number(w.midYear)||0)/100, wEnd=(Number(w.endYear)||0)/100;

  // nilai lokasi per PERIODE (Mid/End). key: PU::loc::periode
  const byLocPer={};
  rows.forEach(x=>{
    const pu=x['PU'],loc=x['Lokasi'];if(!pu||!loc)return;
    const per=(x['Periode']||'').toLowerCase().indexOf('end')>=0?'end':'mid';
    byLocPer[pu+'::'+loc+'::'+per]={pu,loc,per,nilai:Number(x['Nilai Akhir'])||0};
  });
  // nilai PU per periode
  function puNilaiPeriode(pu,per){
    const locs=Object.keys(STORE.config.matrix[pu]||{});
    const vals=locs.map(l=>{const o=byLocPer[pu+'::'+l+'::'+per];return o?o.nilai:0;}).filter(v=>v>0);
    return vals.length?vals.reduce((a,b)=>a+b,0)/vals.length:0;
  }
  // nilai final tertimbang PU: kalau salah satu periode belum ada, porsi bobotnya
  // dihitung 0 (bukan diisi 100% dari periode yang ada) — jadi Final selalu
  // proporsional terhadap bobot Mid/End yang sudah disepakati, sekalipun belum lengkap.
  function puFinal(pu){
    const mid=puNilaiPeriode(pu,'mid'), end=puNilaiPeriode(pu,'end');
    if(mid>0 && end>0) return {final:mid*wMid+end*wEnd, mid, end, lengkap:true};
    if(end>0) return {final:end*wEnd, mid, end, lengkap:false};
    return {final:mid*wMid, mid, end, lengkap:false};
  }
  const pus=Object.keys(STORE.config.matrix).filter(pu=>{
    return Object.keys(STORE.config.matrix[pu]||{}).some(l=>byLocPer[pu+'::'+l+'::mid']||byLocPer[pu+'::'+l+'::end']);
  });
  const puRows=pus.map(pu=>{const f=puFinal(pu);return {pu,...f,target:targetPU(pu)};});
  const nasFinal=puRows.length?puRows.reduce((s,p)=>s+p.final,0)/puRows.length:0;
  const nasMid=puRows.length?puRows.reduce((s,p)=>s+p.mid,0)/puRows.length:0;
  const nasEnd=puRows.length?puRows.reduce((s,p)=>s+p.end,0)/puRows.length:0;
  const nasTarget=targetNasional();
  const semuaLengkap=puRows.every(p=>p.lengkap);

  // warning target kosong
  const allLoc=Object.values(byLocPer);
  const tanpaTarget=[...new Set(allLoc.filter(o=>o.nilai>0 && !targetLoc(o.pu,o.loc)).map(o=>o.pu+' — '+o.loc))];
  let warnHtml='';
  if(tanpaTarget.length){
    warnHtml=`<div class="card" style="background:#FEF9EC;border-color:#F5DFA0">
      <div style="display:flex;gap:10px;align-items:flex-start">
        <span style="font-size:20px">⚠️</span>
        <div><div style="font-weight:800;font-size:14px;margin-bottom:4px">Sebagian Target Nilai Belum Ditetapkan</div>
        <div style="font-size:13px;color:var(--muted)">Terdapat ${tanpaTarget.length} lokasi yang telah memiliki realisasi namun belum memiliki target. Mohon lengkapi target pada menu <b>Kelola Formulir → Target Nilai</b>.</div>
        </div></div></div>`;
  }
  // warning bobot != 100
  const totalW=(Number(w.midYear)||0)+(Number(w.endYear)||0);
  let wWarn='';
  if(totalW!==100){
    wWarn=`<div class="card" style="background:#FBEEEC;border-color:#E6B0AA"><div style="font-weight:700;color:var(--red);font-size:13px">Total bobot Mid ditambah End = ${totalW}% (harus 100%). Nilai final mungkin tidak akurat. Perbaiki di Kelola Formulir → Target Nilai.</div></div>`;
  }

  // ===== HERO: Nilai Final Tertimbang =====
  let html=filterPanel+warnHtml+wWarn+`<div class="card" style="text-align:center;background:linear-gradient(135deg,var(--green),${shade('#1E7A5A',-18)});color:#fff">
    <div style="font-size:12px;opacity:.7;font-weight:700;letter-spacing:.05em">NILAI AKHIR NASIONAL ${semuaLengkap?'(TERTIMBANG)':'(SEMENTARA · Mid Year)'}${DN_FILTER.tahun?' · '+esc(DN_FILTER.tahun):''}${DN_FILTER.jenis?' · '+esc(jenisLabel(DN_FILTER.jenis)):''}</div>
    <div style="font-family:Archivo;font-weight:800;font-size:46px;line-height:1;margin:4px 0">${nasFinal?nasFinal.toFixed(2):'—'}</div>
    <div style="font-size:13px;opacity:.85">Target ${nasTarget?nasTarget.toFixed(2):'—'} · ${vsTarget(nasFinal,nasTarget)}</div>
    <div style="font-size:11px;opacity:.7;margin-top:8px">Mid Year: ${nasMid?nasMid.toFixed(2):'—'} (${w.midYear}%) · End Year: ${nasEnd?nasEnd.toFixed(2):'—'} (${w.endYear}%)</div>
  </div>`;

  // ===== Scorecard per PU =====
  html+=`<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
    ${puRows.map(p=>{
      const ok=p.target&&p.final>=p.target;
      const col=p.target?(ok?'var(--lime)':'var(--amber)'):'var(--green-400)';
      return `<div class="card" style="flex:1;min-width:100px;text-align:center;margin:0;padding:14px;border-top:3px solid ${col}">
        <div style="font-family:Archivo;font-weight:800;font-size:26px;color:${col}">${p.final?p.final.toFixed(2):'—'}</div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">${esc(p.pu)}</div>
        <div style="font-size:10px;color:var(--muted)">target ${p.target?p.target.toFixed(2):'—'}</div>
      </div>`;}).join('')}
  </div>`;

  // ===== TABEL KPI (P9: expandable per PU -> detail per lokasi) =====
  html+=`<div class="card"><h2 style="font-size:16px">Tabel Indikator Kinerja — Realisasi terhadap Target</h2>
    <p class="hint">Ketuk salah satu PU untuk melihat rincian nilai per lokasi/zona.</p>
    <table class="rep"><thead><tr><th>PU</th><th class="num">Mid</th><th class="num">End</th><th class="num">Final</th><th class="num">Target</th><th class="num">Capai</th></tr></thead><tbody>
    ${puRows.map((p,pi)=>{
      const pc=p.target?Math.round(p.final/p.target*100):0;
      const ok=p.target&&p.final>=p.target;
      const head=`<tr class="rep-head tappable" onclick="toggleDNDetail(${pi})">
        <td>${esc(p.pu)} <span class="exp-caret" id="dn-caret-${pi}">▸</span></td>
        <td class="num">${p.mid?p.mid.toFixed(2):'—'}</td>
        <td class="num">${p.end?p.end.toFixed(2):'—'}</td>
        <td class="num" style="font-weight:800">${p.final?p.final.toFixed(2):'—'}</td>
        <td class="num">${p.target?p.target.toFixed(2):'—'}</td>
        <td class="num" style="color:${ok?'var(--green)':'var(--red)'};font-weight:700">${p.target?pc+'%':'—'}</td></tr>`;
      const locs=Object.keys(STORE.config.matrix[p.pu]||{});
      const detailBody=locs.map(loc=>{
        const midL=byLocPer[p.pu+'::'+loc+'::mid'],endL=byLocPer[p.pu+'::'+loc+'::end'];
        const tgt=targetLoc(p.pu,loc);
        const finalL=(midL&&endL)?(midL.nilai*wMid+endL.nilai*wEnd):(endL?endL.nilai*wEnd:(midL?midL.nilai*wMid:0));
        if(!midL&&!endL)return '';
        return `<div class="klausul-row"><span class="kl-q">${esc(loc)}</span>
          <span class="kl-tag" style="color:var(--muted)">Mid ${midL?midL.nilai.toFixed(2):'—'} · End ${endL?endL.nilai.toFixed(2):'—'}</span>
          <span class="kl-tag" style="font-weight:800;color:${tgt&&finalL>=tgt?'var(--green)':'var(--red)'}">${finalL?finalL.toFixed(2):'—'}${tgt?' / '+tgt.toFixed(2):''}</span></div>`;
      }).join('');
      const body=`<tr class="rep-detail hidden" id="dn-detail-${pi}"><td colspan="6" style="padding:0 8px 12px">${detailBody||'<p class="hint">Belum ada realisasi lokasi untuk PU ini.</p>'}</td></tr>`;
      return head+body;
    }).join('')}
    <tr style="background:var(--concrete);font-weight:800"><td>NASIONAL</td>
      <td class="num">${nasMid?nasMid.toFixed(2):'—'}</td>
      <td class="num">${nasEnd?nasEnd.toFixed(2):'—'}</td>
      <td class="num">${nasFinal?nasFinal.toFixed(2):'—'}</td>
      <td class="num">${nasTarget?nasTarget.toFixed(2):'—'}</td>
      <td class="num" style="color:${nasTarget&&nasFinal>=nasTarget?'var(--green)':'var(--red)'}">${nasTarget?Math.round(nasFinal/nasTarget*100)+'%':'—'}</td></tr>
    </tbody></table>
    <button class="btn btn-ghost btn-block btn-sm" style="margin-top:10px" onclick="window.print()">🖶 Cetak / Simpan sebagai PDF</button>
    </div>`;

  // ===== GRAFIK realisasi vs target (final per PU) =====
  html+=`<div class="card"><h2 style="font-size:16px">Grafik Nilai Akhir terhadap Target per Production Unit</h2>${barVsTarget(puRows.map(p=>({label:p.pu,nilai:p.final,target:p.target})))}</div>`;

  html+=`<div class="card"><button class="btn btn-ghost btn-block" onclick="loadDashNilai()">Perbarui dari Google</button></div>`;
  b.innerHTML=html;
}

/* [MT] Tren antar-tahun: rata-rata Nilai Akhir per PU per tahun (ikut filter jenis) */
function trenAntarTahun(allRows){
  const jenisF=DN_FILTER.jenis;
  const acc={}; // pu -> tahun -> {sum,n}
  (allRows||[]).forEach(x=>{
    if(jenisF && _rowJenis(x)!==jenisF)return;
    const pu=x['PU']||'-'; const th=_rowTahun(x); if(!th)return;
    const nv=Number(x['Nilai Akhir']); if(!nv)return;
    acc[pu]=acc[pu]||{}; acc[pu][th]=acc[pu][th]||{sum:0,n:0};
    acc[pu][th].sum+=nv; acc[pu][th].n++;
  });
  const puList=Object.keys(acc).sort();
  const thSet={}; puList.forEach(pu=>Object.keys(acc[pu]).forEach(t=>thSet[t]=1));
  const thList=Object.keys(thSet).sort();
  if(!thList.length)return '<p class="hint" style="margin-top:10px">Belum terdapat data untuk tren.</p>';

  // SVG line chart sederhana (skala 1-5)
  const W=300,H=190,padL=30,padB=26,padT=14,padR=10;
  const plotW=W-padL-padR, plotH=H-padT-padB;
  const xPos=i=>thList.length===1?padL+plotW/2:padL+plotW*i/(thList.length-1);
  const yPos=v=>padT+plotH*(1-(v-1)/4);
  const palette=['#2a78d6','#1baf7a','#eda100','#9085e9','#e66767','#16A085'];
  let grid='';
  for(let g=1;g<=5;g++){const y=yPos(g);grid+=`<line x1="${padL}" y1="${y}" x2="${W-padR}" y2="${y}" stroke="#E4EBE6"/><text x="${padL-6}" y="${y+3}" font-size="9" fill="#889" text-anchor="end">${g}</text>`;}
  let xlab='';thList.forEach((t,i)=>{xlab+=`<text x="${xPos(i)}" y="${H-8}" font-size="9" fill="#556" text-anchor="middle">${esc(t)}</text>`;});
  let lines='',legend='';
  puList.forEach((pu,si)=>{
    const col=palette[si%palette.length];
    let dpath='',started=false,dots='';
    thList.forEach((t,i)=>{
      const c=acc[pu][t]; if(!c)return;
      const v=c.sum/c.n, X=xPos(i), Y=yPos(v);
      dpath+=(started?'L':'M')+X.toFixed(1)+' '+Y.toFixed(1)+' '; started=true;
      dots+=`<circle cx="${X.toFixed(1)}" cy="${Y.toFixed(1)}" r="3" fill="${col}"/><text x="${(X+4).toFixed(1)}" y="${(Y-5).toFixed(1)}" font-size="8" fill="${col}">${v.toFixed(2)}</text>`;
    });
    lines+=`<path d="${dpath}" fill="none" stroke="${col}" stroke-width="2"/>${dots}`;
    legend+=`<span style="display:inline-flex;align-items:center;gap:4px;margin-right:12px;font-size:11px"><span style="width:12px;height:3px;background:${col};display:inline-block"></span>${esc(pu)}</span>`;
  });
  return `<div style="margin-top:12px">
    <div style="font-weight:700;font-size:13px;margin-bottom:6px">Tren Rata-rata Nilai per Production Unit${jenisF?' ('+esc(jenisLabel(jenisF))+')':''}</div>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:420px;display:block">${grid}${xlab}${lines}</svg>
    <div style="margin-top:6px">${legend}</div>
  </div>`;
}

function vsTarget(nilai,target){
  if(!target||!nilai)return '';
  const d=nilai-target;
  if(d>=0)return `<span style="color:#8FE3A0">▲ +${d.toFixed(2)} di atas target</span>`;
  return `<span style="color:#F5B5AE">▼ ${d.toFixed(2)} di bawah target</span>`;
}
function barVsTarget(items){
  if(!items.length)return '<p class="hint">Belum terdapat data.</p>';
  return items.map(it=>{
    const pct=Math.min(100,(it.nilai/5)*100);
    const tpct=it.target?Math.min(100,(it.target/5)*100):0;
    const ok=it.target&&it.nilai>=it.target;
    const col=it.target?(ok?'var(--lime)':'var(--amber)'):'var(--green-400)';
    return `<div style="margin-bottom:12px">
      <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px">
        <span style="font-weight:600">${esc(it.label)}</span>
        <span style="font-family:Archivo;font-weight:800;color:${col}">${it.nilai?it.nilai.toFixed(2):'—'}${it.target?` <span style="color:var(--muted);font-weight:600;font-size:11px">/ ${it.target.toFixed(1)}</span>`:''}</span>
      </div>
      <div style="position:relative;height:14px;background:#E4EBE6;border-radius:99px">
        <div style="height:100%;width:${pct}%;background:${col};border-radius:99px"></div>
        ${it.target?`<div title="target" style="position:absolute;top:-3px;bottom:-3px;left:${tpct}%;width:2px;background:var(--ink)"></div>`:''}
      </div>
    </div>`;
  }).join('');
}

/* ============ DASHBOARD ANALISIS ============ */
let dashFilter={pu:'',periode:'',status:''};
let DASH_SRC='local'; // 'local' | 'cloud'
let _dashCloudData=null;
function allFindings(){
  if(DASH_SRC==='cloud'){
    // dari Google: array temuan {PU,Lokasi,Periode,Asesor,Area,Kategori,Status,...}
    return (_dashCloudData||[]).map(t=>({
      id:t['ID Temuan']||t['id']||'', area:t['Area']||'', kategori:t['Kategori']||'',
      deskripsi:t['Deskripsi']||'', saran:t['Saran']||'', target:t['Target']||'',
      deskPerbaikan:t['Deskripsi Perbaikan']||'', tglPerbaikan:t['Tgl Perbaikan']||'',
      status:t['Status']||'Open', verifikator:t['Verifikator']||'',
      penyebab:t['Penyebab']||'', berulang:t['Berulang']||'Tidak',
      pu:t['PU']||'', loc:t['Lokasi']||'', periode:t['Periode']||'', asesor:t['Asesor']||'',
      sessionId:t['ID Sesi']||'', 'Folder Foto':t['Folder Foto']||''
    }));
  }
  const out=[];
  STORE.sessions.forEach(s=>{
    (s.findings||[]).forEach(f=>{
      out.push({...f,pu:s.pu,loc:s.loc,periode:s.periode||'',asesor:s.asesor,sessionId:s.id});
    });
  });
  return out;
}
async function loadDashCloud(){
  if(!SYNC_URL){toastError('Sinkronisasi belum aktif');return;}
  toast('Sedang mengambil temuan dari Google…');
  try{
    const res=await fetch(SYNC_URL+'?action=findings&secret='+encodeURIComponent(SYNC_SECRET));
    const out=await res.json();
    if(!out.ok){toast('Gagal: '+(out.error||'unknown'));return;}
    _dashCloudData=out.findings||[];
    renderDashboard();
  }catch(e){toast('Gagal mengambil data. Mohon periksa sinyal: '+e.message);}
}
async function updateFindingStatus(id,status){
  if(getAuth().role!=='admin'){alert('Hanya administrator yang dapat mengubah status.');return;}
  if(!SYNC_URL){alert('Sinkronisasi belum aktif.');return;}
  toast('Sedang menyimpan status…');
  try{
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({secret:SYNC_SECRET,type:'updateStatus',findingId:id,status,verifikator:getAuth().name||'Admin'})});
    const out=await res.json();
    if(out.ok){
      (_dashCloudData||[]).forEach(t=>{if((t['ID Temuan']||t['id'])===id)t['Status']=status;});
      alert('Status temuan telah diubah menjadi "'+status+'" dan tersimpan ke Google.');renderDashboard();
    }else alert('GAGAL mengubah status.\n\nPenyebab: '+(out.error||'tidak diketahui'));
  }catch(e){alert('GAGAL menyimpan. Mohon periksa sinyal.\n\nRincian: '+e.message);}
}
function _cloudFindingById(id){
  return (_dashCloudData||[]).find(t=>(t['ID Temuan']||t['id'])===id);
}
function openCloudFinding(id){
  const t=_cloudFindingById(id);if(!t)return;
  const katOpts=['Ringkas','Rapi','Resik','Rawat','Rajin'].map(k=>`<option ${k===(t['Kategori']||'')?'selected':''}>${k}</option>`).join('');
  const penyebabOpts=['','Kurang training','SOP tidak jelas','Alat/sarana rusak','Kelalaian operator','Lainnya']
    .map(p=>`<option value="${esc(p)}" ${p===(t['Penyebab']||'')?'selected':''}>${p===''?'— Pilih penyebab —':esc(p)}</option>`).join('');
  const folderUrl=t['Folder Foto']||'';
  const sudahStandar=t['Dijadikan Standar']==='Ya';
  const berulangBadge=t['Berulang']==='Ya'?`<span style="font-size:9px;font-weight:800;background:var(--amber);color:#fff;padding:2px 8px;border-radius:99px;margin-left:6px">TEMUAN BERULANG</span>`:'';
  // (P-perf) Listing utama TIDAK membawa dataURL foto (biar ringan) — hanya penanda
  // _adaFotoTemuan/_adaFotoPerbaikan. Isi foto sebenarnya di-fetch on-demand di bawah.
  const adaFotoT=!!t['_adaFotoTemuan']||!!t['Folder Foto'], adaFotoP=!!t['_adaFotoPerbaikan'];
  const beforeAfter=(adaFotoT||adaFotoP)?`<div style="display:flex;gap:10px;margin-bottom:12px" id="cf-beforeafter">
    <div style="flex:1;text-align:center">
      <div style="font-size:10px;font-weight:800;color:var(--muted);text-transform:uppercase;margin-bottom:4px">Before (Temuan)</div>
      <div id="cf-foto-before" style="aspect-ratio:1;background:var(--concrete);border-radius:9px;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:11px">${adaFotoT?'Memuat…':'Tidak ada'}</div>
    </div>
    <div style="flex:1;text-align:center">
      <div style="font-size:10px;font-weight:800;color:var(--muted);text-transform:uppercase;margin-bottom:4px">After (Perbaikan)</div>
      <div id="cf-foto-after" style="aspect-ratio:1;background:var(--concrete);border-radius:9px;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:11px">${adaFotoP?'Memuat…':'Belum ada'}</div>
    </div>
  </div>`:'';
  $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
    <h3>Rincian Temuan (Cloud) ${berulangBadge}</h3>
    <div style="font-size:12px;color:var(--muted);margin-bottom:10px">${esc(t['PU']||'')} — ${esc(t['Lokasi']||'')} · ${esc(t['Periode']||'')} · ${esc(t['Asesor']||'')}</div>
    <div style="font-size:11px;font-weight:800;color:var(--green);letter-spacing:.05em;margin-bottom:8px">A · HASIL TEMUAN</div>
    ${beforeAfter}
    <label class="field"><span class="lbl">Area Pemeriksaan</span><input class="input" id="cf-area" value="${esc(t['Area']||'')}"></label>
    <label class="field"><span class="lbl">Kategori 5R</span><select class="input" id="cf-kat">${katOpts}</select></label>
    <label class="field"><span class="lbl">Deskripsi Temuan</span><textarea class="input" id="cf-desk" style="min-height:60px">${esc(t['Deskripsi']||'')}</textarea></label>
    ${folderUrl?`<a href="${esc(folderUrl)}" target="_blank" class="btn btn-ghost btn-block btn-sm" style="margin-bottom:10px">Lihat Seluruh Foto pada Drive</a>`:'<p class="hint">Tidak terdapat folder foto.</p>'}
    <div style="font-size:11px;font-weight:800;color:var(--amber);letter-spacing:.05em;margin:14px 0 8px">B · TINDAK LANJUT</div>
    <label class="field"><span class="lbl">Penyebab (Root Cause)</span><select class="input" id="cf-penyebab">${penyebabOpts}</select></label>
    <label class="field"><span class="lbl">Saran Tindak Lanjut</span><textarea class="input" id="cf-saran" style="min-height:50px">${esc(t['Saran']||'')}</textarea></label>
    <label class="field"><span class="lbl">Target Penyelesaian</span><input class="input" id="cf-target" value="${esc(t['Target']||'')}"></label>
    <label class="field"><span class="lbl">Deskripsi Tindak Lanjut</span><textarea class="input" id="cf-deskp" style="min-height:50px">${esc(t['Deskripsi Perbaikan']||'')}</textarea></label>
    <label class="field"><span class="lbl">Tanggal Penyelesaian</span><input class="input" id="cf-tglp" type="date" value="${esc((t['Tgl Perbaikan']||'').slice(0,10))}"></label>
    <div style="font-size:11px;font-weight:800;color:var(--green-400);letter-spacing:.05em;margin:14px 0 8px">C · VERIFIKASI</div>
    <label class="field"><span class="lbl">Status</span><select class="input" id="cf-status">
      <option ${t['Status']==='Open'?'selected':''}>Open</option><option ${t['Status']==='Close'?'selected':''}>Close</option></select></label>
    <label class="field"><span class="lbl">Verifikator</span><input class="input" id="cf-verif" value="${esc(t['Verifikator']||'')}"></label>
    <button class="btn btn-ghost btn-block btn-sm" style="margin-bottom:8px" onclick="lihatRiwayatStatus('${esc(id)}')">Lihat Riwayat Perubahan Status</button>
    <div id="cf-standar-btn">${adaFotoP?`<button class="btn btn-ghost btn-block btn-sm" style="margin-bottom:8px" disabled>Memuat status foto standar…</button>`:''}</div>
    <div style="display:flex;gap:10px;margin-top:8px">
      <button class="btn btn-ghost" style="flex:1" onclick="closeModal()">Batalkan</button>
      <button class="btn btn-primary" style="flex:1" onclick="saveCloudFinding('${esc(id)}')">Simpan ke Google</button>
    </div>
  </div></div>`;
  if(adaFotoT||adaFotoP)loadCloudFindingPhotos(id,sudahStandar);
}
/* (P-perf) Fetch dataURL foto before/after untuk SATU temuan, terpisah dari listing utama */
async function loadCloudFindingPhotos(id,sudahStandar){
  try{
    const res=await fetch(SYNC_URL+'?action=findingPhotos&findingId='+encodeURIComponent(id)+'&secret='+encodeURIComponent(SYNC_SECRET));
    const out=await res.json();
    if(!out.ok)return;
    const t=_cloudFindingById(id);
    if(t){t['Foto Temuan (DataURL)']=out.foto||'';t['Foto Perbaikan (DataURL)']=out.fotoPerbaikan||'';}
    const before=$('#cf-foto-before'),after=$('#cf-foto-after'),btnWrap=$('#cf-standar-btn');
    if(before)before.outerHTML=out.foto?`<img id="cf-foto-before" src="${out.foto}" style="width:100%;border-radius:9px;border:1px solid var(--line);cursor:zoom-in" onclick="zoomFotoAcuan(this.src)">`:`<div id="cf-foto-before" style="aspect-ratio:1;background:var(--concrete);border-radius:9px;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:11px">Tidak ada</div>`;
    if(after)after.outerHTML=out.fotoPerbaikan?`<img id="cf-foto-after" src="${out.fotoPerbaikan}" style="width:100%;border-radius:9px;border:1px solid var(--line);cursor:zoom-in" onclick="zoomFotoAcuan(this.src)">`:`<div id="cf-foto-after" style="aspect-ratio:1;background:var(--concrete);border-radius:9px;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:11px">Belum ada</div>`;
    if(btnWrap){
      btnWrap.innerHTML=out.fotoPerbaikan?(sudahStandar
        ?`<button class="btn btn-ghost btn-block btn-sm" style="margin-bottom:8px;color:var(--red);border-color:#E6B0AA" onclick="unmarkAsStandard('${esc(id)}')">✕ Keluarkan dari Galeri Standar</button>`
        :`<button class="btn btn-amber btn-block btn-sm" style="margin-bottom:8px" onclick="markAsStandard('${esc(id)}')">📌 Tambahkan ke Galeri Foto Standar</button>`
      ):'';
    }
  }catch(e){/* foto gagal dimuat — form tetap bisa diedit tanpa foto */}
}
async function lihatRiwayatStatus(findingId){
  toast('Sedang mengambil riwayat status…');
  try{
    const res=await fetch(SYNC_URL+'?action=riwayatStatus&findingId='+encodeURIComponent(findingId)+'&secret='+encodeURIComponent(SYNC_SECRET));
    const out=await res.json();
    if(!out.ok){toast('Gagal mengambil riwayat: '+(out.error||'tidak diketahui'));return;}
    const riwayat=out.riwayat||[];
    $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
      <h3>Riwayat Perubahan Status</h3>
      <p class="hint">Jejak audit seluruh perubahan status pada temuan ini.</p>
      ${riwayat.length?riwayat.map(r=>`<div class="list-row"><div class="nm">
          <span style="color:var(--red)">${esc(r['Status Lama']||'—')}</span> → <span style="color:var(--green-400)">${esc(r['Status Baru']||'—')}</span>
          <div style="font-size:11px;color:var(--muted);font-weight:400">${esc(r['Diubah Oleh']||'Tidak diketahui')} · ${r['Waktu Perubahan']?new Date(r['Waktu Perubahan']).toLocaleString('id-ID'):''}</div>
        </div></div>`).join(''):'<div class="empty">Belum terdapat perubahan status yang tercatat.</div>'}
      <button class="btn btn-ghost btn-block" style="margin-top:10px" onclick="openCloudFinding('${esc(findingId)}')">‹ Kembali ke Rincian Temuan</button>
    </div></div>`;
  }catch(e){ toast('Gagal mengambil riwayat (periksa sinyal): '+e.message); }
}
async function saveCloudFinding(id){
  if(getAuth().role!=='admin'){toastError('Hanya administrator yang berwenang');return;}
  const payload={
    secret:SYNC_SECRET,type:'updateFinding',findingId:id,
    fields:{
      Area:$('#cf-area').value, Kategori:$('#cf-kat').value,
      Deskripsi:$('#cf-desk').value, Saran:$('#cf-saran').value,
      Target:$('#cf-target').value, 'Deskripsi Perbaikan':$('#cf-deskp').value,
      'Tgl Perbaikan':$('#cf-tglp').value, Status:$('#cf-status').value,
      Verifikator:$('#cf-verif').value
    }
  };
  toast('Sedang menyimpan ke Google…');
  try{
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify(payload)});
    const out=await res.json();
    if(out.ok){
      // update cache lokal
      const t=_cloudFindingById(id);
      if(t)Object.keys(payload.fields).forEach(k=>{t[k]=payload.fields[k];});
      closeModal();alert('Temuan berhasil disimpan ke Google.');renderDashboard();
    }else alert('GAGAL menyimpan.\n\nPenyebab: '+(out.error||'tidak diketahui'));
  }catch(e){alert('GAGAL menyimpan. Mohon periksa sinyal.\n\nRincian: '+e.message);}
}
/* (P6) Jadikan foto perbaikan (after) sebagai foto standar/acuan klausul — otomatis
   menaikkan versi config sehingga seluruh asesor menerima notifikasi pembaruan formulir
   (lewat checkRemoteConfig() yang sudah berjalan setiap kali aplikasi dibuka daring). */
async function markAsStandard(id){
  if(getAuth().role!=='admin'){toastError('Hanya administrator yang berwenang');return;}
  if(!confirm('Tambahkan foto perbaikan (after) pada temuan ini ke galeri foto standar/acuan untuk PU dan klausul yang sama? Foto akan tampil kepada asesor PU tersebut sebagai panduan penilaian berikutnya. Apabila galeri sudah berisi 3 foto, foto TERLAMA akan otomatis digantikan.'))return;
  toast('Sedang memproses…');
  try{
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({secret:SYNC_SECRET,type:'markAsStandard',findingId:id})});
    const out=await res.json();
    if(out.ok){
      const t=_cloudFindingById(id);if(t)t['Dijadikan Standar']='Ya';
      // sinkronkan juga cache config lokal admin supaya konsisten dengan versi baru di server
      if(out.configVersion)STORE.config.version=out.configVersion;
      saveStore();
      alert('BERHASIL\n\nFoto telah ditambahkan ke galeri standar untuk '+esc(out.pu||'')+' — '+esc(out.area||'')+' — '+esc(out.kategori||'')+'.'+(out.evicted?'\n\nFoto terlama pada galeri PU ini telah digantikan (galeri sudah penuh).':'')+'\n\nAsesor PU tersebut akan menerima pembaruan foto acuan ini saat aplikasi tersinkron berikutnya.');
      closeModal();renderDashboard();
    }else alert('GAGAL menjadikan foto sebagai standar.\n\nPenyebab: '+(out.error||'tidak diketahui'));
  }catch(e){alert('GAGAL memproses. Mohon periksa sinyal.\n\nRincian: '+e.message);}
}
/* (P-concern2) Batalkan status "Dijadikan Standar" — juga menghapus foto acuan
   terkait dari config (kalau belum ditimpa foto standar lain sejak saat itu). */
async function unmarkAsStandard(id){
  if(getAuth().role!=='admin'){toastError('Hanya administrator yang berwenang');return;}
  if(!confirm('Batalkan status foto standar pada temuan ini? Foto acuan untuk klausul ini akan dihapus dan formulir akan otomatis disinkronkan ulang.'))return;
  toast('Sedang memproses…');
  try{
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
      body:JSON.stringify({secret:SYNC_SECRET,type:'unmarkAsStandard',findingId:id})});
    const out=await res.json();
    if(out.ok){
      const t=_cloudFindingById(id);if(t)t['Dijadikan Standar']='Tidak';
      if(out.configVersion)STORE.config.version=out.configVersion;
      saveStore();
      alert('BERHASIL\n\nStatus foto standar telah dibatalkan. Seluruh asesor akan menerima pembaruan ini saat aplikasi tersinkron berikutnya.');
      closeModal();renderDashboard();
    }else alert('GAGAL membatalkan status.\n\nPenyebab: '+(out.error||'tidak diketahui'));
  }catch(e){alert('GAGAL memproses. Mohon periksa sinyal.\n\nRincian: '+e.message);}
}
/* ===== TEMUAN SAYA — inbox verifikasi untuk asesor =====
   Tim TL mengerjakan perbaikan & kirim status "Menunggu Verifikasi" (server memaksa
   status ini, TL tidak bisa langsung Close — lihat _paksaMenungguJikaTL di code.gs).
   Asesor pembuat lalu melihat foto before/after di sini dan SENDIRI yang memutuskan:
   Setujui (-> Close) atau Tolak (-> balik Open + wajib isi Catatan Verifikasi, TL
   akan merevisi). Dipanggil lewat action=verifyFinding/verifySafetyFinding (sudah
   ada di backend, divalidasi ulang di server: hanya pembuat temuan yang berwenang). */
let _mfFindings=null,_mfSafety=null;
let MF_FILTER='verif';
let _asrPending=0; // jumlah temuan menunggu verifikasi (badge informatif)

function renderTemuanSaya(){
  app().innerHTML=topbar('Temuan Saya','Pantau status tindak lanjut temuan Anda')+`
  <div class="wrap" id="mf-body"><div class="empty"><div class="ic">⏳</div>Memuat temuan Anda…</div></div>
  <div class="botbar"><button class="btn btn-primary btn-block" onclick="mfLeave()">‹ Beranda</button></div>`;
  loadMyFindings();
}
function mfLeave(){VIEW='home';render();}
async function loadMyFindings(){
  const b=$('#mf-body');if(!b)return;
  const auth=getAuth();
  if(!SYNC_URL){b.innerHTML='<div class="empty">Sinkronisasi belum diaktifkan.</div>';return;}
  if(!auth.username){b.innerHTML='<div class="empty">Sesi tidak valid — silakan keluar dan masuk kembali.</div>';return;}
  try{
    const [rf,rs]=await Promise.all([
      fetch(SYNC_URL+'?action=myFindings&username='+encodeURIComponent(auth.username)+'&secret='+encodeURIComponent(SYNC_SECRET)).then(r=>r.json()),
      fetch(SYNC_URL+'?action=mySafetyFindings&username='+encodeURIComponent(auth.username)+'&secret='+encodeURIComponent(SYNC_SECRET)).then(r=>r.json())
    ]);
    _mfFindings=(rf&&rf.ok&&rf.findings)||[];
    _mfSafety=(rs&&rs.ok&&rs.safety)||[];
    _asrPending=[..._mfFindings,..._mfSafety].filter(x=>(x['Status']||'')==='Menunggu Verifikasi').length;
    renderMyFindingsList();
  }catch(e){b.innerHTML=`<div class="empty"><div class="ic">⚠️</div>Gagal mengambil data. Periksa sinyal.<br><button class="btn btn-ghost btn-sm" style="margin-top:10px" onclick="loadMyFindings()">Coba Lagi</button></div>`;}
}
function mfId(x){return x['ID Temuan']||x['ID Safety'];}
function mfType(x){return x['ID Safety']?'safety':'temuan';}
function renderMyFindingsList(){
  const b=$('#mf-body');if(!b)return;
  const all=[..._mfFindings||[],...(_mfSafety||[])];
  let rows;
  if(MF_FILTER==='verif')rows=all.filter(x=>(x['Status']||'')==='Menunggu Verifikasi');
  else if(MF_FILTER==='open')rows=all.filter(x=>(x['Status']||'Open')==='Open');
  else if(MF_FILTER==='close')rows=all.filter(x=>(x['Status']||'')==='Close');
  else rows=all;
  const pend=all.filter(x=>(x['Status']||'')==='Menunggu Verifikasi').length;
  const tab=(k,label)=>`<button class="${MF_FILTER===k?'on':''}" style="color:${MF_FILTER===k?'#fff':'var(--muted)'};background:${MF_FILTER===k?'var(--green)':'transparent'}" onclick="MF_FILTER='${k}';renderMyFindingsList()">${label}</button>`;
  b.innerHTML=`<div class="card">
    <h2>Temuan yang Anda Buat</h2>
    <p class="hint">Tim Tindak Lanjut mengerjakan perbaikan lalu mengirim status <b>Menunggu Verifikasi</b> — giliran Anda cek foto before/after dan memutuskan Setujui atau Tolak langsung di sini.</p>
    <div class="seg" style="background:var(--concrete);margin:0">
      ${tab('verif','Menunggu Verifikasi'+(pend?` (${pend})`:''))}${tab('open','Terbuka')}${tab('close','Selesai')}
    </div>
  </div>
  ${rows.length?rows.map(x=>mfRow(x)).join(''):'<div class="empty"><div class="ic">✓</div>Tidak ada temuan pada kategori ini.</div>'}`;
}
function mfRow(x){
  const id=mfId(x), isSafety=mfType(x)==='safety';
  const st=x['Status']||'Open';
  const stc=st==='Close'?'var(--green-400)':st==='Menunggu Verifikasi'?'var(--amber)':'var(--red)';
  return `<div class="card" style="padding:14px">
    <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;flex-wrap:wrap">
      <span style="font-size:10px;font-weight:800;padding:2px 7px;border-radius:5px;color:#fff;background:${isSafety?'var(--red)':'var(--green-400)'}">${esc((x['Kategori']||'').toUpperCase())}</span>
      ${isSafety?'<span style="font-size:9px;font-weight:800;color:var(--muted)">SAFETY</span>':''}
      <span style="margin-left:auto;font-size:11px;font-weight:800;padding:3px 10px;border-radius:99px;color:#fff;background:${stc}">${esc(st)}</span>
    </div>
    <div style="font-weight:700;font-size:13px;margin-bottom:2px">${esc(x['PU']||'')} — ${esc(x['Lokasi']||'')}${x['Area']?' · '+esc(x['Area']):(x['Lokasi Titik']?' · '+esc(x['Lokasi Titik']):'')}</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:6px">${esc(x['Deskripsi']||'')}</div>
    ${x['Deskripsi Perbaikan']?`<div style="font-size:12px;background:#F7FAF8;border:1px solid var(--line);border-radius:8px;padding:8px;margin-bottom:6px"><b>Tindak lanjut Admin:</b> ${esc(x['Deskripsi Perbaikan'])}${x['Tgl Perbaikan']?`<br><span style="color:var(--muted)">Tgl: ${esc((x['Tgl Perbaikan']||'').slice(0,10))}</span>`:''}</div>`:''}
    ${(x['_adaFotoTemuan']||x['_adaFotoPerbaikan']||x['Folder Foto'])?`<button class="btn btn-ghost btn-sm btn-block" style="margin-bottom:8px" onclick="viewBeforeAfter('${esc(id)}',${isSafety})">Lihat Foto Before / After</button>`:''}
    ${st==='Menunggu Verifikasi'?`<div style="font-size:11px;color:var(--amber);font-weight:700;margin-bottom:8px">Tim TL sudah kerjakan perbaikan — cek foto lalu putuskan di bawah.</div>
      <div style="display:flex;gap:8px">
        <button class="btn btn-primary btn-sm" style="flex:1;background:var(--green-400)" onclick="mfApprove('${esc(id)}',${isSafety})">✓ Setujui</button>
        <button class="btn btn-ghost btn-sm" style="flex:1;color:var(--red)" onclick="mfReject('${esc(id)}',${isSafety})">✗ Tolak</button>
      </div>`:''}
    ${st==='Open'?`<div style="font-size:11px;color:var(--muted)">${x['Catatan Verifikasi']?'Dikembalikan — menunggu revisi. Alasan: '+esc(x['Catatan Verifikasi']):'Belum ditindaklanjuti.'}</div>`:''}
    ${st==='Close'?`<div style="font-size:11px;color:var(--green-400);margin-bottom:8px">Selesai & terverifikasi${x['Verifikator']?' oleh '+esc(x['Verifikator']):''}.</div>
      <button class="btn btn-ghost btn-sm btn-block" onclick="mfReject('${esc(id)}',${isSafety})">↺ Buka Kembali (Reopen)</button>`:''}
    <button class="btn btn-ghost btn-sm btn-block" style="margin-top:8px" onclick="lihatRiwayatStatus('${esc(id)}')">Riwayat Status</button>
  </div>`;
}
async function mfVerifyKirim(id,isSafety,fields){
  const auth=getAuth();
  try{
    const body={secret:SYNC_SECRET,type:isSafety?'verifySafetyFinding':'verifyFinding',
      [isSafety?'safetyId':'findingId']:id,username:auth.username||'',admin:false,fields};
    const res=await fetch(SYNC_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(body),redirect:'follow'});
    const out=await res.json();
    if(!out.ok){toastError(out.error||'Gagal mengirim keputusan');return;}
    toast('Tersimpan');
    loadMyFindings();
  }catch(e){toastError('Gagal mengirim — periksa sinyal');}
}
function mfApprove(id,isSafety){
  if(!confirm('Setujui perbaikan ini? Temuan akan ditutup (Close).'))return;
  const auth=getAuth();
  mfVerifyKirim(id,isSafety,{Status:'Close',Verifikator:auth.name||auth.username||''});
}
function mfReject(id,isSafety){
  const catatan=prompt('Perbaikan belum sesuai — jelaskan alasannya (wajib diisi, akan dibaca tim TL):');
  if(catatan===null)return;
  if(!catatan.trim()){toastError('Alasan wajib diisi');return;}
  mfVerifyKirim(id,isSafety,{Status:'Open','Catatan Verifikasi':catatan.trim(),Verifikator:''});
}
async function viewBeforeAfter(id,isSafety){
  toast('Mengambil foto…');
  try{
    const url=isSafety
      ? SYNC_URL+'?action=safetyPhotos&safetyId='+encodeURIComponent(id)+'&secret='+encodeURIComponent(SYNC_SECRET)
      : SYNC_URL+'?action=findingPhotos&findingId='+encodeURIComponent(id)+'&secret='+encodeURIComponent(SYNC_SECRET);
    const out=await(await fetch(url)).json();
    if(!out.ok){toastError('Gagal mengambil foto');return;}
    $('#modal-root').innerHTML=`<div class="modal-bg" onclick="if(event.target===this)closeModal()"><div class="modal">
      <h3>Foto Before / After</h3>
      ${_sebelumFotoHTML(out)}
      ${(out.fotoPerbaikanList&&out.fotoPerbaikanList.length)||out.fotoPerbaikan?_sesudahFotoHTML(out):'<p class="hint">Tim TL belum mengunggah foto perbaikan.</p>'}
      <button class="btn btn-ghost btn-block" style="margin-top:12px" onclick="closeModal()">Tutup</button>
    </div></div>`;
  }catch(e){toastError('Gagal mengambil foto');}
}
async function refreshAsrPending(){
  const auth=getAuth();
  if(!auth||auth.role!=='asesor'||!auth.username||!SYNC_URL)return;
  try{
    const [rf,rs]=await Promise.all([
      fetch(SYNC_URL+'?action=myFindings&username='+encodeURIComponent(auth.username)+'&secret='+encodeURIComponent(SYNC_SECRET)).then(r=>r.json()),
      fetch(SYNC_URL+'?action=mySafetyFindings&username='+encodeURIComponent(auth.username)+'&secret='+encodeURIComponent(SYNC_SECRET)).then(r=>r.json())
    ]);
    const f=(rf&&rf.ok&&rf.findings)||[];
    const s=(rs&&rs.ok&&rs.safety)||[];
    _asrPending=[...f,...s].filter(x=>(x['Status']||'')==='Menunggu Verifikasi').length;
    if(VIEW==='home')renderHome();
  }catch(e){}
}

function renderDashboard(){
  const auth=getAuth();
  let F=allFindings();
  // apply filters
  if(dashFilter.pu)F=F.filter(x=>x.pu===dashFilter.pu);
  if(dashFilter.periode)F=F.filter(x=>x.periode===dashFilter.periode);
  if(dashFilter.status)F=F.filter(x=>x.status===dashFilter.status);
  const pus=[...new Set(allFindings().map(x=>x.pu))];
  const periodes=[...new Set(allFindings().map(x=>x.periode).filter(Boolean))];

  const total=F.length, open=F.filter(x=>x.status==='Open').length, close=total-open;
  const pctClose=total?Math.round(close/total*100):0;

  // per PU
  const byPU={};F.forEach(x=>{byPU[x.pu]=byPU[x.pu]||{t:0,o:0,c:0};byPU[x.pu].t++;x.status==='Open'?byPU[x.pu].o++:byPU[x.pu].c++;});
  // per Area
  const byArea={};F.forEach(x=>{const k=x.pu+' · '+x.loc;byArea[k]=byArea[k]||{t:0,o:0,c:0,pic:x.asesor};byArea[k].t++;x.status==='Open'?byArea[k].o++:byArea[k].c++;});
  // per Assessor
  const byAsesor={};F.forEach(x=>{byAsesor[x.asesor]=byAsesor[x.asesor]||{t:0,o:0,c:0};byAsesor[x.asesor].t++;x.status==='Open'?byAsesor[x.asesor].o++:byAsesor[x.asesor].c++;});
  // per kategori 5R
  const by5R={};['Ringkas','Rapi','Resik','Rawat','Rajin'].forEach(k=>by5R[k]=0);F.forEach(x=>{if(by5R[x.kategori]!=null)by5R[x.kategori]++;});
  // per penyebab (root cause) — hanya yang telah diisi
  const byPenyebab={};F.forEach(x=>{if(x.penyebab){byPenyebab[x.penyebab]=(byPenyebab[x.penyebab]||0)+1;}});
  const jumlahBerulang=F.filter(x=>x.berulang==='Ya').length;

  app().innerHTML=topbar('Dashboard Temuan','Analisis 5R')+`
  <div class="wrap">
    ${SYNC_URL?`<div class="card" style="padding:10px">
      <div class="seg" style="background:var(--concrete);margin:0">
        <button class="${DASH_SRC==='local'?'on':''}" style="color:${DASH_SRC==='local'?'#fff':'var(--muted)'};background:${DASH_SRC==='local'?'var(--green)':'transparent'}" onclick="DASH_SRC='local';renderDashboard()">Perangkat Ini</button>
        <button class="${DASH_SRC==='cloud'?'on':''}" style="color:${DASH_SRC==='cloud'?'#fff':'var(--muted)'};background:${DASH_SRC==='cloud'?'var(--green)':'transparent'}" onclick="DASH_SRC='cloud';${_dashCloudData?'renderDashboard()':'loadDashCloud()'}">☁ Seluruh Asesor (Cloud)</button>
      </div>
    </div>`:''}
    <div class="card">
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <select class="input" style="flex:1;min-width:110px" onchange="dashFilter.pu=this.value;renderDashboard()">
          <option value="">Seluruh PU</option>${pus.map(p=>`<option ${p===dashFilter.pu?'selected':''}>${esc(p)}</option>`).join('')}</select>
        <select class="input" style="flex:1;min-width:110px" onchange="dashFilter.periode=this.value;renderDashboard()">
          <option value="">Seluruh Periode</option>${periodes.map(p=>`<option ${p===dashFilter.periode?'selected':''}>${esc(p)}</option>`).join('')}</select>
        <select class="input" style="flex:1;min-width:100px" onchange="dashFilter.status=this.value;renderDashboard()">
          <option value="">Seluruh Status</option><option ${dashFilter.status==='Open'?'selected':''}>Open</option><option ${dashFilter.status==='Close'?'selected':''}>Close</option></select>
      </div>
    </div>

    ${total===0?'<div class="empty"><div class="ic">📊</div>Belum terdapat data temuan.<br>'+(DASH_SRC==='cloud'?'Belum terdapat temuan yang tersinkron.':'Mohon selesaikan penilaian terlebih dahulu.')+'</div>':`
    <div style="display:flex;gap:8px;margin-bottom:14px">
      <div class="card" style="flex:1;text-align:center;margin:0;padding:16px">
        <div style="font-family:Archivo;font-weight:800;font-size:28px;color:var(--green)">${total}</div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">TEMUAN</div></div>
      <div class="card" style="flex:1;text-align:center;margin:0;padding:16px">
        <div style="font-family:Archivo;font-weight:800;font-size:28px;color:var(--red)">${open}</div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">TERBUKA</div></div>
      <div class="card" style="flex:1;text-align:center;margin:0;padding:16px">
        <div style="font-family:Archivo;font-weight:800;font-size:28px;color:var(--green-400)">${pctClose}%</div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">SELESAI</div></div>
    </div>

    ${jumlahBerulang>0?`<div class="card" style="background:#FEF9EC;border-color:#F5DFA0">
      <div style="display:flex;gap:10px;align-items:flex-start">
        <span style="font-size:18px">⚠️</span>
        <div><div style="font-weight:800;font-size:13px;margin-bottom:2px">${jumlahBerulang} Temuan Berulang</div>
        <div style="font-size:12px;color:var(--muted)">Kombinasi area dan kategori yang sama telah tercatat pada periode sebelumnya di lokasi yang sama — mengindikasikan perbaikan belum efektif.</div></div>
      </div></div>`:''}

    <div class="card"><h2>Status Terbuka terhadap Selesai</h2>${donutSVG(close,open)}</div>

    <div class="card"><h2>Temuan per Kategori 5R</h2>${barChart(by5R)}</div>

    <div class="card"><h2>Per Production Unit</h2>
      ${dashTable(byPU,['PU','Temuan','Open','Close','% Close'])}</div>

    <div class="card"><h2>Per Area / Zona</h2>
      ${dashTable(byArea,['Area','Temuan','Open','Close','% Close'])}</div>

    <div class="card"><h2>Per Asesor</h2>
      ${dashTable(byAsesor,['Assessor','Temuan','Open','Close','% Close'])}</div>

    ${Object.keys(byPenyebab).length?`<div class="card"><h2>Penyebab Utama (Root Cause)</h2>
      <p class="hint">Kategori penyebab yang dicatat asesor saat melengkapi temuan — membantu tindak lanjut yang mencegah temuan berulang, bukan sekadar perbaikan sesaat.</p>
      ${barChart(byPenyebab)}</div>`:''}

    ${DASH_SRC==='cloud'&&auth.role==='admin'?`<div class="card" style="background:#F4F8F5">
      <p class="hint" style="margin:0">Penutupan & tindak lanjut temuan dikerjakan di menu <b>Tindak Lanjut Temuan</b> (☰).</p>
    </div>`:''}

    <div class="card"><button class="btn btn-ghost btn-block" onclick="exportDashCSV()">Unduh Rekapitulasi (CSV)</button>${DASH_SRC==='cloud'?'<button class="btn btn-ghost btn-block" style="margin-top:8px" onclick="loadDashCloud()">Perbarui dari Google</button>':''}</div>
    `}
  </div>
  <div class="botbar"><button class="btn btn-primary btn-block" onclick="VIEW='home';render()">‹ Beranda</button></div>`;
}
function dashTable(obj,heads){
  const keys=Object.keys(obj);
  if(!keys.length)return '<p class="hint">Tidak ada data.</p>';
  return `<table class="rep"><thead><tr>${heads.map((h,i)=>`<th${i>0?' class="num"':''}>${h}</th>`).join('')}</tr></thead><tbody>
    ${keys.map(k=>{const v=obj[k];const pc=v.t?Math.round(v.c/v.t*100):0;
      return `<tr><td>${esc(k)}</td><td class="num">${v.t}</td><td class="num" style="color:var(--red)">${v.o}</td><td class="num" style="color:var(--green-400)">${v.c}</td><td class="num">${pc}%</td></tr>`;}).join('')}
  </tbody></table>`;
}
function donutSVG(close,open){
  const total=close+open;if(!total)return '';
  const pct=close/total;const r=60,c=2*Math.PI*r;const dash=pct*c;
  return `<div style="display:flex;align-items:center;gap:20px;justify-content:center">
    <svg viewBox="0 0 160 160" style="width:150px">
      <circle cx="80" cy="80" r="${r}" fill="none" stroke="#E6B0AA" stroke-width="22"/>
      <circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--green-400)" stroke-width="22"
        stroke-dasharray="${dash} ${c}" transform="rotate(-90 80 80)" stroke-linecap="round"/>
      <text x="80" y="74" text-anchor="middle" font-size="26" font-weight="800" font-family="Archivo" fill="var(--green)">${Math.round(pct*100)}%</text>
      <text x="80" y="96" text-anchor="middle" font-size="11" fill="#6B7A72">Close</text>
    </svg>
    <div style="font-size:13px">
      <div style="margin-bottom:6px"><span style="display:inline-block;width:12px;height:12px;background:var(--green-400);border-radius:3px;margin-right:6px"></span>Close: <b>${close}</b></div>
      <div><span style="display:inline-block;width:12px;height:12px;background:#E6B0AA;border-radius:3px;margin-right:6px"></span>Open: <b>${open}</b></div>
    </div></div>`;
}
function barChart(obj){
  const keys=Object.keys(obj);const max=Math.max(1,...keys.map(k=>obj[k]));
  const colors={Ringkas:'#1E7A5A',Rapi:'#2D7DD2',Resik:'#16A085',Rawat:'#8E44AD',Rajin:'#E8A317'};
  return `<div>${keys.map(k=>`<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px">
    <div style="width:64px;font-size:12px;font-weight:700">${k}</div>
    <div style="flex:1;background:#EEF1EE;border-radius:6px;height:22px;overflow:hidden">
      <div style="width:${obj[k]/max*100}%;height:100%;background:${colors[k]};border-radius:6px;min-width:${obj[k]?'24px':'0'};display:flex;align-items:center;justify-content:flex-end;padding-right:6px;color:#fff;font-size:11px;font-weight:700">${obj[k]||''}</div>
    </div></div>`).join('')}</div>`;
}
function exportDashCSV(){
  let F=allFindings();
  if(dashFilter.pu)F=F.filter(x=>x.pu===dashFilter.pu);
  if(dashFilter.periode)F=F.filter(x=>x.periode===dashFilter.periode);
  if(dashFilter.status)F=F.filter(x=>x.status===dashFilter.status);
  const head=['PU','Lokasi','Periode','Assessor','Area Pemeriksaan','Kategori','Deskripsi Temuan','Saran Tindak Lanjut','Target','Deskripsi Tindak Lanjut','Tgl Perbaikan','Status','Verifikator'];
  const rows=[head];
  F.forEach(x=>rows.push([x.pu,x.loc,x.periode,x.asesor,x.area,x.kategori,x.deskripsi,x.saran,x.target,x.deskPerbaikan,x.tglPerbaikan,x.status,x.verifikator]));
  const csv=rows.map(r=>r.map(c=>`"${String(c==null?'':c).replace(/"/g,'""')}"`).join(',')).join('\n');
  const blob=new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'});
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='Rekap_Temuan_5R.csv';a.click();
  toast('Rekapitulasi telah diunduh');
}

window.addEventListener('beforeunload',function(e){
  if(VIEW==='assess'&&DRAFT){
    const p=draftProgress(DRAFT);
    if(p.done>0&&p.done<p.total){e.preventDefault();e.returnValue='';}
  }
});
