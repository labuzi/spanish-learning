/**
 * 互动练习 & 满分 100 分周测模块
 * 支持在线作答草稿自动云同步、按部分展开参考答案、周测倒计时、自评计分与一键加入错题本。
 */

import { escapeHtml, renderMarkdown } from "./markdown.js";
import { store } from "./storage.js";

let activeTimerInterval = null;

export function clearQuizTimer() {
  if (activeTimerInterval) {
    clearInterval(activeTimerInterval);
    activeTimerInterval = null;
  }
}

export function renderPracticeTab(container, lesson, { showToast }) {
  clearQuizTimer();
  const practice = lesson.practice || { parts: [], isQuiz: false };
  const record = store.getLessonRecord(lesson.day);
  const drafts = record.drafts || {};
  const selfMarks = record.selfMarks || {};

  let remainingSec = (practice.durationMin || 25) * 60;
  let timerRunning = false;

  const formatClock = (sec) => {
    const m = String(Math.floor(sec / 60)).padStart(2, "0");
    const s = String(sec % 60).padStart(2, "0");
    return `${m}:${s}`;
  };

  const partsHtml = (practice.parts || [])
    .map((part, idx) => {
      const draftKey = `part-${idx + 1}`;
      const scoreKey = `score-${idx + 1}`;
      const draftVal = drafts[draftKey] || "";
      const markVal = selfMarks[draftKey] || "";
      const partScore = selfMarks[scoreKey] ?? "";

      return `
        <div class="practice-part" data-part-idx="${idx}">
          <div class="row-between" style="margin-bottom:8px;">
            <div style="font-size:15px;font-weight:800;color:var(--primary);">${escapeHtml(part.title)}</div>
            ${part.maxPoints ? `<span class="tag tag-accent">满分 ${part.maxPoints} 分</span>` : ""}
          </div>

          <div class="md-body">${renderMarkdown(part.bodyMd, { addSpeak: true })}</div>

          <div style="margin-top:12px;">
            <label class="muted" style="display:block;margin-bottom:6px;">✍️ 我的作答草稿（自动保存并同步云端）：</label>
            <textarea class="textarea" data-draft-key="${draftKey}" placeholder="在这里写下你的填空、改错或翻译答案，做完再对照下方参考解析...">${escapeHtml(draftVal)}</textarea>
          </div>

          <div class="row-between" style="margin-top:10px;flex-wrap:wrap;">
            <div class="row-gap">
              <button class="btn btn-sm btn-outline" data-toggle-ans="${idx}">👁 查看本部分答案与解析</button>
              <button class="btn btn-sm btn-soft" data-add-mistake="${idx}">📌 收入错题本</button>
            </div>
            <div class="row-gap">
              ${
                practice.isQuiz && part.maxPoints
                  ? `<label class="muted">自评得分：
                      <input type="number" min="0" max="${part.maxPoints}" class="input" style="width:70px;display:inline-block;padding:4px 8px;" data-score-key="${scoreKey}" value="${escapeHtml(partScore)}" placeholder="0">
                      / ${part.maxPoints}
                    </label>`
                  : `<button class="btn btn-sm ${markVal === "ok" ? "btn-success" : "btn-soft"}" data-mark-key="${draftKey}" data-mark="ok">✅ 已核对掌握</button>
                     <button class="btn btn-sm ${markVal === "review" ? "btn-primary" : "btn-soft"}" data-mark-key="${draftKey}" data-mark="review">🔁 需再练</button>`
              }
            </div>
          </div>

          <div class="practice-answer-box" id="ans-box-${idx}" style="display:none;">
            <div style="font-weight:800;color:var(--success);margin-bottom:6px;">参考答案与解析</div>
            <div class="md-body">${renderMarkdown(part.answerMd || practice.rawAnswersMd || "本部分暂无单独解析，可查看底部完整答案。", { addSpeak: true })}</div>
          </div>
        </div>
      `;
    })
    .join("");

  container.innerHTML = `
    ${
      practice.isQuiz
        ? `<div class="quiz-timer-bar">
            <div>
              <div style="font-weight:800;font-size:14px;">⏱ 阶段小测限时模式（满分 100 分）</div>
              <div class="muted">建议独立完成全部作答后再展开答案自评计分</div>
            </div>
            <div style="text-align:right;">
              <div class="timer-clock" id="quiz-clock">${formatClock(remainingSec)}</div>
              <div class="row-gap" style="justify-content:flex-end;margin-top:4px;">
                <button class="btn btn-sm btn-primary" id="quiz-timer-toggle">开始计时</button>
                <button class="btn btn-sm btn-soft" id="quiz-timer-reset">重置</button>
              </div>
            </div>
          </div>`
        : ""
    }

    ${practice.introMd ? `<div class="card md-body">${renderMarkdown(practice.introMd)}</div>` : ""}

    ${partsHtml || `<div class="card empty-state">本课暂无课后练习。</div>`}

    ${
      practice.isQuiz
        ? `<div class="card">
            <div class="row-between">
              <div>
                <div style="font-weight:800;font-size:16px;">📊 周测成绩汇总</div>
                <div class="muted">填写上方各部分自评得分后自动汇总保存至云端</div>
              </div>
              <div style="text-align:right;">
                <div style="font-size:28px;font-weight:800;color:var(--primary);" id="quiz-total-score">${record.score ?? "--"} <span style="font-size:14px;color:var(--text-sub);">/ 100</span></div>
              </div>
            </div>
            ${practice.evaluationMd ? `<div class="divider"></div><div class="md-body">${renderMarkdown(practice.evaluationMd)}</div>` : ""}
          </div>`
        : ""
    }

    ${
      practice.rawAnswersMd
        ? `<details class="fold-card">
            <summary><span>📖 展开本课完整参考答案与解析</span><span class="muted">点击切换</span></summary>
            <div class="md-body">${renderMarkdown(practice.rawAnswersMd, { addSpeak: true })}</div>
          </details>`
        : ""
    }
  `;

  // 计时器逻辑
  if (practice.isQuiz) {
    const clockEl = container.querySelector("#quiz-clock");
    const toggleBtn = container.querySelector("#quiz-timer-toggle");
    const resetBtn = container.querySelector("#quiz-timer-reset");

    toggleBtn.onclick = () => {
      if (timerRunning) {
        clearQuizTimer();
        timerRunning = false;
        toggleBtn.textContent = "继续计时";
      } else {
        timerRunning = true;
        toggleBtn.textContent = "暂停";
        activeTimerInterval = setInterval(() => {
          remainingSec = Math.max(0, remainingSec - 1);
          clockEl.textContent = formatClock(remainingSec);
          if (remainingSec === 0) {
            clearQuizTimer();
            timerRunning = false;
            toggleBtn.textContent = "时间到";
            showToast("⏰ 周测倒计时结束！可以开始核对参考答案自评了。");
          }
        }, 1000);
      }
    };

    resetBtn.onclick = () => {
      clearQuizTimer();
      timerRunning = false;
      remainingSec = (practice.durationMin || 25) * 60;
      clockEl.textContent = formatClock(remainingSec);
      toggleBtn.textContent = "开始计时";
    };
  }

  // 自动保存草稿（防抖 600ms）
  let draftDebounce = null;
  container.querySelectorAll("[data-draft-key]").forEach((ta) => {
    ta.oninput = () => {
      const key = ta.dataset.draftKey;
      const val = ta.value;
      clearTimeout(draftDebounce);
      draftDebounce = setTimeout(() => {
        store.updateLesson(lesson.day, { drafts: { [key]: val } });
      }, 600);
    };
  });

  // 展开单部分答案
  container.querySelectorAll("[data-toggle-ans]").forEach((btn) => {
    btn.onclick = () => {
      const box = container.querySelector(`#ans-box-${btn.dataset.toggleAns}`);
      const showing = box.style.display !== "none";
      box.style.display = showing ? "none" : "block";
      btn.textContent = showing ? "👁 查看本部分答案与解析" : "🙈 收起答案与解析";
    };
  });

  // 日常练习自评标记
  container.querySelectorAll("[data-mark-key]").forEach((btn) => {
    btn.onclick = () => {
      const key = btn.dataset.markKey;
      const mark = btn.dataset.mark;
      store.updateLesson(lesson.day, { selfMarks: { [key]: mark } });
      renderPracticeTab(container, lesson, { showToast });
    };
  });

  // 周测分数汇总
  const scoreInputs = container.querySelectorAll("[data-score-key]");
  if (scoreInputs.length) {
    const recalc = () => {
      const updates = {};
      let total = 0;
      let hasAny = false;
      scoreInputs.forEach((inp) => {
        const k = inp.dataset.scoreKey;
        const max = Number(inp.max) || 100;
        if (inp.value !== "") {
          const val = Math.min(max, Math.max(0, Math.round(Number(inp.value) || 0)));
          updates[k] = String(val);
          total += val;
          hasAny = true;
        } else {
          updates[k] = "";
        }
      });
      const finalScore = hasAny ? Math.min(100, total) : null;
      const scoreDisplay = container.querySelector("#quiz-total-score");
      if (scoreDisplay) {
        scoreDisplay.innerHTML = `${finalScore ?? "--"} <span style="font-size:14px;color:var(--text-sub);">/ 100</span>`;
      }
      store.updateLesson(lesson.day, {
        selfMarks: updates,
        score: finalScore,
        maxScore: 100,
      });
    };
    scoreInputs.forEach((inp) => {
      inp.onchange = recalc;
    });
  }

  // 一键加入错题本
  container.querySelectorAll("[data-add-mistake]").forEach((btn) => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.addMistake);
      const part = practice.parts[idx];
      const ta = container.querySelector(`[data-draft-key="part-${idx + 1}"]`);
      const note = window.prompt("记下这道错题的易错原因或重点提醒（可选）：", "");
      if (note === null) return;
      store.addMistake({
        day: lesson.day,
        section: part.title,
        question: part.bodyMd.slice(0, 600),
        userAnswer: ta ? ta.value : "",
        correctAnswer: (part.answerMd || "").slice(0, 800),
        note,
      });
      showToast("已加入云端错题本，可在「我的」页集中复习");
    };
  });
}
