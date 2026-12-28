const STORAGE_KEY = "prayer_alert_modes_v1";
const ADHAN_MODE_PREFIX = "adhanMode_";
const adhanAudio = new Audio("./adhan_omar_hisham.mp3");

function loadModes() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; }
  catch { return {}; }
}

function saveModes(modes) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(modes));
}

const normalizeMode = (mode) => mode === "adhan" ? "sound" : mode;
const validMode = (mode) => ["sound", "vibrate", "silent"].includes(mode);

export function getPrayerMode(prayerName) {
  const legacy = localStorage.getItem(ADHAN_MODE_PREFIX + prayerName);
  const saved = loadModes()[prayerName];
  const mode = normalizeMode(legacy || saved || "sound");
  return validMode(mode) ? mode : "sound";
}

export function setPrayerMode(prayerName, mode) {
  const normalized = normalizeMode(mode);
  if (!validMode(normalized)) return;
  localStorage.setItem(ADHAN_MODE_PREFIX + prayerName, normalized);
  const modes = loadModes();
  modes[prayerName] = normalized;
  saveModes(modes);
}

export function previewMode(mode) {
  const wasPlaying = !adhanAudio.paused;
  adhanAudio.pause();
  adhanAudio.currentTime = 0;
  if (mode === "sound") { if (!wasPlaying) adhanAudio.play().catch(() => {}); }
  else if (mode === "vibrate" && navigator.vibrate) navigator.vibrate([250, 120, 250]);
}

// Works with the app's existing settings rows, and also with the original standalone card markup.
export function initPrayerModes(container = document) {
  container.querySelectorAll(".adhan-mode-row, .prayer-card").forEach((card) => {
    const prayer = card.dataset.prayerMode || card.dataset.prayer;
    if (!prayer) return;
    const buttons = card.querySelectorAll("button[data-mode]");
    const current = getPrayerMode(prayer);
    buttons.forEach((btn) => {
      const mode = normalizeMode(btn.dataset.mode);
      btn.classList.toggle("selected", mode === current);
      btn.classList.toggle("active", mode === current);
      btn.setAttribute("aria-pressed", String(mode === current));
      if (btn.dataset.boundPrayerMode) return;
      btn.dataset.boundPrayerMode = "true";
      btn.addEventListener("click", () => {
        setPrayerMode(prayer, btn.dataset.mode);
        buttons.forEach((item) => {
          const selected = normalizeMode(item.dataset.mode) === getPrayerMode(prayer);
          item.classList.toggle("selected", selected);
          item.classList.toggle("active", selected);
          item.setAttribute("aria-pressed", String(selected));
        });
        previewMode(normalizeMode(btn.dataset.mode));
      });
    });
  });
}
