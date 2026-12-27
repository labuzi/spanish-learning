#!/usr/bin/env python3
"""
西班牙语 180 天学习项目：Markdown -> 结构化 JSON 自动构建脚本
零第三方依赖（仅使用 Python 标准库），本地与 GitHub Actions 均可直接运行。
"""

from __future__ import annotations

import glob
import hashlib
import json
import math
import os
import re
import struct
import zlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
NOTES_DIR = ROOT / "notes"
WEB_DIR = ROOT / "web"
DATA_DIR = WEB_DIR / "data"
ICONS_DIR = WEB_DIR / "icons"


def clean_md_inline(text: str) -> str:
    """去掉用于表格展示的 Markdown 粗体/代码符号，保留纯文本。"""
    s = text.strip()
    s = re.sub(r"\*\*(.+?)\*\*", r"\1", s)
    s = re.sub(r"\*(.+?)\*", r"\1", s)
    s = re.sub(r"`(.+?)`", r"\1", s)
    return s.strip()


def make_vocab_id(day: int, term: str) -> str:
    """生成稳定、仅含安全字符的单词 ID，适配 Firestore 文档 ID。"""
    norm = re.sub(r"\s+", " ", clean_md_inline(term).lower()).strip()
    digest = hashlib.sha1(f"d{day}:{norm}".encode("utf-8")).hexdigest()[:10]
    slug = re.sub(r"[^a-z0-9]+", "-", norm).strip("-")[:24] or "term"
    return f"d{day:03d}-{slug}-{digest}"


def parse_markdown_table(table_lines: list[str]) -> tuple[list[str], list[list[str]]]:
    """解析 Markdown 表格，返回 (headers, rows)。"""
    cleaned = [ln.strip() for ln in table_lines if ln.strip().startswith("|")]
    if len(cleaned) < 2:
        return [], []

    def split_row(line: str) -> list[str]:
        inner = line.strip()
        if inner.startswith("|"):
            inner = inner[1:]
        if inner.endswith("|"):
            inner = inner[:-1]
        return [c.strip() for c in inner.split("|")]

    headers = split_row(cleaned[0])
    # 跳过分隔行 | :--- | :--- |
    rows = []
    for ln in cleaned[2:]:
        cells = split_row(ln)
        if len(cells) < len(headers):
            cells += [""] * (len(headers) - len(cells))
        if any(c.strip() for c in cells):
            rows.append(cells[: len(headers)])
    return headers, rows


def extract_vocab_from_block(block: str, day: int, section_title: str = "") -> list[dict[str, Any]]:
    """从任意含 Markdown 词汇表的文本块提取结构化词汇数组，自适应表头列顺序。"""
    lines = block.splitlines()
    vocab_items: list[dict[str, Any]] = []
    i = 0
    while i < len(lines):
        if lines[i].strip().startswith("|"):
            tbl = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                tbl.append(lines[i])
                i += 1
            headers, rows = parse_markdown_table(tbl)
            if not headers or not rows:
                continue

            # 识别各列语义索引
            col_map = {"term": -1, "pos": -1, "meaning": -1, "notes": [], "example": -1}
            for idx, h in enumerate(headers):
                hl = h.lower()
                if "西班牙语" in h or "西语" in h or "词汇" in h:
                    col_map["term"] = idx
                elif "词性" in h or "性别" in h:
                    col_map["pos"] = idx
                elif "中文" in h or "释义" in h or "含义" in h:
                    col_map["meaning"] = idx
                elif "例句" in h:
                    col_map["example"] = idx
                elif "要点" in h or "复数" in h or "变位" in h or "变化" in h or "发音" in h or "用法" in h:
                    col_map["notes"].append(idx)

            if col_map["term"] == -1 or col_map["meaning"] == -1:
                continue

            for row in rows:
                raw_term = row[col_map["term"]]
                term = clean_md_inline(raw_term)
                if not term:
                    continue
                pos = clean_md_inline(row[col_map["pos"]]) if col_map["pos"] >= 0 else ""
                meaning = clean_md_inline(row[col_map["meaning"]])
                example_raw = row[col_map["example"]] if col_map["example"] >= 0 else ""
                example = clean_md_inline(example_raw)
                note_parts = []
                for n_idx in col_map["notes"]:
                    val = row[n_idx].strip()
                    if val:
                        prefix = "复数：" if ("复数形式" in headers[n_idx] and not val.startswith("复数")) else ""
                        note_parts.append(prefix + val)
                notes_md = "；".join(note_parts)

                # 分离例句里的纯西语与括号中文（便于发音按钮朗读纯西语）
                example_es = re.sub(r"[（(][^()（）]*[\u4e00-\u9fff][^()（）]*[）)]", "", example).strip()
                # 提取适合朗读的主西语词条（去掉括号补充）
                speak_term = re.sub(r"[（(][^()（）]*[）)]", "", term).split("/")[0].strip()

                vocab_items.append(
                    {
                        "id": make_vocab_id(day, term),
                        "day": day,
                        "term": term,
                        "termMd": raw_term,
                        "speakTerm": speak_term or term,
                        "pos": pos,
                        "meaning": meaning,
                        "notesMd": notes_md,
                        "notes": clean_md_inline(notes_md),
                        "exampleMd": example_raw,
                        "example": example,
                        "exampleEs": example_es or example,
                        "topic": section_title,
                    }
                )
        else:
            i += 1
    return vocab_items


def parse_practice_sections(practice_md: str, answers_md: str, section_title: str = "") -> dict[str, Any]:
    """将练习区与参考答案区拆分为结构化分组，同时保留原始 Markdown。"""
    # 识别是否为满分 100 分的周测
    is_quiz = bool(re.search(r"满分\s*100\s*分|阶段小测", f"{section_title}\n{practice_md}"))
    time_match = re.search(r"限时\s*(\d+)(?:[–\-~](\d+))?\s*分钟", practice_md)
    duration_min = int(time_match.group(2) or time_match.group(1)) if time_match else (25 if is_quiz else 10)

    def split_by_headings(md: str, level_regex: str) -> list[dict[str, str]]:
        sections: list[dict[str, str]] = []
        intro_lines: list[str] = []
        current_title: str | None = None
        current_lines: list[str] = []
        for line in md.splitlines():
            m = re.match(level_regex, line)
            if m:
                if current_title is not None:
                    sections.append({"title": current_title, "body": "\n".join(current_lines).strip()})
                current_title = m.group(1).strip()
                current_lines = []
            else:
                if current_title is None:
                    intro_lines.append(line)
                else:
                    current_lines.append(line)
        if current_title is not None:
            sections.append({"title": current_title, "body": "\n".join(current_lines).strip()})
        intro = "\n".join(intro_lines).strip()
        if not sections and intro:
            sections.append({"title": "课后练习", "body": intro})
        elif intro and sections:
            sections.insert(0, {"title": "_intro", "body": intro})
        return sections

    q_parts = split_by_headings(practice_md, r"^###\s+(.+)$")
    a_parts = split_by_headings(answers_md, r"^#{3,4}\s+(.+)$") if answers_md else []

    intro_md = ""
    if q_parts and q_parts[0]["title"] == "_intro":
        intro_md = q_parts.pop(0)["body"]

    # 尝试过滤答案里的自评等级部分作为独立尾部说明
    eval_md = ""
    answer_blocks: list[dict[str, str]] = []
    for ap in a_parts:
        if ap["title"] == "_intro":
            if not answer_blocks:
                answer_blocks.append({"title": "参考答案", "body": ap["body"]})
        elif "自评" in ap["title"] or "下一步建议" in ap["title"]:
            eval_md = f"### {ap['title']}\n\n{ap['body']}"
        else:
            answer_blocks.append(ap)

    # 提取练习题条目（按 1. / 2. / - 识别）用于交互作答框与自评
    structured_parts: list[dict[str, Any]] = []
    for idx, qp in enumerate(q_parts):
        ans_body = answer_blocks[idx]["body"] if idx < len(answer_blocks) else ""
        ans_title = answer_blocks[idx]["title"] if idx < len(answer_blocks) else ""
        points_match = re.search(r"共\s*(\d+)\s*分", qp["title"])
        max_points = int(points_match.group(1)) if points_match else 0

        # 解析各小题以便生成逐题勾选/自评输入框
        questions: list[dict[str, Any]] = []
        sub_heading = ""
        for ln in qp["body"].splitlines():
            s = ln.strip()
            if re.match(r"^\*\*([A-Z]\..+)\*\*", s):
                sub_heading = clean_md_inline(s)
                continue
            qm = re.match(r"^(\d+)\.\s+(.+)$", s)
            if qm:
                questions.append(
                    {
                        "id": f"p{idx + 1}-q{qm.group(1)}",
                        "num": int(qm.group(1)),
                        "group": sub_heading,
                        "textMd": qm.group(2).strip(),
                    }
                )
            elif re.match(r"^-\s+\*\*请翻译", s) or re.match(r"^-\s+请翻译", s):
                questions.append(
                    {
                        "id": f"p{idx + 1}-trans",
                        "num": len(questions) + 1,
                        "group": sub_heading,
                        "textMd": re.sub(r"^-\s+", "", s),
                    }
                )

        structured_parts.append(
            {
                "id": f"part-{idx + 1}",
                "title": qp["title"],
                "bodyMd": qp["body"],
                "answerTitle": ans_title,
                "answerMd": ans_body,
                "maxPoints": max_points,
                "questions": questions,
            }
        )

    return {
        "isQuiz": is_quiz,
        "durationMin": duration_min,
        "totalPoints": 100 if is_quiz else sum(p["maxPoints"] for p in structured_parts),
        "introMd": intro_md,
        "parts": structured_parts,
        "rawPracticeMd": practice_md,
        "rawAnswersMd": answers_md,
        "evaluationMd": eval_md,
    }


def parse_lesson_file(filepath: Path) -> dict[str, Any]:
    """解析单个 notes/DayXXX-*.md 文件。"""
    text = filepath.read_text(encoding="utf-8")
    fname = filepath.name

    # 从文件名提取课次编号
    m_day = re.search(r"Day(\d+)", fname, re.IGNORECASE)
    day_num = int(m_day.group(1)) if m_day else 0

    # 提取主标题
    title_match = re.search(r"^#\s+(.+)$", text, re.MULTILINE)
    full_title = title_match.group(1).strip() if title_match else fname
    # 拆出级别与简洁标题
    lvl_match = re.search(r"[（(](A1|A2|B1|B2)[）)]", full_title)
    level = lvl_match.group(1) if lvl_match else "A1"
    short_title = re.sub(r"^Day\s*\d+\s*[（(][^）)]+[）)]\s*[：:]\s*", "", full_title).strip()

    # 提取头部元信息（第一个 ## 之前）
    first_h2 = re.search(r"^##\s+", text, re.MULTILINE)
    header_block = text[: first_h2.start()] if first_h2 else text
    body_block = text[first_h2.start() :] if first_h2 else ""

    date_match = re.search(r"-\s+\*\*日期\*\*[：:]\s*(.+)", header_block)
    date_str = date_match.group(1).strip() if date_match else ""
    date_iso_match = re.search(r"\d{4}-\d{2}-\d{2}", date_str)
    date_iso = date_iso_match.group(0) if date_iso_match else ""

    # 提取学习目标（单行或多行缩进列表）
    goals: list[str] = []
    goal_inline = re.search(r"-\s+\*\*(?:今日目标|学习目标)\*\*[：:][ \t]*([^\n]+)", header_block)
    if goal_inline and goal_inline.group(1).strip():
        goals.append(goal_inline.group(1).strip())
    else:
        goal_block_m = re.search(
            r"-\s+\*\*(?:今日目标|学习目标)\*\*[：:][ \t]*\n((?:[ \t]+\d+\.\s+.+\n?)+)",
            header_block,
        )
        if goal_block_m:
            for ln in goal_block_m.group(1).splitlines():
                gm = re.match(r"^\s*\d+\.\s+(.+)$", ln)
                if gm:
                    goals.append(gm.group(1).strip())

    # 抽离 <details> 参考答案块
    answers_md = ""
    details_match = re.search(
        r"<details>\s*<summary>.*?</summary>(.*?)</details>",
        body_block,
        re.DOTALL | re.IGNORECASE,
    )
    if details_match:
        answers_md = details_match.group(1).strip()
        body_without_details = (
            body_block[: details_match.start()].rstrip()
            + "\n"
            + body_block[details_match.end() :].lstrip()
        ).strip()
    else:
        body_without_details = body_block

    # 去掉尾部多余分割线
    body_without_details = re.sub(r"\n---\s*$", "", body_without_details).strip()

    # 按 ## 拆分为大模块
    h2_matches = list(re.finditer(r"^##\s+(.+)$", body_without_details, re.MULTILINE))
    sections: list[dict[str, str]] = []
    for idx, hm in enumerate(h2_matches):
        start = hm.end()
        end = h2_matches[idx + 1].start() if idx + 1 < len(h2_matches) else len(body_without_details)
        sec_body = body_without_details[start:end].strip()
        sec_body = re.sub(r"\n---\s*$", "", sec_body).strip()
        sections.append({"title": hm.group(1).strip(), "bodyMd": sec_body})

    review_section: dict[str, str] | None = None
    grammar_sections: list[dict[str, str]] = []
    vocab_section: dict[str, str] | None = None
    practice_section: dict[str, str] | None = None
    extra_sections: list[dict[str, str]] = []

    for sec in sections:
        t = sec["title"]
        if "回顾" in t:
            review_section = sec
        elif any(k in t for k in ("练习", "小测", "测验")):
            practice_section = sec
        elif any(k in t for k in ("词汇", "串联必备", "高频功能词", "高频过渡词")):
            vocab_section = sec
        elif any(k in t for k in ("语法", "语音", "复盘")):
            grammar_sections.append(sec)
        else:
            extra_sections.append(sec)

    lesson_vocab = (
        extract_vocab_from_block(vocab_section["bodyMd"], day_num, short_title)
        if vocab_section
        else []
    )
    practice_data = (
        parse_practice_sections(practice_section["bodyMd"], answers_md, practice_section["title"])
        if practice_section
        else parse_practice_sections("", answers_md, "")
    )

    is_weekly_review = bool(re.search(r"周复盘|阶段小测", full_title)) or (day_num % 7 == 0)

    return {
        "day": day_num,
        "id": f"day-{day_num:03d}",
        "slug": filepath.stem,
        "filename": f"notes/{fname}",
        "level": level,
        "fullTitle": full_title,
        "title": short_title,
        "date": date_str,
        "dateIso": date_iso,
        "goals": goals,
        "isWeeklyReview": is_weekly_review,
        "review": review_section,
        "grammarSections": grammar_sections,
        "vocabSectionTitle": vocab_section["title"] if vocab_section else "",
        "vocabSectionMd": vocab_section["bodyMd"] if vocab_section else "",
        "vocab": lesson_vocab,
        "vocabCount": len(lesson_vocab),
        "practice": practice_data,
        "extraSections": extra_sections,
    }


def parse_progress_file(filepath: Path) -> dict[str, Any]:
    """解析 progress.md 的元信息、180 天四阶段路线图与已完成日志。"""
    text = filepath.read_text(encoding="utf-8")

    def extract_meta(label: str) -> str:
        m = re.search(rf"-\s+\*\*{re.escape(label)}\*\*[：:]\s*(.+)", text)
        return m.group(1).strip() if m else ""

    meta = {
        "currentLevel": clean_md_inline(extract_meta("当前级别")),
        "goalMode": extract_meta("目标模式"),
        "currentProgress": extract_meta("当前进度"),
        "lastStudyDate": clean_md_inline(extract_meta("最近学习日期")),
        "nextPlan": extract_meta("下一课计划"),
        "totalTargetDays": 180,
    }

    # 提取四阶段路线图
    roadmap_section_m = re.search(r"##\s+180\s*天冲刺路线图.*?\n(.*?)(?=\n---\n|\n##\s+)", text, re.DOTALL)
    stages: list[dict[str, Any]] = []
    if roadmap_section_m:
        stage_blocks = re.split(r"(?=^###\s+)", roadmap_section_m.group(1).strip(), flags=re.MULTILINE)
        for sb in stage_blocks:
            sb = sb.strip()
            if not sb.startswith("###"):
                continue
            lines = sb.splitlines()
            heading = re.sub(r"^###\s+", "", lines[0]).strip()
            lvl_m = re.search(r"(A1|A2|B1|B2)", heading)
            range_m = re.search(r"Day\s*(\d+)\s*[–\-]\s*Day\s*(\d+)", heading)
            start_day = int(range_m.group(1)) if range_m else 1
            end_day = int(range_m.group(2)) if range_m else 180

            items: list[dict[str, Any]] = []
            for ln in lines[1:]:
                im = re.match(r"^-\s+\[(x|X| )\]\s+(.+)$", ln.strip())
                if not im:
                    continue
                done = im.group(1).lower() == "x"
                content = im.group(2).strip()
                # 提取单天或区间
                day_range = re.search(r"Day\s*(\d+)(?:\s*[–\-]\s*(\d+))?", content)
                d_start = int(day_range.group(1)) if day_range else None
                d_end = int(day_range.group(2)) if (day_range and day_range.group(2)) else d_start
                # 去掉尾部 markdown 链接以便干净显示
                clean_content = re.sub(r"\s*→\s*\[.*?\]\(.*?\)", "", content).strip()
                items.append(
                    {
                        "done": done,
                        "startDay": d_start,
                        "endDay": d_end,
                        "isRange": d_start != d_end,
                        "textMd": clean_content,
                        "text": clean_md_inline(clean_content),
                    }
                )

            stages.append(
                {
                    "title": heading,
                    "level": lvl_m.group(1) if lvl_m else "A1",
                    "startDay": start_day,
                    "endDay": end_day,
                    "totalDays": end_day - start_day + 1,
                    "items": items,
                }
            )

    return {"meta": meta, "stages": stages}


def parse_vocabulary_file(filepath: Path) -> list[dict[str, Any]]:
    """解析 vocabulary.md 中的全部累计词汇。"""
    text = filepath.read_text(encoding="utf-8")
    blocks = re.split(r"(?=^##\s+Day\s+\d+)", text, flags=re.MULTILINE)
    all_vocab: list[dict[str, Any]] = []
    for blk in blocks:
        m = re.match(r"^##\s+Day\s+(\d+)[（(]([^）)]+)[）)]", blk.strip())
        if not m:
            continue
        day_num = int(m.group(1))
        topic = m.group(2).strip()
        all_vocab.extend(extract_vocab_from_block(blk, day_num, topic))
    return all_vocab


def parse_grammar_file(filepath: Path) -> list[dict[str, Any]]:
    """解析 grammar-summary.md 按 CEFR 级别与条目的语法总索引。"""
    text = filepath.read_text(encoding="utf-8")
    level_blocks = re.split(r"(?=^##\s+(?:A1|A2|B1|B2))", text, flags=re.MULTILINE)
    entries: list[dict[str, Any]] = []
    for lb in level_blocks:
        lm = re.match(r"^##\s+(A1|A2|B1|B2)[^\n]*", lb.strip())
        if not lm:
            continue
        level = lm.group(1)
        items = re.split(r"(?=^###\s+)", lb, flags=re.MULTILINE)
        for it in items:
            im = re.match(r"^###\s+(\d+)\.\s+(.+)$", it.strip().splitlines()[0] if it.strip() else "")
            if not im:
                continue
            num = int(im.group(1))
            title = im.group(2).strip()
            day_m = re.search(r"Day\s*(\d+)", title)
            day_num = int(day_m.group(1)) if day_m else 0
            body_lines = it.strip().splitlines()[1:]
            # 移除末尾的“详见：[DayXXX...](./notes/...)”行，由 UI 提供直达按钮
            filtered = [ln for ln in body_lines if not re.match(r"^\s*-\s*详见[：:]", ln)]
            body_md = "\n".join(filtered).strip()
            entries.append(
                {
                    "id": f"grammar-{num:03d}",
                    "num": num,
                    "level": level,
                    "day": day_num,
                    "title": title,
                    "titlePlain": clean_md_inline(title),
                    "bodyMd": body_md,
                }
            )
    return entries


def generate_pwa_icons() -> None:
    """用标准库生成高质量 SVG 与 PNG（192/512）PWA 图标，无需 Pillow/Node。"""
    ICONS_DIR.mkdir(parents=True, exist_ok=True)

    svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#C83E2B"/>
      <stop offset="60%" stop-color="#D95D39"/>
      <stop offset="100%" stop-color="#F0A500"/>
    </linearGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#FFE082"/>
      <stop offset="100%" stop-color="#FFD54F"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="116" fill="url(#bg)"/>
  <rect x="44" y="376" width="424" height="22" rx="11" fill="url(#gold)" opacity="0.92"/>
  <text x="256" y="290" text-anchor="middle" font-family="Georgia, 'Times New Roman', serif" font-size="214" font-weight="700" fill="#FFFDF8" letter-spacing="-6">ES</text>
  <text x="256" y="446" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="44" font-weight="700" fill="#FFF8E7" letter-spacing="6">180 · B2</text>
</svg>
"""
    (ICONS_DIR / "icon.svg").write_text(svg, encoding="utf-8")

    def write_png(path: Path, size: int) -> None:
        # 5x7 位图字体渲染 "¡ES!" 徽章，保证零外部库也能生成清晰锐利的图标
        glyphs = {
            "E": [
                "11111",
                "10000",
                "10000",
                "11110",
                "10000",
                "10000",
                "11111",
            ],
            "S": [
                "01111",
                "10000",
                "10000",
                "01110",
                "00001",
                "00001",
                "11110",
            ],
            "~": [
                "01100",
                "10011",
                "00000",
            ],
        }

        radius = size * 0.22
        raw = bytearray()
        for y in range(size):
            raw.append(0)  # PNG filter type 0
            ny = y / (size - 1)
            for x in range(size):
                nx = x / (size - 1)
                # 圆角矩形遮罩
                dx = max(radius - x, 0.0, x - (size - 1 - radius))
                dy = max(radius - y, 0.0, y - (size - 1 - radius))
                dist = math.hypot(dx, dy)
                if dist > radius + 0.8:
                    raw.extend((0, 0, 0, 0))
                    continue
                alpha = 255 if dist <= radius - 0.5 else int(255 * max(0.0, min(1.0, (radius + 0.8 - dist) / 1.3)))

                # 西班牙暖阳红到琥珀金渐变背景
                t = 0.55 * nx + 0.45 * ny
                r = int(198 + (240 - 198) * t)
                g = int(56 + (152 - 56) * t)
                b = int(42 + (24 - 42) * t)

                # 底部金色条带
                if 0.74 <= ny <= 0.79 and 0.12 <= nx <= 0.88:
                    r, g, b = 255, 220, 115

                # 顶部西班牙波浪重音装饰条
                if 0.14 <= ny <= 0.19 and 0.35 <= nx <= 0.65:
                    wave = 0.165 + 0.014 * math.sin((nx - 0.35) / 0.30 * 2 * math.pi)
                    if abs(ny - wave) < 0.016:
                        r, g, b = 255, 232, 160

                # 中心 "ES" 像素块
                def in_glyph(ch: str, gx0: float, gy0: float, gw: float, gh: float) -> bool:
                    if not (gx0 <= nx <= gx0 + gw and gy0 <= ny <= gy0 + gh):
                        return False
                    rows = glyphs[ch]
                    cx = int((nx - gx0) / gw * len(rows[0]))
                    cy = int((ny - gy0) / gh * len(rows))
                    cx = min(max(cx, 0), len(rows[0]) - 1)
                    cy = min(max(cy, 0), len(rows) - 1)
                    return rows[cy][cx] == "1"

                if in_glyph("E", 0.19, 0.28, 0.27, 0.37) or in_glyph("S", 0.54, 0.28, 0.27, 0.37):
                    r, g, b = 255, 252, 245

                raw.extend((r, g, b, alpha))

        def chunk(tag: bytes, data: bytes) -> bytes:
            return (
                struct.pack("!I", len(data))
                + tag
                + data
                + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
            )

        ihdr = struct.pack("!IIBBBBB", size, size, 8, 6, 0, 0, 0)
        idat = zlib.compress(bytes(raw), level=9)
        png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
        path.write_bytes(png)

    write_png(ICONS_DIR / "icon-192.png", 192)
    write_png(ICONS_DIR / "icon-512.png", 512)


def build() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    generate_pwa_icons()

    note_files = sorted(Path(p) for p in glob.glob(str(NOTES_DIR / "Day*.md")))
    lessons = [parse_lesson_file(p) for p in note_files]
    lessons.sort(key=lambda x: x["day"])

    progress = parse_progress_file(ROOT / "progress.md")
    vocab_master = parse_vocabulary_file(ROOT / "vocabulary.md")
    grammar = parse_grammar_file(ROOT / "grammar-summary.md")

    # 如果某一天讲义里有词但 vocabulary.md 尚未追加，自动补充合并
    seen_vocab_keys = {(v["day"], clean_md_inline(v["term"]).lower()) for v in vocab_master}
    for ls in lessons:
        for v in ls["vocab"]:
            key = (v["day"], clean_md_inline(v["term"]).lower())
            if key not in seen_vocab_keys:
                vocab_master.append(v)
                seen_vocab_keys.add(key)

    vocab_master.sort(key=lambda x: (x["day"], x["id"]))

    built_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    lesson_summaries = [
        {
            "day": ls["day"],
            "id": ls["id"],
            "level": ls["level"],
            "title": ls["title"],
            "date": ls["date"],
            "dateIso": ls["dateIso"],
            "vocabCount": ls["vocabCount"],
            "isWeeklyReview": ls["isWeeklyReview"],
            "isQuiz": ls["practice"]["isQuiz"],
            "filename": ls["filename"],
        }
        for ls in lessons
    ]

    manifest = {
        "appTitle": "西班牙语 180 天冲刺（A1 → B2）",
        "builtAt": built_at,
        "stats": {
            "publishedDays": len(lessons),
            "totalTargetDays": 180,
            "vocabCount": len(vocab_master),
            "grammarCount": len(grammar),
            "latestDay": lessons[-1]["day"] if lessons else 0,
        },
        "progress": progress,
        "lessonIndex": lesson_summaries,
    }

    (DATA_DIR / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (DATA_DIR / "lessons.json").write_text(
        json.dumps(lessons, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (DATA_DIR / "vocabulary.json").write_text(
        json.dumps(vocab_master, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (DATA_DIR / "grammar.json").write_text(
        json.dumps(grammar, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print(
        f"[OK] Built Spanish learning data: {len(lessons)} lessons, "
        f"{len(vocab_master)} vocab items, {len(grammar)} grammar entries -> {DATA_DIR}"
    )


if __name__ == "__main__":
    build()
