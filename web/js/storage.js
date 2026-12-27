/**
 * 统一学习状态管理层（离线优先 + 无缝接入云端 Firestore 双向合并）
 */

const STORAGE_KEY = "es180_user_state_v2";

function todayIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function createDefaultState() {
  const now = Date.now();
  return {
    createdAt: now,
    updatedAt: now,
    seededFromProgress: false,
    streak: 0,
    lastStudyDate: "",
    settings: {
      voiceLang: "es-ES",
      speechRate: 0.95,
      theme: "auto",
      dailyGoal: 1,
    },
    lessons: {}, // key: "day-001" -> { day, completed, completedAt, score, maxScore, drafts, selfMarks, note, updatedAt }
    vocab: {},   // key: vocabId -> { vocabId, word, day, level, reviewCount, nextReviewAt, favorite, updatedAt }
    mistakes: {}, // key: mistakeId -> { id, day, section, question, userAnswer, correctAnswer, note, resolved, createdAt, updatedAt }
  };
}

class LearningStore {
  constructor() {
    this.state = this.loadLocal();
    this.listeners = new Set();
    this.cloudHook = null;
  }

  loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...createDefaultState(),
          ...parsed,
          settings: { ...createDefaultState().settings, ...(parsed.settings || {}) },
          lessons: parsed.lessons || {},
          vocab: parsed.vocab || {},
          mistakes: parsed.mistakes || {},
        };
      }
    } catch {
      // fallback to defaults
    }
    return createDefaultState();
  }

  persistLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // storage quota fallback
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    for (const fn of this.listeners) {
      try {
        fn(this.state);
      } catch (err) {
        console.error("[Store listener error]", err);
      }
    }
  }

  setCloudHook(hook) {
    this.cloudHook = hook;
  }

  /**
   * 首次打开时，将 progress.md 中已标记 [x] 的课次作为初始学习进度导入
   */
  seedFromManifest(manifest) {
    if (this.state.seededFromProgress) return;
    const stages = manifest?.progress?.stages || [];
    let seededAny = false;
    const now = Date.now();
    for (const st of stages) {
      for (const item of st.items || []) {
        if (item.done && item.startDay && !item.isRange) {
          const day = item.startDay;
          const id = `day-${String(day).padStart(3, "0")}`;
          if (!this.state.lessons[id]) {
            const summary = (manifest.lessonIndex || []).find((x) => x.day === day);
            this.state.lessons[id] = {
              day,
              completed: true,
              completedAt: summary?.dateIso || todayIso(),
              score: null,
              maxScore: summary?.isQuiz ? 100 : null,
              drafts: {},
              selfMarks: {},
              note: "",
              updatedAt: now - 1000,
            };
            seededAny = true;
          }
        }
      }
    }
    this.state.seededFromProgress = true;
    if (seededAny) {
      this.recomputeSummary();
      this.persistLocal();
      this.notify();
    }
  }

  recomputeSummary() {
    const completed = Object.values(this.state.lessons)
      .filter((l) => l && l.completed)
      .map((l) => Number(l.day))
      .filter((d) => Number.isInteger(d) && d >= 1 && d <= 180)
      .sort((a, b) => a - b);

    const dates = Array.from(
      new Set(
        Object.values(this.state.lessons)
          .filter((l) => l && l.completed && l.completedAt)
          .map((l) => String(l.completedAt).slice(0, 10))
          .filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s))
      )
    ).sort();

    let streak = 0;
    if (dates.length > 0) {
      streak = 1;
      for (let i = dates.length - 1; i > 0; i--) {
        const d1 = new Date(dates[i] + "T00:00:00");
        const d0 = new Date(dates[i - 1] + "T00:00:00");
        const diffDays = Math.round((d1 - d0) / 86400000);
        if (diffDays <= 1) {
          if (diffDays === 1) streak++;
        } else {
          break;
        }
      }
      this.state.lastStudyDate = dates[dates.length - 1];
    }
    this.state.streak = Math.min(1000, Math.max(streak, completed.length > 0 ? 1 : 0));
    return completed;
  }

  getCompletedDays() {
    return Object.values(this.state.lessons)
      .filter((l) => l && l.completed)
      .map((l) => Number(l.day))
      .filter((d) => Number.isInteger(d) && d >= 1 && d <= 180)
      .sort((a, b) => a - b);
  }

  getLessonRecord(day) {
    const id = `day-${String(day).padStart(3, "0")}`;
    return (
      this.state.lessons[id] || {
        day: Number(day),
        completed: false,
        completedAt: null,
        score: null,
        maxScore: null,
        drafts: {},
        selfMarks: {},
        note: "",
        updatedAt: 0,
      }
    );
  }

  updateLesson(day, patch, { sync = true } = {}) {
    const id = `day-${String(day).padStart(3, "0")}`;
    const prev = this.getLessonRecord(day);
    const now = Date.now();
    const next = {
      ...prev,
      ...patch,
      day: Number(day),
      drafts: patch.drafts ? { ...prev.drafts, ...patch.drafts } : prev.drafts || {},
      selfMarks: patch.selfMarks ? { ...prev.selfMarks, ...patch.selfMarks } : prev.selfMarks || {},
      updatedAt: now,
    };
    if (patch.completed === true && !next.completedAt) {
      next.completedAt = todayIso();
    }
    if (patch.completed === false) {
      next.completedAt = null;
    }
    this.state.lessons[id] = next;
    this.state.updatedAt = now;
    this.recomputeSummary();
    this.persistLocal();
    this.notify();

    if (sync && this.cloudHook) {
      this.cloudHook.pushLesson(id, next);
      this.cloudHook.pushProfile(this.getProfilePayload());
    }
    return next;
  }

  getVocabRecord(vocabId, vocabMeta = null) {
    return (
      this.state.vocab[vocabId] || {
        vocabId,
        word: vocabMeta?.term || "",
        day: vocabMeta?.day || 1,
        level: 0,
        reviewCount: 0,
        nextReviewAt: null,
        favorite: false,
        updatedAt: 0,
      }
    );
  }

  /**
   * 艾宾浩斯简化间隔复习评分：
   * rating: 1 (不认识 -> 10分钟后), 2 (模糊 -> 1天后), 3 (已掌握 -> 3/7/14/30天递增)
   */
  rateVocab(vocabItem, rating) {
    const prev = this.getVocabRecord(vocabItem.id, vocabItem);
    const now = Date.now();
    const reviewCount = Math.min(10000, (prev.reviewCount || 0) + 1);
    let nextLevel = rating;
    let delayMs = 24 * 3600 * 1000;
    if (rating === 1) {
      delayMs = 10 * 60 * 1000;
    } else if (rating === 2) {
      delayMs = 24 * 3600 * 1000;
    } else if (rating === 3) {
      const days = prev.level === 3 ? Math.min(30, 7 * Math.max(1, Math.floor(reviewCount / 2))) : 3;
      delayMs = days * 24 * 3600 * 1000;
    }

    const next = {
      vocabId: vocabItem.id,
      word: String(vocabItem.term || prev.word || "").slice(0, 120),
      day: Number(vocabItem.day || prev.day || 1),
      level: nextLevel,
      reviewCount,
      nextReviewAt: now + delayMs,
      favorite: Boolean(prev.favorite),
      updatedAt: now,
    };
    this.state.vocab[vocabItem.id] = next;
    this.state.updatedAt = now;
    this.persistLocal();
    this.notify();

    if (this.cloudHook) {
      this.cloudHook.pushVocab(vocabItem.id, next);
    }
    return next;
  }

  toggleVocabFavorite(vocabItem) {
    const prev = this.getVocabRecord(vocabItem.id, vocabItem);
    const now = Date.now();
    const next = {
      ...prev,
      vocabId: vocabItem.id,
      word: String(vocabItem.term || prev.word || "").slice(0, 120),
      day: Number(vocabItem.day || prev.day || 1),
      favorite: !prev.favorite,
      updatedAt: now,
    };
    this.state.vocab[vocabItem.id] = next;
    this.state.updatedAt = now;
    this.persistLocal();
    this.notify();

    if (this.cloudHook) {
      this.cloudHook.pushVocab(vocabItem.id, next);
    }
    return next;
  }

  addMistake({ day, section, question, userAnswer = "", correctAnswer = "", note = "" }) {
    const now = Date.now();
    const id = `m-${day}-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const record = {
      id,
      day: Number(day) || 1,
      section: String(section || "").slice(0, 200),
      question: String(question || "练习错题").slice(0, 2000),
      userAnswer: String(userAnswer || "").slice(0, 2000),
      correctAnswer: String(correctAnswer || "").slice(0, 2000),
      note: String(note || "").slice(0, 2000),
      resolved: false,
      createdAt: now,
      updatedAt: now,
    };
    this.state.mistakes[id] = record;
    this.state.updatedAt = now;
    this.persistLocal();
    this.notify();

    if (this.cloudHook) {
      this.cloudHook.pushMistake(id, record);
    }
    return record;
  }

  updateMistake(id, patch) {
    const prev = this.state.mistakes[id];
    if (!prev) return null;
    const next = {
      ...prev,
      ...patch,
      updatedAt: Date.now(),
    };
    this.state.mistakes[id] = next;
    this.state.updatedAt = next.updatedAt;
    this.persistLocal();
    this.notify();

    if (this.cloudHook) {
      this.cloudHook.pushMistake(id, next);
    }
    return next;
  }

  deleteMistake(id) {
    if (!this.state.mistakes[id]) return;
    delete this.state.mistakes[id];
    this.state.updatedAt = Date.now();
    this.persistLocal();
    this.notify();

    if (this.cloudHook) {
      this.cloudHook.deleteMistake(id);
    }
  }

  updateSettings(patch, { sync = true } = {}) {
    this.state.settings = {
      ...this.state.settings,
      ...patch,
    };
    this.state.updatedAt = Date.now();
    this.persistLocal();
    this.notify();

    if (sync && this.cloudHook) {
      this.cloudHook.pushProfile(this.getProfilePayload());
    }
  }

  getProfilePayload(user = null) {
    const completedDays = this.getCompletedDays();
    const s = this.state.settings || {};
    return {
      displayName: String(user?.displayName || "").slice(0, 100),
      email: String(user?.email || "").slice(0, 200),
      completedDays,
      streak: Math.min(1000, Math.max(0, Number(this.state.streak) || 0)),
      lastStudyDate: String(this.state.lastStudyDate || "").slice(0, 32),
      settings: {
        voiceLang: s.voiceLang === "es-MX" ? "es-MX" : "es-ES",
        speechRate: Math.min(1.5, Math.max(0.5, Number(s.speechRate) || 0.95)),
        theme: ["light", "dark", "auto"].includes(s.theme) ? s.theme : "auto",
        dailyGoal: Math.min(10, Math.max(1, Math.round(Number(s.dailyGoal) || 1))),
      },
      createdAt: Number(this.state.createdAt) || Date.now(),
      updatedAt: Number(this.state.updatedAt) || Date.now(),
    };
  }

  /**
   * 合并来自云端 Firestore 的快照（按 updatedAt 较新者胜出）
   */
  mergeCloudProfile(remote) {
    if (!remote) return;
    const remoteTs = typeof remote.updatedAt === "number" ? remote.updatedAt : Date.now();
    if (remote.settings && remoteTs >= (this.state.updatedAt || 0)) {
      this.state.settings = { ...this.state.settings, ...remote.settings };
    }
    if (Array.isArray(remote.completedDays)) {
      for (const d of remote.completedDays) {
        const id = `day-${String(d).padStart(3, "0")}`;
        if (!this.state.lessons[id]) {
          this.state.lessons[id] = {
            day: Number(d),
            completed: true,
            completedAt: remote.lastStudyDate || todayIso(),
            score: null,
            maxScore: null,
            drafts: {},
            selfMarks: {},
            note: "",
            updatedAt: remoteTs,
          };
        }
      }
    }
    this.recomputeSummary();
    this.persistLocal();
    this.notify();
  }

  mergeCloudLesson(id, remote) {
    if (!remote) return;
    const local = this.state.lessons[id];
    const rTs = Number(remote.updatedAt) || 0;
    const lTs = Number(local?.updatedAt) || 0;
    if (!local || rTs >= lTs) {
      this.state.lessons[id] = {
        day: Number(remote.day),
        completed: Boolean(remote.completed),
        completedAt: remote.completedAt ?? null,
        score: remote.score ?? null,
        maxScore: remote.maxScore ?? null,
        drafts: remote.drafts || {},
        selfMarks: remote.selfMarks || {},
        note: remote.note || "",
        updatedAt: rTs,
      };
      this.recomputeSummary();
      this.persistLocal();
      this.notify();
    }
  }

  mergeCloudVocab(id, remote) {
    if (!remote) return;
    const local = this.state.vocab[id];
    const rTs = Number(remote.updatedAt) || 0;
    const lTs = Number(local?.updatedAt) || 0;
    if (!local || rTs >= lTs) {
      this.state.vocab[id] = {
        vocabId: remote.vocabId || id,
        word: remote.word || local?.word || "",
        day: Number(remote.day) || 1,
        level: Number(remote.level) || 0,
        reviewCount: Number(remote.reviewCount) || 0,
        nextReviewAt: remote.nextReviewAt ?? null,
        favorite: Boolean(remote.favorite),
        updatedAt: rTs,
      };
      this.persistLocal();
      this.notify();
    }
  }

  mergeCloudMistake(id, remote) {
    if (!remote) return;
    const local = this.state.mistakes[id];
    const rTs = Number(remote.updatedAt) || 0;
    const lTs = Number(local?.updatedAt) || 0;
    if (!local || rTs >= lTs) {
      this.state.mistakes[id] = {
        id,
        day: Number(remote.day) || 1,
        section: remote.section || "",
        question: remote.question || "",
        userAnswer: remote.userAnswer || "",
        correctAnswer: remote.correctAnswer || "",
        note: remote.note || "",
        resolved: Boolean(remote.resolved),
        createdAt: Number(remote.createdAt) || rTs,
        updatedAt: rTs,
      };
      this.persistLocal();
      this.notify();
    }
  }

  removeCloudMistake(id) {
    if (this.state.mistakes[id]) {
      delete this.state.mistakes[id];
      this.persistLocal();
      this.notify();
    }
  }

  exportJson() {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        app: "spanish-learning-180",
        version: 1,
        state: this.state,
      },
      null,
      2
    );
  }

  importJson(rawText) {
    const parsed = JSON.parse(rawText);
    const incoming = parsed.state || parsed;
    if (!incoming || typeof incoming !== "object") {
      throw new Error("备份文件格式无效");
    }
    this.state = {
      ...createDefaultState(),
      ...incoming,
      settings: { ...createDefaultState().settings, ...(incoming.settings || {}) },
      lessons: incoming.lessons || {},
      vocab: incoming.vocab || {},
      mistakes: incoming.mistakes || {},
      seededFromProgress: true,
      updatedAt: Date.now(),
    };
    this.recomputeSummary();
    this.persistLocal();
    this.notify();
    if (this.cloudHook) {
      this.cloudHook.syncAllLocalToCloud();
    }
  }
}

export const store = new LearningStore();
