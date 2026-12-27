/**
 * 互动词汇闪卡 + 间隔复习（SRS） + 磨耳朵随身听模块
 */

import { escapeHtml, renderInline } from "./markdown.js";
import { speakSpanish, stopSpeaking, isAutoPlaying, startVocabPlaylist } from "./speech.js";
import { store } from "./storage.js";

const LEVEL_META = {
  0: { label: "新词", cls: "" },
  1: { label: "不熟", cls: "tag-danger" },
  2: { label: "模糊", cls: "tag-accent" },
  3: { label: "已掌握", cls: "tag-success" },
};

export function createFlashcardController({ allVocab, showToast }) {
  const ui = {
    mode: "deck", // deck | list
    filter: "due", // due | all | favorites | day:<n>
    dayFilter: "all",
    search: "",
    index: 0,
    flipped: false,
  };

  function getFilteredVocab() {
    const now = Date.now();
    const q = ui.search.trim().toLowerCase();
    return allVocab.filter((item) => {
      const rec = store.getVocabRecord(item.id, item);
      if (ui.dayFilter !== "all" && String(item.day) !== String(ui.dayFilter)) return false;
      if (ui.filter === "favorites" && !rec.favorite) return false;
      if (ui.filter === "due") {
        const isDue = rec.level === 0 || rec.level <= 2 || !rec.nextReviewAt || rec.nextReviewAt <= now;
        if (!isDue) return false;
      }
      if (q) {
        const hay = `${item.term} ${item.meaning} ${item.notes} ${item.example}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function render(container) {
    const list = getFilteredVocab();
    if (ui.index >= list.length) ui.index = 0;

    const days = Array.from(new Set(allVocab.map((v) => v.day))).sort((a, b) => a - b);
    const masteredCount = allVocab.filter((v) => store.getVocabRecord(v.id, v).level === 3).length;
    const favCount = allVocab.filter((v) => store.getVocabRecord(v.id, v).favorite).length;
    const playing = isAutoPlaying();

    container.innerHTML = `
      <div class="card" style="padding:14px;">
        <div class="row-between" style="margin-bottom:10px;">
          <div>
            <div style="font-size:16px;font-weight:800;">词汇闪卡与磨耳朵</div>
            <div class="muted">共 ${allVocab.length} 词 · 已掌握 ${masteredCount} · 生词本 ${favCount}</div>
          </div>
          <div class="row-gap">
            <button class="btn btn-sm ${ui.mode === "deck" ? "btn-primary" : "btn-soft"}" id="fc-mode-deck">🃏 闪卡</button>
            <button class="btn btn-sm ${ui.mode === "list" ? "btn-primary" : "btn-soft"}" id="fc-mode-list">📋 词表</button>
          </div>
        </div>

        <div class="filter-chips">
          <button class="chip ${ui.filter === "due" ? "active" : ""}" data-fc-filter="due">待复习</button>
          <button class="chip ${ui.filter === "all" ? "active" : ""}" data-fc-filter="all">全部词汇</button>
          <button class="chip ${ui.filter === "favorites" ? "active" : ""}" data-fc-filter="favorites">⭐ 生词本 (${favCount})</button>
          <select id="fc-day-select" class="chip" style="padding-right:10px;">
            <option value="all" ${ui.dayFilter === "all" ? "selected" : ""}>全部课次</option>
            ${days.map((d) => `<option value="${d}" ${String(ui.dayFilter) === String(d) ? "selected" : ""}>Day ${String(d).padStart(3, "0")}</option>`).join("")}
          </select>
        </div>

        <div class="row-gap">
          <div class="search-box" style="flex:1;margin-bottom:0;">
            <span class="search-ico">🔍</span>
            <input id="fc-search" class="input" type="search" placeholder="搜索西语词条或中文释义..." value="${escapeHtml(ui.search)}">
          </div>
          <button class="btn btn-sm ${playing ? "btn-primary" : "btn-outline"}" id="fc-autoplay-btn">
            ${playing ? "⏹ 停止播报" : "🎧 磨耳朵"}
          </button>
        </div>
      </div>

      <div id="fc-body"></div>
    `;

    container.querySelector("#fc-mode-deck").onclick = () => {
      ui.mode = "deck";
      render(container);
    };
    container.querySelector("#fc-mode-list").onclick = () => {
      ui.mode = "list";
      render(container);
    };
    container.querySelectorAll("[data-fc-filter]").forEach((btn) => {
      btn.onclick = () => {
        ui.filter = btn.dataset.fcFilter;
        ui.index = 0;
        ui.flipped = false;
        render(container);
      };
    });
    container.querySelector("#fc-day-select").onchange = (e) => {
      ui.dayFilter = e.target.value;
      ui.index = 0;
      ui.flipped = false;
      render(container);
    };
    container.querySelector("#fc-search").oninput = (e) => {
      ui.search = e.target.value;
      ui.index = 0;
      ui.flipped = false;
      renderBody(container.querySelector("#fc-body"), getFilteredVocab(), container);
    };
    container.querySelector("#fc-autoplay-btn").onclick = () => {
      if (isAutoPlaying()) {
        stopSpeaking();
        showToast("已停止随身听播报");
        render(container);
        return;
      }
      const curList = getFilteredVocab();
      if (!curList.length) {
        showToast("当前筛选下没有可播报的词汇");
        return;
      }
      showToast(`开始连续播报 ${curList.length} 个西语词汇与例句`);
      startVocabPlaylist(
        curList,
        (idx) => {
          ui.index = idx;
          ui.flipped = true;
          render(container);
        },
        () => {
          showToast("本轮磨耳朵播报完成");
          render(container);
        }
      );
      render(container);
    };

    renderBody(container.querySelector("#fc-body"), list, container);
  }

  function renderBody(bodyEl, list, rootContainer) {
    if (!list.length) {
      bodyEl.innerHTML = `
        <div class="card empty-state">
          <div class="emoji">🎉</div>
          <div style="font-weight:700;margin-bottom:4px;">当前筛选下暂无待复习词条</div>
          <div class="muted">可以切换到「全部词汇」或其他课次继续巩固。</div>
        </div>
      `;
      return;
    }

    if (ui.mode === "list") {
      bodyEl.innerHTML = list
        .map((item) => {
          const rec = store.getVocabRecord(item.id, item);
          const meta = LEVEL_META[rec.level] || LEVEL_META[0];
          return `
            <div class="vocab-row-card">
              <div class="vocab-row-head">
                <div class="row-gap">
                  <span class="vocab-word">${escapeHtml(item.term)}</span>
                  <span class="tag">${escapeHtml(item.pos || "词汇")}</span>
                  <span class="tag ${meta.cls}">${meta.label}</span>
                </div>
                <div class="row-gap">
                  <button class="icon-btn" data-speak-word="${escapeHtml(item.speakTerm)}" title="朗读单词">🔊</button>
                  <button class="icon-btn" data-fav-id="${escapeHtml(item.id)}" title="收藏到生词本">${rec.favorite ? "⭐" : "☆"}</button>
                </div>
              </div>
              <div style="font-weight:700;margin:6px 0 4px;">${escapeHtml(item.meaning)}</div>
              ${item.notesMd ? `<div class="muted" style="margin-bottom:6px;">要点：${renderInline(item.notesMd)}</div>` : ""}
              ${
                item.example
                  ? `<div class="fc-example">
                      <span>${renderInline(item.exampleMd || item.example)}</span>
                      <button class="icon-btn" data-speak-word="${escapeHtml(item.exampleEs)}" title="朗读例句">▶</button>
                    </div>`
                  : ""
              }
              <div class="row-between" style="margin-top:8px;">
                <span class="muted">Day ${String(item.day).padStart(3, "0")}</span>
                <div class="row-gap">
                  <button class="btn btn-sm btn-soft" data-rate-id="${escapeHtml(item.id)}" data-rate="1">不熟</button>
                  <button class="btn btn-sm btn-soft" data-rate-id="${escapeHtml(item.id)}" data-rate="2">模糊</button>
                  <button class="btn btn-sm btn-soft" data-rate-id="${escapeHtml(item.id)}" data-rate="3">掌握</button>
                </div>
              </div>
            </div>
          `;
        })
        .join("");

      bodyEl.querySelectorAll("[data-speak-word]").forEach((btn) => {
        btn.onclick = () => speakSpanish(btn.dataset.speakWord);
      });
      bodyEl.querySelectorAll("[data-fav-id]").forEach((btn) => {
        btn.onclick = () => {
          const item = allVocab.find((v) => v.id === btn.dataset.favId);
          if (item) {
            store.toggleVocabFavorite(item);
            render(rootContainer);
          }
        };
      });
      bodyEl.querySelectorAll("[data-rate-id]").forEach((btn) => {
        btn.onclick = () => {
          const item = allVocab.find((v) => v.id === btn.dataset.rateId);
          if (item) {
            store.rateVocab(item, Number(btn.dataset.rate));
            render(rootContainer);
          }
        };
      });
      return;
    }

    // 3D 闪卡模式
    const item = list[ui.index] || list[0];
    const rec = store.getVocabRecord(item.id, item);
    const meta = LEVEL_META[rec.level] || LEVEL_META[0];

    bodyEl.innerHTML = `
      <div class="row-between" style="margin:0 4px 10px;">
        <span class="muted">进度：第 <strong>${ui.index + 1}</strong> / ${list.length} 张</span>
        <div class="row-gap">
          <span class="tag">Day ${String(item.day).padStart(3, "0")}</span>
          <span class="tag ${meta.cls}">${meta.label}</span>
          <button class="icon-btn" id="fc-fav-btn">${rec.favorite ? "⭐ 已收藏" : "☆ 收藏"}</button>
        </div>
      </div>

      <div class="flashcard-stage">
        <div class="flashcard ${ui.flipped ? "flipped" : ""}" id="fc-card">
          <div class="flashcard-face flashcard-front">
            <div class="row-between">
              <span class="tag tag-primary">${escapeHtml(item.pos || "西语词条")}</span>
              <span class="muted">点击卡片翻转</span>
            </div>
            <div>
              <div class="fc-term">${escapeHtml(item.term)}</div>
              <div class="row-gap" style="justify-content:center;margin-top:12px;">
                <button class="btn btn-sm btn-soft" id="fc-speak-normal">🔊 标准发音</button>
                <button class="btn btn-sm btn-soft" id="fc-speak-slow">🐢 0.75x 慢速</button>
              </div>
            </div>
            <div class="muted" style="text-align:center;">复习次数：${rec.reviewCount || 0}</div>
          </div>

          <div class="flashcard-face flashcard-back">
            <div class="row-between">
              <span class="tag tag-primary">${escapeHtml(item.term)}</span>
              <button class="icon-btn" id="fc-back-speak">🔊</button>
            </div>
            <div>
              <div class="fc-meaning">${escapeHtml(item.meaning)}</div>
              ${item.notesMd ? `<div class="muted" style="text-align:center;margin-bottom:10px;">${renderInline(item.notesMd)}</div>` : ""}
              ${
                item.example
                  ? `<div class="fc-example">
                      <span>${renderInline(item.exampleMd || item.example)}</span>
                      <button class="icon-btn" id="fc-speak-ex">▶</button>
                    </div>`
                  : ""
              }
            </div>
            <div class="muted" style="text-align:center;">选择下方掌握度将自动安排下次复习</div>
          </div>
        </div>
      </div>

      <div class="srs-actions">
        <button class="srs-btn again" data-srs="1">😵 不认识<small>10 分钟后再练</small></button>
        <button class="srs-btn hard" data-srs="2">🤔 模糊<small>1 天后复习</small></button>
        <button class="srs-btn good" data-srs="3">✅ 已掌握<small>拉长间隔</small></button>
      </div>

      <div class="row-between">
        <button class="btn btn-soft btn-sm" id="fc-prev">← 上一张</button>
        <button class="btn btn-soft btn-sm" id="fc-shuffle">🔀 随机打乱</button>
        <button class="btn btn-soft btn-sm" id="fc-next">下一张 →</button>
      </div>
    `;

    const card = bodyEl.querySelector("#fc-card");
    card.onclick = (e) => {
      if (e.target.closest("button")) return;
      ui.flipped = !ui.flipped;
      card.classList.toggle("flipped", ui.flipped);
    };
    bodyEl.querySelector("#fc-speak-normal").onclick = (e) => {
      e.stopPropagation();
      speakSpanish(item.speakTerm);
    };
    bodyEl.querySelector("#fc-speak-slow").onclick = (e) => {
      e.stopPropagation();
      speakSpanish(item.speakTerm, { rate: 0.72 });
    };
    bodyEl.querySelector("#fc-back-speak").onclick = (e) => {
      e.stopPropagation();
      speakSpanish(item.speakTerm);
    };
    const exBtn = bodyEl.querySelector("#fc-speak-ex");
    if (exBtn) {
      exBtn.onclick = (e) => {
        e.stopPropagation();
        speakSpanish(item.exampleEs);
      };
    }
    bodyEl.querySelector("#fc-fav-btn").onclick = () => {
      store.toggleVocabFavorite(item);
      render(rootContainer);
    };
    bodyEl.querySelectorAll("[data-srs]").forEach((btn) => {
      btn.onclick = () => {
        const rating = Number(btn.dataset.srs);
        store.rateVocab(item, rating);
        ui.flipped = false;
        const nextList = getFilteredVocab();
        if (ui.filter === "due" && rating === 3) {
          ui.index = Math.min(ui.index, Math.max(0, nextList.length - 1));
        } else {
          ui.index = (ui.index + 1) % Math.max(1, nextList.length);
        }
        render(rootContainer);
      };
    });
    bodyEl.querySelector("#fc-prev").onclick = () => {
      ui.flipped = false;
      ui.index = (ui.index - 1 + list.length) % list.length;
      renderBody(bodyEl, list, rootContainer);
    };
    bodyEl.querySelector("#fc-next").onclick = () => {
      ui.flipped = false;
      ui.index = (ui.index + 1) % list.length;
      renderBody(bodyEl, list, rootContainer);
    };
    bodyEl.querySelector("#fc-shuffle").onclick = () => {
      ui.flipped = false;
      ui.index = Math.floor(Math.random() * list.length);
      renderBody(bodyEl, list, rootContainer);
    };
  }

  return {
    render,
    focusDay(day) {
      ui.dayFilter = String(day);
      ui.filter = "all";
      ui.mode = "deck";
      ui.index = 0;
      ui.flipped = false;
    },
  };
}
