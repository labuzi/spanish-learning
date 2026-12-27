/**
 * 西班牙语 180 天 B2 冲刺 · 移动端 PWA 网页小程序主入口
 */

import { escapeHtml, renderInline, renderMarkdown } from "./markdown.js";
import { speakSpanish, stopSpeaking, setSpeechConfig, loadAudioManifest, getAudioEngineStatus } from "./speech.js";
import { store } from "./storage.js";
import { cloudSync } from "./firebase-sync.js";
import { saveLocalFirebaseConfig, clearLocalFirebaseConfig } from "./firebase-config.js";
import { createFlashcardController } from "./flashcards.js";
import { renderPracticeTab, clearQuizTimer } from "./quiz.js";

const appState = {
  manifest: null,
  lessons: [],
  vocab: [],
  grammar: [],
  activeTab: "today", // today | vocab | grammar | roadmap | profile
  activeLessonDay: null,
  activeLessonStep: "study", // study | vocab | practice | summary
  grammarQuery: "",
  grammarLevel: "ALL",
  todayListFilter: "todo", // todo | all | done
  mistakeFilter: "open", // open | resolved | all
  flashcards: null,
  cloudStatus: cloudSync.getStatusInfo(),
};

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
}

function applyTheme(theme) {
  const root = document.documentElement;
  let actual = theme;
  if (theme === "auto") {
    actual = window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  root.dataset.theme = actual;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", actual === "dark" ? "#121417" : "#C83E2B");
}

function updateTopBar() {
  const titleEl = document.getElementById("top-title");
  const backBtn = document.getElementById("top-back-btn");
  const brandEl = document.getElementById("top-brand");
  const syncPill = document.getElementById("sync-pill");
  const accentBtn = document.getElementById("top-accent-btn");

  if (appState.activeLessonDay !== null) {
    const ls = appState.lessons.find((l) => l.day === appState.activeLessonDay);
    titleEl.textContent = ls ? `Day ${String(ls.day).padStart(3, "0")} · ${ls.level}` : "课程详情";
    backBtn.style.display = "inline-flex";
    brandEl.style.display = "none";
  } else {
    const titles = {
      today: "西语 180 天冲刺",
      vocab: "词汇闪卡",
      grammar: "语法速查索引",
      roadmap: "180 天路线图",
      profile: "云端同步与我的",
    };
    titleEl.textContent = titles[appState.activeTab] || "西语 180 天冲刺";
    backBtn.style.display = "none";
    brandEl.style.display = "grid";
  }

  const lang = store.state.settings.voiceLang || "es-ES";
  accentBtn.textContent = lang === "es-MX" ? "🇲🇽" : "🇪🇸";
  accentBtn.title = `当前发音：${lang === "es-MX" ? "拉美西语" : "西班牙西语"}（点击切换）`;

  const cs = appState.cloudStatus;
  syncPill.className = "sync-pill";
  if (cs.status === "synced") {
    syncPill.classList.add("synced");
    syncPill.innerHTML = `<span class="dot"></span><span>已云同步</span>`;
  } else if (cs.status === "syncing") {
    syncPill.classList.add("syncing");
    syncPill.innerHTML = `<span class="dot"></span><span>同步中</span>`;
  } else if (cs.status === "signed_out") {
    syncPill.innerHTML = `<span class="dot"></span><span>未登录</span>`;
  } else if (cs.status === "error") {
    syncPill.innerHTML = `<span class="dot" style="background:var(--danger)"></span><span>同步异常</span>`;
  } else {
    syncPill.innerHTML = `<span class="dot"></span><span>本地模式</span>`;
  }
}

function updateBottomNav() {
  document.querySelectorAll(".nav-item").forEach((btn) => {
    const active = appState.activeLessonDay === null && btn.dataset.tab === appState.activeTab;
    btn.classList.toggle("active", active);
  });
}

function navigateToTab(tab, pushHash = true) {
  stopSpeaking();
  clearQuizTimer();
  appState.activeLessonDay = null;
  appState.activeTab = tab;
  if (pushHash) {
    history.replaceState(null, "", `#${tab}`);
  }
  renderApp();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function openLesson(day, step = "study", pushHash = true) {
  stopSpeaking();
  clearQuizTimer();
  appState.activeLessonDay = Number(day);
  appState.activeLessonStep = step;
  if (pushHash) {
    history.replaceState(null, "", `#lesson/${day}/${step}`);
  }
  renderApp();
  window.scrollTo({ top: 0, behavior: "instant" });
}

function renderTodayView(main) {
  const manifest = appState.manifest;
  const completedDays = store.getCompletedDays();
  const completedSet = new Set(completedDays);
  const totalTarget = manifest.stats.totalTargetDays || 180;
  const pct = Math.min(100, ((completedDays.length / totalTarget) * 100).toFixed(1));

  // 找到下一个未完成的已发布课，或者最新已发布课
  const nextUnfinished = appState.lessons.find((l) => !completedSet.has(l.day));
  const latestLesson = appState.lessons[appState.lessons.length - 1];
  const focusLesson = nextUnfinished || latestLesson;
  const nextPlannedDay = (latestLesson?.day || 0) + 1;

  const dueVocabCount = appState.vocab.filter((v) => {
    const r = store.getVocabRecord(v.id, v);
    return r.level === 0 || r.level <= 2 || !r.nextReviewAt || r.nextReviewAt <= Date.now();
  }).length;
  const openMistakes = Object.values(store.state.mistakes).filter((m) => !m.resolved).length;

  const todoLessons = appState.lessons.filter((l) => !completedSet.has(l.day));
  const doneLessons = appState.lessons.filter((l) => completedSet.has(l.day)).reverse();
  const displayLessons =
    appState.todayListFilter === "todo"
      ? (todoLessons.length ? todoLessons : [...appState.lessons].reverse())
      : appState.todayListFilter === "done"
        ? doneLessons
        : [...appState.lessons];

  main.innerHTML = `
    <div class="hero-card">
      <div class="hero-top">
        <div>
          <div class="hero-badge">🔥 180 天 B2 冲刺计划 · ${escapeHtml(manifest.progress.meta.currentLevel || "CEFR A1")}</div>
          <h1 class="hero-title">¡Hola! 今天继续精进西语</h1>
          <p class="hero-sub">已完成 ${completedDays.length} / ${totalTarget} 课（总进度 ${pct}%）· 连续打卡 ${store.state.streak} 天</p>
        </div>
      </div>

      <div class="progress-track">
        <div class="progress-fill" style="width:${pct}%"></div>
      </div>

      <div class="hero-stats">
        <div class="hero-stat">
          <div class="hero-stat-val">${completedDays.length}<span style="font-size:12px;font-weight:600;">/${manifest.stats.publishedDays}</span></div>
          <div class="hero-stat-lbl">已学 / 已上线课</div>
        </div>
        <div class="hero-stat">
          <div class="hero-stat-val">${manifest.stats.vocabCount}</div>
          <div class="hero-stat-lbl">累计核心词</div>
        </div>
        <div class="hero-stat">
          <div class="hero-stat-val">${manifest.stats.grammarCount}</div>
          <div class="hero-stat-lbl">归档语法点</div>
        </div>
      </div>

      ${
        focusLesson
          ? `<div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn btn-white" style="flex:1;" id="hero-open-focus">
                ${nextUnfinished ? `▶ 继续学习 Day ${String(focusLesson.day).padStart(3, "0")}` : `🔁 复习最新课 Day ${String(focusLesson.day).padStart(3, "0")}`}
              </button>
              <button class="btn" style="background:rgba(255,255,255,0.2);color:#fff;" id="hero-open-vocab">🃏 刷词 (${dueVocabCount})</button>
            </div>`
          : ""
      }
    </div>

    ${
      nextUnfinished
        ? `<div class="card" id="next-lesson-card" style="background:var(--bg-tint);border-color:var(--accent);cursor:pointer;">
            <div class="row-between" style="margin-bottom:4px;">
              <span class="tag tag-accent">📌 今日待学 · Day ${String(nextUnfinished.day).padStart(3, "0")}</span>
              <span class="muted">讲义已就绪，点击开始 →</span>
            </div>
            <div style="font-size:14.5px;font-weight:800;">${escapeHtml(nextUnfinished.title)}</div>
          </div>`
        : manifest.progress.meta.nextPlan
          ? `<div class="card" style="background:var(--bg-tint);border-color:var(--accent);">
              <div class="row-between" style="margin-bottom:4px;">
                <span class="tag tag-accent">📅 下一课预告 · Day ${String(nextPlannedDay).padStart(3, "0")}</span>
                <span class="muted">新增 Markdown 推送即上线</span>
              </div>
              <div style="font-size:14px;font-weight:700;">${renderInline(manifest.progress.meta.nextPlan)}</div>
            </div>`
          : ""
    }

    <div class="quick-grid">
      <button class="quick-tile" id="qt-vocab">
        <span class="quick-tile-icon">🃏</span>
        <span class="quick-tile-title">闪卡背词 & 磨耳朵</span>
        <span class="quick-tile-sub">待复习 ${dueVocabCount} 词 · 朗读跟读</span>
      </button>
      <button class="quick-tile" id="qt-grammar">
        <span class="quick-tile-icon">📚</span>
        <span class="quick-tile-title">语法总索引速查</span>
        <span class="quick-tile-sub">共 ${manifest.stats.grammarCount} 条 · 秒搜易错点</span>
      </button>
      <button class="quick-tile" id="qt-mistakes">
        <span class="quick-tile-icon">📌</span>
        <span class="quick-tile-title">云端错题本</span>
        <span class="quick-tile-sub">待攻克 ${openMistakes} 题</span>
      </button>
      <button class="quick-tile" id="qt-roadmap">
        <span class="quick-tile-icon">🗺️</span>
        <span class="quick-tile-title">A1 → B2 路线图</span>
        <span class="quick-tile-sub">四阶段冲刺进度总览</span>
      </button>
    </div>

    <div class="section-header">
      <h2 class="section-title">📖 每日学习计划（已上线 ${appState.lessons.length} 课）</h2>
      <button class="section-link" id="today-view-roadmap">查看 180 天全表 →</button>
    </div>

    <div class="filter-chips" style="margin-bottom:10px;">
      <button class="chip ${appState.todayListFilter === "todo" ? "active" : ""}" data-today-filter="todo">待学 (${todoLessons.length})</button>
      <button class="chip ${appState.todayListFilter === "all" ? "active" : ""}" data-today-filter="all">全部 (${appState.lessons.length})</button>
      <button class="chip ${appState.todayListFilter === "done" ? "active" : ""}" data-today-filter="done">已学 (${doneLessons.length})</button>
    </div>

    <div class="lesson-list">
      ${displayLessons
        .map((ls) => {
          const rec = store.getLessonRecord(ls.day);
          const done = rec.completed;
          const badgeCls = ls.practice.isQuiz ? "quiz" : done ? "done" : "";
          return `
            <button class="lesson-card" data-open-day="${ls.day}">
              <div class="lesson-day-badge ${badgeCls}">
                <span>Day</span>
                <span>${String(ls.day).padStart(2, "0")}</span>
              </div>
              <div class="lesson-info">
                <div class="lesson-info-title">${escapeHtml(ls.title)}</div>
                <div class="lesson-meta-row">
                  <span class="tag tag-primary">${escapeHtml(ls.level)}</span>
                  ${ls.practice.isQuiz ? `<span class="tag tag-accent">周测 100 分</span>` : `<span class="tag">${ls.vocabCount} 词</span>`}
                  ${rec.score !== null && rec.score !== undefined ? `<span class="tag tag-success">${rec.score} 分</span>` : ""}
                  ${done ? `<span class="tag tag-success">✓ 已打卡</span>` : `<span class="tag">待完成</span>`}
                  ${ls.dateIso ? `<span>${escapeHtml(ls.dateIso)}</span>` : ""}
                </div>
              </div>
              <span style="color:var(--text-muted);font-size:18px;">›</span>
            </button>
          `;
        })
        .join("")}
    </div>
  `;

  if (focusLesson) {
    main.querySelector("#hero-open-focus").onclick = () => openLesson(focusLesson.day, "study");
    main.querySelector("#hero-open-vocab").onclick = () => navigateToTab("vocab");
  }
  const nextCard = main.querySelector("#next-lesson-card");
  if (nextCard && nextUnfinished) {
    nextCard.onclick = () => openLesson(nextUnfinished.day, "study");
  }
  main.querySelectorAll("[data-today-filter]").forEach((btn) => {
    btn.onclick = () => {
      appState.todayListFilter = btn.dataset.todayFilter;
      renderTodayView(main);
    };
  });
  main.querySelector("#qt-vocab").onclick = () => navigateToTab("vocab");
  main.querySelector("#qt-grammar").onclick = () => navigateToTab("grammar");
  main.querySelector("#qt-mistakes").onclick = () => navigateToTab("profile");
  main.querySelector("#qt-roadmap").onclick = () => navigateToTab("roadmap");
  main.querySelector("#today-view-roadmap").onclick = () => navigateToTab("roadmap");
  main.querySelectorAll("[data-open-day]").forEach((btn) => {
    btn.onclick = () => openLesson(Number(btn.dataset.openDay), "study");
  });
}

function renderLessonView(main) {
  const lesson = appState.lessons.find((l) => l.day === appState.activeLessonDay);
  if (!lesson) {
    main.innerHTML = `<div class="card empty-state">未找到对应课程。<br><button class="btn btn-primary" style="margin-top:12px;" id="back-home">返回首页</button></div>`;
    main.querySelector("#back-home").onclick = () => navigateToTab("today");
    return;
  }

  const rec = store.getLessonRecord(lesson.day);
  const step = appState.activeLessonStep;
  const idx = appState.lessons.findIndex((l) => l.day === lesson.day);
  const prevLesson = idx > 0 ? appState.lessons[idx - 1] : null;
  const nextLesson = idx < appState.lessons.length - 1 ? appState.lessons[idx + 1] : null;

  main.innerHTML = `
    <div class="card" style="padding:15px;">
      <div class="row-between" style="margin-bottom:6px;">
        <div class="row-gap">
          <span class="tag tag-primary">Day ${String(lesson.day).padStart(3, "0")}</span>
          <span class="tag">${escapeHtml(lesson.level)}</span>
          ${lesson.practice.isQuiz ? `<span class="tag tag-accent">周复盘 · 阶段小测</span>` : ""}
        </div>
        <button class="btn btn-sm ${rec.completed ? "btn-success" : "btn-outline"}" id="lesson-quick-check">
          ${rec.completed ? "✓ 已打卡" : "○ 标记打卡"}
        </button>
      </div>
      <h1 style="font-size:18px;margin:4px 0 6px;line-height:1.35;">${escapeHtml(lesson.title)}</h1>
      ${lesson.date ? `<div class="muted">📅 ${escapeHtml(lesson.date)}</div>` : ""}
      ${
        lesson.goals && lesson.goals.length
          ? `<div style="margin-top:10px;padding:10px 12px;border-radius:12px;background:var(--bg-soft);">
              <div style="font-size:12px;font-weight:800;color:var(--primary);margin-bottom:4px;">🎯 今日学习目标</div>
              <ol style="margin:0;padding-left:18px;font-size:13.5px;">
                ${lesson.goals.map((g) => `<li style="margin:3px 0;">${renderInline(g)}</li>`).join("")}
              </ol>
            </div>`
          : ""
      }
    </div>

    <div class="step-tabs">
      <button class="step-tab ${step === "study" ? "active" : ""}" data-step="study">1. 精讲</button>
      <button class="step-tab ${step === "vocab" ? "active" : ""}" data-step="vocab">2. 词汇 (${lesson.vocabCount})</button>
      <button class="step-tab ${step === "practice" ? "active" : ""}" data-step="practice">3. ${lesson.practice.isQuiz ? "周测" : "练习"}</button>
      <button class="step-tab ${step === "summary" ? "active" : ""}" data-step="summary">4. 打卡</button>
    </div>

    <div id="lesson-step-body"></div>

    <div class="row-between" style="margin-top:16px;">
      ${prevLesson ? `<button class="btn btn-soft btn-sm" id="nav-prev-day">← Day ${String(prevLesson.day).padStart(3, "0")}</button>` : `<span></span>`}
      ${nextLesson ? `<button class="btn btn-primary btn-sm" id="nav-next-day">Day ${String(nextLesson.day).padStart(3, "0")} →</button>` : `<span class="muted">已是最新上线课</span>`}
    </div>
  `;

  main.querySelector("#lesson-quick-check").onclick = () => {
    const nextCompleted = !rec.completed;
    store.updateLesson(lesson.day, { completed: nextCompleted });
    showToast(nextCompleted ? `🎉 Day ${lesson.day} 打卡成功！` : `已取消 Day ${lesson.day} 打卡`);
    renderLessonView(main);
  };

  main.querySelectorAll("[data-step]").forEach((btn) => {
    btn.onclick = () => openLesson(lesson.day, btn.dataset.step);
  });

  if (prevLesson) {
    main.querySelector("#nav-prev-day").onclick = () => openLesson(prevLesson.day, "study");
  }
  if (nextLesson) {
    main.querySelector("#nav-next-day").onclick = () => openLesson(nextLesson.day, "study");
  }

  const bodyEl = main.querySelector("#lesson-step-body");

  if (step === "study") {
    bodyEl.innerHTML = `
      ${
        lesson.review
          ? `<details class="fold-card" open>
              <summary><span>🔁 ${escapeHtml(lesson.review.title)}</span><span class="muted">展开/收起</span></summary>
              <div class="md-body">${renderMarkdown(lesson.review.bodyMd, { addSpeak: true })}</div>
            </details>`
          : ""
      }
      ${lesson.grammarSections
        .map(
          (sec) => `
          <div class="card">
            <h2 style="font-size:17px;margin:0 0 10px;color:var(--primary);">${escapeHtml(sec.title)}</h2>
            <div class="md-body">${renderMarkdown(sec.bodyMd, { addSpeak: true })}</div>
          </div>
        `
        )
        .join("")}
      ${lesson.extraSections
        .map(
          (sec) => `
          <div class="card">
            <h2 style="font-size:17px;margin:0 0 10px;color:var(--primary);">${escapeHtml(sec.title)}</h2>
            <div class="md-body">${renderMarkdown(sec.bodyMd, { addSpeak: true })}</div>
          </div>
        `
        )
        .join("")}
      <button class="btn btn-primary btn-block" id="go-step-vocab">学完语法了 → 去刷本课 ${lesson.vocabCount} 个核心词汇 →</button>
    `;
    bodyEl.querySelector("#go-step-vocab").onclick = () => openLesson(lesson.day, "vocab");
  } else if (step === "vocab") {
    bodyEl.innerHTML = `
      <div class="card">
        <div class="row-between" style="margin-bottom:10px;">
          <div>
            <div style="font-weight:800;font-size:16px;">${escapeHtml(lesson.vocabSectionTitle || "今日核心词汇")}</div>
            <div class="muted">点击 🔊 听标准发音，⭐ 可加入生词本同步云端</div>
          </div>
          <button class="btn btn-sm btn-primary" id="lesson-open-deck">🃏 用闪卡背本课</button>
        </div>

        ${lesson.vocab
          .map((item) => {
            const vr = store.getVocabRecord(item.id, item);
            return `
              <div class="vocab-row-card">
                <div class="vocab-row-head">
                  <div class="row-gap">
                    <span class="vocab-word">${escapeHtml(item.term)}</span>
                    <span class="tag">${escapeHtml(item.pos || "词汇")}</span>
                  </div>
                  <div class="row-gap">
                    <button class="icon-btn" data-lv-speak="${escapeHtml(item.speakTerm)}" title="朗读">🔊</button>
                    <button class="icon-btn" data-lv-slow="${escapeHtml(item.speakTerm)}" title="慢速朗读">🐢</button>
                    <button class="icon-btn" data-lv-fav="${escapeHtml(item.id)}" title="收藏">${vr.favorite ? "⭐" : "☆"}</button>
                  </div>
                </div>
                <div style="font-weight:700;margin:6px 0 4px;">${escapeHtml(item.meaning)}</div>
                ${item.notesMd ? `<div class="muted" style="margin-bottom:6px;">要点：${renderInline(item.notesMd)}</div>` : ""}
                ${
                  item.example
                    ? `<div class="fc-example">
                        <span>${renderInline(item.exampleMd || item.example)}</span>
                        <button class="icon-btn" data-lv-speak="${escapeHtml(item.exampleEs)}">▶</button>
                      </div>`
                    : ""
                }
              </div>
            `;
          })
          .join("")}
      </div>
      <button class="btn btn-primary btn-block" id="go-step-practice">词汇已过一遍 → 去完成课后${lesson.practice.isQuiz ? "周测" : "练习"} →</button>
    `;

    bodyEl.querySelector("#lesson-open-deck").onclick = () => {
      appState.flashcards.focusDay(lesson.day);
      navigateToTab("vocab");
    };
    bodyEl.querySelectorAll("[data-lv-speak]").forEach((b) => {
      b.onclick = () => speakSpanish(b.dataset.lvSpeak);
    });
    bodyEl.querySelectorAll("[data-lv-slow]").forEach((b) => {
      b.onclick = () => speakSpanish(b.dataset.lvSlow, { rate: 0.72 });
    });
    bodyEl.querySelectorAll("[data-lv-fav]").forEach((b) => {
      b.onclick = () => {
        const item = lesson.vocab.find((v) => v.id === b.dataset.lvFav);
        if (item) {
          store.toggleVocabFavorite(item);
          renderLessonView(main);
        }
      };
    });
    bodyEl.querySelector("#go-step-practice").onclick = () => openLesson(lesson.day, "practice");
  } else if (step === "practice") {
    renderPracticeTab(bodyEl, lesson, { showToast });
    const nextBtn = document.createElement("button");
    nextBtn.className = "btn btn-primary btn-block";
    nextBtn.style.marginTop = "10px";
    nextBtn.textContent = "做完练习了 → 去写笔记并打卡完成 →";
    nextBtn.onclick = () => openLesson(lesson.day, "summary");
    bodyEl.appendChild(nextBtn);
  } else if (step === "summary") {
    bodyEl.innerHTML = `
      <div class="card">
        <div style="font-size:16px;font-weight:800;margin-bottom:6px;">📝 本课学习心得与个人笔记</div>
        <div class="muted" style="margin-bottom:10px;">写下你觉得最容易忘的规则、发音技巧或自造西语句子（自动保存到本地并同步至云端）。</div>
        <textarea class="textarea" id="lesson-note-input" style="min-height:130px;" placeholder="例如：今天最容易错的是 a + el = al，以及 1 点要用 Es la una...">${escapeHtml(rec.note || "")}</textarea>
        <div class="row-between" style="margin-top:12px;">
          <span class="muted" id="note-save-hint">${rec.completedAt ? `上次打卡：${escapeHtml(rec.completedAt)}` : "尚未打卡"}</span>
          <button class="btn btn-sm btn-soft" id="save-note-btn">保存笔记</button>
        </div>
      </div>

      <div class="card" style="text-align:center;">
        <div style="font-size:36px;margin-bottom:6px;">${rec.completed ? "🏆" : "🚩"}</div>
        <div style="font-size:17px;font-weight:800;margin-bottom:6px;">
          ${rec.completed ? `Day ${String(lesson.day).padStart(3, "0")} 已打卡完成！` : `准备好打卡 Day ${String(lesson.day).padStart(3, "0")} 了吗？`}
        </div>
        <div class="muted" style="margin-bottom:14px;">
          ${rec.score !== null && rec.score !== undefined ? `本课周测记录：${rec.score} / 100 分` : "打卡后将自动更新你的 180 天进度与连续天数。"}
        </div>
        <button class="btn btn-block ${rec.completed ? "btn-outline" : "btn-success"}" id="toggle-complete-btn">
          ${rec.completed ? "取消本课打卡状态" : "✅ 标记 Day " + String(lesson.day).padStart(3, "0") + " 已完成并同步"}
        </button>
      </div>
    `;

    const noteEl = bodyEl.querySelector("#lesson-note-input");
    bodyEl.querySelector("#save-note-btn").onclick = () => {
      store.updateLesson(lesson.day, { note: noteEl.value });
      showToast("笔记已保存并同步");
    };
    bodyEl.querySelector("#toggle-complete-btn").onclick = () => {
      const nextCompleted = !rec.completed;
      store.updateLesson(lesson.day, { completed: nextCompleted, note: noteEl.value });
      showToast(nextCompleted ? `🎉 太棒了！Day ${lesson.day} 打卡完成！` : "已取消打卡");
      renderLessonView(main);
    };
  }
}

function renderGrammarListOnly(listEl) {
  const q = appState.grammarQuery.trim().toLowerCase();
  const filtered = appState.grammar.filter((g) => {
    if (appState.grammarLevel !== "ALL" && g.level !== appState.grammarLevel) return false;
    if (q) {
      const hay = `${g.titlePlain} ${g.bodyMd} day ${g.day}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  listEl.innerHTML = filtered.length
    ? filtered
        .map(
          (g) => `
          <details class="fold-card" ${q ? "open" : ""}>
            <summary>
              <div style="flex:1;min-width:0;">
                <span class="tag tag-primary" style="margin-right:6px;">${escapeHtml(g.level)} · #${g.num}</span>
                <span>${renderInline(g.title)}</span>
              </div>
            </summary>
            <div class="md-body">${renderMarkdown(g.bodyMd, { addSpeak: true })}</div>
            ${
              g.day
                ? `<div style="margin-top:10px;text-align:right;">
                    <button class="btn btn-sm btn-outline" data-goto-day="${g.day}">直达 Day ${String(g.day).padStart(3, "0")} 完整讲义 →</button>
                  </div>`
                : ""
            }
          </details>
        `
        )
        .join("")
    : `<div class="card empty-state"><div class="emoji">🔎</div><div>未找到匹配的语法条目，换个关键词试试吧。</div></div>`;

  listEl.querySelectorAll("[data-goto-day]").forEach((btn) => {
    btn.onclick = () => openLesson(Number(btn.dataset.gotoDay), "study");
  });
}

function renderGrammarView(main) {
  const levels = ["ALL", "A1", "A2", "B1", "B2"];

  main.innerHTML = `
    <div class="card" style="padding:14px;">
      <div style="font-size:16px;font-weight:800;margin-bottom:8px;">📚 西班牙语语法速查总索引</div>
      <div class="search-box">
        <span class="search-ico">🔍</span>
        <input id="grammar-search" class="input" type="search" placeholder="搜索语法点，如：ser、hay、靴子定律、报时、冠词..." value="${escapeHtml(appState.grammarQuery)}">
      </div>
      <div class="filter-chips" style="margin-bottom:0;">
        ${levels
          .map(
            (lv) =>
              `<button class="chip ${appState.grammarLevel === lv ? "active" : ""}" data-g-lvl="${lv}">${lv === "ALL" ? `全部 (${appState.grammar.length})` : lv}</button>`
          )
          .join("")}
      </div>
    </div>

    <div id="grammar-list"></div>
  `;

  const listEl = main.querySelector("#grammar-list");
  renderGrammarListOnly(listEl);

  main.querySelector("#grammar-search").oninput = (e) => {
    appState.grammarQuery = e.target.value;
    renderGrammarListOnly(listEl);
  };
  main.querySelectorAll("[data-g-lvl]").forEach((btn) => {
    btn.onclick = () => {
      appState.grammarLevel = btn.dataset.gLvl;
      renderGrammarView(main);
    };
  });
}

function renderRoadmapView(main) {
  const stages = appState.manifest.progress.stages || [];
  const completedSet = new Set(store.getCompletedDays());
  const publishedMap = new Map(appState.lessons.map((l) => [l.day, l]));

  main.innerHTML = `
    <div class="card">
      <div style="font-size:17px;font-weight:800;margin-bottom:4px;">🗺️ 180 天冲刺路线图（A1 → B2）</div>
      <div class="muted">${renderInline(appState.manifest.progress.meta.goalMode || "")}</div>
      <div class="progress-track soft" style="margin-top:12px;">
        <div class="progress-fill primary" style="width:${Math.min(100, (completedSet.size / 180) * 100)}%"></div>
      </div>
      <div class="row-between" style="margin-top:6px;">
        <span class="muted">已打卡 ${completedSet.size} / 180 天</span>
        <span class="muted">已发布讲义 ${appState.lessons.length} 篇</span>
      </div>
    </div>

    ${stages
      .map((st) => {
        let stageDone = 0;
        for (let d = st.startDay; d <= st.endDay; d++) {
          if (completedSet.has(d)) stageDone++;
        }
        const stagePct = Math.round((stageDone / Math.max(1, st.totalDays)) * 100);
        return `
          <div class="stage-card">
            <div class="row-between" style="margin-bottom:6px;">
              <div style="font-weight:800;font-size:15px;">${escapeHtml(st.title)}</div>
              <span class="tag tag-primary">${stagePct}%</span>
            </div>
            <div class="progress-track soft" style="margin:6px 0 12px;">
              <div class="progress-fill primary" style="width:${stagePct}%"></div>
            </div>
            ${st.items
              .map((it) => {
                const isPublished = !it.isRange && it.startDay && publishedMap.has(it.startDay);
                const isDone = !it.isRange && it.startDay ? completedSet.has(it.startDay) : it.done;
                const rec = !it.isRange && it.startDay ? store.getLessonRecord(it.startDay) : null;
                return `
                  <div class="roadmap-item">
                    <div class="roadmap-dot ${isDone ? "done" : ""}">${isDone ? "✓" : "•"}</div>
                    <div style="flex:1;min-width:0;">
                      <div style="font-size:13.5px;">${renderInline(it.textMd)}</div>
                      <div class="row-gap" style="margin-top:5px;">
                        ${
                          isPublished
                            ? `<button class="btn btn-sm btn-soft" data-rm-day="${it.startDay}">打开 Day ${String(it.startDay).padStart(3, "0")} 讲义</button>`
                            : `<span class="tag">待更新讲义</span>`
                        }
                        ${rec && rec.score !== null && rec.score !== undefined ? `<span class="tag tag-accent">测验 ${rec.score} 分</span>` : ""}
                      </div>
                    </div>
                  </div>
                `;
              })
              .join("")}
          </div>
        `;
      })
      .join("")}
  `;

  main.querySelectorAll("[data-rm-day]").forEach((btn) => {
    btn.onclick = () => openLesson(Number(btn.dataset.rmDay), "study");
  });
}

function renderProfileView(main) {
  const cs = appState.cloudStatus;
  const s = store.state.settings;
  const allMistakes = Object.values(store.state.mistakes).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const filteredMistakes = allMistakes.filter((m) => {
    if (appState.mistakeFilter === "open") return !m.resolved;
    if (appState.mistakeFilter === "resolved") return m.resolved;
    return true;
  });

  const lastSyncStr = cs.lastSyncedAt ? new Date(cs.lastSyncedAt).toLocaleTimeString() : "尚未同步";

  let cloudPanelHtml = "";
  if (cs.status === "unconfigured") {
    cloudPanelHtml = `
      <div style="margin-bottom:10px;">
        <span class="tag tag-accent">尚未绑定 Firebase 项目</span>
      </div>
      <div class="muted" style="margin-bottom:10px;">
        绑定你的免费 Firebase 项目后，打卡进度、闪卡记忆度和错题本将在手机与电脑间实时自动双向同步。<br>
        1) 打开 <strong>Firebase Console</strong> 创建项目，启用 <strong>Authentication（Google / 邮箱密码）</strong> 和 <strong>Cloud Firestore</strong>；<br>
        2) 在 Firestore 规则页粘贴仓库根目录的 <code>firestore.rules</code> 并发布；<br>
        3) 在 Authentication → Settings → Authorized domains 添加 <code>${escapeHtml(window.location.hostname || "labuzi.github.io")}</code>；<br>
        4) 添加 Web 应用，把 <code>firebaseConfig</code> 粘贴到下方保存即可（也可直接写入仓库 <code>web/js/firebase-config.js</code>）。
      </div>
      <textarea id="fb-config-input" class="textarea" placeholder='粘贴 firebaseConfig，例如：
{
  "apiKey": "...",
  "authDomain": "xxx.firebaseapp.com",
  "projectId": "xxx",
  "storageBucket": "xxx.firebasestorage.app",
  "messagingSenderId": "...",
  "appId": "..."
}'></textarea>
      <div class="row-gap" style="margin-top:10px;">
        <button class="btn btn-primary btn-sm" id="fb-save-config">保存配置并启用云同步</button>
      </div>
    `;
  } else if (!cs.user) {
    cloudPanelHtml = `
      <div class="row-between" style="margin-bottom:10px;">
        <span class="tag tag-success">Firebase 已连接（${cs.configSource === "repo" ? "仓库全局配置" : "本机配置"}）</span>
        ${cs.configSource === "local" ? `<button class="btn btn-sm btn-soft" id="fb-clear-config">重置配置</button>` : ""}
      </div>
      ${cs.lastError ? `<div class="card" style="background:var(--danger-soft);border-color:var(--danger);padding:10px;font-size:13px;margin-bottom:10px;">⚠️ ${escapeHtml(cs.lastError)}</div>` : ""}
      <button class="btn btn-primary btn-block" id="fb-google-btn" style="margin-bottom:10px;">🔐 使用 Google 账号一键登录</button>
      <div class="divider"></div>
      <div class="muted" style="margin-bottom:8px;">或使用邮箱密码登录 / 注册：</div>
      <input id="fb-email" class="input" type="email" placeholder="邮箱地址" style="margin-bottom:8px;">
      <input id="fb-pass" class="input" type="password" placeholder="密码（注册至少 6 位）" style="margin-bottom:10px;">
      <div class="row-gap">
        <button class="btn btn-outline btn-sm" style="flex:1;" id="fb-email-login">邮箱登录</button>
        <button class="btn btn-soft btn-sm" style="flex:1;" id="fb-email-signup">注册新账号</button>
      </div>
    `;
  } else {
    cloudPanelHtml = `
      <div class="row-between" style="margin-bottom:10px;">
        <div>
          <div style="font-weight:800;font-size:15px;">👤 ${escapeHtml(cs.user.displayName)}</div>
          <div class="muted">${escapeHtml(cs.user.email)}</div>
        </div>
        <span class="tag ${cs.status === "synced" ? "tag-success" : "tag-accent"}">${cs.status === "synced" ? "实时云同步已开启" : "同步中..."}</span>
      </div>
      ${cs.lastError ? `<div class="card" style="background:var(--danger-soft);border-color:var(--danger);padding:10px;font-size:13px;margin-bottom:10px;">⚠️ ${escapeHtml(cs.lastError)}</div>` : ""}
      <div class="muted" style="margin-bottom:10px;">最近同步时间：${escapeHtml(lastSyncStr)}</div>
      <div class="row-gap">
        <button class="btn btn-primary btn-sm" id="fb-sync-now">🔄 立即双向同步</button>
        <button class="btn btn-outline btn-sm" id="fb-logout">退出登录</button>
        ${cs.configSource === "local" ? `<button class="btn btn-soft btn-sm" id="fb-clear-config">更换 Firebase 配置</button>` : ""}
      </div>
    `;
  }

  main.innerHTML = `
    <div class="card">
      <div style="font-size:16px;font-weight:800;margin-bottom:10px;">☁️ Firebase 云端同步与账号</div>
      ${cloudPanelHtml}
    </div>

    <div class="card">
      <div class="row-between" style="margin-bottom:10px;">
        <div style="font-size:16px;font-weight:800;">📌 我的错题本（${allMistakes.length}）</div>
        <div class="row-gap">
          <button class="btn btn-sm ${appState.mistakeFilter === "open" ? "btn-primary" : "btn-soft"}" data-mk-filter="open">待攻克</button>
          <button class="btn btn-sm ${appState.mistakeFilter === "resolved" ? "btn-primary" : "btn-soft"}" data-mk-filter="resolved">已解决</button>
          <button class="btn btn-sm ${appState.mistakeFilter === "all" ? "btn-primary" : "btn-soft"}" data-mk-filter="all">全部</button>
        </div>
      </div>

      ${
        filteredMistakes.length
          ? filteredMistakes
              .map(
                (m) => `
                <details class="fold-card">
                  <summary>
                    <div style="flex:1;min-width:0;">
                      <span class="tag ${m.resolved ? "tag-success" : "tag-danger"}" style="margin-right:6px;">Day ${String(m.day).padStart(3, "0")} · ${m.resolved ? "已攻克" : "待复习"}</span>
                      <span>${escapeHtml(m.section || "练习错题")}</span>
                    </div>
                  </summary>
                  ${m.note ? `<div style="font-weight:700;color:var(--primary);margin-bottom:6px;">💡 错因提醒：${escapeHtml(m.note)}</div>` : ""}
                  <div class="md-body">${renderMarkdown(m.question)}</div>
                  ${m.userAnswer ? `<div style="margin-top:8px;"><strong>我的作答：</strong><div class="muted" style="white-space:pre-wrap;">${escapeHtml(m.userAnswer)}</div></div>` : ""}
                  ${m.correctAnswer ? `<div class="practice-answer-box"><strong>参考解析：</strong><div class="md-body">${renderMarkdown(m.correctAnswer)}</div></div>` : ""}
                  <div class="row-between" style="margin-top:10px;">
                    <button class="btn btn-sm btn-soft" data-mk-goto="${m.day}">回到 Day ${String(m.day).padStart(3, "0")}</button>
                    <div class="row-gap">
                      <button class="btn btn-sm btn-outline" data-mk-toggle="${escapeHtml(m.id)}">${m.resolved ? "标为待复习" : "✅ 标为已攻克"}</button>
                      <button class="btn btn-sm btn-soft" data-mk-del="${escapeHtml(m.id)}">删除</button>
                    </div>
                  </div>
                </details>
              `
              )
              .join("")
          : `<div class="empty-state" style="padding:18px 8px;"><div class="muted">暂无错题记录。在做课后练习或周测时，点击「📌 收入错题本」即可归档。</div></div>`
      }
    </div>

    <div class="card">
      <div style="font-size:16px;font-weight:800;margin-bottom:6px;">⚙️ 发音与显示设置</div>
      <div class="muted" style="margin-bottom:12px;">🎙️ 当前母语语音引擎：<strong>${escapeHtml(getAudioEngineStatus().voiceName)}</strong>（已预载 ${getAudioEngineStatus().esCount} 条西班牙音 / ${getAudioEngineStatus().mxCount} 条拉美音）</div>
      <div class="row-between" style="margin-bottom:12px;">
        <span>西语朗读口音</span>
        <div class="row-gap">
          <button class="btn btn-sm ${s.voiceLang !== "es-MX" ? "btn-primary" : "btn-soft"}" id="set-lang-es">🇪🇸 西班牙 (es-ES)</button>
          <button class="btn btn-sm ${s.voiceLang === "es-MX" ? "btn-primary" : "btn-soft"}" id="set-lang-mx">🇲🇽 拉美 (es-MX)</button>
        </div>
      </div>
      <div class="row-between" style="margin-bottom:12px;">
        <span>朗读语速（当前 ${Number(s.speechRate).toFixed(2)}x）</span>
        <div class="row-gap">
          <button class="btn btn-sm ${s.speechRate <= 0.8 ? "btn-primary" : "btn-soft"}" data-rate="0.75">0.75x 慢速</button>
          <button class="btn btn-sm ${s.speechRate > 0.8 && s.speechRate < 1.05 ? "btn-primary" : "btn-soft"}" data-rate="0.95">0.95x 舒适</button>
          <button class="btn btn-sm ${s.speechRate >= 1.05 ? "btn-primary" : "btn-soft"}" data-rate="1.1">1.1x 原速</button>
        </div>
      </div>
      <div class="row-between">
        <span>外观主题</span>
        <div class="row-gap">
          <button class="btn btn-sm ${s.theme === "auto" ? "btn-primary" : "btn-soft"}" data-theme-set="auto">跟随系统</button>
          <button class="btn btn-sm ${s.theme === "light" ? "btn-primary" : "btn-soft"}" data-theme-set="light">浅色</button>
          <button class="btn btn-sm ${s.theme === "dark" ? "btn-primary" : "btn-soft"}" data-theme-set="dark">深色</button>
        </div>
      </div>
    </div>

    <div class="card">
      <div style="font-size:16px;font-weight:800;margin-bottom:6px;">💾 本地数据备份与迁移</div>
      <div class="muted" style="margin-bottom:10px;">随时导出全部打卡、词卡记忆度、练习草稿和错题本 JSON，也可导入恢复。</div>
      <div class="row-gap">
        <button class="btn btn-sm btn-outline" id="export-json-btn">⬇️ 导出学习数据 JSON</button>
        <label class="btn btn-sm btn-soft" style="cursor:pointer;">
          ⬆️ 导入恢复备份
          <input type="file" id="import-json-input" accept=".json,application/json" style="display:none;">
        </label>
      </div>
    </div>
  `;

  // 绑定 Firebase 按钮
  const saveCfgBtn = main.querySelector("#fb-save-config");
  if (saveCfgBtn) {
    saveCfgBtn.onclick = async () => {
      try {
        const raw = main.querySelector("#fb-config-input").value;
        saveLocalFirebaseConfig(raw);
        showToast("配置已保存，正在连接 Firebase...");
        await cloudSync.init(store);
        renderProfileView(main);
      } catch (err) {
        showToast(err.message);
      }
    };
  }
  const clearCfgBtn = main.querySelector("#fb-clear-config");
  if (clearCfgBtn) {
    clearCfgBtn.onclick = async () => {
      await cloudSync.signOut();
      clearLocalFirebaseConfig();
      showToast("已清除本机 Firebase 配置，刷新页面生效");
      window.location.reload();
    };
  }
  const googleBtn = main.querySelector("#fb-google-btn");
  if (googleBtn) {
    googleBtn.onclick = async () => {
      try {
        await cloudSync.signInWithGoogle();
        showToast("Google 登录成功，正在云端同步...");
      } catch (err) {
        showToast(err.message);
      }
    };
  }
  const emailLoginBtn = main.querySelector("#fb-email-login");
  if (emailLoginBtn) {
    emailLoginBtn.onclick = async () => {
      const email = main.querySelector("#fb-email").value;
      const pass = main.querySelector("#fb-pass").value;
      if (!email || !pass) return showToast("请填写邮箱和密码");
      try {
        await cloudSync.signInWithEmail(email, pass);
        showToast("登录成功，正在同步云端数据...");
      } catch (err) {
        showToast(err.message);
      }
    };
  }
  const emailSignupBtn = main.querySelector("#fb-email-signup");
  if (emailSignupBtn) {
    emailSignupBtn.onclick = async () => {
      const email = main.querySelector("#fb-email").value;
      const pass = main.querySelector("#fb-pass").value;
      if (!email || !pass) return showToast("请填写邮箱和密码");
      try {
        await cloudSync.signUpWithEmail(email, pass);
        showToast("账号注册成功，已开启云同步！");
      } catch (err) {
        showToast(err.message);
      }
    };
  }
  const syncNowBtn = main.querySelector("#fb-sync-now");
  if (syncNowBtn) {
    syncNowBtn.onclick = async () => {
      showToast("正在双向同步数据...");
      await cloudSync.syncAllLocalToCloud();
      showToast("✅ 云端同步完成");
    };
  }
  const logoutBtn = main.querySelector("#fb-logout");
  if (logoutBtn) {
    logoutBtn.onclick = async () => {
      await cloudSync.signOut();
      showToast("已退出登录（本地数据仍保留）");
    };
  }

  // 错题本按钮
  main.querySelectorAll("[data-mk-filter]").forEach((b) => {
    b.onclick = () => {
      appState.mistakeFilter = b.dataset.mkFilter;
      renderProfileView(main);
    };
  });
  main.querySelectorAll("[data-mk-goto]").forEach((b) => {
    b.onclick = () => openLesson(Number(b.dataset.mkGoto), "practice");
  });
  main.querySelectorAll("[data-mk-toggle]").forEach((b) => {
    b.onclick = () => {
      const id = b.dataset.mkToggle;
      const m = store.state.mistakes[id];
      if (m) {
        store.updateMistake(id, { resolved: !m.resolved });
        renderProfileView(main);
      }
    };
  });
  main.querySelectorAll("[data-mk-del]").forEach((b) => {
    b.onclick = () => {
      store.deleteMistake(b.dataset.mkDel);
      showToast("已删除错题");
      renderProfileView(main);
    };
  });

  // 设置项
  main.querySelector("#set-lang-es").onclick = () => {
    store.updateSettings({ voiceLang: "es-ES" });
    setSpeechConfig({ voiceLang: "es-ES" });
    speakSpanish("Hola, vamos a estudiar español.");
    renderApp();
  };
  main.querySelector("#set-lang-mx").onclick = () => {
    store.updateSettings({ voiceLang: "es-MX" });
    setSpeechConfig({ voiceLang: "es-MX" });
    speakSpanish("Hola, vamos a estudiar español.");
    renderApp();
  };
  main.querySelectorAll("[data-rate]").forEach((b) => {
    b.onclick = () => {
      const rate = Number(b.dataset.rate);
      store.updateSettings({ speechRate: rate });
      setSpeechConfig({ rate });
      speakSpanish("Buenos días, ¿cómo estás?");
      renderProfileView(main);
    };
  });
  main.querySelectorAll("[data-theme-set]").forEach((b) => {
    b.onclick = () => {
      const theme = b.dataset.themeSet;
      store.updateSettings({ theme });
      applyTheme(theme);
      renderProfileView(main);
    };
  });

  // 导出导入
  main.querySelector("#export-json-btn").onclick = () => {
    const blob = new Blob([store.exportJson()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `spanish-180-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("备份文件已下载");
  };
  main.querySelector("#import-json-input").onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      store.importJson(text);
      showToast("✅ 学习数据已恢复");
      renderApp();
    } catch (err) {
      showToast("导入失败：" + err.message);
    }
  };
}

function renderApp() {
  updateTopBar();
  updateBottomNav();
  const main = document.getElementById("main-view");
  if (!appState.manifest) return;

  if (appState.activeLessonDay !== null) {
    renderLessonView(main);
    return;
  }

  if (appState.activeTab === "today") {
    renderTodayView(main);
  } else if (appState.activeTab === "vocab") {
    appState.flashcards.render(main);
  } else if (appState.activeTab === "grammar") {
    renderGrammarView(main);
  } else if (appState.activeTab === "roadmap") {
    renderRoadmapView(main);
  } else if (appState.activeTab === "profile") {
    renderProfileView(main);
  }
}

function handleHashRoute() {
  const hash = (window.location.hash || "#today").replace(/^#/, "");
  if (hash.startsWith("lesson/")) {
    const parts = hash.split("/");
    const day = Number(parts[1]);
    const step = parts[2] || "study";
    if (day >= 1) {
      openLesson(day, step, false);
      return;
    }
  }
  const validTabs = ["today", "vocab", "grammar", "roadmap", "profile"];
  if (validTabs.includes(hash)) {
    navigateToTab(hash, false);
  } else {
    navigateToTab("today", false);
  }
}

async function bootstrap() {
  // 初始化外观和语速设置
  applyTheme(store.state.settings.theme || "auto");
  setSpeechConfig({
    voiceLang: store.state.settings.voiceLang || "es-ES",
    rate: store.state.settings.speechRate || 0.95,
  });

  // 全局西语例句发音代理
  document.body.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-speak]");
    if (btn) {
      e.preventDefault();
      e.stopPropagation();
      speakSpanish(btn.dataset.speak, {
        onUnavailable: () => showToast("该句暂无预录音频，且当前设备未安装西班牙语语音包"),
      });
    }
  });

  // 顶栏按钮
  document.getElementById("top-back-btn").onclick = () => navigateToTab("today");
  document.getElementById("sync-pill").onclick = () => navigateToTab("profile");
  document.getElementById("top-accent-btn").onclick = () => {
    const next = store.state.settings.voiceLang === "es-MX" ? "es-ES" : "es-MX";
    store.updateSettings({ voiceLang: next });
    setSpeechConfig({ voiceLang: next });
    showToast(`已切换为${next === "es-MX" ? "拉美西语 (es-MX)" : "西班牙西语 (es-ES)"}发音`);
    updateTopBar();
  };
  document.getElementById("top-theme-btn").onclick = () => {
    const cur = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    store.updateSettings({ theme: cur });
    applyTheme(cur);
  };

  // 底部导航
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.onclick = () => navigateToTab(btn.dataset.tab);
  });

  window.addEventListener("hashchange", handleHashRoute);

  // 加载构建好的结构化课程数据与母语语音索引
  try {
    const [manifest, lessons, vocab, grammar] = await Promise.all([
      fetch("./data/manifest.json").then((r) => r.json()),
      fetch("./data/lessons.json").then((r) => r.json()),
      fetch("./data/vocabulary.json").then((r) => r.json()),
      fetch("./data/grammar.json").then((r) => r.json()),
      loadAudioManifest(),
    ]);
    appState.manifest = manifest;
    appState.lessons = lessons;
    appState.vocab = vocab;
    appState.grammar = grammar;
    appState.flashcards = createFlashcardController({ allVocab: vocab, showToast });

    store.seedFromManifest(manifest);

    // 监听云同步状态变化
    cloudSync.onStatusChange((info) => {
      appState.cloudStatus = info;
      updateTopBar();
      if (appState.activeLessonDay === null && appState.activeTab === "profile") {
        renderProfileView(document.getElementById("main-view"));
      }
    });

    // 监听云端数据合入引发的刷新
    store.subscribe(() => {
      applyTheme(store.state.settings.theme || "auto");
      setSpeechConfig({
        voiceLang: store.state.settings.voiceLang || "es-ES",
        rate: store.state.settings.speechRate || 0.95,
      });
      if (appState.activeLessonDay === null && (appState.activeTab === "today" || appState.activeTab === "roadmap")) {
        renderApp();
      }
    });

    handleHashRoute();

    // 异步初始化 Firebase 云端同步（若已配置）
    cloudSync.init(store);
  } catch (err) {
    document.getElementById("main-view").innerHTML = `
      <div class="card empty-state">
        <div class="emoji">⚠️</div>
        <div style="font-weight:700;margin-bottom:6px;">课程数据加载失败</div>
        <div class="muted">${escapeHtml(err.message)}<br>请通过 HTTP 服务或 GitHub Pages 访问，不要直接双击 file:// 打开。</div>
      </div>
    `;
  }

  // 注册 PWA Service Worker
  if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

bootstrap();
