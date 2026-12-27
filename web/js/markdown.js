/**
 * 轻量化高质量 Markdown 渲染器（专为西语讲义优化）
 * 支持标题、粗斜体、行内代码、表格、引用/Callout、有序/无序列表，
 * 并自动为西语例句附加一键语音朗读按钮。
 */

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function looksLikeSpanishSentence(text) {
  const plain = text.replace(/<[^>]+>/g, "").trim();
  if (plain.length < 4 || plain.length > 180) return false;
  // 排除明显是纯公式或中文解释的片段
  if (/[\u4e00-\u9fff]/.test(plain)) return false;
  if (!/[a-zA-ZáéíóúüñÁÉÍÓÚÜÑ]/.test(plain)) return false;
  const words = plain.split(/\s+/).filter(Boolean);
  return words.length >= 2 || /[¿¡áéíóúüñ]/.test(plain);
}

export function renderInline(raw, { addSpeak = false } = {}) {
  let s = escapeHtml(raw);
  // 恢复受控的 <br>
  s = s.replace(/&lt;br\s*\/?&gt;/gi, "<br>");

  // 保护行内代码（同时美化西语词干变音标注如 `pref**ie**ro`）
  const codeSlots = [];
  s = s.replace(/`([^`]+)`/g, (_, code) => {
    const idx = codeSlots.length;
    const formatted = code.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    codeSlots.push(`<code>${formatted}</code>`);
    return `@@CODE_${idx}@@`;
  });

  // 粗斜体 ***...***
  s = s.replace(/\*\*\*(.+?)\*\*\*/g, (_, inner) => {
    const btn = addSpeak && looksLikeSpanishSentence(inner)
      ? `<button type="button" class="speak-inline-btn" data-speak="${escapeHtml(inner.replace(/<[^>]+>/g, ""))}" title="朗读例句">🔊</button>`
      : "";
    return `<strong><em>${inner}</em></strong>${btn}`;
  });

  // 粗体 **...**
  s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

  // 斜体 *...*（讲义里双语例句常使用斜体，自动附带朗读按钮；跳过 ❌ 错误示范句）
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, (match, prefix, inner, offset, fullStr) => {
    const before = fullStr.slice(Math.max(0, offset - 6), offset + prefix.length);
    const isWrongExample = /❌/.test(before);
    const clean = inner.replace(/<[^>]+>/g, "").replace(/@@CODE_\d+@@/g, "").trim();
    const btn = addSpeak && !isWrongExample && looksLikeSpanishSentence(clean)
      ? `<button type="button" class="speak-inline-btn" data-speak="${escapeHtml(clean)}" title="朗读例句">🔊</button>`
      : "";
    return `${prefix}<em>${inner}</em>${btn}`;
  });

  // 还原行内代码
  s = s.replace(/@@CODE_(\d+)@@/g, (_, idx) => codeSlots[Number(idx)] || "");
  return s;
}

export function renderMarkdown(md, options = {}) {
  const { addSpeak = true } = options;
  if (!md) return "";
  const lines = String(md).replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      out.push('<div class="divider"></div>');
      i++;
      continue;
    }

    // 标题
    const hm = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hm) {
      const lvl = Math.min(4, Math.max(2, hm[1].length));
      out.push(`<h${lvl}>${renderInline(hm[2], { addSpeak: false })}</h${lvl}>`);
      i++;
      continue;
    }

    // 引用 / Callout
    if (trimmed.startsWith(">")) {
      const qLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i++;
      }
      let isTip = false;
      if (qLines[0] && /^\[!(TIP|NOTE|IMPORTANT)\]/i.test(qLines[0])) {
        isTip = /TIP/i.test(qLines[0]);
        qLines.shift();
      }
      const cls = isTip ? ' class="callout-tip"' : "";
      out.push(`<blockquote${cls}>${qLines.map((l) => renderInline(l, { addSpeak })).join("<br>")}</blockquote>`);
      continue;
    }

    // 表格
    if (trimmed.startsWith("|") && i + 1 < lines.length && lines[i + 1].trim().startsWith("|") && lines[i + 1].includes("---")) {
      const tblLines = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        tblLines.push(lines[i].trim());
        i++;
      }
      const splitCells = (ln) => {
        let inner = ln;
        if (inner.startsWith("|")) inner = inner.slice(1);
        if (inner.endsWith("|")) inner = inner.slice(0, -1);
        return inner.split("|").map((c) => c.trim());
      };
      const headers = splitCells(tblLines[0]);
      const rows = tblLines.slice(2).map(splitCells);
      let html = '<div class="md-table-wrap"><table><thead><tr>';
      for (const h of headers) {
        html += `<th>${renderInline(h, { addSpeak: false })}</th>`;
      }
      html += "</tr></thead><tbody>";
      for (const r of rows) {
        html += "<tr>";
        for (let c = 0; c < headers.length; c++) {
          html += `<td>${renderInline(r[c] ?? "", { addSpeak })}</td>`;
        }
        html += "</tr>";
      }
      html += "</tbody></table></div>";
      out.push(html);
      continue;
    }

    // 无序列表
    if (/^[-*]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i++;
      }
      out.push(`<ul>${items.map((it) => `<li>${renderInline(it, { addSpeak })}</li>`).join("")}</ul>`);
      continue;
    }

    // 有序列表
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      out.push(`<ol>${items.map((it) => `<li>${renderInline(it, { addSpeak })}</li>`).join("")}</ol>`);
      continue;
    }

    // 普通段落
    const pLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(#{1,4}\s|>|\||[-*]\s|\d+\.\s|---+$)/.test(lines[i].trim())
    ) {
      pLines.push(lines[i].trim());
      i++;
    }
    out.push(`<p>${pLines.map((l) => renderInline(l, { addSpeak })).join("<br>")}</p>`);
  }

  return out.join("\n");
}
