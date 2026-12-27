/**
 * 西班牙语原生 TTS 发音引擎（基于 Web Speech API）
 * 支持西班牙本土 (es-ES) 与拉美 (es-MX) 语音切换，支持正常/慢速朗读与连续磨耳朵播报。
 */

let preferredLang = "es-ES";
let speechRate = 0.95;
let cachedVoices = [];
let autoPlayActive = false;

function loadVoices() {
  if (!("speechSynthesis" in window)) return [];
  cachedVoices = window.speechSynthesis.getVoices() || [];
  return cachedVoices;
}

if (typeof window !== "undefined" && "speechSynthesis" in window) {
  loadVoices();
  window.speechSynthesis.onvoiceschanged = loadVoices;
}

export function setSpeechConfig({ voiceLang, rate }) {
  if (voiceLang) preferredLang = voiceLang;
  if (typeof rate === "number" && rate >= 0.5 && rate <= 1.5) speechRate = rate;
}

export function getSpeechConfig() {
  return { voiceLang: preferredLang, rate: speechRate };
}

function pickSpanishVoice(lang) {
  const voices = cachedVoices.length ? cachedVoices : loadVoices();
  const target = (lang || preferredLang).toLowerCase();
  return (
    voices.find((v) => v.lang.toLowerCase() === target) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(target.slice(0, 5))) ||
    voices.find((v) => v.lang.toLowerCase().startsWith("es")) ||
    null
  );
}

export function stopSpeaking() {
  autoPlayActive = false;
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

export function speakSpanish(text, { rate = null, lang = null, onEnd = null } = {}) {
  const cleaned = String(text || "")
    .replace(/[（(][^()（）]*[\u4e00-\u9fff][^()（）]*[）)]/g, "")
    .replace(/[*`_#]/g, "")
    .trim();
  if (!cleaned) return false;
  if (!("speechSynthesis" in window)) {
    if (onEnd) onEnd();
    return false;
  }

  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(cleaned);
  const chosenLang = lang || preferredLang;
  utter.lang = chosenLang;
  utter.rate = rate ?? speechRate;
  const voice = pickSpanishVoice(chosenLang);
  if (voice) utter.voice = voice;
  if (onEnd) utter.onend = onEnd;
  utter.onerror = () => {
    if (onEnd) onEnd();
  };
  window.speechSynthesis.speak(utter);
  return true;
}

export function isAutoPlaying() {
  return autoPlayActive;
}

export function startVocabPlaylist(items, onStep, onDone) {
  if (!items || !items.length) return;
  stopSpeaking();
  autoPlayActive = true;
  let idx = 0;

  const playNext = () => {
    if (!autoPlayActive || idx >= items.length) {
      autoPlayActive = false;
      if (onDone) onDone();
      return;
    }
    const item = items[idx];
    if (onStep) onStep(idx, item);
    speakSpanish(`${item.speakTerm || item.term}. ${item.exampleEs || ""}`, {
      onEnd: () => {
        if (!autoPlayActive) return;
        idx++;
        setTimeout(playNext, 850);
      },
    });
  };
  playNext();
}
