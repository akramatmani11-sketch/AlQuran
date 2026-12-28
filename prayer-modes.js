const STORAGE_KEY = "prayer_alert_modes_v1";
const adhanAudio = new Audio("/audio/adhan.mp3"); // تأكد أن الملف موجود في public/audio/adhan.mp3

function loadModes() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
}

function saveModes(modes) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(modes));
}

function setActiveButton(card, mode) {
  card.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });
}

function previewMode(mode) {
  adhanAudio.pause();
  adhanAudio.currentTime = 0;

  if (mode === "adhan") {
    adhanAudio.play().catch(() => {});
  } else if (mode === "vibrate" && navigator.vibrate) {
    navigator.vibrate([250, 120, 250]);
  }
}

export function initPrayerModes(container = document) {
  const modes = loadModes();

  container.querySelectorAll(".prayer-card").forEach((card) => {
    const prayer = card.dataset.prayer;
    const current = modes[prayer] || "adhan";
    setActiveButton(card, current);

    card.querySelectorAll(".mode-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.mode;
        modes[prayer] = mode;
        saveModes(modes);
        setActiveButton(card, mode);
        previewMode(mode);
      });
    });
  });
}

export function getPrayerMode(prayerName) {
  const modes = loadModes();
  return modes[prayerName] || "adhan";
}