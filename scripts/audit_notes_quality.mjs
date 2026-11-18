#!/usr/bin/env node
/**
 * 低信息量文件扫描：报告"过薄"的笔记候选。
 *
 * 原为 Python 脚本（audit_notes_quality.py），2026-11-14 移植为 Node：
 * 仓库主人的 Windows 环境 python3/python 是 Microsoft Store 占位 stub
 * （exit 49、零输出），npm run audit:thin 长期静默 no-op——
 * "脚本没报错"被误读成"没有薄文件"（实际候选 30 个）。
 * 移植后零外部依赖；逻辑与原版一致：bytes<=650 或非空行<=12 即候选，排除 README。
 *
 * 用法：
 *   npm run audit:thin        # 默认只报告不阻断（exit 0，保持 npm run audit 链可用）
 *   node scripts/audit_notes_quality.mjs --strict   # 有候选即 exit 1（CI 当门禁时用）
 *
 * 口径注意：这是"候选清单"不是硬门禁——薄不薄要人工判断（README/索引类文件
 * 天然短，不在此列是因为已被排除）。引用其结果时写"N 个候选"，不写"通过"。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXCLUDE_DIRS = new Set([".git", ".obsidian", "node_modules", ".trash"]);
const THIN_BYTES = 650;
const THIN_LINES = 12;
const strict = process.argv.includes("--strict");

const rows = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (EXCLUDE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".md")) {
      if (entry.name.toLowerCase() === "readme.md") continue;
      const rel = path.relative(ROOT, full).split(path.sep).join("/");
      const text = fs.readFileSync(full, "utf8");
      const nonempty = text.split("\n").filter((l) => l.trim()).length;
      if (text.length <= THIN_BYTES || nonempty <= THIN_LINES) {
        rows.push({ size: text.length, lines: nonempty, rel });
      }
    }
  }
})(ROOT);
rows.sort((a, b) => a.size - b.size);

console.log(`thin markdown candidates: ${rows.length}`);
for (const r of rows.slice(0, 120)) {
  console.log(
    `${String(r.size).padStart(5)} bytes | ${String(r.lines).padStart(3)} lines | ${r.rel}`,
  );
}

process.exit(strict && rows.length > 0 ? 1 : 0);
