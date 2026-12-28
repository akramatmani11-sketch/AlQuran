// التفسير، الختمة، الوضع الليلي
import { LocalNotifications } from '@capacitor/local-notifications';
const q = s => document.querySelector(s);
const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

document.head.append(make('style', { textContent: `
html.night{filter:invert(.92) hue-rotate(180deg);background:#f4f7f2}
html.night img{filter:invert(1) hue-rotate(180deg) brightness(.85)}
html.night .rmd{filter:invert(1) hue-rotate(180deg)}
#tafsirBox{position:fixed;inset:0;z-index:1000;background:#f6eddc;color:#303a27;overflow:auto;padding:calc(14px + env(safe-area-inset-top)) 18px 40px;line-height:2.1}
#tafsirBox[hidden]{display:none}
.xbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.xbar button,.xbar select,.xbar input,.xbtn{font:inherit;border:1px solid #c08e3a;border-radius:10px;background:#fffaf0;color:#303a27;padding:6px 12px}
.khatma{margin:14px 0;padding:16px;border-radius:18px;background:#f6eddc;border:1px solid #cfc5ad}
.khatma progress{width:100%;accent-color:#606c38}` }));

// التفسير: يُعرض كما هو من المصدر
const text = make('p', { style: 'white-space:pre-line' });
const verse = make('select', { ariaLabel: 'الآية' });
const book = make('select', { ariaLabel: 'التفسير' }, new Option('الميسر', 'ar-tafsir-muyassar'), new Option('ابن كثير', 'ar-tafsir-ibn-kathir'));
const box = make('div', { id: 'tafsirBox', hidden: true },
  make('div', { className: 'xbar' }, make('button', { textContent: 'إغلاق', onclick: () => { box.hidden = true; } }), book, verse),
  text, make('small', { textContent: 'المصدر: spa5k/tafsir_api عن quran.com' }));
document.body.append(box);

async function showTafsir() {
  const [globalAyah] = verse.value.split('/');
  const url = `https://cdn.jsdelivr.net/gh/spa5k/tafsir_api@v1.2.1/tafsir/${book.value}/${globalAyah}.json`;
  text.textContent = 'جارٍ التحميل…';
  try {
    const cache = await window.caches?.open('tafsir');
    let res = await cache?.match(url);
    if (!res) { res = await fetch(url); if (!res.ok) throw new Error(); await cache?.put(url, res.clone()); }
    const data = await res.json();
    if (url.includes(`/${book.value}/${verse.value}.`)) text.textContent = data.text || 'لا يوجد نص في المصدر.';
  } catch { text.textContent = 'تعذر تحميل التفسير. تحقق من الإنترنت.'; }
}
book.onchange = verse.onchange = showTafsir;

q('#mushafToolbar')?.append(make('button', { textContent: 'تفسير وحفظ', onclick: () => {
  const list = JSON.parse(q('#quranContent .mushaf-page:not([hidden])')?.dataset.ayahs || '[]');
  if (!list.length) return;
  verse.replaceChildren(...list.map(([s, a, global]) => new Option(`السورة ${s}، الآية ${a}`, `${global}/${s}/${a}`)));
  box.hidden = false; showTafsir();
} }));

// الختمة
const card = make('section', { className: 'khatma' });
q('#prayerTimes').closest('section').after(card);
const load = () => { try { return JSON.parse(localStorage.getItem('khatma')); } catch { return null; } };
const save = k => { localStorage.setItem('khatma', JSON.stringify(k)); draw(); };

async function remind(value) {
  if (!window.Capacitor?.isNativePlatform?.()) return;
  await LocalNotifications.cancel({ notifications: [{ id: 89000 }, ...Array.from({ length: 30 }, (_, i) => ({ id: 89010 + i }))] }).catch(() => {});
  if (!value || (await LocalNotifications.requestPermissions()).display !== 'granted') return;
  const [hour, minute] = value.split(':').map(Number);
  await LocalNotifications.schedule({ notifications: [{ id: 89000, title: 'ورد الختمة', body: 'حان وقت وردك اليومي.', schedule: { on: { hour, minute }, allowWhileIdle: true } }] });
}

function draw() {
  const k = load();
  const bar = make('div', { className: 'xbar' });
  if (!k) {
    const days = make('select', { ariaLabel: 'مدة الختمة' }, ...[30, 60, 120, 240].map(d => new Option(d + ' يوماً', d)));
    bar.append(days, make('button', { textContent: 'ابدأ الختمة', onclick: () => save({ page: 0, per: Math.ceil(604 / days.value) }) }));
    card.replaceChildren(make('b', { textContent: 'الختمة' }), bar);
    return;
  }
  const done = k.page >= 604, today = new Date().toDateString();
  const status = done ? 'أتممت الختمة' : k.date === today ? 'ورد اليوم مكتمل ✓' : `ورد اليوم: من صفحة ${k.page + 1} إلى ${Math.min(604, k.page + k.per)}`;
  if (!done && k.date !== today) bar.append(make('button', { textContent: 'قرأت الورد', onclick: () => save({ ...k, page: Math.min(604, k.page + k.per), date: today }) }));
  const time = make('input', { type: 'time', value: k.time || '', ariaLabel: 'وقت التذكير' });
  time.onchange = () => { save({ ...k, time: time.value }); remind(time.value).catch(() => {}); };
  const reset = make('button', { textContent: 'ختمة جديدة', onclick: () => {
    if (reset.textContent !== 'اضغط للتأكيد') { reset.textContent = 'اضغط للتأكيد'; return; }
    localStorage.removeItem('khatma'); remind('').catch(() => {}); draw();
  } });
  bar.append(make('label', { textContent: 'التذكير ' }, time), reset);
  card.replaceChildren(make('b', { textContent: status }), make('progress', { max: 604, value: k.page }), bar);
}
draw();
document.addEventListener('visibilitychange', draw);

// الوضع الليلي
const night = on => document.documentElement.classList.toggle('night', on);
night(localStorage.getItem('night') === '1');
q('#settings .page-heading')?.after(make('button', { className: 'xbtn', textContent: '🌙 الوضع الليلي', onclick: () => {
  const on = !document.documentElement.classList.contains('night');
  night(on); localStorage.setItem('night', on ? '1' : '0');
} }));

// الاستماع المكرر ومراجعة الحفظ
const player = new Audio();
let left = 0;
const times = make('select', { ariaLabel: 'عدد التكرار' }, ...[3, 5, 10, 20].map(n => new Option(`${n} مرات`, n)));
const pad = n => String(n).padStart(3, '0');
player.onended = () => { if (left-- > 0) player.play().catch(() => {}); };
box.querySelector('.xbar').append(times,
  make('button', { textContent: '🔁 كرّر الآية', onclick: () => {
    if (!player.paused) { player.pause(); return; }
    const [, s, a] = verse.value.split('/');
    player.src = `https://everyayah.com/data/Alafasy_128kbps/${pad(s)}${pad(a)}.mp3`;
    left = times.value - 1;
    player.play().catch(() => { text.textContent = 'تعذر تشغيل الصوت. تحقق من الإنترنت.'; });
  } }),
  make('button', { textContent: 'حفظت هذه الصفحة', onclick: e => {
    const page = q('#quranContent .mushaf-page:not([hidden])')?.dataset.printedPage;
    if (!page) return;
    saveHifz({ ...hifz(), [page]: { step: 0, due: inDays(1) } });
    e.target.textContent = 'أضيفت للمراجعة ✓';
    setTimeout(() => { e.target.textContent = 'حفظت هذه الصفحة'; }, 2000);
  } }));
new MutationObserver(() => { if (box.hidden) player.pause(); }).observe(box, { attributes: true });
verse.addEventListener('change', () => player.pause());

const review = make('section', { className: 'khatma' });
card.after(review);
const inDays = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n); return d.getTime(); };
function hifz() { try { return JSON.parse(localStorage.getItem('hifz')) || {}; } catch { return {}; } }
function saveHifz(h) { localStorage.setItem('hifz', JSON.stringify(h)); drawHifz(); }
function drawHifz() {
  const all = hifz(), steps = [1, 3, 7, 14, 30];
  review.hidden = !Object.keys(all).length;
  const due = Object.entries(all).filter(([, v]) => v.due <= Date.now());
  review.replaceChildren(make('b', { textContent: due.length ? 'راجع اليوم، ثم اضغط على الصفحة' : 'لا توجد مراجعة اليوم' }),
    make('div', { className: 'xbar' }, ...due.map(([page, v]) => make('button', { textContent: `صفحة ${page} ✓`, onclick: () => {
      const step = Math.min(v.step + 1, steps.length - 1);
      saveHifz({ ...all, [page]: { step, due: inDays(steps[step]) } });
    } }))));
}
drawHifz();
document.addEventListener('visibilitychange', drawHifz);
