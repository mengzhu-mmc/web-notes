"""从 F:\\【考公】 只读生成静态学习台数据（99-学习台/data.js）。

用法：python build.py
原则：只读源 md/html，不改动任何现有资料；只重写同目录下 data.js。
"""

import hashlib
import html
import json
import re
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = Path(__file__).resolve().parent

DOCS = [
    {"id": "05", "group": "study", "title": "05 学习进度打卡", "short": "当前动作 · 专题进度",
     "file": "05-执行_学习进度打卡.md", "kind": "md"},
    {"id": "01", "group": "study", "title": "01 一年学习总纲", "short": "目标 · 序列 · 日历",
     "file": "01-计划_考公一年学习.md", "kind": "md"},
    {"id": "02", "group": "study", "title": "02 关键结论", "short": "已锁定决策",
     "file": "02-计划_考公关键结论.md", "kind": "md"},
    {"id": "10", "group": "practice", "title": "10 S0 摸底自测卷", "short": "105 题网页卷",
     "file": "10-真题_S0摸底自测卷.html", "kind": "practice"},
    {"id": "12", "group": "practice", "title": "12 数量 15 题复盘", "short": "最快解法 · 母题",
     "file": "12-复盘_S0摸底卷_数量关系15题技巧精讲.html", "kind": "practice"},
    {"id": "13", "group": "practice", "title": "13 概率专项练习", "short": "38 题拆解 + 10 题",
     "file": "13-练习_概率专项_38题拆解与10道真题.html", "kind": "practice"},
    {"id": "09", "group": "ref", "title": "09 真题资源汇总", "short": "题库分工与清单",
     "file": "09-资源_真题汇总.md", "kind": "md"},
    {"id": "06", "group": "mistakes", "title": "06 学习日志与错题本", "short": "原文 · 复盘 · 模考",
     "file": "06-执行_学习日志与错题本.md", "kind": "mistakes"},
    {"id": "00", "group": "ref", "title": "00 仓库导览", "short": "目录地图与维护规则",
     "file": "00-README_仓库导览.md", "kind": "md"},
    {"id": "04", "group": "ref", "title": "04 对口单位清单", "short": "编制差异 · 可报岗",
     "file": "04-参考_对口单位清单.md", "kind": "md"},
    {"id": "07", "group": "ref", "title": "07 申论素材库", "short": "模板 · 8 大主题",
     "file": "07-执行_申论素材库.md", "kind": "md"},
    {"id": "08", "group": "ref", "title": "08 时政积累", "short": "核心表述 · 月度速览",
     "file": "08-执行_时政积累.md", "kind": "md"},
    {"id": "14", "group": "ref", "title": "14 目标岗位进面分数线", "short": "2026 河南逐岗数据",
     "file": "14-参考_目标岗位进面分数线.md", "kind": "md"},
]


def parse_markdown_tables(text):
    """返回文本中所有 Markdown 表格，每个表格为二维列表（含表头，跳过分隔行）。"""
    tables = []
    current = []
    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("|") and line.endswith("|"):
            cells = [c.strip() for c in line[1:-1].split("|")]
            if all(re.fullmatch(r":?-{2,}:?", c) for c in cells if c):
                continue
            current.append(cells)
        else:
            if current:
                tables.append(current)
                current = []
    if current:
        tables.append(current)
    return tables


def parse_markdown_table(text):
    """返回第一个 Markdown 表格；无表格返回空列表。"""
    tables = parse_markdown_tables(text)
    return tables[0] if tables else []


def find_section(text, heading):
    """截取从指定标题到下一个同级或更高级标题之间的内容。"""
    lines = text.splitlines()
    level = len(heading) - len(heading.lstrip("#"))
    start = None
    for i, line in enumerate(lines):
        if line.strip().startswith(heading.strip()):
            start = i + 1
            break
    if start is None:
        return ""
    end = len(lines)
    for i in range(start, len(lines)):
        line = lines[i].strip()
        if line.startswith("#"):
            cur_level = len(line) - len(line.lstrip("#"))
            if cur_level <= level:
                end = i
                break
    return "\n".join(lines[start:end])


def pick_table(text, *required_headers):
    """按表头关键字挑选表格。"""
    for table in parse_markdown_tables(text):
        if not table:
            continue
        header = " ".join(table[0])
        if all(h in header for h in required_headers):
            return table
    return []


def strip_md(s):
    """去掉行内链接与粗体标记，保留可读文字。"""
    s = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", s)
    return s.replace("**", "").strip()


def extract_mistakes(text):
    """从 06 错题归因表提取结构化错题。"""
    section = find_section(text, "## 二、错题归因表")
    table = pick_table(section, "原题", "错因")
    out = []
    for row in table[1:]:
        if len(row) < 4 or not any(c.strip() for c in row):
            continue
        module, question, answer, cause = (row[i].strip() for i in range(4))
        if not question or not answer:
            continue
        m = re.match(r"^([KMCTR])\s*[｜|]", cause)
        out.append({
            "module": module,
            "question": question,
            "answer": answer,
            "cause": cause,
            "cause_code": m.group(1) if m else "",
            "cause_detail": cause[m.end():].strip() if m else cause,
        })
    return out


def extract_progress(text):
    """从 05『现在做什么』的进度总览表提取专题状态。"""
    section = find_section(text, "## 〇、现在做什么")
    table = pick_table(section, "专题", "状态")
    out = []
    for row in table[1:]:
        if len(row) < 4 or not row[0].strip():
            continue
        topic, baseline, status, nxt = (row[i].strip() for i in range(4))
        out.append({
            "topic": topic,
            "baseline": baseline,
            "status": status,
            "next": strip_md(nxt),
            "done": "☑" in status,
            "current": "←" in status or "←" in nxt,
        })
    return out


def extract_current_action(text):
    """从 05『〇、现在做什么』提取当前动作、并行支线与真实进度说明。"""
    section = find_section(text, "## 〇、现在做什么")
    info = {"action": "", "parallel": "", "reality": ""}
    for line in section.splitlines():
        s = line.strip()
        if s.startswith("> **当前动作："):
            info["action"] = strip_md(s.split("当前动作：", 1)[1])
        elif s.startswith("> **并行支线："):
            info["parallel"] = strip_md(s.split("并行支线：", 1)[1])
        elif s.startswith("> （真实进度以"):
            info["reality"] = strip_md(s.lstrip("> ").strip())
    return info


def extract_events(text):
    """从 06 学习事件日志提取有效记录。"""
    section = find_section(text, "## 一、学习事件日志")
    table = pick_table(section, "日期", "专题")
    out = []
    for row in table[1:]:
        if len(row) < 6:
            continue
        num, date, topic, content, duration, note = (c.strip() for c in row[:6])
        if not date and not content:
            continue
        out.append({
            "num": num, "date": date, "topic": topic,
            "content": content, "duration": duration, "note": note,
        })
    return out


def extract_quiz_records(text):
    """从 06 S0 摸底判卷记录提取正确率数据。"""
    section = find_section(text, "### S0 摸底判卷记录")
    table = pick_table(section, "模块", "正确率")
    out = []
    for row in table[1:]:
        if len(row) < 5 or not row[0].strip():
            continue
        out.append({
            "module": row[0].strip(), "total": row[1].strip(),
            "correct": row[2].strip(), "rate": row[3].strip(), "time": row[4].strip(),
        })
    return out


def safe_href(raw):
    """只允许本地文件、http(s)、mailto 和页内锚点。"""
    url = html.unescape(raw.strip())
    if url.startswith(("file:///", "http://", "https://", "mailto:", "#", "/")):
        return url
    return "#"


def inline_markdown(text):
    """渲染行内 Markdown，所有文本先转义，链接目标经白名单校验。"""
    escaped = html.escape(text, quote=False)
    codes = []

    def stash_code(match):
        token = f"\x00CODE{len(codes)}\x00"
        codes.append(html.escape(match.group(1), quote=False))
        return token

    escaped = re.sub(r"`([^`]+)`", stash_code, escaped)

    def replace_link(match):
        label = match.group(1)
        href = safe_href(match.group(2))
        target = "" if href.startswith("#") else ' target="_blank" rel="noopener noreferrer"'
        return f'<a href="{html.escape(href, quote=True)}"{target}>{label}</a>'

    escaped = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", replace_link, escaped)
    escaped = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", escaped)
    for index, code in enumerate(codes):
        escaped = escaped.replace(f"\x00CODE{index}\x00", f"<code>{code}</code>")
    return escaped


def render_mermaid_flow(block):
    """把本项目使用的 Mermaid flowchart 转为零依赖静态流程列表。"""
    labels = {}
    for match in re.finditer(r'([A-Za-z0-9_]+)\s*[\[\{]"([^"]+)"[\]\}]', block):
        label = match.group(2).replace("<br/>", " ").replace("<br>", " ")
        labels[match.group(1)] = label
    edges = []
    for line in block.splitlines():
        line = line.strip()
        branch = re.match(r'^([A-Za-z0-9_]+)\s+--\s*"([^"]+)"\s+-->\s+([A-Za-z0-9_]+)$', line)
        plain = re.match(r"^([A-Za-z0-9_]+)\s+-->\s+([A-Za-z0-9_]+)$", line)
        match = branch or plain
        if match:
            if branch:
                src, condition, dst = branch.groups()
            else:
                src, dst = plain.groups()
                condition = ""
            if src in labels and dst in labels:
                edges.append((src, condition, dst))
    if not edges:
        return f"<pre><code>{html.escape(block)}</code></pre>"
    items = []
    for src, condition, dst in edges:
        badge = f'<span class="flow-branch">{html.escape(condition)}</span>' if condition else ""
        items.append(
            f'<li><span>{html.escape(labels[src])}</span>'
            f'<span class="flow-arrow">→</span>{badge}'
            f'<span>{html.escape(labels[dst])}</span></li>'
        )
    return '<ol class="flow">' + "".join(items) + "</ol>"


def render_markdown(text):
    """零依赖 Markdown 子集渲染器，覆盖本仓库实际使用的语法。"""
    lines = text.replace("\r\n", "\n").split("\n")
    out = []
    i = 0
    heading_no = 0
    table_re = re.compile(r"^\s*\|.*\|\s*$")
    sep_re = re.compile(r"^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$")

    def is_block_start(line):
        s = line.strip()
        return (
            not s
            or s.startswith("```")
            or s.startswith(">")
            or s.startswith("#")
            or table_re.match(line)
            or re.match(r"^[-*]\s+", s)
            or re.match(r"^\d+\.\s+", s)
            or re.fullmatch(r"-{3,}", s)
        )

    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if not stripped:
            i += 1
            continue

        if stripped.startswith("```"):
            lang = stripped[3:].strip().lower()
            i += 1
            block = []
            while i < len(lines) and not lines[i].strip().startswith("```"):
                block.append(lines[i])
                i += 1
            i += 1
            body = "\n".join(block)
            if lang == "mermaid":
                out.append(render_mermaid_flow(body))
            else:
                out.append(f"<pre><code>{html.escape(body)}</code></pre>")
            continue

        heading = re.match(r"^(#{1,6})\s+(.+)$", stripped)
        if heading:
            level = len(heading.group(1))
            heading_no += 1
            title = inline_markdown(heading.group(2))
            out.append(f'<h{level} id="h-{heading_no}">{title}</h{level}>')
            i += 1
            continue

        if table_re.match(line) and i + 1 < len(lines) and sep_re.match(lines[i + 1]):
            rows = []
            while i < len(lines) and table_re.match(lines[i]):
                cells = [c.strip() for c in lines[i].strip()[1:-1].split("|")]
                if not sep_re.match(lines[i]):
                    rows.append(cells)
                i += 1
            if rows:
                head = "".join(f"<th>{inline_markdown(c)}</th>" for c in rows[0])
                body = "".join(
                    "<tr>" + "".join(f"<td>{inline_markdown(c)}</td>" for c in row) + "</tr>"
                    for row in rows[1:]
                )
                out.append(f"<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>")
            continue

        if stripped.startswith(">"):
            quote = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                quote.append(re.sub(r"^\s*>\s?", "", lines[i]))
                i += 1
            out.append(f"<blockquote>{render_markdown(chr(10).join(quote))}</blockquote>")
            continue

        if re.fullmatch(r"-{3,}", stripped):
            out.append("<hr>")
            i += 1
            continue

        bullet = re.match(r"^([-*]|\d+\.)\s+(.+)$", stripped)
        if bullet:
            ordered = bullet.group(1).endswith(".")
            tag = "ol" if ordered else "ul"
            items = []
            while i < len(lines):
                item = re.match(r"^([-*]|\d+\.)\s+(.+)$", lines[i].strip())
                if not item or item.group(1).endswith(".") != ordered:
                    break
                items.append(f"<li>{inline_markdown(item.group(2))}</li>")
                i += 1
            out.append(f"<{tag}>" + "".join(items) + f"</{tag}>")
            continue

        paragraph = [stripped]
        i += 1
        while i < len(lines) and not is_block_start(lines[i]):
            paragraph.append(lines[i].strip())
            i += 1
        out.append(f"<p>{inline_markdown(chr(10).join(paragraph)).replace(chr(10), '<br>')}</p>")
    return "\n".join(out)


def file_url(path):
    """生成本地文件的 file:// URL，保留中文路径。"""
    return "file:///" + quote(path.resolve().as_posix(), safe="/:")


def rewrite_asset_urls(source_html, source_path):
    """把练习页里的相对资源路径改写为绝对 file:// URL，便于 srcdoc 内嵌。"""
    def repl(match):
        attr, value = match.group(1), match.group(2)
        if value.startswith(("#", "http://", "https://", "file://", "data:", "javascript:")):
            return match.group(0)
        target = (source_path.parent / value.split("#", 1)[0]).resolve()
        url = "file:///" + quote(target.as_posix(), safe="/:")
        fragment = ("#" + value.split("#", 1)[1]) if "#" in value else ""
        return f'{attr}="{url}{fragment}"'

    return re.sub(r'(src|href)="([^"]+)"', repl, source_html)


def source_fingerprint(paths):
    """按文件顺序汇总内容哈希，用于判断源文档在生成后是否被修改。"""
    digest = hashlib.sha256()
    for path in paths:
        digest.update(str(path.name).encode("utf-8"))
        digest.update(b"\0")
        digest.update(path.read_bytes())
        digest.update(b"\0")
    return digest.hexdigest()


def build_data(root=ROOT):
    docs = []
    for meta in DOCS:
        path = root / meta["file"]
        raw = path.read_text(encoding="utf-8")
        if meta["kind"] == "practice":
            content = rewrite_asset_urls(raw, path)
        else:
            content = render_markdown(raw)
        docs.append({
            **meta,
            "content": content,
            "sourceUrl": file_url(path),
            "path": str(path),
        })

    mistakes_md = (root / "06-执行_学习日志与错题本.md").read_text(encoding="utf-8")
    progress_md = (root / "05-执行_学习进度打卡.md").read_text(encoding="utf-8")

    return {
        "built_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "root": str(root),
        "docs": docs,
        "current": extract_current_action(progress_md),
        "progress": extract_progress(progress_md),
        "mistakes": extract_mistakes(mistakes_md),
        "events": extract_events(mistakes_md),
        "quiz_records": extract_quiz_records(mistakes_md),
        "sourceFingerprint": source_fingerprint([root / meta["file"] for meta in DOCS]),
    }


def write_data(root=ROOT, out_dir=OUT_DIR):
    data = build_data(root)
    target = out_dir / "data.js"
    target.write_text(
        "/* 自动生成，勿手改；更新源 md 后运行 python build.py 重新同步 */\n"
        "window.STUDY_DATA = " + json.dumps(data, ensure_ascii=False) + ";\n",
        encoding="utf-8",
    )
    return data, target


if __name__ == "__main__":
    data, target = write_data()
    print(f"已生成 {target}")
    print(f"文档 {len(data['docs'])} 份 · 错题 {len(data['mistakes'])} 条 · "
          f"专题 {len(data['progress'])} 行 · 学习事件 {len(data['events'])} 条 · "
          f"摸底记录 {len(data['quiz_records'])} 行")
    assert len(data["docs"]) == len(DOCS)
    assert len(data["mistakes"]) >= 7
    assert len(data["progress"]) >= 9
    assert "S1" in data["current"]["action"]
