// وضع رمضان: عداد السحور والإفطار + الإمساكية
const DAY = 864e5;
const hm = (t) => String(t).match(/\d{1,2}:\d{2}/)?.[0] || '--:--';
const dateOf = (d) => {
  const [day, month, year] = d.g.split('-').map(Number);
  return new Date(year, month - 1, day);
};
const at = (d, key) => {
  const x = dateOf(d);
  const [h, m] = hm(d[key]).split(':').map(Number);
  x.setHours(Number.isFinite(h) ? h : 0, Number.isFinite(m) ? m : 0, 0, 0);
  return x;
};
let days = [];
let card;
let timer;

const style = document.createElement('style');
style.textContent = `.rmd{margin:14px 0;padding:18px 14px;border-radius:21px;background:linear-gradient(145deg,#17243f,#233056);color:#f6eddc;text-align:center;border:1px solid #d2b47655;box-shadow:0 10px 26px #0f172a26}
.rmd-head{display:flex;justify-content:center;align-items:center;gap:10px;color:#e6c473;font-weight:700;font-size:13px}
.rmd-moon{width:18px;height:18px;border-radius:50%;box-shadow:-6px 3px 0 #e6c473;transform:translateX(6px);flex-shrink:0}
.rmd>b{display:block;font-size:36px;direction:ltr;font-variant-numeric:tabular-nums;margin:6px 0;letter-spacing:1px}
.rmd summary{cursor:pointer;color:#e6c473;padding:8px;font-weight:700;font-size:12px}
.rmd table{width:100%;border-collapse:collapse;font-size:11px;margin-top:6px}
.rmd td,.rmd th{padding:7px 2px;border-bottom:1px solid #ffffff1f}
.rmd tr.now{background:#e6c473;color:#17243f;font-weight:800}
.rmd small{display:block;opacity:.78;font-size:10px;margin-top:8px;line-height:1.6}`;
document.head.append(style);

export async function loadRamadan(hijri, coords, method) {
  if (!hijri || !coords) return;
  const start = Date.now() + (((9 - Number(hijri.month.number) + 12) % 12) * 29.53 - (Number(hijri.day) - 1)) * DAY;
  const months = new Set();
  for (let t = start - 3 * DAY; t <= start + 36 * DAY; t += DAY) {
    const d = new Date(t);
    months.add(d.getFullYear() + '/' + (d.getMonth() + 1));
  }
  const key = 'ramadan:' + [...months, Number(coords.lat).toFixed(2), Number(coords.lon).toFixed(2), method].join('|');
  try { days = JSON.parse(localStorage.getItem(key) || '[]'); } catch { days = []; }
  if (!Array.isArray(days) || !days.length) {
    try {
      const results = await Promise.all([...months].map(async (m) => {
        const r = await (await fetch(`https://api.aladhan.com/v1/calendar/${m}?latitude=${coords.lat}&longitude=${coords.lon}&method=${method}`)).json();
        if (r.code !== 200) throw new Error('calendar');
        return r.data;
      }));
      days = results.flat()
        .filter((x) => Number(x.date.hijri.month.number) === 9)
        .map((x) => ({ g: x.date.gregorian.date, Imsak: x.timings.Imsak, Fajr: x.timings.Fajr, Maghrib: x.timings.Maghrib }));
      if (days.length) localStorage.setItem(key, JSON.stringify(days));
    } catch { days = []; }
  }
  if (!days.length) return;
  build();
  clearInterval(timer);
  timer = setInterval(tick, 1000);
  tick();
}

function build() {
  if (!card) {
    card = document.createElement('section');
    card.className = 'rmd';
    card.id = 'ramadanCard';
    const target = document.querySelector('#hifzCard') || document.querySelector('#khatmaCard') || document.querySelector('#prayerTimes')?.closest('section');
    target?.after(card);
  }
  const today = new Date().toDateString();
  const table = document.createElement('table');
  const header = document.createElement('tr');
  ['رمضان', 'التاريخ', 'الإمساك', 'الفجر', 'المغرب'].forEach((label) => {
    const th = document.createElement('th');
    th.textContent = label;
    header.append(th);
  });
  table.append(header);
  days.forEach((d, i) => {
    const tr = document.createElement('tr');
    if (dateOf(d).toDateString() === today) tr.className = 'now';
    const vals = [String(i + 1), d.g.slice(0, 5).replace('-', '/'), hm(d.Imsak), hm(d.Fajr), hm(d.Maghrib)];
    vals.forEach((val, idx) => {
      const td = document.createElement('td');
      td.textContent = val;
      if (idx >= 1) td.dir = 'ltr';
      tr.append(td);
    });
    table.append(tr);
  });

  const head = document.createElement('div');
  head.className = 'rmd-head';
  const moon = document.createElement('i');
  moon.className = 'rmd-moon';
  const label = document.createElement('span');
  head.append(moon, label);

  const counter = document.createElement('b');
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = 'عرض إمساكية رمضان';
  details.append(summary, table);

  const note = document.createElement('small');
  note.textContent = 'التواريخ حسابية، والعبرة بالإعلان الرسمي لرؤية الهلال.';

  card.replaceChildren(head, counter, details, note);
}

function tick() {
  if (!card || !days.length) return;
  const now = new Date();
  const first = dateOf(days[0]);
  let label;
  let value;
  if (now < first) {
    const daysLeft = Math.ceil((first.getTime() - new Date().setHours(0, 0, 0, 0)) / DAY);
    label = 'الأيام الباقية على شهر رمضان المبارك';
    value = `${daysLeft} يومًا`;
    card.querySelector('b').dir = 'rtl';
    card.hidden = false;
  } else {
    const next = days
      .flatMap((d) => [['باقي على الفجر (آخر السحور)', at(d, 'Fajr')], ['باقي على الإفطار (المغرب)', at(d, 'Maghrib')]])
      .find((e) => e[1] > now);
    card.hidden = !next;
    if (!next) return;
    const s = Math.floor((next[1] - now) / 1000);
    label = next[0];
    value = [s / 3600, (s / 60) % 60, s % 60].map((n) => String(Math.floor(n)).padStart(2, '0')).join(':');
    card.querySelector('b').dir = 'ltr';
  }
  card.querySelector('.rmd-head span').textContent = label;
  card.querySelector('b').textContent = value;
}
