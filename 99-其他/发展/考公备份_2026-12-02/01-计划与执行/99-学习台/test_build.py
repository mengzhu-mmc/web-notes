"""构建器单元测试：只依赖标准库，运行 python -m unittest test_build.py。"""

import hashlib
import html
import json
import re
import tempfile
import unittest
import urllib.parse
from pathlib import Path

import build

ROOT = Path(__file__).resolve().parent.parent


class ParseHelpersTest(unittest.TestCase):
    def test_parse_markdown_table(self):
        text = "\n".join([
            "| A | B | C |",
            "|---|---|---|",
            "| 1 | | 3 |",
            "| 4 | 5 | 6 |",
            "",
            "after",
        ])
        rows = build.parse_markdown_table(text)
        self.assertEqual(rows, [
            ["A", "B", "C"],
            ["1", "", "3"],
            ["4", "5", "6"],
        ])

    def test_find_section_stops_at_same_or_higher_heading(self):
        text = "\n".join([
            "# Title",
            "## 一、第一",
            "content 1",
            "### 子节",
            "sub content",
            "## 二、第二",
            "content 2",
        ])
        section = build.find_section(text, "## 一、第一")
        self.assertIn("content 1", section)
        self.assertIn("sub content", section)
        self.assertNotIn("content 2", section)


class ExtractorsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mistakes_md = (ROOT / "06-执行_学习日志与错题本.md").read_text(encoding="utf-8")
        cls.progress_md = (ROOT / "05-执行_学习进度打卡.md").read_text(encoding="utf-8")

    def test_extract_mistakes_from_real_file(self):
        mistakes = build.extract_mistakes(self.mistakes_md)
        self.assertGreaterEqual(len(mistakes), 7)
        for item in mistakes:
            self.assertTrue(item["module"])
            self.assertTrue(item["question"])
            self.assertTrue(item["answer"])
            self.assertTrue(item["cause"])
            self.assertIn(item["cause_code"], "KMCTR")
        self.assertEqual(mistakes[0]["cause_code"], "M")
        self.assertTrue(any("33 人" in m["answer"] and m["cause_code"] == "M" for m in mistakes))

    def test_extract_progress_from_real_file(self):
        rows = build.extract_progress(self.progress_md)
        self.assertGreaterEqual(len(rows), 9)
        s1 = next(r for r in rows if r["topic"].startswith("S1"))
        self.assertIn("☐", s1["status"])
        self.assertIn("先测", s1["next"])
        self.assertTrue(any("T 套卷阶段" in r["topic"] for r in rows))

    def test_extract_current_action(self):
        info = build.extract_current_action(self.progress_md)
        self.assertIn("S1", info["action"])
        self.assertIn("S4", info["parallel"])

    def test_extract_events(self):
        events = build.extract_events(self.mistakes_md)
        self.assertGreaterEqual(len(events), 3)
        self.assertTrue(any("2026-12-13" in e["date"] and "概率" in e["content"] for e in events))


class AssetUrlsTest(unittest.TestCase):
    def test_rewrite_relative_asset_urls(self):
        html = '<img src="10-资源_GitHub真题库/a.png"><a href="#part1">x</a>'
        out = build.rewrite_asset_urls(html, ROOT / "10-真题_S0摸底自测卷.html")
        self.assertIn("file:///", out)
        self.assertIn("%E8%80%83%E5%85%AC", out)
        self.assertIn('href="#part1"', out)


class BuildDataTest(unittest.TestCase):
    def test_build_data_complete_and_serializable(self):
        data = build.build_data(ROOT)
        self.assertEqual(len(data["docs"]), len(build.DOCS))
        for doc in data["docs"]:
            self.assertTrue((ROOT / doc["file"]).is_file(), doc["file"])
            self.assertTrue(doc["content"])
        self.assertGreaterEqual(len(data["mistakes"]), 7)
        self.assertGreaterEqual(len(data["progress"]), 9)
        self.assertTrue(data["current"]["action"])
        json.dumps(data, ensure_ascii=False)


class RenderedDocsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = build.build_data(ROOT)

    def test_markdown_docs_render_to_safe_html(self):
        docs = {d["id"]: d for d in self.data["docs"]}
        for doc in docs.values():
            if doc["kind"] == "md":
                html = doc["content"]
                self.assertTrue(html.startswith("<"))
                self.assertNotIn("<script", html.lower())
                self.assertNotIn("onerror=", html.lower())
        self.assertIn("<table", docs["05"]["content"])
        self.assertIn("<table", docs["06"]["content"])

    def test_mermaid_block_becomes_static_flow(self):
        html = next(d["content"] for d in self.data["docs"] if d["id"] == "05")
        self.assertNotIn("```mermaid", html)
        self.assertIn('class="flow"', html)
        self.assertIn("90 秒内有思路", html)

    def test_data_budget_stays_small(self):
        payload = "window.STUDY_DATA = " + json.dumps(self.data, ensure_ascii=False)
        self.assertLess(len(payload.encode("utf-8")), 700_000)
        runtime = Path(__file__).resolve().parent
        total = sum(
            (runtime / name).stat().st_size
            for name in ("index.html", "app.css", "app.js", "data.js")
        )
        self.assertLess(total, 700_000)

    def test_all_local_file_links_exist(self):
        payload = json.dumps(self.data, ensure_ascii=False)
        urls = set(html.unescape(u).rstrip("\\") for u in re.findall(r"file:///[^\\\"'<> )]+", payload))
        self.assertGreater(len(urls), 50)
        missing = []
        for url in urls:
            local = urllib.parse.unquote(urllib.parse.urlparse(url).path.lstrip("/"))
            if not Path(local).exists():
                missing.append(local)
        self.assertEqual(missing, [])
        for doc in self.data["docs"]:
            if doc["kind"] == "md":
                self.assertNotIn("javascript:", doc["content"].lower())

    def test_build_never_modifies_source_files(self):
        source_paths = [ROOT / meta["file"] for meta in build.DOCS]
        before = {p: hashlib.sha256(p.read_bytes()).hexdigest() for p in source_paths}
        with tempfile.TemporaryDirectory() as tmp:
            build.write_data(ROOT, Path(tmp))
        after = {p: hashlib.sha256(p.read_bytes()).hexdigest() for p in source_paths}
        self.assertEqual(before, after)


if __name__ == "__main__":
    unittest.main()


class SourceFingerprintTest(unittest.TestCase):
    """源文件指纹与练习分组：支撑"文档有更新待同步"提示和练习页分组修正。"""

    @classmethod
    def setUpClass(cls):
        cls.data = build.build_data(ROOT)

    def test_09_is_a_reference_doc_not_practice(self):
        groups = {doc["id"]: doc["group"] for doc in self.data["docs"]}
        self.assertEqual(groups["09"], "ref")
        practice_ids = [doc["id"] for doc in self.data["docs"] if doc["group"] == "practice"]
        self.assertEqual(practice_ids, ["10", "12", "13"])

    def test_source_fingerprint_is_stable_and_tracks_content(self):
        paths = [ROOT / meta["file"] for meta in build.DOCS]
        fingerprint = self.data["sourceFingerprint"]
        self.assertEqual(len(fingerprint), 64)
        self.assertEqual(fingerprint, build.source_fingerprint(paths))
        with tempfile.TemporaryDirectory() as tmp:
            copy = Path(tmp) / "05-执行_学习进度打卡.md"
            copy.write_text(
                (ROOT / "05-执行_学习进度打卡.md").read_text(encoding="utf-8") + "\n新增一行\n",
                encoding="utf-8",
            )
            changed = [copy if path.name == copy.name else path for path in paths]
            self.assertNotEqual(fingerprint, build.source_fingerprint(changed))
