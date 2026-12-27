/**
 * Firebase 项目配置
 *
 * 使用方式（二选一）：
 * 1. 直接将 Firebase Console 中 Web 应用的 firebaseConfig 粘贴到下方 DEFAULT_FIREBASE_CONFIG 并提交到 GitHub，
 *    所有设备打开网页小程序即可自动连接云端同步。
 * 2. 或直接在网页小程序「我的 -> Firebase 云同步配置」中粘贴配置（会保存在当前浏览器本地）。
 */

export const DEFAULT_FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: ""
};

const CONFIG_STORAGE_KEY = "es180_firebase_config_v1";

export function isValidFirebaseConfig(cfg) {
  return Boolean(cfg && cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);
}

export function getActiveFirebaseConfig() {
  if (isValidFirebaseConfig(DEFAULT_FIREBASE_CONFIG)) {
    return { config: DEFAULT_FIREBASE_CONFIG, source: "repo" };
  }
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isValidFirebaseConfig(parsed)) {
        return { config: parsed, source: "local" };
      }
    }
  } catch {
    // ignore malformed local config
  }
  return { config: null, source: "none" };
}

export function saveLocalFirebaseConfig(inputText) {
  const text = String(inputText || "").trim();
  if (!text) {
    localStorage.removeItem(CONFIG_STORAGE_KEY);
    return null;
  }
  // 支持直接粘贴 JSON 或 Firebase Console 给出的 JS 对象片段
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    const objMatch = text.match(/\{[\s\S]*\}/);
    if (!objMatch) {
      throw new Error("无法识别配置格式，请粘贴完整的 firebaseConfig JSON 或对象代码。");
    }
    const normalized = objMatch[0]
      .replace(/\/\/.*$/gm, "")
      .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
      .replace(/'/g, '"')
      .replace(/,\s*}/g, "}");
    parsed = JSON.parse(normalized);
  }

  const clean = {
    apiKey: String(parsed.apiKey || "").trim(),
    authDomain: String(parsed.authDomain || "").trim(),
    projectId: String(parsed.projectId || "").trim(),
    storageBucket: String(parsed.storageBucket || "").trim(),
    messagingSenderId: String(parsed.messagingSenderId || "").trim(),
    appId: String(parsed.appId || "").trim(),
  };

  if (!isValidFirebaseConfig(clean)) {
    throw new Error("配置缺少必要字段（至少需要 apiKey、authDomain、projectId、appId）。");
  }
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(clean));
  return clean;
}

export function clearLocalFirebaseConfig() {
  localStorage.removeItem(CONFIG_STORAGE_KEY);
}
