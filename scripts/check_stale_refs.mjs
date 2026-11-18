#!/usr/bin/env node
/**
 * check_stale_refs.mjs —— 时效性事实漂移检查（防回归，2026-11-07 第二轮复盘后新增）
 *
 * 背景：11-07 用户报 5 条指南/索引过时项（旧包名 @xenova/transformers、旧文档域
 * sdk.vercel.ai / js.langchain.com、旧仓库名 lobe-chat、「4 篇教程」陈旧计数、
 * 模型表停在 2024 一代）——全部是「外部世界变了，文档不知道」。上一轮的
 * check_tutorial_code.mjs 查语法/协议，对这类完全无覆盖。本脚本补三个检查：
 *
 *   1. 旧地址黑名单 —— 已踩过坑的包名/域名/仓库名全仓库扫描；
 *      同行含「旧包/已迁移/演变…」等讲解注释的豁免（讲演变史是合法引用）
 *   2. 计数实测核对 —— 「N 篇教程 / N 份练习指导 / N 道练习」类声明，
 *      与目录实测数比对；不符即 error（AI学习资料索引「4 篇」踩过）
 *   3. 更新时间保鲜 —— 91-AI前端 下文档的「更新时间」超过 90 天提醒审视
 *      （总纲类文档长期无人复核对齐，指南更新时间曾停在 2026-03-31 七个月）
 *
 * 用法：node scripts/check_stale_refs.mjs
 *   退出码：有 error → 1；仅 warn → 0；--strict 时 warn 也算失败（CI 用）。
 *   治理规则见 实战教程 README「修订与一致性约定」第⑦条。
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AI_DIR,
  AI_TUTORIALS,
  AI_TUTORIAL_FILES,
} from "./ai_notes_structure.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const STRICT = process.argv.includes("--strict");
const STALE_DAYS = 90;

// ── 1. 旧地址黑名单：踩过坑的外部标识符。下次再遇到「XX 已改名/换域名」，加在这里 ──
const STALE_REFS = [
  { pattern: /sdk\.vercel\.ai/, fix: "AI SDK 文档已迁至 ai-sdk.dev" },
  {
    pattern: /js\.langchain\.com/,
    fix: "LangChain.js 文档已迁至 docs.langchain.com/oss/javascript/",
  },
  {
    pattern: /@xenova\/transformers/,
    fix: "旧包名（2.x），v3 起为 @huggingface/transformers",
  },
  {
    pattern: /xenova\/transformers\.js/,
    fix: "旧仓库，v3 起为 huggingface/transformers.js",
  },
  { pattern: /lobehub\/lobe-chat/, fix: "仓库已改名为 lobehub/lobehub" },
];
// 合法豁免：讲解演变史/旧名出处的行（如「老教程的 @xenova/transformers 是 2.x 旧包」）
const STALE_EXEMPT =
  /旧包|老包名|旧仓库|旧地址|已迁移|迁移至此|已改名|演变|老教程|老地址|2\.x|1\.12\+/;

// ── 2. 计数核对：先实测，再对声明 ──
const actual = {
  tutorials: AI_TUTORIALS.length,
  guides: AI_TUTORIALS.length,
};
let drillCount = 0;
for (const note of AI_TUTORIALS) {
  // 读取真实目标，丢失正文/配套时直接失败，不把空目录误报成全部零计数。
  for (const path of [note.file, note.expansion, note.exercise]) {
    if (!statSync(join(ROOT, path)).isFile())
      throw new Error(`课程文件缺失：${path}`);
  }
  const body = readFileSync(join(ROOT, note.exercise), "utf-8");
  drillCount += (body.match(/^##\s*练习\s*\d+/gm) ?? []).length;
}

// 目录重组后总纲/资料不再都位于顶层。只把非课程的学习文档作为全量导航计数口径。
const courseFiles = new Set(AI_TUTORIAL_FILES);
const NAV_DOCS = new Set(
  collectMdFiles(join(ROOT, AI_DIR))
    .map((path) => relative(ROOT, path).replace(/\\/g, "/"))
    .filter(
      (path) =>
        !courseFiles.has(path) && !path.startsWith(`${AI_DIR}/ai-chart/`),
    )
    .concat(["README.md"]),
);
const COUNT_PATTERNS = [
  {
    re: /(\d+)\s*篇(?:[^\n]{0,24}?)(?:实战|教程|渐进式|React \+ Node)/g,
    expect: actual.tutorials,
    name: `篇实战教程（实测 ${actual.tutorials}）`,
  },
  {
    re: /(\d+)\s*份(?:[^\n]{0,16}?)(?:练习指导|分步指导)/g,
    expect: actual.guides,
    name: `份练习指导（实测 ${actual.guides}）`,
  },
  {
    re: /(\d+)\s*道(?:[^\n]{0,16}?)(?:练习|题)/g,
    expect: drillCount,
    name: `道练习（实测 ${drillCount}）`,
  },
];

const REPORT = [];
let FILE_COUNT = 0;

for (const path of collectMdFiles(ROOT)) {
  FILE_COUNT++;
  const rel = relative(ROOT, path);
  const lines = readFileSync(path, "utf-8").split("\n");

  lines.forEach((line, i) => {
    if (STALE_EXEMPT.test(line)) return;
    for (const { pattern, fix } of STALE_REFS) {
      if (pattern.test(line))
        report(
          rel,
          i + 1,
          `旧地址：${line.trim().slice(0, 60)}… → ${fix}`,
          "error",
        );
    }
  });

  // 计数声明核对（跨行拼接后扫，避免换行拆散「16 篇\n渐进式教程」）——仅导航类文档
  if (NAV_DOCS.has(rel.replace(/\\/g, "/")) || NAV_DOCS.has(rel)) {
    const text = lines.join("\n");
    for (const { re, expect, name } of COUNT_PATTERNS) {
      for (const m of text.matchAll(re)) {
        // 「主线 7 篇」「第一系列 4 篇」这类带范围限定的局部事实不算全量声明
        if (
          /主线|系列|Part [AB]|其中|先完成/.test(
            text.slice(Math.max(0, m.index - 10), m.index),
          )
        )
          continue;
        const n = Number(m[1]);
        if (n !== expect) {
          const lineNo = text.slice(0, m.index).split("\n").length;
          report(
            rel,
            lineNo,
            `计数陈旧：声称 ${n} ${name.split("（")[0]}，实测 ${name}`,
            "error",
          );
        }
      }
    }
  }

  // 3. 更新时间保鲜（只查 91-AI前端 —— 教程/指南/索引圈；其他笔记目录不在治理范围）
  if (rel.startsWith("91-AI前端")) {
    for (const [i, line] of lines.entries()) {
      const m = line.match(/更新时间[:：]\s*(\d{4})-(\d{2})-(\d{2})/);
      if (!m) continue;
      const age =
        (Date.now() - new Date(`${m[1]}-${m[2]}-${m[3]}`).getTime()) /
        86_400_000;
      if (age > STALE_DAYS)
        report(
          rel,
          i + 1,
          `更新时间 ${m[1]}-${m[2]}-${m[3]} 已超 ${STALE_DAYS} 天——审视正文是否有过时事实（模型/版本/链接/计数）`,
          "warn",
        );
    }
  }
}

// ── 汇总 ──
const errors = REPORT.filter((r) => r.level === "error");
const warns = REPORT.filter((r) => r.level === "warn");
for (const r of REPORT)
  console.log(
    `${r.level === "error" ? "ERROR" : "WARN "}  ${r.file}:${r.line}  ${r.msg}`,
  );
console.log(
  `\n检查完成：${FILE_COUNT} 个文件，error=${errors.length}，warn=${warns.length}`,
);
if (errors.length || (STRICT && warns.length)) process.exit(1);

function collectMdFiles(dir) {
  const SKIP = new Set([
    "node_modules",
    ".git",
    ".zcode",
    ".agents",
    "00-贾维斯备份",
  ]);
  const out = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...collectMdFiles(p));
    else if (name.endsWith(".md")) out.push(p);
  }
  return out;
}

function report(file, line, msg, level) {
  REPORT.push({ file, line, msg, level });
}
