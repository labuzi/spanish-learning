/**
 * Firebase Authentication + Cloud Firestore 实时双向同步引擎
 * 使用官方 Modular Web SDK (CDN ES Module)，零构建依赖即可在 GitHub Pages 上运行。
 */

import { getActiveFirebaseConfig } from "./firebase-config.js";

const FIREBASE_SDK_VERSION = "11.6.0";
const CDN_BASE = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;

function clampMapKeys(obj, maxKeys = 60, maxValLen = 1000) {
  const out = {};
  if (!obj || typeof obj !== "object") return out;
  let count = 0;
  for (const [k, v] of Object.entries(obj)) {
    if (count >= maxKeys) break;
    const key = String(k).slice(0, 80);
    if (typeof v === "boolean") {
      out[key] = v;
    } else if (v !== undefined && v !== null) {
      out[key] = String(v).slice(0, maxValLen);
    }
    count++;
  }
  return out;
}

function sanitizeProfile(payload, user) {
  const s = payload.settings || {};
  const days = Array.isArray(payload.completedDays)
    ? payload.completedDays
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 1 && n <= 180)
        .slice(0, 180)
    : [];
  return {
    displayName: String(payload.displayName || user?.displayName || "").slice(0, 100),
    email: String(payload.email || user?.email || "").slice(0, 200),
    completedDays: days,
    streak: Math.min(1000, Math.max(0, Math.round(Number(payload.streak) || 0))),
    lastStudyDate: String(payload.lastStudyDate || "").slice(0, 32),
    settings: {
      voiceLang: s.voiceLang === "es-MX" ? "es-MX" : "es-ES",
      speechRate: Math.min(1.5, Math.max(0.5, Number(s.speechRate) || 0.95)),
      theme: ["light", "dark", "auto"].includes(s.theme) ? s.theme : "auto",
      dailyGoal: Math.min(10, Math.max(1, Math.round(Number(s.dailyGoal) || 1))),
    },
    createdAt: Math.max(0, Math.round(Number(payload.createdAt) || Date.now())),
    updatedAt: Math.max(0, Math.round(Number(payload.updatedAt) || Date.now())),
  };
}

function sanitizeLesson(lesson) {
  const day = Math.min(180, Math.max(1, Math.round(Number(lesson.day) || 1)));
  const score =
    lesson.score === null || lesson.score === undefined || lesson.score === ""
      ? null
      : Math.min(100, Math.max(0, Math.round(Number(lesson.score))));
  const maxScore =
    lesson.maxScore === null || lesson.maxScore === undefined || lesson.maxScore === ""
      ? null
      : Math.min(100, Math.max(0, Math.round(Number(lesson.maxScore))));
  return {
    day,
    completed: Boolean(lesson.completed),
    completedAt: lesson.completedAt ? String(lesson.completedAt).slice(0, 40) : null,
    score,
    maxScore,
    drafts: clampMapKeys(lesson.drafts, 60, 1500),
    selfMarks: clampMapKeys(lesson.selfMarks, 60, 60),
    note: String(lesson.note || "").slice(0, 5000),
    updatedAt: Math.max(0, Math.round(Number(lesson.updatedAt) || Date.now())),
  };
}

function sanitizeVocab(id, v) {
  return {
    vocabId: String(v.vocabId || id).slice(0, 100),
    word: String(v.word || "term").slice(0, 120) || "term",
    day: Math.min(180, Math.max(1, Math.round(Number(v.day) || 1))),
    level: Math.min(3, Math.max(0, Math.round(Number(v.level) || 0))),
    reviewCount: Math.min(10000, Math.max(0, Math.round(Number(v.reviewCount) || 0))),
    nextReviewAt: v.nextReviewAt ? Math.max(0, Math.round(Number(v.nextReviewAt))) : null,
    favorite: Boolean(v.favorite),
    updatedAt: Math.max(0, Math.round(Number(v.updatedAt) || Date.now())),
  };
}

function sanitizeMistake(m) {
  const now = Date.now();
  return {
    day: Math.min(180, Math.max(1, Math.round(Number(m.day) || 1))),
    section: String(m.section || "").slice(0, 200),
    question: String(m.question || "练习错题").slice(0, 2000) || "练习错题",
    userAnswer: String(m.userAnswer || "").slice(0, 2000),
    correctAnswer: String(m.correctAnswer || "").slice(0, 2000),
    note: String(m.note || "").slice(0, 2000),
    resolved: Boolean(m.resolved),
    createdAt: Math.max(0, Math.round(Number(m.createdAt) || now)),
    updatedAt: Math.max(0, Math.round(Number(m.updatedAt) || now)),
  };
}

function mapFirebaseError(err) {
  const code = err?.code || "";
  if (code.includes("unauthorized-domain")) {
    return `当前域名 (${window.location.hostname}) 尚未加入 Firebase 授权域名列表。请前往 Firebase Console → Authentication → Settings → Authorized domains 添加 "${window.location.hostname}"。`;
  }
  if (code.includes("popup-blocked")) {
    return "浏览器拦截了登录弹窗，请允许弹窗后重试，或改用邮箱密码登录。";
  }
  if (code.includes("popup-closed-by-user")) {
    return "已取消登录窗口。";
  }
  if (code.includes("invalid-credential") || code.includes("wrong-password") || code.includes("user-not-found")) {
    return "邮箱或密码不正确，请检查后重试。";
  }
  if (code.includes("email-already-in-use")) {
    return "该邮箱已注册，请直接点击「登录」。";
  }
  if (code.includes("weak-password")) {
    return "密码太短，请至少设置 6 位字符。";
  }
  if (code.includes("permission-denied")) {
    return "Firestore 权限被拒绝：请确保已在 Firebase 控制台发布本项目根目录的 firestore.rules 安全规则。";
  }
  return err?.message || "云端同步操作失败，请稍后重试。";
}

class FirebaseSyncService {
  constructor() {
    this.sdk = null;
    this.app = null;
    this.auth = null;
    this.db = null;
    this.user = null;
    this.store = null;
    this.configSource = "none";
    this.status = "unconfigured"; // unconfigured | signed_out | syncing | synced | error
    this.lastError = "";
    this.lastSyncedAt = null;
    this.unsubscribers = [];
    this.statusListeners = new Set();
  }

  onStatusChange(fn) {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  emitStatus() {
    const info = this.getStatusInfo();
    for (const fn of this.statusListeners) {
      try {
        fn(info);
      } catch (e) {
        console.error(e);
      }
    }
  }

  getStatusInfo() {
    return {
      status: this.status,
      configSource: this.configSource,
      user: this.user
        ? {
            uid: this.user.uid,
            email: this.user.email || "",
            displayName: this.user.displayName || this.user.email?.split("@")[0] || "学习者",
            photoURL: this.user.photoURL || "",
          }
        : null,
      lastError: this.lastError,
      lastSyncedAt: this.lastSyncedAt,
    };
  }

  async init(learningStore) {
    this.store = learningStore;
    const { config, source } = getActiveFirebaseConfig();
    this.configSource = source;

    if (!config) {
      this.status = "unconfigured";
      this.emitStatus();
      return false;
    }

    try {
      this.status = "syncing";
      this.lastError = "";
      this.emitStatus();

      const [appMod, authMod, fsMod] = await Promise.all([
        import(`${CDN_BASE}/firebase-app.js`),
        import(`${CDN_BASE}/firebase-auth.js`),
        import(`${CDN_BASE}/firebase-firestore.js`),
      ]);
      this.sdk = { ...appMod, ...authMod, ...fsMod };

      const existing = appMod.getApps();
      this.app = existing.length ? existing[0] : appMod.initializeApp(config);
      this.auth = authMod.getAuth(this.app);
      this.db = fsMod.getFirestore(this.app);

      this.store.setCloudHook({
        pushProfile: (payload) => this.pushProfile(payload),
        pushLesson: (id, lesson) => this.pushLesson(id, lesson),
        pushVocab: (id, vocab) => this.pushVocab(id, vocab),
        pushMistake: (id, mistake) => this.pushMistake(id, mistake),
        deleteMistake: (id) => this.deleteMistake(id),
        syncAllLocalToCloud: () => this.syncAllLocalToCloud(),
      });

      authMod.onAuthStateChanged(this.auth, async (user) => {
        this.detachListeners();
        this.user = user || null;
        if (user) {
          this.status = "syncing";
          this.lastError = "";
          this.emitStatus();
          try {
            await this.syncAllLocalToCloud();
            this.attachRealtimeListeners(user.uid);
            this.status = "synced";
            this.lastSyncedAt = Date.now();
          } catch (err) {
            this.status = "error";
            this.lastError = mapFirebaseError(err);
          }
        } else {
          this.status = "signed_out";
        }
        this.emitStatus();
      });

      return true;
    } catch (err) {
      this.status = "error";
      this.lastError = mapFirebaseError(err);
      this.emitStatus();
      return false;
    }
  }

  detachListeners() {
    for (const unsub of this.unsubscribers) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
    this.unsubscribers = [];
  }

  attachRealtimeListeners(uid) {
    if (!this.db || !this.sdk) return;
    const { doc, collection, onSnapshot } = this.sdk;

    const u1 = onSnapshot(
      doc(this.db, "users", uid),
      (snap) => {
        if (snap.exists()) {
          this.store.mergeCloudProfile(snap.data());
          this.lastSyncedAt = Date.now();
          this.status = "synced";
          this.emitStatus();
        }
      },
      (err) => {
        this.status = "error";
        this.lastError = mapFirebaseError(err);
        this.emitStatus();
      }
    );

    const u2 = onSnapshot(collection(this.db, "users", uid, "lessons"), (snap) => {
      snap.docChanges().forEach((chg) => {
        if (chg.type === "added" || chg.type === "modified") {
          this.store.mergeCloudLesson(chg.doc.id, chg.doc.data());
        }
      });
      this.lastSyncedAt = Date.now();
      this.emitStatus();
    });

    const u3 = onSnapshot(collection(this.db, "users", uid, "vocab"), (snap) => {
      snap.docChanges().forEach((chg) => {
        if (chg.type === "added" || chg.type === "modified") {
          this.store.mergeCloudVocab(chg.doc.id, chg.doc.data());
        }
      });
    });

    const u4 = onSnapshot(collection(this.db, "users", uid, "mistakes"), (snap) => {
      snap.docChanges().forEach((chg) => {
        if (chg.type === "added" || chg.type === "modified") {
          this.store.mergeCloudMistake(chg.doc.id, chg.doc.data());
        } else if (chg.type === "removed") {
          this.store.removeCloudMistake(chg.doc.id);
        }
      });
    });

    this.unsubscribers.push(u1, u2, u3, u4);
  }

  async signInWithGoogle() {
    if (!this.auth || !this.sdk) throw new Error("请先完成 Firebase 项目配置");
    try {
      const provider = new this.sdk.GoogleAuthProvider();
      await this.sdk.signInWithPopup(this.auth, provider);
    } catch (err) {
      throw new Error(mapFirebaseError(err));
    }
  }

  async signInWithEmail(email, password) {
    if (!this.auth || !this.sdk) throw new Error("请先完成 Firebase 项目配置");
    try {
      await this.sdk.signInWithEmailAndPassword(this.auth, email.trim(), password);
    } catch (err) {
      throw new Error(mapFirebaseError(err));
    }
  }

  async signUpWithEmail(email, password) {
    if (!this.auth || !this.sdk) throw new Error("请先完成 Firebase 项目配置");
    try {
      await this.sdk.createUserWithEmailAndPassword(this.auth, email.trim(), password);
    } catch (err) {
      throw new Error(mapFirebaseError(err));
    }
  }

  async signOut() {
    if (!this.auth || !this.sdk) return;
    this.detachListeners();
    await this.sdk.signOut(this.auth);
  }

  async pushProfile(payload) {
    if (!this.user || !this.db || !this.sdk) return;
    try {
      const { doc, getDoc, setDoc } = this.sdk;
      const ref = doc(this.db, "users", this.user.uid);
      const clean = sanitizeProfile(payload, this.user);
      const snap = await getDoc(ref);
      if (snap.exists() && typeof snap.data()?.createdAt === "number") {
        clean.createdAt = snap.data().createdAt;
      }
      await setDoc(ref, clean, { merge: true });
      this.lastSyncedAt = Date.now();
      this.status = "synced";
      this.emitStatus();
    } catch (err) {
      this.status = "error";
      this.lastError = mapFirebaseError(err);
      this.emitStatus();
    }
  }

  async pushLesson(id, lesson) {
    if (!this.user || !this.db || !this.sdk) return;
    try {
      const { doc, setDoc } = this.sdk;
      await setDoc(doc(this.db, "users", this.user.uid, "lessons", id), sanitizeLesson(lesson), { merge: true });
      this.lastSyncedAt = Date.now();
      this.status = "synced";
      this.emitStatus();
    } catch (err) {
      this.status = "error";
      this.lastError = mapFirebaseError(err);
      this.emitStatus();
    }
  }

  async pushVocab(id, vocab) {
    if (!this.user || !this.db || !this.sdk) return;
    try {
      const { doc, setDoc } = this.sdk;
      await setDoc(doc(this.db, "users", this.user.uid, "vocab", id), sanitizeVocab(id, vocab), { merge: true });
      this.lastSyncedAt = Date.now();
      this.status = "synced";
      this.emitStatus();
    } catch (err) {
      this.status = "error";
      this.lastError = mapFirebaseError(err);
      this.emitStatus();
    }
  }

  async pushMistake(id, mistake) {
    if (!this.user || !this.db || !this.sdk) return;
    try {
      const { doc, setDoc } = this.sdk;
      await setDoc(doc(this.db, "users", this.user.uid, "mistakes", id), sanitizeMistake(mistake), { merge: true });
      this.lastSyncedAt = Date.now();
      this.status = "synced";
      this.emitStatus();
    } catch (err) {
      this.status = "error";
      this.lastError = mapFirebaseError(err);
      this.emitStatus();
    }
  }

  async deleteMistake(id) {
    if (!this.user || !this.db || !this.sdk) return;
    try {
      const { doc, deleteDoc } = this.sdk;
      await deleteDoc(doc(this.db, "users", this.user.uid, "mistakes", id));
      this.lastSyncedAt = Date.now();
      this.emitStatus();
    } catch (err) {
      this.status = "error";
      this.lastError = mapFirebaseError(err);
      this.emitStatus();
    }
  }

  async syncAllLocalToCloud() {
    if (!this.user || !this.db || !this.sdk || !this.store) return;
    const { doc, collection, getDoc, getDocs, setDoc } = this.sdk;
    const uid = this.user.uid;

    // 1. 拉取并合并云端主档案
    const profileRef = doc(this.db, "users", uid);
    const profileSnap = await getDoc(profileRef);
    const existingCreatedAt = profileSnap.exists() ? profileSnap.data()?.createdAt : null;
    if (profileSnap.exists()) {
      this.store.mergeCloudProfile(profileSnap.data());
    }

    // 2. 合并 lessons
    const remoteLessons = new Map();
    const lsSnap = await getDocs(collection(this.db, "users", uid, "lessons"));
    lsSnap.forEach((d) => {
      remoteLessons.set(d.id, d.data());
      this.store.mergeCloudLesson(d.id, d.data());
    });
    for (const [id, loc] of Object.entries(this.store.state.lessons)) {
      const rem = remoteLessons.get(id);
      if (!rem || (loc.updatedAt || 0) > (rem.updatedAt || 0)) {
        await setDoc(doc(this.db, "users", uid, "lessons", id), sanitizeLesson(loc), { merge: true });
      }
    }

    // 3. 合并 vocab
    const remoteVocab = new Map();
    const vcSnap = await getDocs(collection(this.db, "users", uid, "vocab"));
    vcSnap.forEach((d) => {
      remoteVocab.set(d.id, d.data());
      this.store.mergeCloudVocab(d.id, d.data());
    });
    for (const [id, loc] of Object.entries(this.store.state.vocab)) {
      const rem = remoteVocab.get(id);
      if (!rem || (loc.updatedAt || 0) > (rem.updatedAt || 0)) {
        await setDoc(doc(this.db, "users", uid, "vocab", id), sanitizeVocab(id, loc), { merge: true });
      }
    }

    // 4. 合并 mistakes
    const remoteMistakes = new Map();
    const mkSnap = await getDocs(collection(this.db, "users", uid, "mistakes"));
    mkSnap.forEach((d) => {
      remoteMistakes.set(d.id, d.data());
      this.store.mergeCloudMistake(d.id, d.data());
    });
    for (const [id, loc] of Object.entries(this.store.state.mistakes)) {
      const rem = remoteMistakes.get(id);
      if (!rem || (loc.updatedAt || 0) > (rem.updatedAt || 0)) {
        await setDoc(doc(this.db, "users", uid, "mistakes", id), sanitizeMistake(loc), { merge: true });
      }
    }

    // 5. 写回汇总档案
    const payload = sanitizeProfile(this.store.getProfilePayload(this.user), this.user);
    if (typeof existingCreatedAt === "number") {
      payload.createdAt = existingCreatedAt;
    }
    await setDoc(profileRef, payload, { merge: true });
    this.lastSyncedAt = Date.now();
    this.status = "synced";
    this.emitStatus();
  }
}

export const cloudSync = new FirebaseSyncService();
