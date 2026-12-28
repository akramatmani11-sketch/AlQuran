// وضع رمضان: عداد السحور والإفطار + الإمساكية
const DAY = 864e5;
const hm = t => String(t).match(/\d{1,2}:\d{2}/)?.[0] || '--:--';
const dateOf = d => { const [day, month, year] = d.g.split('-').map(Number); return new Date(year, month - 1, day); };
const at = (d, key) => { const x = dateOf(d); x.setHours(...hm(d[key]).split(':').map(Number)); return x; };
let days = [], card, timer;

const style = document.createElement('style');
style.textContent = `.rmd{margin:14px 0;padding:18px 14px;border-radius:20px;background:#1f2747;color:#f6eddc;text-align:center}
.rmd-head{display:flex;justify-content:center;align-items:center;gap:10px;color:#e2bd6e}
.rmd-moon{width:20px;height:20px;border-radius:50%;box-shadow:-6px 3px 0 #e2bd6e;transform:translateX(6px)}
.rmd>b{display:block;font-size:40px;direction:ltr;font-variant-numeric:tabular-nums}
.rmd summary{cursor:pointer;color:#e2bd6e;padding:10px}
.rmd table{width:100%;border-collapse:collapse;font-size:12px}
.rmd td,.rmd th{padding:6px 2px;border-bottom:1px solid #ffffff1f}
.rmd tr.now{background:#e2bd6e;color:#1f2747}
.rmd small{display:block;opacity:.75;font-size:10px;margin-top:8px}`;
document.head.append(style);

export async function loadRamadan(hijri, coords, method) {
  if (!hijri || !coords) return;
  const start = Date.now() + (((9 - Number(hijri.month.number) + 12) % 12) * 29.53 - (Number(hijri.day) - 1)) * DAY;
  const months = new Set();
  for (let t = start - 3 * DAY; t <= start + 36 * DAY; t += DAY) { const d = new Date(t); months.add(d.getFullYear() + '/' + (d.getMonth() + 1)); }
  const key = 'ramadan:' + [...months, coords.lat, coords.lon, method].join('|');
  try {
    const results = await Promise.all([...months].map(async m => {
      const r = await (await fetch(`https://api.aladhan.com/v1/calendar/${m}?latitude=${coords.lat}&longitude=${coords.lon}&method=${method}`)).json();
      if (r.code !== 200) throw new Error('calendar');
      return r.data;
    }));
    days = results.flat().filter(x => Number(x.date.hijri.month.number) === 9)
      .map(x => ({ g: x.date.gregorian.date, Imsak: x.timings.Imsak, Fajr: x.timings.Fajr, Maghrib: x.timings.Maghrib }));
    localStorage.setItem(key, JSON.stringify(days));
  } catch { days = JSON.parse(localStorage.getItem(key) || '[]'); }
  if (!days.length) return;
  build();
  clearInterval(timer); timer = setInterval(tick, 1000); tick();
}

function build() {
  if (!card) {
    card = document.createElement('section');
    card.className = 'rmd';
    document.querySelector('#prayerTimes').closest('section').after(card);
  }
  const today = new Date().toDateString();
  const rows = days.map((d, i) => `<tr class="${dateOf(d).toDateString() === today ? 'now' : ''}"><td>${i + 1}</td><td dir="ltr">${d.g.slice(0, 5).replace('-', '/')}</td><td>${hm(d.Imsak)}</td><td>${hm(d.Fajr)}</td><td>${hm(d.Maghrib)}</td></tr>`).join('');
  card.innerHTML = `<div class="rmd-head"><i class="rmd-moon"></i><span></span></div><b></b>
<details><summary>الإمساكية</summary><table><tr><th>رمضان</th><th>التاريخ</th><th>الإمساك</th><th>الفجر</th><th>المغرب</th></tr>${rows}</table></details>
<small>التواريخ حسابية، والعبرة بالإعلان الرسمي لرؤية الهلال.</small>`;
}

function tick() {
  const now = new Date(), first = dateOf(days[0]);
  let label, value;
  if (now < first) {
    label = 'الأيام الباقية على رمضان';
    value = Math.round((first - new Date().setHours(0, 0, 0, 0)) / DAY);
  } else {
    const next = days.flatMap(d => [['باقي على الفجر (آخر السحور)', at(d, 'Fajr')], ['باقي على الإفطار', at(d, 'Maghrib')]]).find(e => e[1] > now);
    card.hidden = !next;
    if (!next) return;
    const s = Math.floor((next[1] - now) / 1000);
    label = next[0];
    value = [s / 3600, s / 60 % 60, s % 60].map(n => String(Math.floor(n)).padStart(2, '0')).join(':');
  }
  card.querySelector('span').textContent = label;
  card.querySelector('b').textContent = value;
}
