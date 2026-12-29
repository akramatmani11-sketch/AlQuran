// التفسير، الختمة، مراجعة الحفظ، الوضع الليلي الحقيقي
import { LocalNotifications } from '@capacitor/local-notifications';

const q = (s) => document.querySelector(s);
const make = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};

// Keep khatma reminder strictly separate from Ramadan suhoor IDs (89010+)
const KHATMA_NOTIF_ID = 89000;

document.head.append(make('style', {
  textContent: `
/* Tafsir & Hifz modal */
#tafsirBox{position:fixed;inset:0;z-index:1000;background:var(--white);color:var(--ink);overflow:auto;padding:calc(16px + env(safe-area-inset-top)) 18px calc(36px + env(safe-area-inset-bottom));line-height:2.1}
#tafsirBox[hidden]{display:none!important}
.tafsir-inner{max-width:720px;margin:0 auto}
.tafsir-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}
.tafsir-head h2{margin:0;font-family:'Amiri',serif;font-size:24px;color:var(--green)}
.tafsir-text{font-size:16px;line-height:2.2;white-space:pre-line;background:var(--paper);border:1px solid var(--line);border-radius:16px;padding:16px;margin:12px 0;color:var(--ink)}
.tafsir-source{display:block;color:var(--muted);font-size:11px;margin-top:8px}
.xbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.xbar button,.xbar select,.xbar input,.xbtn{font:inherit;font-size:12px;font-weight:700;border:1px solid var(--line);border-radius:12px;background:var(--paper);color:var(--ink);padding:8px 12px;cursor:pointer;transition:transform .12s,background .15s}
.xbar button:active,.xbtn:active{transform:scale(.97)}
.xbar .xprimary{background:var(--green);border-color:var(--green);color:#f6eddc}
.xbar .xaccent{border-color:var(--gold)}

/* Polished Home Companion Cards (Khatma & Hifz) */
.khatma{margin:14px 0;padding:16px 17px;border-radius:21px;background:var(--white);border:1px solid var(--line);box-shadow:var(--shadow);color:var(--ink)}
.khatma[hidden]{display:none!important}
.khatma-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}
.khatma-head b{font-size:14px;color:var(--green);font-weight:800}
.khatma-head span{font-size:11px;color:var(--muted);font-weight:700;font-variant-numeric:tabular-nums}
.khatma-sub{font-size:12px;color:var(--muted);margin:0 0 10px;line-height:1.7}
.khatma-track{width:100%;height:8px;background:var(--green3);border-radius:99px;overflow:hidden;margin:0 0 12px}
.khatma-track span{display:block;height:100%;background:linear-gradient(90deg,var(--green),var(--gold));border-radius:99px;transition:width .25s ease}
.khatma-reminder{display:inline-flex;align-items:center;gap:6px;font-size:11px;color:var(--muted);font-weight:700}
.khatma-reminder input{padding:6px 8px;border-radius:10px;border:1px solid var(--line);background:var(--paper);color:var(--ink);font:inherit;font-size:11px}
.khatma-danger{color:#9a3f34!important;border-color:#d8b3ad!important}
html.night .khatma-danger{color:#f0a89f!important;border-color:#693d38!important}
`
}));

// ---- التفسير: يُعرض كما هو من المصدر ----
const titleEl = make('h2', { textContent: 'التفسير ومراجعة الحفظ' });
const closeBtn = make('button', { className: 'xbtn', textContent: 'إغلاق ×', onclick: () => { box.hidden = true; } });
const text = make('p', { className: 'tafsir-text' });
const verse = make('select', { ariaLabel: 'الآية' });
const book = make('select', { ariaLabel: 'التفسير' },
  new Option('التفسير الميسّر', 'ar-tafsir-muyassar'),
  new Option('تفسير ابن كثير', 'ar-tafsir-ibn-kathir')
);

const toolbarRow = make('div', { className: 'xbar' }, book, verse);
const inner = make('div', { className: 'tafsir-inner' },
  make('div', { className: 'tafsir-head' }, titleEl, closeBtn),
  toolbarRow,
  text,
  make('small', { className: 'tafsir-source', textContent: 'المصدر: spa5k/tafsir_api عن quran.com' })
);
const box = make('div', { id: 'tafsirBox', hidden: true, role: 'dialog', ariaModal: 'true' }, inner);
document.body.append(box);

let activeTafsirRequest = '';
async function showTafsir() {
  if (!verse.value) return;
  const [globalAyah, sNum, aNum] = verse.value.split('/');
  const selectedBook = book.value;
  const requestId = `${selectedBook}/${globalAyah}`;
  activeTafsirRequest = requestId;
  const url = `https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@v1.2.1/tafsir/${selectedBook}/${globalAyah}.json`;
  titleEl.textContent = `تفسير سورة ${sNum} · الآية ${aNum}`;
  text.textContent = 'جارٍ تحميل التفسير…';
  try {
    const cache = await window.caches?.open('tafsir');
    let res = await cache?.match(url);
    if (!res) {
      res = await fetch(url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      await cache?.put(url, res.clone());
    }
    const data = await res.json();
    // Fix: compare against globalAyah (not the composite global/s/a value)
    if (activeTafsirRequest === requestId) {
      text.textContent = data.text || 'لا يوجد نص متاح لهذه الآية في المصدر.';
    }
  } catch {
    if (activeTafsirRequest === requestId) {
      text.textContent = 'تعذر تحميل التفسير حاليًا. تحقق من اتصالك بالإنترنت ثم حاول مرة أخرى.';
    }
  }
}
book.onchange = verse.onchange = showTafsir;

function openTafsirForCurrentPage() {
  const activePage = q('#quranContent .mushaf-page:not([hidden])');
  const list = JSON.parse(activePage?.dataset.ayahs || '[]');
  if (!list.length) return;
  verse.replaceChildren(...list.map(([s, a, global]) => new Option(`السورة ${s} · الآية ${a}`, `${global}/${s}/${a}`)));
  box.hidden = false;
  showTafsir();
}
q('#mushafToolbar')?.append(make('button', {
  type: 'button',
  id: 'mushafTafsirBtn',
  title: 'التفسير والحفظ',
  ariaLabel: 'التفسير وتكرار الآيات والحفظ',
  textContent: 'تفسير',
  onclick: openTafsirForCurrentPage
}));

// ---- الختمة اليومية ----
const anchor = q('#dailyAyahCard') || q('#prayerTimes')?.closest('section');
const card = make('section', { className: 'khatma', id: 'khatmaCard' });
anchor?.after(card);

const load = () => { try { return JSON.parse(localStorage.getItem('khatma')); } catch { return null; } };
const save = (k) => { localStorage.setItem('khatma', JSON.stringify(k)); draw(); };

async function remind(value) {
  if (!window.Capacitor?.isNativePlatform?.()) return;
  // Only cancel the khatma notification ID so Ramadan suhoor reminders stay intact
  await LocalNotifications.cancel({ notifications: [{ id: KHATMA_NOTIF_ID }] }).catch(() => {});
  if (!value) return;
  const perm = await LocalNotifications.requestPermissions();
  if (perm.display !== 'granted') return;
  const [hour, minute] = value.split(':').map(Number);
  await LocalNotifications.schedule({
    notifications: [{
      id: KHATMA_NOTIF_ID,
      title: 'ورد الختمة اليومي',
      body: 'حان وقت وردك اليومي من القرآن الكريم.',
      schedule: { on: { hour, minute }, allowWhileIdle: true }
    }]
  });
}

function openPrintedPage(pageNumber) {
  if (typeof window.alquranJumpToPage === 'function') {
    window.alquranJumpToPage(pageNumber);
  }
}

function draw() {
  const k = load();
  const bar = make('div', { className: 'xbar' });
  if (!k) {
    const days = make('select', { ariaLabel: 'مدة الختمة' },
      ...[30, 60, 120, 240].map((d) => new Option(`ختمة في ${d} يومًا`, d))
    );
    bar.append(
      days,
      make('button', {
        type: 'button',
        className: 'xprimary',
        textContent: 'ابدأ ختمة جديدة',
        onclick: () => save({ page: 0, per: Math.ceil(604 / Number(days.value)), startedAt: Date.now() })
      })
    );
    card.replaceChildren(
      make('div', { className: 'khatma-head' },
        make('b', { textContent: '📖 خطة الختمة' }),
        make('span', { textContent: '604 صفحات' })
      ),
      make('p', { className: 'khatma-sub', textContent: 'اختر المدة المناسبة وسنقسم لك وردك اليومي تلقائيًا.' }),
      bar
    );
    return;
  }

  const page = Math.min(604, Number(k.page) || 0);
  const per = Math.max(1, Number(k.per) || 21);
  const pct = Math.round((page / 604) * 100);
  const done = page >= 604;
  const today = new Date().toDateString();
  const nextStart = page + 1;
  const nextEnd = Math.min(604, page + per);
  const status = done
    ? 'ما شاء الله! أتممت الختمة المباركة 🎉'
    : k.date === today
      ? `أنجزت ورد اليوم · المتبقي ${604 - page} صفحة`
      : `ورد اليوم: صفحة ${nextStart} إلى ${nextEnd} (${nextEnd - nextStart + 1} صفحة)`;

  if (!done) {
    bar.append(make('button', {
      type: 'button',
      className: 'xaccent',
      textContent: `افتح صفحة ${nextStart}`,
      onclick: () => openPrintedPage(nextStart)
    }));
  }
  if (!done && k.date !== today) {
    bar.append(make('button', {
      type: 'button',
      className: 'xprimary',
      textContent: '✓ أتممت ورد اليوم',
      onclick: () => save({ ...k, page: nextEnd, date: today })
    }));
  }

  const time = make('input', { type: 'time', value: k.time || '', ariaLabel: 'وقت التذكير اليومي' });
  time.onchange = () => { save({ ...k, time: time.value }); remind(time.value).catch(() => {}); };

  let armed = false;
  const reset = make('button', {
    type: 'button',
    className: 'khatma-danger',
    textContent: 'إعادة الضبط',
    onclick: () => {
      if (!armed) {
        armed = true;
        reset.textContent = 'تأكيد المسح؟';
        setTimeout(() => { if (armed) { armed = false; reset.textContent = 'إعادة الضبط'; } }, 3500);
        return;
      }
      localStorage.removeItem('khatma');
      remind('').catch(() => {});
      draw();
    }
  });

  bar.append(make('label', { className: 'khatma-reminder' }, 'تذكير ', time), reset);

  const track = make('div', { className: 'khatma-track' }, make('span', { style: `width:${pct}%` }));
  card.replaceChildren(
    make('div', { className: 'khatma-head' },
      make('b', { textContent: '📖 ورد الختمة' }),
      make('span', { textContent: `${page} / 604 · ${pct}%` })
    ),
    make('p', { className: 'khatma-sub', textContent: status }),
    track,
    bar
  );
}
draw();
document.addEventListener('visibilitychange', () => { if (!document.hidden) draw(); });

// ---- الوضع الليلي الحقيقي ----
function applyNightMode(on) {
  document.documentElement.classList.toggle('night', on);
  localStorage.setItem('night', on ? '1' : '0');
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute('content', on ? '#0d1915' : '#073d35');
  const toggleBtn = q('#themeToggleBtn');
  if (toggleBtn) {
    toggleBtn.textContent = on ? '☀' : '☽';
    toggleBtn.setAttribute('aria-label', on ? 'تفعيل الوضع النهاري' : 'تفعيل الوضع الليلي');
    toggleBtn.setAttribute('aria-pressed', String(on));
  }
  const nightSwitch = q('#nightModeToggle');
  if (nightSwitch) nightSwitch.checked = on;
}
applyNightMode(localStorage.getItem('night') === '1');
q('#themeToggleBtn')?.addEventListener('click', () => {
  applyNightMode(!document.documentElement.classList.contains('night'));
});
q('#nightModeToggle')?.addEventListener('change', (e) => {
  applyNightMode(e.target.checked);
});

// ---- الاستماع المكرر ومراجعة الحفظ (Spaced Repetition) ----
const player = new Audio();
let left = 0;
const times = make('select', { ariaLabel: 'عدد التكرار' }, ...[3, 5, 10, 20].map((n) => new Option(`تكرار ${n}×`, n)));
const repeatBtn = make('button', { type: 'button', className: 'xprimary', textContent: '🔁 كرّر الآية' });
const pad = (n) => String(n).padStart(3, '0');

function resetRepeatLabel() {
  repeatBtn.textContent = '🔁 كرّر الآية';
}
player.onended = () => {
  if (left-- > 0) {
    repeatBtn.textContent = `⏹ إيقاف (${left + 1})`;
    player.play().catch(resetRepeatLabel);
  } else {
    resetRepeatLabel();
  }
};
player.addEventListener('pause', () => { if (player.ended || left <= 0) resetRepeatLabel(); });

repeatBtn.onclick = () => {
  if (!player.paused) {
    player.pause();
    left = 0;
    resetRepeatLabel();
    return;
  }
  const [, s, a] = verse.value.split('/');
  if (!s || !a) return;
  player.src = `https://everyayah.com/data/Alafasy_128kbps/${pad(s)}${pad(a)}.mp3`;
  left = Number(times.value) - 1;
  repeatBtn.textContent = `⏹ إيقاف (${times.value})`;
  player.play().catch(() => {
    resetRepeatLabel();
    text.textContent = 'تعذر تشغيل صوت الآية. تحقق من اتصالك بالإنترنت.';
  });
};

const hifzBtn = make('button', {
  type: 'button',
  className: 'xaccent',
  textContent: '☆ أضف الصفحة للحفظ',
  onclick: () => {
    const page = q('#quranContent .mushaf-page:not([hidden])')?.dataset.printedPage;
    if (!page) return;
    saveHifz({ ...hifz(), [page]: { step: 0, due: inDays(1) } });
    hifzBtn.textContent = 'أضيفت للمراجعة ✓';
    setTimeout(() => { hifzBtn.textContent = '☆ أضف الصفحة للحفظ'; }, 2000);
  }
});

toolbarRow.append(times, repeatBtn, hifzBtn);
new MutationObserver(() => {
  if (box.hidden) { player.pause(); left = 0; resetRepeatLabel(); }
}).observe(box, { attributes: true });
verse.addEventListener('change', () => { player.pause(); left = 0; resetRepeatLabel(); });

const review = make('section', { className: 'khatma', id: 'hifzCard' });
card.after(review);
const inDays = (n) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d.getTime();
};
function hifz() { try { return JSON.parse(localStorage.getItem('hifz')) || {}; } catch { return {}; } }
function saveHifz(h) { localStorage.setItem('hifz', JSON.stringify(h)); drawHifz(); }

function drawHifz() {
  const all = hifz();
  const keys = Object.keys(all);
  review.hidden = !keys.length;
  if (!keys.length) return;
  const steps = [1, 3, 7, 14, 30];
  const due = Object.entries(all).filter(([, v]) => v.due <= Date.now());
  const bar = make('div', { className: 'xbar' });
  due.forEach(([page, v]) => {
    bar.append(
      make('button', {
        type: 'button',
        className: 'xaccent',
        textContent: `افتح ص ${page}`,
        onclick: () => openPrintedPage(Number(page))
      }),
      make('button', {
        type: 'button',
        className: 'xprimary',
        textContent: `راجعت ص ${page} ✓`,
        onclick: () => {
          const step = Math.min(v.step + 1, steps.length - 1);
          saveHifz({ ...all, [page]: { step, due: inDays(steps[step]) } });
        }
      })
    );
  });
  review.replaceChildren(
    make('div', { className: 'khatma-head' },
      make('b', { textContent: '🧠 مراجعة الحفظ' }),
      make('span', { textContent: `${keys.length} صفحة محفوظة` })
    ),
    make('p', {
      className: 'khatma-sub',
      textContent: due.length ? `لديك ${due.length} صفحة مستحقة للمراجعة اليوم:` : 'لا توجد صفحات مستحقة للمراجعة اليوم. أحسنت!'
    }),
    bar
  );
}
drawHifz();
document.addEventListener('visibilitychange', () => { if (!document.hidden) drawHifz(); });
