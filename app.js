import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Geolocation } from '@capacitor/geolocation';
import { CapgoCompass } from '@capgo/capacitor-compass';
import { getQiblaBearing, getDistanceToKaabaKm } from './qibla.js';
import { getPrayerMode, setPrayerMode, previewMode } from './prayer-modes.js';
import './prayer-modes.css';
import { loadRamadan } from './ramadan.js';
import './extras.js';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const API_QURAN = 'https://api.alquran.cloud/v1';
const API_PRAYER = 'https://api.aladhan.com/v1';
const FULL_QURAN_URL = API_QURAN + '/quran/quran-uthmani';
const CACHE_NAME = 'alquran-offline-v1';
const isNative = Capacitor.isNativePlatform();
let surahList = [];
let currentAyahs = [];
let currentMode = 'surah';
let currentSurah = 1;
let currentJuz = 1;
let prayerLocation = null;
let prayerDays = [];
let nextPrayer = null;
let countdownTimer = null;
let compassHeading = null;
let compassListenerActive = false;
let compassNativeListener = null;
let compassWatchdog = null;
let deferredInstallPrompt = null;
let toastTimer = null;
let ayahFontSize = Number(localStorage.getItem('ayahFontSize') || 25);
let activeDhikrType = 'morning';
let quranDisplayMode = 'reading';
let selectedMushafAyah = null;
let bundledQuran = null;
let wakeLock = null;
let mushafPageIndex = 0;
let suppressNextRestore = false;

async function requestWakeLock() {
  if (!('wakeLock' in navigator) || wakeLock) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } catch {}
}
async function releaseWakeLock() {
  if (!wakeLock) return;
  try { await wakeLock.release(); } catch {}
  wakeLock = null;
}

function stopCompassListening() {
  if (!compassListenerActive) return;
  if (compassWatchdog) { clearTimeout(compassWatchdog); compassWatchdog = null; }
  if (isNative) {
    try { compassNativeListener?.remove?.(); } catch {}
    compassNativeListener = null;
    CapgoCompass.stopListening?.().catch(() => {});
  } else {
    window.removeEventListener('deviceorientationabsolute', onDeviceOrientation, true);
    window.removeEventListener('deviceorientation', onDeviceOrientation, true);
  }
  compassListenerActive = false;
  const btn = $('#compassBtn');
  if (btn) btn.textContent = 'تفعيل بوصلة الجهاز';
}

function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 2800);
}
function parseJSON(value, fallback) {
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
}
function safeText(node, value) { node.textContent = value ?? ''; }
function htmlNode(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function apiDate(date = new Date()) {
  return [String(date.getDate()).padStart(2,'0'), String(date.getMonth()+1).padStart(2,'0'), date.getFullYear()].join('-');
}
function localDateKey() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}
async function fetchJSON(url, { cache = true } = {}) {
  const request = new Request(url);
  if (cache && 'caches' in window) {
    try {
      const cached = await caches.match(request);
      if (cached) {
        const parsed = await cached.clone().json();
        // Revalidate in the background while online, but keep cached Qur'an available offline.
        fetch(request).then(r => {
          if (r.ok) caches.open(CACHE_NAME).then(c => c.put(request, r.clone()));
        }).catch(() => {});
        return parsed;
      }
    } catch {}
  }
  const response = await fetch(request);
  if (!response.ok) throw new Error('HTTP ' + response.status);
  if (cache && 'caches' in window) {
    try { await (await caches.open(CACHE_NAME)).put(request, response.clone()); } catch {}
  }
  return response.json();
}
async function cachedResponse(url) {
  if (!('caches' in window)) return null;
  try { return await caches.match(new Request(url)); } catch { return null; }
}
function navigate(page) {
  const prevPage = $('.page.active')?.id;
  if (prevPage === 'qibla' && page !== 'qibla') stopCompassListening();
  if (prevPage === 'quran' && page !== 'quran') releaseWakeLock();
  $$('.page').forEach(section => section.classList.toggle('active', section.id === page));
  $$('[data-page]').forEach(button => button.classList.toggle('active', button.dataset.page === page));
  window.scrollTo({ top: 0, behavior: 'smooth' });
  if (page === 'quran') {
    if (!surahList.length) loadSurahs();
    if (quranDisplayMode === 'reading') requestWakeLock();
  }
  if (page === 'adhkar') renderAdhkar(activeDhikrType);
  if (page === 'qibla') refreshQibla();
  if (page === 'settings') syncSettingsForm();
}
function setQuranMode(mode) {
  quranDisplayMode = mode === 'audio' ? 'audio' : 'reading';
  $('#quran').classList.toggle('mushaf-fullscreen', quranDisplayMode === 'reading');
  $('#mushafToolbar').classList.toggle('mushaf-controls-hidden', quranDisplayMode === 'reading');
  $('#quran').classList.toggle('audio-mode', quranDisplayMode === 'audio');
  $('#quranModeLabel').textContent = quranDisplayMode === 'audio' ? 'وضع الاستماع · القرآن المسموع' : 'وضع القراءة · المصحف الشريف';
  $('#surahPickerLabel').firstChild.textContent = quranDisplayMode === 'audio' ? 'اختر السورة للاستماع' : 'السورة';
  if (quranDisplayMode === 'reading' && currentAyahs.length) {
    const heading = currentMode === 'juz' ? 'الجزء ' + currentJuz : 'سُورَةُ ' + getSurahMetadata(currentSurah).name;
    renderAyahs(heading, 'المصحف الشريف', currentAyahs);
  }
}
function openQuranChoice() { $('#quranChoice').hidden = false; }
function closeQuranChoice() { $('#quranChoice').hidden = true; }
$$('[data-page]').forEach(button => button.addEventListener('click', () => {
  if (button.dataset.page === 'quran') { openQuranChoice(); return; }
  navigate(button.dataset.page);
}));
$('#closeQuranChoice').addEventListener('click', closeQuranChoice);
$('#quranChoice').addEventListener('click', event => { if (event.target === $('#quranChoice')) closeQuranChoice(); });
$('#changeQuranMode').addEventListener('click', openQuranChoice);
$('#chooseAudio').addEventListener('click', () => {
  setQuranMode('audio'); closeQuranChoice(); navigate('quran');
  $('.audio-panel').scrollIntoView({behavior:'smooth',block:'center'});
});
$('#chooseReading').addEventListener('click', () => {
  setQuranMode('reading'); closeQuranChoice(); navigate('quran');
});
if (window.Capacitor?.isNativePlatform?.()) App.addListener('backButton', () => {
  const tafsir = $('#tafsirBox');
  if (tafsir && !tafsir.hidden) { tafsir.hidden = true; return; }
  const choice = $('#quranChoice');
  if (choice && !choice.hidden) { choice.hidden = true; return; }
  const idxPanel = $('#mushafIndexPanel');
  if (idxPanel && !idxPanel.hidden) { idxPanel.hidden = true; return; }
  const searchRow = $('.search-row');
  if (searchRow && !searchRow.hidden && $('.page.active')?.id === 'quran') {
    searchRow.hidden = true; $('#searchResults').hidden = true; return;
  }
  if ($('.page.active')?.id !== 'home') navigate('home');
  else App.exitApp();
});
$$('.back').forEach(button => button.addEventListener('click', () => navigate('home')));
$('#settingsBtn').addEventListener('click', () => navigate('settings'));

function updateHomeDate() {
  $('#todayDate').textContent = new Intl.DateTimeFormat('ar-DZ', { weekday:'long', year:'numeric', month:'long', day:'numeric' }).format(new Date());
}
function getLastRead() { return parseJSON(localStorage.getItem('alquranLastRead'), null); }
function updateContinueButton() {
  const saved = getLastRead();
  $('#continueBtn').textContent = saved ? 'متابعة ' + (saved.surahName || 'القراءة') + (saved.printedPage ? ' — ص ' + saved.printedPage : ' — الآية ' + saved.ayahInSurah) + '  ←' : 'ابدأ قراءة القرآن  ←';
}
function saveLastRead(ayah) {
  const saved = {
    globalNumber: ayah.number,
    surahNumber: ayah.surah ? ayah.surah.number : currentSurah,
    surahName: ayah.surah ? ayah.surah.name : (surahList[currentSurah-1]?.name || ''),
    ayahInSurah: ayah.numberInSurah,
    printedPage: ayah.page || null,
    text: ayah.text,
    savedAt: Date.now()
  };
  localStorage.setItem('alquranLastRead', JSON.stringify(saved));
  updateContinueButton();
  toast('تم حفظ موضع القراءة');
}
function scrollToAyah(globalNumber) {
  requestAnimationFrame(() => {
    const pages = $$('#quranContent .mushaf-page');
    // Scanned Mushaf mode: locate the printed page containing globalNumber via data-ayahs
    const pageIndex = pages.findIndex(page => {
      try {
        const list = JSON.parse(page.dataset.ayahs || '[]');
        return list.some(item => Number(item[2]) === Number(globalNumber));
      } catch { return false; }
    });
    if (pageIndex >= 0) {
      showMushafPage(pageIndex, false);
      return;
    }
    const card = document.getElementById('ayah-' + globalNumber);
    if (!card) return;
    const cardPage = pages.findIndex(page => page.contains(card));
    if (cardPage >= 0 && cardPage !== mushafPageIndex) showMushafPage(cardPage, false);
    card.classList.add('active-ayah');
    requestAnimationFrame(() => card.scrollIntoView({ behavior:'smooth', block:'center' }));
  });
}
async function jumpToPrintedPage(printedPage) {
  const target = Number(printedPage);
  if (!Number.isInteger(target) || target < 1 || target > 604) {
    toast('أدخل رقم صفحة صحيح بين 1 و 604');
    return;
  }
  await loadBundledQuran();
  let foundSurah = 1;
  let foundAyahGlobal = 1;
  for (const surah of bundledQuran.surahs) {
    const match = surah.ayahs.find(a => Number(a.p) === target);
    if (match) { foundSurah = surah.n; foundAyahGlobal = match.g; break; }
  }
  setQuranMode('reading');
  navigate('quran');
  suppressNextRestore = true;
  if (!surahList.length) await loadSurahs();
  await loadSurah(foundSurah);
  scrollToAyah(foundAyahGlobal);
  const idxPanel = $('#mushafIndexPanel');
  if (idxPanel) idxPanel.hidden = true;
  toast('تم الانتقال إلى الصفحة ' + target);
}
window.alquranJumpToPage = jumpToPrintedPage;

$('#continueBtn').addEventListener('click', async () => {
  setQuranMode('reading'); navigate('quran');
  const saved = getLastRead();
  if (saved) {
    suppressNextRestore = true;
    await loadSurah(saved.surahNumber);
    scrollToAyah(saved.globalNumber);
  } else {
    await loadSurah(1);
  }
});

async function loadBundledQuran() {
  if (bundledQuran) return bundledQuran;
  const response = await fetch('./quran-offline.json', { cache: 'force-cache' });
  if (!response.ok) throw new Error('تعذر فتح ملف المصحف المضمّن');
  const payload = await response.json();
  const verseCount = (payload.surahs || []).reduce((total, surah) => total + (surah.ayahs || []).length, 0);
  if (payload.surahs?.length !== 114 || verseCount !== 6236) {
    throw new Error('ملف المصحف غير مكتمل');
  }
  bundledQuran = payload;
  return bundledQuran;
}
function localSurahMetadata(surah) {
  return {
    number: surah.n,
    name: surah.name,
    englishName: surah.en,
    englishNameTranslation: surah.translation,
    revelationType: surah.place,
    numberOfAyahs: surah.count
  };
}
function localAyah(surah, ayah) {
  return {
    number: ayah.g,
    numberInSurah: ayah.n,
    text: ayah.t,
    juz: ayah.j,
    page: ayah.p,
    sajda: ayah.s,
    surah: localSurahMetadata(surah)
  };
}
async function loadSurahs() {
  $('#quranContent').innerHTML = '<div class="loading">جارٍ فتح المصحف المحفوظ داخل التطبيق…</div>';
  try {
    await loadBundledQuran();
    surahList = bundledQuran.surahs.map(localSurahMetadata);
    $('#surahSelect').innerHTML = '';
    surahList.forEach(s => {
      const option = document.createElement('option');
      option.value = s.number;
      option.textContent = s.number + ' — ' + s.name + ' · ' + s.numberOfAyahs + ' آية';
      $('#surahSelect').append(option);
    });
    $('#juzSelect').innerHTML = '<option value="">اختر الجزء</option>';
    for (let i=1; i<=30; i++) {
      const option = document.createElement('option');
      option.value = i; option.textContent = 'الجزء ' + i;
      $('#juzSelect').append(option);
    }
    const last = getLastRead();
    await loadSurah(last?.surahNumber || 1);
    renderBookmarks();
    $('#offlineQuranStatus').textContent = 'المصحف كاملًا محفوظ داخل التطبيق — 114 سورة و6,236 آية.';
  } catch (error) {
    $('#quranContent').innerHTML = '<div class="loading">تعذر فتح ملف المصحف المضمّن. أعد تثبيت نسخة التطبيق الكاملة.</div>';
    toast('تعذر فتح المصحف المحفوظ داخل التطبيق');
  }
}

function getSurahMetadata(number) {
  return surahList.find(s => s.number === Number(number)) || { number:Number(number), name:'السورة ' + number, numberOfAyahs:0 };
}
async function getOfflineFullQuran() {
  const response = await cachedResponse(FULL_QURAN_URL);
  if (!response) return null;
  try { return await response.json(); } catch { return null; }
}
async function loadSurah(number) {
  const n = Number(number);
  if (!Number.isInteger(n) || n < 1 || n > 114) return;
  const playingAudio = $('#quranAudio');
  if (playingAudio && !playingAudio.paused) playingAudio.pause();
  currentMode = 'surah'; currentSurah = n;
  $('#surahSelect').value = String(n);
  $('#juzSelect').value = '';
  $('#quranContent').innerHTML = '<div class="loading">جارٍ تجهيز صفحات المصحف…</div>';
  try {
    await loadBundledQuran();
    const surah = bundledQuran.surahs.find(item => item.n === n);
    if (!surah) throw new Error('السورة غير موجودة في المصحف المضمّن');
    const metadata = localSurahMetadata(surah);
    currentAyahs = surah.ayahs.map(ayah => localAyah(surah, ayah));
    renderAyahs('سُورَةُ ' + metadata.name, metadata.englishNameTranslation || (metadata.revelationType === 'Meccan' ? 'مكية' : 'مدنية'), currentAyahs);
  } catch (error) {
    $('#quranContent').innerHTML = '<div class="loading">تعذر فتح السورة من المصحف المحفوظ داخل التطبيق.</div>';
  }
}

async function loadJuz(number) {
  const n = Number(number);
  if (!Number.isInteger(n) || n < 1 || n > 30) return;
  currentMode = 'juz'; currentJuz = n;
  $('#surahSelect').value = '';
  $('#juzSelect').value = String(n);
  $('#quranContent').innerHTML = '<div class="loading">جارٍ تجهيز الجزء من المصحف المحفوظ…</div>';
  try {
    await loadBundledQuran();
    currentAyahs = bundledQuran.surahs.flatMap(surah => surah.ayahs
      .filter(ayah => ayah.j === n)
      .map(ayah => localAyah(surah, ayah)));
    if (!currentAyahs.length) throw new Error('الجزء غير موجود');
    renderAyahs('الجزء ' + n, 'من المصحف الشريف', currentAyahs);
  } catch {
    $('#quranContent').innerHTML = '<div class="loading">تعذر فتح الجزء من المصحف المحفوظ داخل التطبيق.</div>';
  }
}

function renderAyahs(title, subtitle, ayahs) {
  const root = $('#quranContent');
  root.innerHTML = '';
  selectedMushafAyah = null;
  $('#mushafSelectionBar').hidden = true;

  // Group by the printed Madinah Mushaf page number from the Quran data.
  const groups = [];
  ayahs.forEach(ayah => {
    const pageNo = Number(ayah.page) || null;
    const last = groups[groups.length - 1];
    if (last && last.pageNo === pageNo) last.items.push(ayah);
    else groups.push({ pageNo, items:[ayah] });
  });

  mushafPageIndex = 0;
  groups.forEach((group, index) => {
    const page = htmlNode('article','mushaf-page mushaf-image-page');
    page.dataset.printedPage = group.pageNo || '';
    const firstAyah = group.items[0];
    page.dataset.ayahs = JSON.stringify(group.items.map(a => [a.surah?.number || currentSurah, a.numberInSurah, a.number]));
    const lastAyah = group.items[group.items.length - 1];
    const surahLabel = firstAyah.surah?.name || getSurahMetadata(currentSurah).name;

    const header = htmlNode('div','mushaf-image-header');
    header.append(htmlNode('span','mushaf-image-surah','سورة ' + surahLabel));
    header.append(htmlNode('span','mushaf-image-range','الآيات ' + firstAyah.numberInSurah + ' – ' + lastAyah.numberInSurah));
    page.append(header);

    if (group.pageNo && group.pageNo >= 1 && group.pageNo <= 604) {
      const imageFrame = htmlNode('div','mushaf-scan-frame');
      const image = htmlNode('img','mushaf-scan');
      const pageFile = group.pageNo + '.png';
      image.src = './mushaf/' + pageFile;
      image.alt = 'صورة الصفحة ' + group.pageNo + ' من مصحف المدينة النبوية، رواية حفص';
      image.loading = index === 0 ? 'eager' : 'lazy';
      image.decoding = 'async';
      let scale=1,x=0,y=0,pinch=null,drag=null;
      const apply=()=>{const w=image.offsetWidth,h=image.offsetHeight;x=Math.min(0,Math.max(w*(1-scale),x));y=Math.min(0,Math.max(h*(1-scale),y));image.style.transformOrigin='0 0';image.style.transform=`translate(${x}px,${y}px) scale(${scale})`;imageFrame.classList.toggle('mushaf-scan-zoom',scale>1.02);};
      const two=t=>({d:Math.hypot(t[0].clientX-t[1].clientX,t[0].clientY-t[1].clientY),x:(t[0].clientX+t[1].clientX)/2,y:(t[0].clientY+t[1].clientY)/2});
      image.style.touchAction='none';
      image.addEventListener('touchstart',e=>{const t=e.touches;
        if(t.length===2){e.preventDefault();drag=null;const m=two(t),r=image.getBoundingClientRect();pinch={d:m.d,scale,bx:r.left-x,by:r.top-y,cx:(m.x-r.left)/scale,cy:(m.y-r.top)/scale};}
        else if(scale>1.02)drag={x:t[0].clientX-x,y:t[0].clientY-y};},{passive:false});
      image.addEventListener('touchmove',e=>{const t=e.touches;
        if(t.length===2&&pinch){e.preventDefault();const m=two(t);scale=Math.max(1,Math.min(4,pinch.scale*m.d/pinch.d));x=m.x-pinch.bx-pinch.cx*scale;y=m.y-pinch.by-pinch.cy*scale;apply();}
        else if(t.length===1&&drag){e.preventDefault();x=t[0].clientX-drag.x;y=t[0].clientY-drag.y;apply();}},{passive:false});
      image.addEventListener('touchend',e=>{if(e.touches.length<2)pinch=null;drag=null;if(scale<=1.02){scale=1;x=y=0;apply();}});
      image.addEventListener('dblclick',e=>{const r=image.getBoundingClientRect();if(scale>1.02){scale=1;x=y=0;}else{scale=2;x=r.left-e.clientX;y=r.top-e.clientY;}apply();});
      image.addEventListener('error', () => {
        imageFrame.classList.add('mushaf-scan-error');
        const fallback = htmlNode('div','mushaf-fallback-text');
        fallback.append(htmlNode('p','','تعذر عرض صورة الصفحة المضمّنة. يمكنك قراءة نص الآيات التالي:'));
        group.items.forEach(ayah => {
          const line = htmlNode('p','',ayah.text + ' ۞ ' + ayah.numberInSurah);
          fallback.append(line);
        });
        imageFrame.replaceChildren(fallback);
      }, { once:true });
      imageFrame.append(image);
      page.append(imageFrame);
    } else {
      const fallback = htmlNode('div','mushaf-fallback-text');
      group.items.forEach(ayah => fallback.append(htmlNode('p','',ayah.text + ' ۞ ' + ayah.numberInSurah)));
      page.append(fallback);
    }

    page.append(htmlNode('div','mushaf-image-footer','مصحف المدينة النبوية · الصفحة ' + (group.pageNo || (index + 1)) + ' من 604'));
    root.append(page);
  });

  const savedPages = parseJSON(localStorage.getItem('alquranMushafPages'), {});
  const pageKey = currentMode === 'juz' ? 'juz-' + currentJuz : String(currentSurah);
  const restorePage = suppressNextRestore ? 0 : Number(savedPages[pageKey] || 0);
  suppressNextRestore = false;
  showMushafPage(Math.max(0, Math.min(restorePage, groups.length - 1)), false);
  root.style.setProperty('--ayah-font',ayahFontSize+'px');
  renderBookmarks();
  $('#quran').classList.toggle('mushaf-fullscreen', quranDisplayMode === 'reading');
  $('#mushafToolbar').classList.add('mushaf-controls-hidden');
}
function showMushafPage(index, animate = true) {
  const pages = $$('#quranContent .mushaf-page');
  if (!pages.length) return;
  const previousIndex = mushafPageIndex;
  const nextIndex = Math.max(0, Math.min(Number(index) || 0, pages.length - 1));
  mushafPageIndex = nextIndex;
  pages.forEach((page, i) => {
    page.hidden = i !== nextIndex;
    page.classList.remove('page-turn-forward','page-turn-back');
    if (animate && i === nextIndex && nextIndex !== previousIndex) page.classList.add(nextIndex > previousIndex ? 'page-turn-forward' : 'page-turn-back');
  });
  const printed = pages[nextIndex]?.dataset.printedPage;
  $('#mushafPageCounter').textContent = printed ? 'ص ' + printed + ' / 604' : 'صفحة ' + (nextIndex + 1) + ' / ' + pages.length;
  const savedPages = parseJSON(localStorage.getItem('alquranMushafPages'), {});
  const pageKey = currentMode === 'juz' ? 'juz-' + currentJuz : String(currentSurah);
  savedPages[pageKey] = nextIndex;
  localStorage.setItem('alquranMushafPages', JSON.stringify(savedPages));
  const jumpInput = $('#mushafPageJump');
  if (jumpInput && printed) jumpInput.value = printed;
  $('#mushafPrevPage').disabled = nextIndex === 0;
  $('#mushafNextPage').disabled = nextIndex === pages.length - 1 && (currentMode !== 'surah' || currentSurah === 114);
  $('#quranContent').scrollIntoView({behavior:'smooth',block:'start'});
}
$('#mushafBackBtn')?.addEventListener('click', () => navigate('home'));
$('#mushafPageJumpBtn')?.addEventListener('click', () => jumpToPrintedPage($('#mushafPageJump')?.value));
$('#mushafPageJump')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') jumpToPrintedPage(e.target.value); });
$('#mushafMenuButton').addEventListener('click', event => { event.stopPropagation(); $('#mushafToolbar').classList.toggle('mushaf-controls-hidden'); });
$('#mushafToolbar').addEventListener('click', event => event.stopPropagation());
$('#mushafIndexPanel').addEventListener('click', event => event.stopPropagation());
$('#quranContent').addEventListener('click', event => {
  if (quranDisplayMode !== 'reading' || event.target.closest('button,select,input,label')) return;
  $('#mushafToolbar').classList.toggle('mushaf-controls-hidden');
});
$('#mushafPrevPage').addEventListener('click', () => {
  if (mushafPageIndex > 0) { const next = mushafPageIndex - 1; showMushafPage(next); }
});
$('#mushafNextPage').addEventListener('click', () => {
  const next = mushafPageIndex + 1; if (next < $$('#quranContent .mushaf-page').length) showMushafPage(next);
  else if (currentMode === 'surah' && currentSurah < 114) loadSurah(currentSurah + 1);
});

// Real page navigation: horizontal swipe follows the printed Mushaf direction.
// Save the page so reopening the reader returns to the same place.
let mushafTouchStartX = null;
let mushafTouchStartY = null;
const MUSHAF_SWIPE_THRESHOLD = 48;
$('#quranContent').addEventListener('touchstart', event => {
  if (event.touches.length !== 1 || event.target.closest('.mushaf-scan-zoom')) { mushafTouchStartX = null; return; }
  mushafTouchStartX = event.touches[0].clientX;
  mushafTouchStartY = event.touches[0].clientY;
}, { passive: true });
$('#quranContent').addEventListener('touchend', event => {
  if (mushafTouchStartX === null || !event.changedTouches.length) return;
  const dx = event.changedTouches[0].clientX - mushafTouchStartX;
  const dy = event.changedTouches[0].clientY - mushafTouchStartY;
  mushafTouchStartX = mushafTouchStartY = null;
  if (Math.abs(dx) < MUSHAF_SWIPE_THRESHOLD || Math.abs(dx) < Math.abs(dy) * 1.25) return;
  // Arabic (RTL) book: dragging the page to the right turns to the next one.
  $(dx > 0 ? '#mushafNextPage' : '#mushafPrevPage').click();
}, { passive: true });

$('#mushafSearchToggle').addEventListener('click', () => {
  const row = $('.search-row'); row.hidden = !row.hidden;
  if (!row.hidden) $('#quranSearch').focus();
});
$('#mushafIndexToggle').addEventListener('click', () => {
  const panel = $('#mushafIndexPanel'); panel.hidden = !panel.hidden;
  if (!panel.hidden) panel.scrollIntoView({behavior:'smooth',block:'nearest'});
});
$('#mushafBookmarkToggle').addEventListener('click', () => {
  const activePage = $('#quranContent .mushaf-page:not([hidden])');
  const ayahsList = parseJSON(activePage?.dataset.ayahs, []);
  if (!ayahsList.length) { $('.saved-section')?.scrollIntoView({behavior:'smooth',block:'start'}); return; }
  const firstGlobal = ayahsList[0][2];
  const ayah = currentAyahs.find(item => Number(item.number) === Number(firstGlobal));
  if (!ayah) return;
  saveLastRead(ayah);
  toggleBookmark(ayah);
});
$('#quranContent').addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (button) {
    const ayah = currentAyahs.find(item => Number(item.number) === Number(button.dataset.number));
    if (!ayah) return;
    if (button.dataset.action === 'bookmark') toggleBookmark(ayah);
    if (button.dataset.action === 'read') saveLastRead(ayah);
    return;
  }
  const verse = event.target.closest('.mushaf-ayah');
  if (!verse) return;
  selectedMushafAyah = currentAyahs.find(item => Number(item.number) === Number(verse.dataset.globalNumber)) || null;
  if (!selectedMushafAyah) return;
  $$('.mushaf-ayah.selected').forEach(node => node.classList.remove('selected'));
  verse.classList.add('selected');
  $('#selectedAyahLabel').textContent = 'سورة ' + (selectedMushafAyah.surah?.name || getSurahMetadata(currentSurah).name) + ' · الآية ' + selectedMushafAyah.numberInSurah;
  $('#saveSelectedBookmark').textContent = isBookmarked(selectedMushafAyah.number) ? '★ إزالة العلامة' : '☆ حفظ الآية';
  $('#mushafSelectionBar').hidden = false;
});
$('#saveSelectedPosition').addEventListener('click', () => { if (selectedMushafAyah) saveLastRead(selectedMushafAyah); });
$('#saveSelectedBookmark').addEventListener('click', () => {
  if (!selectedMushafAyah) return;
  toggleBookmark(selectedMushafAyah);
  $('#saveSelectedBookmark').textContent = isBookmarked(selectedMushafAyah.number) ? '★ إزالة العلامة' : '☆ حفظ الآية';
});
$('#surahSelect').addEventListener('change', event => loadSurah(event.target.value));
$('#juzSelect').addEventListener('change', event => { if (event.target.value) loadJuz(event.target.value); });
$('#prevSurah').addEventListener('click', () => loadSurah(Math.max(1,currentSurah-1)));
$('#nextSurah').addEventListener('click', () => loadSurah(Math.min(114,currentSurah+1)));
$('#lastReadBtn').addEventListener('click', async () => {
  const saved = getLastRead();
  if (!saved) { toast('لم تحفظ موضع قراءة بعد'); return; }
  await loadSurah(saved.surahNumber); scrollToAyah(saved.globalNumber);
});
$('#fontDown').addEventListener('click', () => changeAyahFont(-2));
$('#fontUp').addEventListener('click', () => changeAyahFont(2));
function changeAyahFont(amount) {
  ayahFontSize = Math.max(19, Math.min(38, ayahFontSize + amount));
  localStorage.setItem('ayahFontSize', String(ayahFontSize));
  $('#quranContent').style.setProperty('--ayah-font', ayahFontSize + 'px');
  $$('.ayah-text, .mushaf-text').forEach(node => node.style.setProperty('--ayah-font', ayahFontSize + 'px'));
}

function getBookmarks() { return parseJSON(localStorage.getItem('alquranBookmarks'), []); }
function isBookmarked(globalNumber) { return getBookmarks().some(item => Number(item.globalNumber) === Number(globalNumber)); }
function toggleBookmark(ayah) {
  const saved = getBookmarks();
  const index = saved.findIndex(item => Number(item.globalNumber) === Number(ayah.number));
  if (index >= 0) { saved.splice(index,1); toast('أزيلت العلامة المحفوظة'); }
  else {
    saved.unshift({
      globalNumber: ayah.number,
      surahNumber: ayah.surah?.number || currentSurah,
      surahName: ayah.surah?.name || getSurahMetadata(currentSurah).name,
      ayahInSurah: ayah.numberInSurah,
      text: ayah.text
    });
    toast('حُفظت الآية في علاماتك');
  }
  localStorage.setItem('alquranBookmarks', JSON.stringify(saved.slice(0,100)));
  if (currentMode === 'surah' || currentMode === 'juz') {
    const card = document.getElementById('ayah-' + ayah.number);
    const button = card?.querySelector('[data-action="bookmark"]');
    if (button) button.textContent = isBookmarked(ayah.number) ? '★ محفوظة' : '☆ حفظ الآية';
  }
  renderBookmarks();
}
function renderBookmarks() {
  const list = $('#bookmarksList');
  if (!list) return;
  const saved = getBookmarks();
  $('#bookmarkCount').textContent = saved.length + ' موضع';
  list.innerHTML = '';
  if (!saved.length) { list.append(htmlNode('p','empty-state','لم تحفظ أي آية بعد. استخدم زر «حفظ الآية» أثناء القراءة.')); return; }
  saved.forEach(item => {
    const card = htmlNode('article','bookmark-item');
    card.append(htmlNode('small','', 'سورة ' + item.surahName + ' · الآية ' + item.ayahInSurah));
    card.append(htmlNode('p','',item.text));
    const open = htmlNode('button','','فتح الموضع');
    open.addEventListener('click',async()=>{ navigate('quran'); await loadSurah(item.surahNumber); scrollToAyah(item.globalNumber); });
    const remove = htmlNode('button','','إزالة العلامة');
    remove.addEventListener('click',()=>{const next=getBookmarks().filter(x=>x.globalNumber!==item.globalNumber);localStorage.setItem('alquranBookmarks',JSON.stringify(next));renderBookmarks();});
    const row=htmlNode('div','ayah-actions'); row.append(open,remove); card.append(row); list.append(card);
  });
}

const savedReciter = localStorage.getItem('preferredReciter');
if (savedReciter && $('#reciterSelect')?.querySelector(`option[value="${savedReciter}"]`)) {
  $('#reciterSelect').value = savedReciter;
}
if ($('#autoNextSurah')) {
  $('#autoNextSurah').checked = localStorage.getItem('autoNextSurah') !== 'false';
  $('#autoNextSurah').addEventListener('change', (e) => localStorage.setItem('autoNextSurah', String(e.target.checked)));
}
function updateAudioMetadata() {
  const surah = getSurahMetadata(currentSurah);
  const reciterSelect = $('#reciterSelect');
  const reciterName = reciterSelect.options[reciterSelect.selectedIndex]?.text || '';
  const nowEl = $('#audioNowPlaying');
  if (nowEl) nowEl.textContent = `سورة ${surah.name || currentSurah} · ${reciterName}`;
  if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `سورة ${surah.name || currentSurah}`,
        artist: reciterName,
        album: 'القرآن الكريم',
        artwork: [{ src: './alquran-app-icon-512.png', sizes: '512x512', type: 'image/png' }]
      });
    } catch {}
  }
}
async function playCurrentSurah() {
  const reciter = $('#reciterSelect').value;
  const url = 'https://cdn.islamic.network/quran/audio-surah/128/' + reciter + '/' + currentSurah + '.mp3';
  const audio = $('#quranAudio');
  if (audio.ended) audio.currentTime = 0;
  if (audio.dataset.url !== url) {
    const saved = await window.caches?.match(url).catch(() => null);
    audio.src = saved ? URL.createObjectURL(await saved.blob()) : url;
    audio.dataset.url = url;
  }
  updateAudioMetadata();
  try { await audio.play(); $('#audioStatus').textContent = 'تلاوة السورة بصوت القارئ المختار.'; }
  catch { $('#audioStatus').textContent = 'تعذر تشغيل التلاوة. تحقق من اتصال الإنترنت واضغط تشغيل من مشغل الصوت.'; }
}
$('#playSurahBtn').addEventListener('click', async () => {
  const reciter = $('#reciterSelect').value;
  const url = 'https://cdn.islamic.network/quran/audio-surah/128/' + reciter + '/' + currentSurah + '.mp3';
  const audio = $('#quranAudio');
  if (audio.dataset.url === url && !audio.paused) { audio.pause(); return; }
  await playCurrentSurah();
});
const downloadButton = htmlNode('button','soft-btn','⬇ تحميل السورة');
downloadButton.type = 'button';
downloadButton.onclick = () => saveOffline('https://cdn.islamic.network/quran/audio-surah/128/' + $('#reciterSelect').value + '/' + currentSurah + '.mp3', 'التلاوة');
$('#playSurahBtn').after(downloadButton);
$('#quranAudio').addEventListener('play', () => { $('#playSurahBtn').textContent = 'Ⅱ إيقاف مؤقت'; updateAudioMetadata(); });
$('#quranAudio').addEventListener('pause', () => { $('#playSurahBtn').textContent = '▶ متابعة التلاوة'; });
$('#quranAudio').addEventListener('ended', async () => {
  if ($('#autoNextSurah')?.checked && currentSurah < 114) {
    await loadSurah(currentSurah + 1);
    await playCurrentSurah();
  }
});
$('#reciterSelect').addEventListener('change', () => {
  localStorage.setItem('preferredReciter', $('#reciterSelect').value);
  const audio = $('#quranAudio');
  if (!audio.paused) { audio.pause(); $('#audioStatus').textContent='تم تغيير القارئ. اضغط تشغيل لبدء التلاوة بالقارئ الجديد.'; }
  updateAudioMetadata();
});
$('#quranAudio').addEventListener('error', () => { $('#audioStatus').textContent = 'تعذر تحميل الصوت حاليًا. جرّب قارئًا آخر أو أعد المحاولة.'; });

async function saveOffline(url, label) {
  if (!('caches' in window)) { toast('التخزين دون اتصال غير مدعوم في هذا المتصفح'); return; }
  const button = document.activeElement;
  if (button) button.disabled = true;
  toast('جارٍ تنزيل ' + label + '…');
  try {
    const request = new Request(url);
    const response = await fetch(request);
    if (!response.ok) throw new Error('تعذر التنزيل');
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, response.clone());
    toast('تم حفظ ' + label + ' على هذا الجهاز');
  } catch {
    toast('تعذر التنزيل. تحقق من الإنترنت ومساحة الجهاز.');
  } finally { if (button) button.disabled = false; }
}
// The complete Quran is bundled with the app; no manual download is needed.

function normalizeArabic(value) {
  return (value || '').toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED]/g,'')
    .replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه')
    .replace(/[\sـ]/g,'');
}
$('#searchBtn').addEventListener('click', runQuranSearch);
$('#quranSearch').addEventListener('keydown', event => { if(event.key==='Enter') runQuranSearch(); });
async function runQuranSearch() {
  const query = $('#quranSearch').value.trim();
  const panel = $('#searchResults');
  if (!query) { toast('اكتب كلمة أو عبارة للبحث'); return; }
  panel.hidden = false; panel.innerHTML = '<p class="empty-state">جارٍ البحث في القرآن…</p>';
  try {
    let matches = [];
    if ($('#searchScope').value === 'current') {
      matches = currentAyahs.filter(a => normalizeArabic(a.text).includes(normalizeArabic(query))).map(a => ({...a,surah:a.surah || getSurahMetadata(currentSurah)}));
    } else {
      await loadBundledQuran();
      matches = bundledQuran.surahs.flatMap(surah => surah.ayahs
        .map(ayah => localAyah(surah, ayah)))
        .filter(ayah => normalizeArabic(ayah.text).includes(normalizeArabic(query)));
    }
    panel.innerHTML = '';
    if (!matches.length) { panel.append(htmlNode('p','empty-state','لم نعثر على نتائج مطابقة.')); return; }
    panel.append(htmlNode('p','small-note','نتائج البحث: ' + matches.length));
    matches.slice(0,60).forEach(match => {
      const button = htmlNode('button','search-result');
      button.append(htmlNode('span','',match.text));
      button.append(htmlNode('small','', 'سورة ' + (match.surah?.name || '—') + ' · الآية ' + match.numberInSurah));
      button.addEventListener('click',async()=>{ await loadSurah(match.surah.number); scrollToAyah(match.number); panel.hidden=true; });
      panel.append(button);
    });
  } catch { panel.innerHTML = ''; panel.append(htmlNode('p','empty-state','تعذر تنفيذ البحث الآن. حاول مرة أخرى عند توفر الإنترنت.')); }
}

const commonMorning = [
  {text:'أَعُوذُ بِاللَّهِ مِنَ الشَّيْطَانِ الرَّجِيمِ. اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ لَهُ مَا فِي السَّمَاوَاتِ وَمَا فِي الْأَرْضِ مَنْ ذَا الَّذِي يَشْفَعُ عِنْدَهُ إِلَّا بِإِذْنِهِ يَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ وَلَا يُحِيطُونَ بِشَيْءٍ مِنْ عِلْمِهِ إِلَّا بِمَا شَاءَ وَسِعَ كُرْسِيُّهُ السَّمَاوَاتِ وَالْأَرْضَ وَلَا يَئُودُهُ حِفْظُهُمَا وَهُوَ الْعَلِيُّ الْعَظِيمُ.',count:1,ref:'آية الكرسي · البقرة: 255'},
  {text:'قُلْ هُوَ اللَّهُ أَحَدٌ ۝ اللَّهُ الصَّمَدُ ۝ لَمْ يَلِدْ وَلَمْ يُولَدْ ۝ وَلَمْ يَكُنْ لَهُ كُفُوًا أَحَدٌ.',count:3,ref:'سورة الإخلاص'},
  {text:'قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ ۝ مِنْ شَرِّ مَا خَلَقَ ۝ وَمِنْ شَرِّ غَاسِقٍ إِذَا وَقَبَ ۝ وَمِنْ شَرِّ النَّفَّاثَاتِ فِي الْعُقَدِ ۝ وَمِنْ شَرِّ حَاسِدٍ إِذَا حَسَدَ.',count:3,ref:'سورة الفلق'},
  {text:'قُلْ أَعُوذُ بِرَبِّ النَّاسِ ۝ مَلِكِ النَّاسِ ۝ إِلَٰهِ النَّاسِ ۝ مِنْ شَرِّ الْوَسْوَاسِ الْخَنَّاسِ ۝ الَّذِي يُوَسْوِسُ فِي صُدُورِ النَّاسِ ۝ مِنَ الْجِنَّةِ وَالنَّاسِ.',count:3,ref:'سورة الناس'},
  {text:'أَصْبَحْنَا وَأَصْبَحَ الْمُلْكُ لِلَّهِ، وَالْحَمْدُ لِلَّهِ، لَا إِلَٰهَ إِلَّا اللَّهُ وَحْدَهُ لَا شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ. رَبِّ أَسْأَلُكَ خَيْرَ مَا فِي هَذَا الْيَوْمِ وَخَيْرَ مَا بَعْدَهُ، وَأَعُوذُ بِكَ مِنْ شَرِّ مَا فِي هَذَا الْيَوْمِ وَشَرِّ مَا بَعْدَهُ. رَبِّ أَعُوذُ بِكَ مِنَ الْكَسَلِ وَسُوءِ الْكِبَرِ، رَبِّ أَعُوذُ بِكَ مِنْ عَذَابٍ فِي النَّارِ وَعَذَابٍ فِي الْقَبْرِ.',count:1,ref:'صحيح مسلم · 2723'},
  {text:'اللَّهُمَّ بِكَ أَصْبَحْنَا، وَبِكَ أَمْسَيْنَا، وَبِكَ نَحْيَا، وَبِكَ نَمُوتُ، وَإِلَيْكَ النُّشُورُ.',count:1,ref:'سنن الترمذي · 3391'},
  {text:'اللَّهُمَّ أَنْتَ رَبِّي لَا إِلَٰهَ إِلَّا أَنْتَ، خَلَقْتَنِي وَأَنَا عَبْدُكَ، وَأَنَا عَلَى عَهْدِكَ وَوَعْدِكَ مَا اسْتَطَعْتُ، أَعُوذُ بِكَ مِنْ شَرِّ مَا صَنَعْتُ، أَبُوءُ لَكَ بِنِعْمَتِكَ عَلَيَّ، وَأَبُوءُ بِذَنْبِي فَاغْفِرْ لِي، فَإِنَّهُ لَا يَغْفِرُ الذُّنُوبَ إِلَّا أَنْتَ.',count:1,ref:'سيد الاستغفار · صحيح البخاري'},
  {text:'رَضِيتُ بِاللَّهِ رَبًّا، وَبِالْإِسْلَامِ دِينًا، وَبِمُحَمَّدٍ ﷺ نَبِيًّا.',count:3,ref:'سنن أبي داود · 5072'},
  {text:'بِسْمِ اللَّهِ الَّذِي لَا يَضُرُّ مَعَ اسْمِهِ شَيْءٌ فِي الْأَرْضِ وَلَا فِي السَّمَاءِ وَهُوَ السَّمِيعُ الْعَلِيمُ.',count:3,ref:'سنن أبي داود · 5088'},
  {text:'سُبْحَانَ اللَّهِ وَبِحَمْدِهِ.',count:100,ref:'صحيح مسلم · 2692'},
  {text:'لَا إِلَٰهَ إِلَّا اللَّهُ وَحْدَهُ لَا شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ.',count:10,ref:'صحيح البخاري · 3293'},
  {text:'اللَّهُمَّ صَلِّ وَسَلِّمْ عَلَى نَبِيِّنَا مُحَمَّدٍ.',count:10,ref:'الصلاة على النبي ﷺ'}
];
const commonEvening = commonMorning.map((item,index)=>{
  if(index===4) return {...item,text:'أَمْسَيْنَا وَأَمْسَى الْمُلْكُ لِلَّهِ، وَالْحَمْدُ لِلَّهِ، لَا إِلَٰهَ إِلَّا اللَّهُ وَحْدَهُ لَا شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ. رَبِّ أَسْأَلُكَ خَيْرَ مَا فِي هَذِهِ اللَّيْلَةِ وَخَيْرَ مَا بَعْدَهَا، وَأَعُوذُ بِكَ مِنْ شَرِّ مَا فِي هَذِهِ اللَّيْلَةِ وَشَرِّ مَا بَعْدَهَا. رَبِّ أَعُوذُ بِكَ مِنَ الْكَسَلِ وَسُوءِ الْكِبَرِ، رَبِّ أَعُوذُ بِكَ مِنْ عَذَابٍ فِي النَّارِ وَعَذَابٍ فِي الْقَبْرِ.'};
  if(index===5) return {...item,text:'اللَّهُمَّ بِكَ أَمْسَيْنَا، وَبِكَ أَصْبَحْنَا، وَبِكَ نَحْيَا، وَبِكَ نَمُوتُ، وَإِلَيْكَ الْمَصِيرُ.'};
  return item;
});
commonEvening.push({text:'أَعُوذُ بِكَلِمَاتِ اللَّهِ التَّامَّاتِ مِنْ شَرِّ مَا خَلَقَ.',count:3,ref:'صحيح مسلم · 2708'});
const commonAfterPrayer = [
  {text:'أَسْتَغْفِرُ اللَّهَ.',count:3,ref:'صحيح مسلم · 591'},
  {text:'اللَّهُمَّ أَنْتَ السَّلَامُ وَمِنْكَ السَّلَامُ، تَبَارَكْتَ يَا ذَا الْجَلَالِ وَالْإِكْرَامِ.',count:1,ref:'صحيح مسلم · 591'},
  {text:'لَا إِلَٰهَ إِلَّا اللَّهُ وَحْدَهُ لَا شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ. اللَّهُمَّ لَا مَانِعَ لِمَا أَعْطَيْتَ، وَلَا مُعْطِيَ لِمَا مَنَعْتَ، وَلَا يَنْفَعُ ذَا الْجَدِّ مِنْكَ الْجَدُّ.',count:1,ref:'صحيح البخاري · 844'},
  {text:'سُبْحَانَ اللَّهِ.',count:33,ref:'صحيح مسلم · 597'},
  {text:'الْحَمْدُ لِلَّهِ.',count:33,ref:'صحيح مسلم · 597'},
  {text:'اللَّهُ أَكْبَرُ.',count:33,ref:'صحيح مسلم · 597'},
  {text:'لَا إِلَٰهَ إِلَّا اللَّهُ وَحْدَهُ لَا شَرِيكَ لَهُ، لَهُ الْمُلْكُ وَلَهُ الْحَمْدُ وَهُوَ عَلَى كُلِّ شَيْءٍ قَدِيرٌ.',count:1,ref:'صحيح مسلم · 597'},
  {text:'أَعُوذُ بِاللَّهِ مِنَ الشَّيْطَانِ الرَّجِيمِ. اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ لَا تَأْخُذُهُ سِنَةٌ وَلَا نَوْمٌ لَهُ مَا فِي السَّمَاوَاتِ وَمَا فِي الْأَرْضِ مَنْ ذَا الَّذِي يَشْفَعُ عِنْدَهُ إِلَّا بِإِذْنِهِ يَعْلَمُ مَا بَيْنَ أَيْدِيهِمْ وَمَا خَلْفَهُمْ وَلَا يُحِيطُونَ بِشَيْءٍ مِنْ عِلْمِهِ إِلَّا بِمَا شَاءَ وَسِعَ كُرْسِيُّهُ السَّمَاوَاتِ وَالْأَرْضَ وَلَا يَئُودُهُ حِفْظُهُمَا وَهُوَ الْعَلِيُّ الْعَظِيمُ.',count:1,ref:'آية الكرسي · البقرة: 255'}
];
const commonSleep = [
  {text:'بِاسْمِكَ اللَّهُمَّ أَمُوتُ وَأَحْيَا.',count:1,ref:'صحيح البخاري · 6324'},
  {text:'قُلْ هُوَ اللَّهُ أَحَدٌ ۝ اللَّهُ الصَّمَدُ ۝ لَمْ يَلِدْ وَلَمْ يُولَدْ ۝ وَلَمْ يَكُنْ لَهُ كُفُوًا أَحَدٌ.',count:3,ref:'سورة الإخلاص'},
  {text:'قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ ۝ مِنْ شَرِّ مَا خَلَقَ ۝ وَمِنْ شَرِّ غَاسِقٍ إِذَا وَقَبَ ۝ وَمِنْ شَرِّ النَّفَّاثَاتِ فِي الْعُقَدِ ۝ وَمِنْ شَرِّ حَاسِدٍ إِذَا حَسَدَ.',count:3,ref:'سورة الفلق'},
  {text:'قُلْ أَعُوذُ بِرَبِّ النَّاسِ ۝ مَلِكِ النَّاسِ ۝ إِلَٰهِ النَّاسِ ۝ مِنْ شَرِّ الْوَسْوَاسِ الْخَنَّاسِ ۝ الَّذِي يُوَسْوِسُ فِي صُدُورِ النَّاسِ ۝ مِنَ الْجِنَّةِ وَالنَّاسِ.',count:3,ref:'سورة الناس'},
  {text:'سُبْحَانَ اللَّهِ.',count:33,ref:'صحيح البخاري · 6318'},
  {text:'الْحَمْدُ لِلَّهِ.',count:33,ref:'صحيح البخاري · 6318'},
  {text:'اللَّهُ أَكْبَرُ.',count:34,ref:'صحيح البخاري · 6318'},
  {text:'اللَّهُمَّ قِنِي عَذَابَكَ يَوْمَ تَبْعَثُ عِبَادَكَ.',count:3,ref:'سنن أبي داود · 5045'},
  {text:'بِاسْمِكَ رَبِّي وَضَعْتُ جَنْبِي، وَبِكَ أَرْفَعُهُ، فَإِنْ أَمْسَكْتَ نَفْسِي فَارْحَمْهَا، وَإِنْ أَرْسَلْتَهَا فَاحْفَظْهَا بِمَا تَحْفَظُ بِهِ عِبَادَكَ الصَّالِحِينَ.',count:1,ref:'صحيح البخاري · 6320'}
];
const adhkarCollections = {
  morning: commonMorning,
  evening: commonEvening,
  afterPrayer: commonAfterPrayer,
  sleep: commonSleep
};
const dhikrCompletion = () => parseJSON(localStorage.getItem('dhikrDone-' + localDateKey() + '-' + activeDhikrType), {});
function renderAdhkar(type = 'morning') {
  activeDhikrType = adhkarCollections[type] ? type : 'morning';
  const data = adhkarCollections[activeDhikrType];
  const done = dhikrCompletion();
  const root = $('#adhkarList');
  root.innerHTML = '';
  data.forEach((item,index) => {
    const completed = Number(done[index] || 0);
    const card = htmlNode('article','dhikr');
    const top = htmlNode('div','dhikr-top');
    top.append(htmlNode('span','', 'الذكر ' + (index+1) + ' من ' + data.length));
    top.append(htmlNode('span','', 'التكرار ' + completed + ' / ' + item.count));
    const text = htmlNode('p','',item.text);
    const bottom = htmlNode('div','dhikr-bottom');
    const ref = htmlNode('span','reference',item.ref);
    const button = htmlNode('button',completed>=item.count?'done':'',completed>=item.count?'اكتمل ✓':'سبّح · ' + Math.max(0,item.count-completed));
    button.disabled = completed >= item.count;
    button.addEventListener('click',()=>incrementDhikr(index,item.count));
    bottom.append(ref,button);
    card.append(top,text,bottom);
    root.append(card);
  });
  const total = data.reduce((sum,item)=>sum+item.count,0);
  const doneTotal = data.reduce((sum,item,index)=>sum+Math.min(item.count,Number(done[index]||0)),0);
  $('#adhkarProgressLabel').textContent = doneTotal >= total ? 'تقبّل الله! اكتملت الأذكار ✓' : doneTotal + ' من ' + total + ' تكرار';
  $('#adhkarProgressBar').style.width = (total ? (doneTotal/total*100) : 0) + '%';
}
function incrementDhikr(index,limit) {
  const key = 'dhikrDone-' + localDateKey() + '-' + activeDhikrType;
  const done = parseJSON(localStorage.getItem(key),{});
  done[index] = Math.min(limit,Number(done[index]||0)+1);
  localStorage.setItem(key,JSON.stringify(done));
  renderAdhkar(activeDhikrType);
  if (navigator.vibrate && localStorage.getItem('vibrateEnabled') !== 'false') navigator.vibrate(15);
  if (done[index] === limit) toast('أحسنت، اكتمل هذا الذكر');
}
$$('[data-adhkar]').forEach(button => button.addEventListener('click',()=>{
  $$('[data-adhkar]').forEach(item=>item.classList.toggle('active',item===button));
  renderAdhkar(button.dataset.adhkar);
}));

let tasbihCount = Number(localStorage.getItem('tasbihCount') || localStorage.getItem('tasbih') || 0);
let tasbihGoal = Number(localStorage.getItem('tasbihGoal') || 33);
const tasbihDailyKey = () => 'tasbihDaily-' + localDateKey();
let tasbihDailyTotal = Number(localStorage.getItem(tasbihDailyKey()) || 0);
$('#count').textContent = tasbihCount;
$('#tasbihGoal').value = String(tasbihGoal);
const savedTasbihType = localStorage.getItem('tasbihType');
if (savedTasbihType && [...$('#tasbihType').options].some(o => o.value === savedTasbihType)) {
  $('#tasbihType').value = savedTasbihType;
}
$('#tasbihText').textContent = $('#tasbihType').value;
function updateTasbih() {
  $('#count').textContent = tasbihCount.toLocaleString('ar-DZ');
  const pct = tasbihGoal ? Math.min(100,(tasbihCount%tasbihGoal === 0 && tasbihCount > 0 ? 100 : (tasbihCount%tasbihGoal)/tasbihGoal*100)) : 0;
  $('#tasbihProgress').style.width = pct + '%';
  const cycles = tasbihGoal ? Math.floor(tasbihCount / tasbihGoal) : 0;
  const rem = tasbihGoal ? tasbihGoal - (tasbihCount % tasbihGoal) : 0;
  if ($('#tasbihCycles')) $('#tasbihCycles').textContent = 'الدورات: ' + cycles.toLocaleString('ar-DZ');
  if ($('#tasbihDailyTotal')) $('#tasbihDailyTotal').textContent = 'مجموع اليوم: ' + tasbihDailyTotal.toLocaleString('ar-DZ');
  $('#tasbihGoalText').textContent = tasbihGoal ? (tasbihCount > 0 && tasbihCount % tasbihGoal === 0 ? 'اكتملت الدورة، تقبّل الله منك.' : 'بقي ' + rem + ' لإتمام الدورة القادمة') : 'العداد مفتوح دون هدف محدد.';
}
$('#countBtn').addEventListener('click',()=>{
  tasbihCount++;
  tasbihDailyTotal = Number(localStorage.getItem(tasbihDailyKey()) || tasbihDailyTotal) + 1;
  localStorage.setItem('tasbihCount',String(tasbihCount));
  localStorage.setItem('tasbih',String(tasbihCount));
  localStorage.setItem(tasbihDailyKey(),String(tasbihDailyTotal));
  updateTasbih();
  if ($('#vibrateToggle').checked && navigator.vibrate) navigator.vibrate(12);
  if (tasbihGoal && tasbihCount % tasbihGoal === 0) {
    if ($('#vibrateToggle').checked && navigator.vibrate) navigator.vibrate([40, 60, 40]);
    toast('ما شاء الله، أتممت دورة ' + tasbihGoal + ' تسبيحة');
  }
});
$('#resetCount').addEventListener('click',()=>{
  if (!window.confirm('هل تريد تصفير العداد الحالي؟ (يبقى مجموع اليوم محفوظًا)')) return;
  tasbihCount=0; localStorage.setItem('tasbihCount','0'); localStorage.setItem('tasbih','0'); updateTasbih();
});
$('#tasbihGoal').addEventListener('change',event=>{tasbihGoal=Number(event.target.value);localStorage.setItem('tasbihGoal',String(tasbihGoal));updateTasbih();});
$('#tasbihType').addEventListener('change',event=>{ $('#tasbihText').textContent=event.target.value; localStorage.setItem('tasbihType',event.target.value); });
updateTasbih();

function getMethod() { return Number(localStorage.getItem('prayerMethod') || 19); }
function currentCoordinates() { return prayerLocation || parseJSON(localStorage.getItem('prayerCoordinates'),null); }
async function resolveCity(city, country) {
  const cityName = String(city || '').trim();
  const countryName = String(country || '').trim();
  if (!cityName || !countryName) throw new Error('أدخل اسم المدينة والدولة');
  const aliases = new Map([['الجزائر العاصمة', 'Algiers'], ['الجزائر', 'Algiers'], ['وهران', 'Oran'], ['قسنطينة', 'Constantine'], ['عنابة', 'Annaba'], ['البليدة', 'Blida'], ['سطيف', 'Setif']]);
  const lookupCity = aliases.get(cityName) || cityName;
  const url = API_PRAYER + '/timingsByCity/' + apiDate()
    + '?city=' + encodeURIComponent(lookupCity)
    + '&country=' + encodeURIComponent(countryName)
    + '&method=' + getMethod();
  const result = await fetchJSON(url, { cache: false });
  if (result.code !== 200 || !result.data) throw new Error('لم نعثر على المدينة لدى خدمة المواقيت');
  const latitude = Number(result.data.meta?.latitude);
  const longitude = Number(result.data.meta?.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
      || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw new Error('لم تُرجع خدمة المواقيت إحداثيات صالحة لهذه المدينة');
  }
  return { lat: latitude, lon: longitude, label: cityName + '، ' + countryName };
}
async function fetchPrayerDay(date) {
  const coords = currentCoordinates();
  if (!coords) throw new Error('حدد موقعك');
  const url = API_PRAYER + '/timings/' + apiDate(date) + '?latitude=' + coords.lat + '&longitude=' + coords.lon + '&method=' + getMethod();
  try {
    const result = await fetchJSON(url);
    if (result.code !== 200) throw new Error('تعذر حساب المواقيت');
    try { localStorage.setItem('pt:' + url, JSON.stringify({ timings: result.data.timings, date: result.data.date })); } catch {}
    return result.data;
  } catch (error) {
    const saved = localStorage.getItem('pt:' + url);
    if (saved) return JSON.parse(saved);
    throw error;
  }
}
function timeOnDate(date,time) {
  const clean = String(time || '').match(/\d{1,2}:\d{2}/);
  if (!clean) return null;
  const [hour,minute] = clean[0].split(':').map(Number);
  return new Date(date.getFullYear(),date.getMonth(),date.getDate(),hour,minute,0,0);
}
const prayerKeys = [{key:'Fajr',label:'الفجر'},{key:'Dhuhr',label:'الظهر'},{key:'Asr',label:'العصر'},{key:'Maghrib',label:'المغرب'},{key:'Isha',label:'العشاء'}];
function renderPrayerTimes() {
  if (!prayerDays.length) return;
  const today = prayerDays[0];
  const display = [
    ['الفجر','Fajr'],['الشروق','Sunrise'],['الظهر','Dhuhr'],['العصر','Asr'],['المغرب','Maghrib'],['العشاء','Isha']
  ];
  $('#prayerTimes').innerHTML = '';
  display.forEach(([label,key])=>{
    const box=htmlNode('div','prayer');
    box.dataset.prayer=key;
    box.append(htmlNode('small','',label),htmlNode('b','',String(today.timings[key]||'--:--').match(/\d{1,2}:\d{2}/)?.[0]||'--:--'));
    if (key !== 'Sunrise') {
      const options = htmlNode('div','home-modes');
      [['sound','🔊','أذان'],['vibrate','📳','اهتزاز'],['silent','🔕','صامت']].forEach(([mode,icon,name]) => {
        const button = htmlNode('button','',icon);
        button.type = 'button';
        button.dataset.mode = mode;
        button.setAttribute('aria-label', name + ' لصلاة ' + label);
        button.onclick = () => chooseHomeMode(key, label, mode, name);
        options.append(button);
      });
      box.append(options);
    }
    $('#prayerTimes').append(box);
  });
  renderAdhanModes();
  const hijri = today.date?.hijri;
  $('#hijriDate').textContent = hijri ? 'التاريخ الهجري: ' + hijri.day + ' ' + (hijri.month?.ar||hijri.month?.en||'') + ' ' + hijri.year + ' هـ' : '';
}
function findNextPrayer() {
  const now = new Date();
  for (let dayIndex=0; dayIndex<prayerDays.length; dayIndex++) {
    const dayDate = new Date(); dayDate.setDate(dayDate.getDate()+dayIndex);
    for (const prayer of prayerKeys) {
      const at = timeOnDate(dayDate,prayerDays[dayIndex].timings[prayer.key]);
      if (at && at > now) return { ...prayer, at, dayIndex };
    }
  }
  return null;
}
function updateNextPrayer() {
  nextPrayer = findNextPrayer();
  if (!nextPrayer) { $('#nextPrayer').textContent='تعذر تحديد الصلاة القادمة'; $('#prayerCountdown').textContent='--:--:--'; return; }
  const active = $('#prayerTimes').querySelectorAll('.prayer');
  active.forEach(item=>item.classList.toggle('next',item.dataset.prayer===nextPrayer.key));
  const diff = Math.max(0,nextPrayer.at.getTime()-Date.now());
  const hours = Math.floor(diff/3600000), minutes = Math.floor((diff%3600000)/60000), seconds = Math.floor((diff%60000)/1000);
  $('#nextPrayer').textContent='الصلاة القادمة: ' + nextPrayer.label;
  $('#prayerCountdown').textContent=[hours,minutes,seconds].map(n=>String(n).padStart(2,'0')).join(':');
}
async function loadPrayerTimes() {
  if (!currentCoordinates()) return;
  try {
    const results = await Promise.allSettled(Array.from({length:10}, (_, i) => { const d = new Date(); d.setDate(d.getDate() + i); return fetchPrayerDay(d); }));
    const end = results.findIndex(r => r.status !== 'fulfilled');
    prayerDays = results.slice(0, end < 0 ? 10 : end).map(r => r.value);
    if (!prayerDays.length) throw results[0].reason;
    localStorage.setItem('lastPrayerRefresh', String(Date.now()));
    renderPrayerTimes(); updateNextPrayer();
    loadRamadan(prayerDays[0].date?.hijri, currentCoordinates(), getMethod()).catch(()=>{});
    clearInterval(countdownTimer); countdownTimer=setInterval(updateNextPrayer,1000);
    if (localStorage.getItem('adhanEnabled') === 'true' && isNative) schedulePrayerNotifications().catch(()=>{});
  } catch (error) {
    $('#nextPrayer').textContent='تعذر جلب المواقيت؛ تحقق من الإنترنت أو المدينة.';
    toast('تعذر تحديث مواقيت الصلاة');
  }
}
function useCoordinates(coords,label) {
  prayerLocation = coords;
  localStorage.setItem('prayerCoordinates',JSON.stringify(coords));
  localStorage.setItem('prayerLabel', label || 'موقعي الحالي');
  $('#cityLabel').textContent=label||'موقعي الحالي';
  loadPrayerTimes();
}
$('#locationBtn').addEventListener('click',requestDeviceLocation);
$('#qiblaLocation').addEventListener('click',requestDeviceLocation);
function confirmLocationDisclosure() {
  return new Promise((resolve) => {
    const overlay = htmlNode('div', 'location-disclosure-backdrop');
    const dialog = htmlNode('section', 'location-disclosure-dialog');
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'locationDisclosureTitle');
    const heading = htmlNode('h2', '', 'استخدام موقعك الجغرافي');
    heading.id = 'locationDisclosureTitle';
    const explanation = htmlNode('p', '', 'إذا تابعت، سيقرأ التطبيق موقع جهازك عند الطلب فقط. تُرسل الإحداثيات عبر اتصال HTTPS إلى خدمة AlAdhan لحساب مواقيت الصلاة والتاريخ الهجري وإمساكية رمضان. تُحسب زاوية القبلة والمسافة إلى مكة على جهازك. قد تستلم الخدمة عنوان IP وإحداثيات الموقع وفق سياستها. لا نستخدم الموقع في الخلفية ولا نرسله إلى خادم خاص بالمطوّر.');
    const actions = htmlNode('div', 'location-disclosure-actions');
    const cancel = htmlNode('button', 'soft-btn', 'ليس الآن');
    const accept = htmlNode('button', 'primary-btn', 'أوافق وأتابع');
    cancel.type = accept.type = 'button';
    actions.append(cancel, accept);
    dialog.append(heading, explanation, actions);
    overlay.append(dialog);
    let settled = false;
    const finish = (accepted) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKeyDown);
      overlay.remove();
      resolve(accepted);
    };
    const onKeyDown = (event) => { if (event.key === 'Escape') finish(false); };
    cancel.addEventListener('click', () => finish(false));
    accept.addEventListener('click', () => finish(true));
    overlay.addEventListener('click', (event) => { if (event.target === overlay) finish(false); });
    document.addEventListener('keydown', onKeyDown);
    document.body.append(overlay);
    accept.focus();
  });
}
async function requestDeviceLocation() {
  if (!(await confirmLocationDisclosure())) return;
  toast('جارٍ تحديد موقعك…');
  try {
    let coords;
    if (isNative) {
      let permission = await Geolocation.checkPermissions();
      if (permission.location !== 'granted' && permission.coarseLocation !== 'granted') {
        permission = await Geolocation.requestPermissions();
      }
      if (permission.location !== 'granted' && permission.coarseLocation !== 'granted') throw new Error('permission');
      const position = await Geolocation.getCurrentPosition({enableHighAccuracy:true,timeout:15000});
      coords = {lat:position.coords.latitude,lon:position.coords.longitude};
    } else {
      if (!navigator.geolocation) throw new Error('unsupported');
      const position = await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,timeout:15000,maximumAge:60000}));
      coords = {lat:position.coords.latitude,lon:position.coords.longitude};
    }
    const label = 'موقعي الحالي';
    useCoordinates(coords,label); refreshQibla(); toast('تم تحديث موقعك ومواقيت الصلاة');
  } catch (error) {
    toast('تعذر تحديد الموقع. اسمح بالإذن أو أدخل المدينة يدويًا.');
  }
}
function syncSettingsForm() {
  $('#cityInput').value=localStorage.getItem('prayerCity')||'Algiers';
  $('#countryInput').value=localStorage.getItem('prayerCountry')||'Algeria';
  $('#methodSelect').value=String(getMethod());
  $('#adhanToggle').checked=localStorage.getItem('adhanEnabled')==='true';
  $('#vibrateToggle').checked=localStorage.getItem('vibrateEnabled')!=='false';
  renderAdhanModes();
}
$('#saveSettings').addEventListener('click',async()=>{
  const city=$('#cityInput').value.trim();
  const country=$('#countryInput').value.trim();
  if (!city || !country) { toast('أدخل اسم المدينة والدولة'); return; }

  const savedCity=localStorage.getItem('prayerCity')||'';
  const savedCountry=localStorage.getItem('prayerCountry')||'';
  const savedCoords=currentCoordinates();
  const isDeviceLocation=city===savedCity && country===savedCountry
    && localStorage.getItem('prayerLabel')==='موقعي الحالي'
    && savedCoords && Number.isFinite(Number(savedCoords.lat)) && Number.isFinite(Number(savedCoords.lon));
  let place;
  try {
    if (isDeviceLocation) {
      place={lat:Number(savedCoords.lat),lon:Number(savedCoords.lon),label:'موقعي الحالي'};
    } else if (city===savedCity && country===savedCountry && savedCoords
      && Number.isFinite(Number(savedCoords.lat)) && Number.isFinite(Number(savedCoords.lon))) {
      place={lat:Number(savedCoords.lat),lon:Number(savedCoords.lon),label:city+'، '+country};
    } else {
      place=await resolveCity(city,country);
    }
  } catch (error) {
    toast(error.message || 'تعذر العثور على المدينة. تحقق من الاسم والدولة أو استخدم تحديد الموقع.');
    return;
  }

  prayerLocation={lat:place.lat,lon:place.lon};
  localStorage.setItem('prayerCoordinates',JSON.stringify(prayerLocation));
  localStorage.setItem('prayerCity',city);
  localStorage.setItem('prayerCountry',country);
  localStorage.setItem('prayerLabel',place.label);
  localStorage.setItem('prayerMethod',$('#methodSelect').value);
  localStorage.setItem('vibrateEnabled',String($('#vibrateToggle').checked));
  $('#cityLabel').textContent=place.label;
  await loadPrayerTimes();

  if ($('#adhanToggle').checked) {
    localStorage.setItem('adhanEnabled','true');
    if (isNative) await schedulePrayerNotifications();
    else toast('التنبيهات المجدولة تتطلب تثبيت نسخة Android.');
  } else {
    localStorage.setItem('adhanEnabled','false');
    if (isNative) await cancelPrayerNotifications();
    $('#adhanActiveBar').hidden=true;
  }
  toast('تم حفظ الإعدادات');
});
function getAdhanMode(prayerKey) {
  return getPrayerMode(prayerKey);
}
function renderAdhanModes() {
  $$('.adhan-mode-row, #prayerTimes .prayer').forEach(row => {
    const selected = getAdhanMode(row.dataset.prayerMode || row.dataset.prayer);
    row.querySelectorAll('button[data-mode]').forEach(button => {
      button.classList.toggle('selected', button.dataset.mode === selected);
      button.setAttribute('aria-pressed', String(button.dataset.mode === selected));
    });
  });
}
$$('.adhan-mode-row').forEach(row => row.querySelectorAll('button[data-mode]').forEach(button => {
  button.addEventListener('click', () => {
    setPrayerMode(row.dataset.prayerMode, button.dataset.mode);
    renderAdhanModes();
    if (localStorage.getItem('adhanEnabled') === 'true' && isNative) schedulePrayerNotifications().catch(()=>{});
    toast('تم اختيار طريقة التنبيه لصلاة ' + row.querySelector('b').textContent);
  });
}));
async function chooseHomeMode(key, label, mode, name) {
  setPrayerMode(key, mode);
  renderAdhanModes();
  previewMode(mode);
  if (mode !== 'silent') {
    localStorage.setItem('adhanEnabled','true');
    $('#adhanToggle').checked = true;
  }
  toast(label + ': ' + name);
  if (isNative && localStorage.getItem('adhanEnabled') === 'true') await schedulePrayerNotifications().catch(()=>{});
}
async function cancelPrayerNotifications() {
  if (!isNative) return;
  const notifications=[];
  for(let i=0;i<100;i++) notifications.push({id:88000+i});
  // Ramadan suhoor reminders use 89010–89019; keep the khatma reminder (89000).
  for(let i=0;i<10;i++) notifications.push({id:89010+i});
  try { await LocalNotifications.cancel({notifications}); } catch {}
}
async function schedulePrayerNotifications() {
  if (!isNative || !prayerDays.length) return;
  let permission=await LocalNotifications.checkPermissions();
  if (permission.display!=='granted') permission=await LocalNotifications.requestPermissions();
  if (permission.display!=='granted') { toast('لم يتم منح إذن الإشعارات'); $('#adhanToggle').checked=false; localStorage.setItem('adhanEnabled','false'); return; }
  const channelModes = [
    {id:'adhan-sound-v1',name:'الأذان الصوتي',sound:'adhan_omar_hisham.mp3',vibration:true},
    {id:'adhan-vibrate-v2',name:'تنبيه الصلاة بالاهتزاز',sound:'silence.wav',vibration:true},
    {id:'adhan-silent-v2',name:'تنبيه الصلاة الصامت',sound:null,vibration:false,importance:2}
  ];
  for (const channel of channelModes) {
    try {
      await LocalNotifications.createChannel({
        id:channel.id,name:channel.name,description:'اختيار طريقة التنبيه حسب الصلاة',
        sound:channel.sound,importance:channel.importance||5,visibility:1,vibration:channel.vibration
      });
    } catch (error) { console.warn('تعذر إعداد قناة التنبيه',channel.id,error); }
  }
  try {
    let exactSetting = await LocalNotifications.checkExactNotificationSetting();
    if (exactSetting.exact_alarm !== 'granted') exactSetting = await LocalNotifications.changeExactNotificationSetting();
    if (exactSetting.exact_alarm !== 'granted') toast('لم يُفعّل التوقيت الدقيق؛ قد تصل بعض التنبيهات متأخرة.');
  } catch { toast('تعذر التحقق من إذن توقيت التنبيهات الدقيقة.'); }
  await cancelPrayerNotifications();
  const notifications=[];
  prayerDays.forEach((day,index)=>{
    const date=new Date(); date.setDate(date.getDate()+index);
    prayerKeys.forEach((prayer,prayerIndex)=>{
      const at=timeOnDate(date,day.timings[prayer.key]);
      if (!at || at.getTime()<=Date.now()+15000) return;
      const mode=getAdhanMode(prayer.key);
      const channelId=mode==='sound'?'adhan-sound-v1':mode==='vibrate'?'adhan-vibrate-v2':'adhan-silent-v2';
      notifications.push({
        id:88000+index*10+prayerIndex,
        title:'حان وقت صلاة ' + prayer.label,
        body:mode==='sound'?'حيّ على الصلاة، حيّ على الفلاح.':mode==='vibrate'?'دخل وقت الصلاة.':'حان وقت صلاة ' + prayer.label,
        schedule:{at,allowWhileIdle:true},
        ...(mode==='sound'?{sound:'adhan_omar_hisham.mp3'}:{}),
        channelId,
        extra:{prayer:prayer.key,date:apiDate(date),mode}
      });
    });
  });
  prayerDays.forEach((day,index) => {
    if (Number(day.date?.hijri?.month?.number) !== 9) return;
    const date = new Date(); date.setDate(date.getDate() + index);
    const fajr = timeOnDate(date, day.timings.Fajr);
    const at = fajr && new Date(fajr.getTime() - 45 * 60000);
    if (at && at.getTime() > Date.now() + 15000) notifications.push({ id: 89010 + index, title: 'وقت السحور', body: 'باقي 45 دقيقة على الفجر.', schedule: { at, allowWhileIdle: true } });
  });
  if (notifications.length) {
    const result=await LocalNotifications.schedule({notifications});
    if (result.warnings?.length) toast('تمت الجدولة مع تنبيه: قد يقيّد النظام بعض المواعيد.');
    else toast('تمت جدولة تنبيهات الصلاة حسب الخيارات لكل صلاة');
    $('#adhanActiveBar').hidden=false;
  }
}
$('#stopAdhanNow').addEventListener('click',async()=>{
  localStorage.setItem('adhanEnabled','false');
  $('#adhanToggle').checked=false;
  await cancelPrayerNotifications();
  $('#adhanActiveBar').hidden=true;
  toast('أُلغيت تنبيهات الصلاة القادمة');
});
$('#adhanToggle').addEventListener('change',async event=>{
  if(event.target.checked) {
    if(!isNative) { event.target.checked=false; toast('التنبيهات المجدولة وطريقة الصوت والاهتزاز تتطلب نسخة Android مثبتة.'); return; }
    localStorage.setItem('adhanEnabled','true');
    await schedulePrayerNotifications();
  } else {
    localStorage.setItem('adhanEnabled','false');
    await cancelPrayerNotifications();
    $('#adhanActiveBar').hidden=true;
    toast('تم إيقاف تنبيهات الصلاة');
  }
});

function normalizeDegrees(value) {
  const n = Number(value);
  return Number.isFinite(n) ? ((n % 360) + 360) % 360 : null;
}
function calculateQibla() {
  const coords = currentCoordinates();
  const latitude = Number(coords?.lat), longitude = Number(coords?.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return getQiblaBearing(latitude, longitude);
}
function refreshQibla() {
  const bearing = calculateQibla();
  const distEl = $('#qiblaDistance');
  if (bearing === null) {
    $('#qiblaDegree').textContent = 'حدد موقعك أولاً';
    if (distEl) distEl.textContent = '';
    $('#qiblaInfo').textContent = 'نحتاج إلى موقع صحيح لحساب اتجاه القبلة.';
    $('#needle').style.display = 'none'; $('#kaabaMarker').style.display = 'none';
    $('#compassStatus').textContent = 'اسمح بالوصول إلى الموقع، ثم فعّل بوصلة الجهاز.';
    return;
  }
  const coords = currentCoordinates();
  if (distEl && coords) {
    const km = Math.round(getDistanceToKaabaKm(Number(coords.lat), Number(coords.lon)));
    distEl.textContent = 'المسافة إلى الكعبة المشرفة: ' + km.toLocaleString('ar-DZ') + ' كم تقريبًا';
  }
  $('#needle').style.display = 'block'; $('#kaabaMarker').style.display = 'flex';
  $('#qiblaDegree').textContent = 'اتجاه القبلة: ' + bearing.toFixed(1) + '°';
  $('#qiblaInfo').textContent = compassHeading === null ? 'الزاوية محسوبة من الشمال الجغرافي. فعّل بوصلة الجهاز ليُصحّح السهم بحسب اتجاه الهاتف.' : 'السهم والكعبة يتحركان مع اتجاه هاتفك نحو مكة المكرمة.';
  if (compassHeading === null) $('#compassStatus').textContent = 'البوصلة غير مفعّلة بعد. أبقِ الهاتف أفقيًا واضغط «تفعيل بوصلة الجهاز».';
  renderCompass();
}
let shownHeading = null;
let wasAligned = false;
function renderCompass() {
  const bearing = calculateQibla();
  if (bearing === null) return;
  const target = compassHeading ?? 0;
  shownHeading = shownHeading === null ? target : shownHeading + ((((target - shownHeading) % 360) + 540) % 360 - 180) * 0.5;
  const ring = $('.compass-ring');
  const radius = Math.max(76, Math.round((ring?.clientWidth || 240) * 0.37));
  ring.style.transform = 'rotate(' + (-shownHeading) + 'deg)';
  $('#needle').style.transform = 'translate(-50%, -50%) rotate(' + bearing + 'deg)';
  $('#kaabaMarker').style.transform = 'translate(-50%, -50%) rotate(' + bearing + 'deg) translateY(-' + radius + 'px) rotate(' + (shownHeading - bearing) + 'deg)';
  const aligned = compassHeading !== null && Math.abs(((bearing - compassHeading + 540) % 360) - 180) < 4;
  $('.compass')?.classList.toggle('compass-aligned', aligned);
  if (aligned) $('#qiblaDegree').textContent = 'أنت الآن باتجاه القبلة ✓';
  else $('#qiblaDegree').textContent = 'اتجاه القبلة: ' + bearing.toFixed(1) + '°';
  if (aligned && !wasAligned) navigator.vibrate?.(120);
  wasAligned = aligned;
}
function getScreenOrientationAngle() {
  const angle = window.screen?.orientation?.angle;
  if (Number.isFinite(angle)) return angle;
  return Number.isFinite(window.orientation) ? window.orientation : 0;
}
function onDeviceOrientation(event) {
  let heading = null;
  if (typeof event.webkitCompassHeading === 'number' && Number.isFinite(event.webkitCompassHeading)) {
    heading = normalizeDegrees(event.webkitCompassHeading);
  } else if (typeof event.alpha === 'number' && Number.isFinite(event.alpha) && (event.absolute === true || event.type === 'deviceorientationabsolute')) {
    heading = normalizeDegrees(360 - event.alpha + getScreenOrientationAngle());
  }
  if (heading === null) return;
  compassHeading = heading;
  if (compassWatchdog) clearTimeout(compassWatchdog);
  $('#compassStatus').textContent = 'اتجاه الهاتف: ' + heading.toFixed(0) + '° · للحصول على قراءة أدق، ضع الهاتف مستويًا وحرّكه برفق على شكل 8 لمعايرة المستشعر.';
  $('#qiblaInfo').textContent = 'اتجاه القبلة محسوب من موقعك، والبوصلة تصحح اتجاه السهم حسب الشمال المغناطيسي واتجاه الهاتف.';
  renderCompass();
}
$('#compassBtn').addEventListener('click', async () => {
  if (compassListenerActive) {
    stopCompassListening();
    $('#compassStatus').textContent = 'تم إيقاف البوصلة لتوفير البطارية.';
    return;
  }
  try {
    if (isNative) {
      compassNativeListener = await CapgoCompass.addListener('headingChange', event => {
        const heading = normalizeDegrees(event?.value);
        if (heading === null) return;
        compassHeading = heading;
        $('#compassStatus').textContent = 'اتجاه الهاتف: ' + heading.toFixed(0) + '° · إذا كانت القراءة غير مستقرة حرّك الهاتف ببطء على شكل رقم 8 للمعايرة.';
        $('#qiblaInfo').textContent = 'اتجاه القبلة محسوب من موقعك. يمكن استخدام الهاتف واقفًا أو مستويًا؛ القراءة تتأثر بمعايرة المستشعر والمجال المغناطيسي.';
        renderCompass();
      });
      await CapgoCompass.startListening();
      compassListenerActive = true;
      $('#compassBtn').textContent = 'إيقاف البوصلة';
      $('#compassStatus').textContent = 'تم تشغيل مستشعر البوصلة في أندرويد. ننتظر قراءة الاتجاه…';
      if (compassWatchdog) clearTimeout(compassWatchdog);
      compassWatchdog = setTimeout(() => {
        if (compassHeading === null) $('#compassStatus').textContent = 'المستشعر لم يرسل قراءة بعد. جرّب تحريك الهاتف ببطء على شكل رقم 8 ثم أبقه أفقيًا.';
      }, 7000);
      return;
    }
    const orientationApi = window.DeviceOrientationEvent;
    if (!orientationApi) throw new Error('unsupported');
    if (typeof orientationApi.requestPermission === 'function') {
      const permission = await orientationApi.requestPermission();
      if (permission !== 'granted') throw new Error('permission');
    }
    window.addEventListener('deviceorientationabsolute', onDeviceOrientation, true);
    window.addEventListener('deviceorientation', onDeviceOrientation, true);
    window.addEventListener('deviceorientationerror', () => {
      $('#compassStatus').textContent = 'تعذر قراءة مستشعر الاتجاه. تحقق من دعم الجهاز وأذونات البوصلة.';
    }, true);
    window.screen?.orientation?.addEventListener?.('change', renderCompass);
    compassListenerActive = true;
    $('#compassBtn').textContent = 'إيقاف البوصلة';
    $('#compassStatus').textContent = 'تم تفعيل مستشعر اتجاه الهاتف. ننتظر القراءة…';
    if (compassWatchdog) clearTimeout(compassWatchdog);
    compassWatchdog = setTimeout(() => {
      if (compassHeading === null) $('#compassStatus').textContent = 'لم يرسل الهاتف قراءة بوصلة مطلقة. استخدم زاوية القبلة المحسوبة من الشمال.';
    }, 7000);
  } catch (error) {
    compassListenerActive = false;
    $('#compassStatus').textContent = error.message === 'unsupported'
      ? 'هذا المتصفح لا يدعم مستشعر الاتجاه. يمكنك استخدام زاوية القبلة المحسوبة من الشمال.'
      : 'تعذر تشغيل البوصلة. اسمح بالإذن وأبقِ الهاتف أفقيًا.';
    toast('تعذر تفعيل البوصلة');
  }
});

// ---- متابعة صلوات اليوم ----
function renderPrayerTracker() {
  const pills = $('#prayerTrackerPills');
  const countEl = $('#prayerTrackerCount');
  if (!pills || !countEl) return;
  const key = 'prayerTracker-' + localDateKey();
  const state = parseJSON(localStorage.getItem(key), {});
  pills.innerHTML = '';
  let doneCount = 0;
  prayerKeys.forEach((p) => {
    const isDone = Boolean(state[p.key]);
    if (isDone) doneCount++;
    const btn = htmlNode('button', 'prayer-pill' + (isDone ? ' done' : ''), (isDone ? '✓ ' : '') + p.label);
    btn.type = 'button';
    btn.setAttribute('aria-pressed', String(isDone));
    btn.addEventListener('click', () => {
      const next = parseJSON(localStorage.getItem(key), {});
      next[p.key] = !next[p.key];
      localStorage.setItem(key, JSON.stringify(next));
      if (next[p.key] && navigator.vibrate && localStorage.getItem('vibrateEnabled') !== 'false') navigator.vibrate(12);
      renderPrayerTracker();
      if (Object.values(next).filter(Boolean).length === 5 && next[p.key]) {
        toast('ما شاء الله! أتممت صلواتك الخمس اليوم');
      }
    });
    pills.append(btn);
  });
  countEl.textContent = doneCount + ' / 5';
}

// ---- تنبيه سورة الكهف يوم الجمعة ----
function updateFridayBanner() {
  const banner = $('#fridayBanner');
  if (!banner) return;
  const isFriday = new Date().getDay() === 5;
  banner.hidden = !isFriday;
}
$('#fridayBanner')?.addEventListener('click', () => jumpToPrintedPage(293));

// ---- آية اليوم (مقروءة حرفيًا من ملف المصحف المضمّن دون إنترنت) ----
const DAILY_AYAH_PICKS = [
  [94, 5], [13, 28], [39, 53], [65, 3], [2, 286], [3, 139],
  [2, 152], [2, 153], [93, 5], [20, 114], [16, 97], [29, 69],
  [17, 80], [21, 87], [14, 7], [94, 6], [40, 60]
];
let currentDailyAyah = null;
async function loadDailyAyah() {
  const textEl = $('#dailyAyahText');
  const refEl = $('#dailyAyahRef');
  if (!textEl || !refEl) return;
  try {
    await loadBundledQuran();
    const now = new Date();
    const startOfYear = new Date(now.getFullYear(), 0, 0);
    const dayOfYear = Math.floor((now - startOfYear) / 86400000);
    const [sNum, aNum] = DAILY_AYAH_PICKS[dayOfYear % DAILY_AYAH_PICKS.length];
    const surah = bundledQuran.surahs.find(s => s.n === sNum);
    const ayah = surah?.ayahs.find(a => a.n === aNum);
    if (!surah || !ayah) return;
    currentDailyAyah = { text: ayah.t, surahName: surah.name, surahNumber: sNum, ayahNumber: aNum, page: ayah.p, global: ayah.g };
    textEl.textContent = ayah.t;
    refEl.textContent = `${surah.name} · الآية ${aNum}`;
  } catch {
    textEl.textContent = 'افتح المصحف لقراءة وردك اليومي.';
  }
}
$('#dailyAyahOpen')?.addEventListener('click', () => {
  if (currentDailyAyah) jumpToPrintedPage(currentDailyAyah.page);
});
async function copyTextSafe(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast('تم نسخ الآية');
  } catch {
    toast('تعذر النسخ على هذا الجهاز');
  }
}
$('#dailyAyahCopy')?.addEventListener('click', () => {
  if (!currentDailyAyah) return;
  copyTextSafe(`${currentDailyAyah.text}\n— ${currentDailyAyah.surahName} (${currentDailyAyah.ayahNumber})`);
});
$('#dailyAyahShare')?.addEventListener('click', async () => {
  if (!currentDailyAyah) return;
  const content = `${currentDailyAyah.text}\n— ${currentDailyAyah.surahName} (${currentDailyAyah.ayahNumber})`;
  if (navigator.share) {
    try { await navigator.share({ title: 'آية اليوم', text: content }); return; } catch {}
  }
  await copyTextSafe(content);
});

// ---- بدء التشغيل وإعدادات التطبيق (استُعيدت بعد فقدانها في تحديث سابق) ----
function syncSettingsOnStartup() {
  syncSettingsForm();
  const saved = parseJSON(localStorage.getItem('prayerCoordinates'), null);
  if (saved) {
    prayerLocation = saved;
    const savedLabel = localStorage.getItem('prayerLabel')
      || [localStorage.getItem('prayerCity') || 'الجزائر العاصمة', localStorage.getItem('prayerCountry') || 'Algeria'].join('، ');
    $('#cityLabel').textContent = savedLabel;
    loadPrayerTimes();
  } else {
    // Offline-safe fallback: Algiers city-centre coordinates. Users can refine with GPS.
    prayerLocation = { lat: 36.7538, lon: 3.0588 };
    localStorage.setItem('prayerCoordinates', JSON.stringify(prayerLocation));
    localStorage.setItem('prayerCity', 'Algiers');
    localStorage.setItem('prayerCountry', 'Algeria');
    localStorage.setItem('prayerLabel', 'الجزائر العاصمة');
    $('#cityInput').value = 'Algiers';
    $('#countryInput').value = 'Algeria';
    $('#cityLabel').textContent = 'الجزائر العاصمة';
    loadPrayerTimes();
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    releaseWakeLock();
    return;
  }
  renderPrayerTracker();
  updateFridayBanner();
  if ($('.page.active')?.id === 'quran' && quranDisplayMode === 'reading') requestWakeLock();
  if (prayerLocation) {
    const stored = localStorage.getItem('lastPrayerRefresh');
    if (!stored || Date.now() - Number(stored) > 6 * 60 * 60 * 1000) {
      localStorage.setItem('lastPrayerRefresh', String(Date.now()));
      loadPrayerTimes();
    }
  }
});

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  $('#installBtn').hidden = false;
});
$('#installBtn').addEventListener('click', async () => {
  if (!deferredInstallPrompt) { toast('من قائمة المتصفح اختر «إضافة إلى الشاشة الرئيسية»'); return; }
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  $('#installBtn').hidden = true;
});
window.addEventListener('appinstalled', () => {
  $('#installBtn').hidden = true;
  toast('تم تثبيت التطبيق');
});

function registerServiceWorker() {
  if ('serviceWorker' in navigator && !isNative) {
    navigator.serviceWorker.register(new URL('./sw.js', document.baseURI)).catch(() => {});
  }
}

updateHomeDate();
updateContinueButton();
updateFridayBanner();
renderPrayerTracker();
loadDailyAyah();
syncSettingsOnStartup();
registerServiceWorker();



// ---- شاشة الموافقة الأولى والخصوصية والأذونات ----
const FIRST_RUN_PRIVACY_VERSION = '2027-01-01';
function showFirstRunConsent() {
  const saved = localStorage.getItem('alquranPrivacyConsentVersion');
  if (saved === FIRST_RUN_PRIVACY_VERSION) return;

  const style = document.createElement('style');
  style.textContent = `
    .first-run-backdrop{position:fixed;inset:0;z-index:100000;background:rgba(3,20,17,.82);backdrop-filter:blur(8px);display:grid;place-items:center;padding:18px;overflow-y:auto}
    .first-run-card{width:min(100%,480px);max-height:92dvh;overflow:auto;background:var(--card,#fff);color:var(--text,#18352f);border:1px solid rgba(255,255,255,.18);border-radius:24px;padding:24px;box-shadow:0 24px 80px rgba(0,0,0,.32);text-align:right}
    .first-run-card h2{margin:8px 0 10px;font-size:1.45rem}.first-run-card p{line-height:1.85;color:var(--muted,#64756f);font-size:.94rem}
    .first-run-mark{width:54px;height:54px;border-radius:17px;display:grid;place-items:center;background:#e7f1ec;color:#075b45;font-size:2rem}
    .first-run-choice{display:flex;gap:11px;align-items:flex-start;padding:13px;margin:12px 0;border:1px solid var(--line,#dce7e1);border-radius:14px;line-height:1.7}
    .first-run-choice input{width:20px;height:20px;flex:0 0 20px;margin-top:3px;accent-color:#087653}
    .first-run-card a{color:#087653;text-decoration:underline;font-weight:700}
    .first-run-continue{width:100%;border:0;border-radius:14px;padding:14px;background:#075b45;color:white;font:inherit;font-weight:800;font-size:1rem;margin-top:10px}
    .first-run-continue:disabled{opacity:.45}
    .first-run-foot{font-size:.78rem!important;margin-bottom:0}
  `;
  document.head.append(style);
  const overlay = htmlNode('div','first-run-backdrop');
  overlay.id = 'firstRunConsent';
  const card = htmlNode('section','first-run-card');
  card.setAttribute('role','dialog');
  card.setAttribute('aria-modal','true');
  card.setAttribute('aria-labelledby','firstRunTitle');
  card.innerHTML = `
    <div class="first-run-mark" aria-hidden="true">۞</div>
    <h2 id="firstRunTitle">مرحبًا بك في تطبيق القرآن الكريم</h2>
    <p>قبل البدء، يرجى الاطلاع على سياسة الخصوصية والموافقة عليها. نوضح لك أدناه الأذونات التي قد يحتاجها التطبيق وكيفية استخدامها.</p>
    <label class="first-run-choice"><input id="firstRunPrivacyCheck" type="checkbox"><span><strong>أوافق على سياسة الخصوصية</strong><br><a href="./privacy.html" target="_blank" rel="noopener">قراءة سياسة الخصوصية كاملة</a>. لا يمكن متابعة الاستخدام قبل الموافقة.</span></label>
    <label class="first-run-choice"><input id="firstRunNotificationsCheck" type="checkbox"><span><strong>أريد تفعيل إشعارات الصلاة والأذكار</strong><br>سيطلب Android إذن الإشعارات. يمكنك ترك هذا الخيار دون تحديد وتفعيله لاحقًا من إعدادات التطبيق.</span></label>
    <p><strong>الموقع:</strong> لا نطلبه الآن. سيظهر طلبه فقط عند اختيار «تحديد موقعي» لحساب المواقيت والقبلة، ويمكنك استخدام المدينة يدويًا بدلًا منه.</p>
    <p><strong>البوصلة:</strong> تستخدم مستشعر اتجاه الهاتف عند فتح ميزة القبلة، ولا ترسل قراءاته إلى الإنترنت. لا يحتاج التطبيق إلى إذن الكاميرا أو الميكروفون أو جهات الاتصال أو الملفات.</p>
    <button id="firstRunContinue" class="first-run-continue" type="button" disabled>موافقة ومتابعة إلى التطبيق</button>
    <p class="first-run-foot">يمكنك تغيير إعدادات الإشعارات لاحقًا. رفض إذن اختياري لا يمنع قراءة المصحف أو استخدام بقية الميزات.</p>
  `;
  overlay.append(card);
  document.body.append(overlay);

  const privacyCheck = card.querySelector('#firstRunPrivacyCheck');
  const notificationsCheck = card.querySelector('#firstRunNotificationsCheck');
  const continueButton = card.querySelector('#firstRunContinue');
  privacyCheck.addEventListener('change',()=>{continueButton.disabled=!privacyCheck.checked;});

  continueButton.addEventListener('click',async()=>{
    if(!privacyCheck.checked) return;
    continueButton.disabled = true;
    continueButton.textContent = 'جارٍ حفظ اختيارك…';
    localStorage.setItem('alquranPrivacyConsentVersion',FIRST_RUN_PRIVACY_VERSION);
    localStorage.setItem('alquranPrivacyConsentAt',new Date().toISOString());
    if(notificationsCheck.checked) {
      localStorage.setItem('adhanEnabled','true');
      const toggle = $('#adhanToggle');
      if(toggle) toggle.checked = true;
      if(isNative) {
        try {
          const permission = await LocalNotifications.requestPermissions();
          if(permission.display !== 'granted') {
            localStorage.setItem('adhanEnabled','false');
            if(toggle) toggle.checked = false;
            toast('لم يُمنح إذن الإشعارات. يمكنك تفعيله لاحقًا من الإعدادات.');
          } else {
            if(prayerDays.length) await schedulePrayerNotifications().catch(()=>{});
            toast('تم منح إذن الإشعارات. يمكنك ضبط صوت الأذان لكل صلاة من الإعدادات.');
          }
        } catch(error) {
          localStorage.setItem('adhanEnabled','false');
          if(toggle) toggle.checked = false;
          toast('تعذر طلب إذن الإشعارات؛ يمكنك المحاولة لاحقًا.');
        }
      } else {
        localStorage.setItem('adhanEnabled','false');
        if(toggle) toggle.checked = false;
      }
    }
    overlay.remove();
  });
}
showFirstRunConsent();
