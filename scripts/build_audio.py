#!/usr/bin/env python3
"""
为西班牙语 180 天学习网页小程序批量/增量生成真实母语级神经语音 MP3（基于 Microsoft Edge Neural TTS）。
支持西班牙本土 (es-ES-ElviraNeural) 与拉美西语 (es-MX-DaliaNeural) 双口音，
并生成 web/data/audio-manifest.json 供前端精准零延迟查表播放。
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "web" / "data"
AUDIO_DIR = ROOT / "web" / "audio"

VOICES = {
    "es-ES": "es-ES-ElviraNeural",
    "es-MX": "es-MX-DaliaNeural",
}

EXTRA_PHRASES = [
    "Hola, vamos a estudiar español.",
    "Buenos días, ¿cómo estás?",
]


def normalize_speak_text(text: str) -> str:
    """与前端 web/js/speech.js 保持完全一致的西语朗读文本规范化逻辑。"""
    s = str(text or "")
    # 去掉含中文的括号注释
    s = re.sub(r"[（(][^()（）]*[\u4e00-\u9fff][^()（）]*[）)]", "", s)
    # 去掉 HTML 标签与 Markdown 符号
    s = re.sub(r"<[^>]+>", "", s)
    s = re.sub(r"[*`_#]", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def looks_like_spanish_sentence(text: str) -> bool:
    plain = normalize_speak_text(text)
    if len(plain) < 4 or len(plain) > 180:
        return False
    if re.search(r"[\u4e00-\u9fff]", plain):
        return False
    if not re.search(r"[a-zA-ZáéíóúüñÁÉÍÓÚÜÑ]", plain):
        return False
    words = [w for w in plain.split(" ") if w]
    return len(words) >= 2 or bool(re.search(r"[¿¡áéíóúüñ]", plain))


def extract_markdown_speak_phrases(md: str) -> set[str]:
    """按与 web/js/markdown.js 一致的规则，提取讲义中带朗读按钮的斜体/粗斜体西语例句。"""
    found: set[str] = set()
    if not md:
        return found

    for line in str(md).splitlines():
        # 粗斜体 ***...***
        for m in re.finditer(r"\*\*\*(.+?)\*\*\*", line):
            cand = normalize_speak_text(m.group(1))
            if looks_like_spanish_sentence(cand):
                found.add(cand)

        # 斜体 *...*（跳过带 ❌ 的错句示范）
        for m in re.finditer(r"(^|[^*])\*([^*\n]+)\*", line):
            start = m.start()
            before = line[max(0, start - 6) : start + len(m.group(1))]
            if "❌" in before:
                continue
            cand = normalize_speak_text(m.group(2))
            if looks_like_spanish_sentence(cand):
                found.add(cand)
    return found


def collect_all_phrases() -> list[str]:
    phrases: set[str] = set()

    for p in EXTRA_PHRASES:
        norm = normalize_speak_text(p)
        if norm:
            phrases.add(norm)

    vocab_path = DATA_DIR / "vocabulary.json"
    if vocab_path.exists():
        vocab = json.loads(vocab_path.read_text(encoding="utf-8"))
        for v in vocab:
            for key in ("speakTerm", "term", "exampleEs"):
                val = normalize_speak_text(v.get(key, ""))
                if val and not re.search(r"[\u4e00-\u9fff]", val):
                    phrases.add(val)

    lessons_path = DATA_DIR / "lessons.json"
    if lessons_path.exists():
        lessons = json.loads(lessons_path.read_text(encoding="utf-8"))
        for ls in lessons:
            for v in ls.get("vocab", []):
                for key in ("speakTerm", "exampleEs"):
                    val = normalize_speak_text(v.get(key, ""))
                    if val and not re.search(r"[\u4e00-\u9fff]", val):
                        phrases.add(val)
            if ls.get("review"):
                phrases |= extract_markdown_speak_phrases(ls["review"].get("bodyMd", ""))
            for sec in ls.get("grammarSections", []):
                phrases |= extract_markdown_speak_phrases(sec.get("bodyMd", ""))
            for sec in ls.get("extraSections", []):
                phrases |= extract_markdown_speak_phrases(sec.get("bodyMd", ""))
            prac = ls.get("practice") or {}
            for pt in prac.get("parts", []):
                phrases |= extract_markdown_speak_phrases(pt.get("bodyMd", ""))
                phrases |= extract_markdown_speak_phrases(pt.get("answerMd", ""))
            phrases |= extract_markdown_speak_phrases(prac.get("rawAnswersMd", ""))

    grammar_path = DATA_DIR / "grammar.json"
    if grammar_path.exists():
        grammar = json.loads(grammar_path.read_text(encoding="utf-8"))
        for g in grammar:
            phrases |= extract_markdown_speak_phrases(g.get("bodyMd", ""))

    # 过滤掉纯符号/过长文本
    cleaned = sorted(p for p in phrases if 1 <= len(p) <= 220 and re.search(r"[a-zA-ZáéíóúüñÁÉÍÓÚÜÑ]", p))
    return cleaned


def text_hash(lang: str, text: str) -> str:
    return hashlib.sha1(f"{lang}:{text}".encode("utf-8")).hexdigest()[:14]


async def synth_one(edge_tts, sem: asyncio.Semaphore, text: str, lang: str, voice: str, out_path: Path) -> bool:
    if out_path.exists() and out_path.stat().st_size > 200:
        return True
    async with sem:
        for attempt in range(3):
            try:
                comm = edge_tts.Communicate(text, voice)
                await comm.save(str(out_path))
                if out_path.exists() and out_path.stat().st_size > 200:
                    return True
            except Exception as exc:
                if attempt == 2:
                    print(f"[WARN] Edge TTS ({voice}) failed for {text!r}: {exc}; trying gTTS fallback", file=sys.stderr)
                await asyncio.sleep(0.6 * (attempt + 1))

        # 兜底：若云端机房遇到 Edge TTS 限流，回退到 Google 真实西班牙语 TTS（es-ES / es-MX）
        try:
            from gtts import gTTS

            tld = "com.mx" if lang == "es-MX" else "es"
            await asyncio.to_thread(lambda: gTTS(text=text, lang="es", tld=tld).save(str(out_path)))
            if out_path.exists() and out_path.stat().st_size > 200:
                return True
        except Exception as exc:
            print(f"[WARN] gTTS fallback failed for {text!r}: {exc}", file=sys.stderr)
        return False


async def generate_all(langs: list[str], concurrency: int = 10) -> None:
    import edge_tts

    phrases = collect_all_phrases()
    print(f"[INFO] Collected {len(phrases)} unique Spanish phrases for voices: {', '.join(langs)}")

    manifest: dict[str, dict[str, str]] = {}
    existing_manifest_path = DATA_DIR / "audio-manifest.json"
    if existing_manifest_path.exists():
        try:
            manifest = json.loads(existing_manifest_path.read_text(encoding="utf-8"))
        except Exception:
            manifest = {}

    sem = asyncio.Semaphore(concurrency)

    for lang in langs:
        voice = VOICES[lang]
        lang_dir = AUDIO_DIR / lang
        lang_dir.mkdir(parents=True, exist_ok=True)
        lang_map: dict[str, str] = manifest.get(lang, {})

        tasks = []
        pending_items = []
        for phrase in phrases:
            fid = text_hash(lang, phrase)
            rel = f"audio/{lang}/{fid}.mp3"
            out_path = ROOT / "web" / rel
            if out_path.exists() and out_path.stat().st_size > 200:
                lang_map[phrase] = rel
            else:
                pending_items.append((phrase, rel, out_path))
                tasks.append(synth_one(edge_tts, sem, phrase, lang, voice, out_path))

        print(f"[INFO] {lang} ({voice}): {len(phrases) - len(pending_items)} cached, {len(pending_items)} to generate...")
        if tasks:
            results = await asyncio.gather(*tasks)
            ok_cnt = 0
            for (phrase, rel, _), ok in zip(pending_items, results):
                if ok:
                    lang_map[phrase] = rel
                    ok_cnt += 1
            print(f"[OK] {lang}: generated {ok_cnt}/{len(pending_items)} new clips.")

        manifest[lang] = lang_map

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    existing_manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    # 统计总大小
    total_files = 0
    total_bytes = 0
    for lang in langs:
        for p in (AUDIO_DIR / lang).glob("*.mp3"):
            total_files += 1
            total_bytes += p.stat().st_size
    print(f"[DONE] Audio manifest ready: {total_files} MP3 files, {total_bytes / (1024 * 1024):.2f} MB total.")


if __name__ == "__main__":
    # 支持命令行参数指定语种，默认同时生成西班牙本土与拉美西语双口音
    req_langs = [a for a in sys.argv[1:] if a in VOICES] or ["es-ES", "es-MX"]
    asyncio.run(generate_all(req_langs))
