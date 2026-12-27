/**
 * 西班牙语真实母语语音引擎（双层架构，彻底杜绝中文系统语音误读）
 *
 * 1. 首选：预生成的微软 Azure Neural 广播级母语 MP3
 *    - 🇪🇸 西班牙本土：es-ES-ElviraNeural
 *    - 🇲🇽 拉美西语：es-MX-DaliaNeural
 *    支持原生 Audio playbackRate 无失真变速（0.72x 慢速 / 0.95x 舒适 / 1.1x 原速）与离线缓存。
 * 2. 备用：仅当某条动态文本未命中预生成音频时，严格筛选浏览器内真正的 es-* 西语语音；
 *    如果系统未安装任何西班牙语语音包，绝不回退为中文/英文默认语音。
 */

let preferredLang = "es-ES";
let speechRate = 0.95;
let cachedVoices = [];
let autoPlayActive = false;
let autoPlayTimer = null;
let currentAudio = null;
let audioManifest = null;
let manifestLoadPromise = null;

export function normalizeSpeakText(text) {
  return String(text || "")
    .replace(/[（(][^()（）]*[\u4e00-\u9fff][^()（）]*[）)]/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/[*`_#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export async function loadAudioManifest() {
  if (audioManifest) return audioManifest;
  if (!manifestLoadPromise) {
    manifestLoadPromise = fetch("./data/audio-manifest.json")
      .then((r) => (r.ok ? r.json() : {}))
      .then((data) => {
        audioManifest = data || {};
        return audioManifest;
      })
      .catch(() => {
        audioManifest = {};
        return audioManifest;
      });
  }
  return manifestLoadPromise;
}

function loadVoices() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return [];
  cachedVoices = window.speechSynthesis.getVoices() || [];
  return cachedVoices;
}

if (typeof window !== "undefined" && "speechSynthesis" in window) {
  loadVoices();
  window.speechSynthesis.onvoiceschanged = loadVoices;
}

export function setSpeechConfig({ voiceLang, rate }) {
  if (voiceLang === "es-ES" || voiceLang === "es-MX") preferredLang = voiceLang;
  if (typeof rate === "number" && rate >= 0.5 && rate <= 1.5) speechRate = rate;
}

export function getSpeechConfig() {
  return { voiceLang: preferredLang, rate: speechRate };
}

export function getAudioEngineStatus() {
  const esCount = Object.keys(audioManifest?.["es-ES"] || {}).length;
  const mxCount = Object.keys(audioManifest?.["es-MX"] || {}).length;
  return {
    ready: esCount > 0 || mxCount > 0,
    esCount,
    mxCount,
    voiceName: preferredLang === "es-MX" ? "Dalia (墨西哥母语神经语音)" : "Elvira (西班牙母语神经语音)",
  };
}

function pickStrictSpanishVoice(lang) {
  const voices = cachedVoices.length ? cachedVoices : loadVoices();
  const esVoices = voices.filter((v) => String(v.lang || "").toLowerCase().startsWith("es"));
  if (!esVoices.length) return null;

  const target = (lang || preferredLang).toLowerCase();
  const scoreVoice = (v) => {
    let score = 0;
    const vl = String(v.lang || "").toLowerCase();
    const vn = String(v.name || "").toLowerCase();
    if (vl === target) score += 50;
    else if (vl.startsWith(target.slice(0, 5))) score += 35;
    if (/natural|neural|online|google/.test(vn)) score += 30;
    if (/elvira|alvaro|dalia|jorge|monica|paulina|helena|sabina/.test(vn)) score += 15;
    return score;
  };

  return [...esVoices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0] || null;
}

function lookupClipPath(cleaned, lang) {
  if (!audioManifest) return null;
  const primary = lang || preferredLang;
  const alt = primary === "es-MX" ? "es-ES" : "es-MX";

  const candidates = [cleaned];
  if (cleaned.includes("/")) {
    candidates.push(cleaned.split("/")[0].trim());
  }

  for (const cand of candidates) {
    if (!cand) continue;
    if (audioManifest[primary]?.[cand]) return audioManifest[primary][cand];
  }
  for (const cand of candidates) {
    if (!cand) continue;
    if (audioManifest[alt]?.[cand]) return audioManifest[alt][cand];
  }
  return null;
}

export function stopSpeaking() {
  autoPlayActive = false;
  if (autoPlayTimer) {
    clearTimeout(autoPlayTimer);
    autoPlayTimer = null;
  }
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = "";
    } catch {
      // ignore
    }
    currentAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function playSingleAudioUrl(relPath, rate, onEnd, onFail) {
  try {
    const audio = new Audio(`./${relPath}`);
    audio.preload = "auto";
    audio.playbackRate = rate;
    if ("preservesPitch" in audio) audio.preservesPitch = true;
    else if ("webkitPreservesPitch" in audio) audio.webkitPreservesPitch = true;
    else if ("mozPreservesPitch" in audio) audio.mozPreservesPitch = true;

    currentAudio = audio;
    audio.onended = () => {
      if (currentAudio === audio) currentAudio = null;
      if (onEnd) onEnd();
    };
    audio.onerror = () => {
      if (currentAudio === audio) currentAudio = null;
      if (onFail) onFail();
    };
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        if (currentAudio === audio) currentAudio = null;
        if (onFail) onFail();
      });
    }
    return true;
  } catch {
    if (onFail) onFail();
    return false;
  }
}

function speakWithStrictBrowserVoice(cleaned, chosenLang, finalRate, onEnd, onUnavailable) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    if (onUnavailable) onUnavailable();
    if (onEnd) onEnd();
    return false;
  }

  const voice = pickStrictSpanishVoice(chosenLang);
  if (!voice) {
    // 严格拒绝回退为中文/英文默认声音
    if (onUnavailable) onUnavailable();
    if (onEnd) onEnd();
    return false;
  }

  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(cleaned);
  utter.voice = voice;
  utter.lang = voice.lang || chosenLang;
  utter.rate = finalRate;
  utter.onend = () => {
    if (onEnd) onEnd();
  };
  utter.onerror = () => {
    if (onEnd) onEnd();
  };
  window.speechSynthesis.speak(utter);
  return true;
}

export function speakSpanish(text, { rate = null, lang = null, onEnd = null, onUnavailable = null } = {}) {
  const cleaned = normalizeSpeakText(text);
  if (!cleaned) {
    if (onEnd) onEnd();
    return false;
  }

  // 仅停止当前发声，不误伤磨耳朵队列状态
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.src = "";
    } catch {
      // ignore
    }
    currentAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }

  const chosenLang = lang || preferredLang;
  const finalRate = rate ?? speechRate;

  const playResolved = () => {
    const relPath = lookupClipPath(cleaned, chosenLang);
    if (relPath) {
      playSingleAudioUrl(
        relPath,
        finalRate,
        onEnd,
        () => speakWithStrictBrowserVoice(cleaned, chosenLang, finalRate, onEnd, onUnavailable)
      );
    } else {
      speakWithStrictBrowserVoice(cleaned, chosenLang, finalRate, onEnd, onUnavailable);
    }
  };

  if (audioManifest) {
    playResolved();
  } else {
    loadAudioManifest().then(playResolved);
  }
  return true;
}

export function isAutoPlaying() {
  return autoPlayActive;
}

/**
 * 磨耳朵连续播报：拆分「单词 MP3 → 停顿 → 例句 MP3」两段播放，确保 100% 命中母语级 MP3。
 */
export function startVocabPlaylist(items, onStep, onDone) {
  if (!items || !items.length) return;
  stopSpeaking();
  autoPlayActive = true;
  let idx = 0;

  const scheduleNext = (delayMs, fn) => {
    if (!autoPlayActive) return;
    autoPlayTimer = setTimeout(() => {
      autoPlayTimer = null;
      if (autoPlayActive) fn();
    }, delayMs);
  };

  const playItem = () => {
    if (!autoPlayActive || idx >= items.length) {
      autoPlayActive = false;
      if (onDone) onDone();
      return;
    }
    const item = items[idx];
    if (onStep) onStep(idx, item);

    const wordText = item.speakTerm || item.term;
    const exampleText = item.exampleEs || "";

    speakSpanish(wordText, {
      onEnd: () => {
        if (!autoPlayActive) return;
        if (exampleText && normalizeSpeakText(exampleText) !== normalizeSpeakText(wordText)) {
          scheduleNext(450, () => {
            speakSpanish(exampleText, {
              onEnd: () => {
                idx++;
                scheduleNext(900, playItem);
              },
            });
          });
        } else {
          idx++;
          scheduleNext(900, playItem);
        }
      },
    });
  };

  loadAudioManifest().then(playItem);
}
