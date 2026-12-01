#!/usr/bin/env node
/**
 * check_tutorial_code.mjs —— 实战教程代码块机器校验（防回归，2026-11-07 复盘后新增）
 *
 * 背景：11-06 复核报告抓出 7 个 P0，全部是「人工五条约定管不住的语法/形状级错误」
 * （非法 JSON、TS 空展开、unknown 相加、事件协议各章手写漂移、过期 API 残留）。
 * 本脚本把约定中可机器化的部分落地：
 *
 *   1. ```json 块全量 JSON.parse —— 堵「JSON 里写 // 注释」「非法数据」（16/12 踩过）
 *   2. ```jsonc 块使用 TypeScript JSONC 解析器 —— jsonc 允许注释，但数据本身必须合法
 *   3. ```ts/tsx/js 块语法级诊断（ts.transpileModule，只查语法不查类型/导入）——
 *      堵「空展开」「悬空属性调用」类照抄即编译失败（14 踩过；类型错误仍靠人）
 *   4. 事件协议白名单 —— `{ type: 'xxx' }` 字面量出现未知事件名时告警，
 *      防各章私自新增 SSE/Agent 事件而不回写 01 的协议定义（03 踩过）
 *   5. 过期 API / 高危形态黑名单 —— maxSteps 残留（04/07/08 踩过）、
 *      done 发空串（03/08 踩过）、npm init -y 未设 type=module（01 踩过）
 *
 * 用法：node scripts/check_tutorial_code.mjs [目录]（默认按 ai_notes_structure.mjs 注册表检查课程文件）
 *   退出码：有 error → 1；仅 warning → 0。--strict 时 warning 也算失败（CI 用）。
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, isAbsolute, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { AI_TUTORIAL_FILES } from "./ai_notes_structure.mjs";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const ROOT = fileURLToPath(new URL("..", import.meta.url));
// 默认检查注册表中的课程正文/拓展/练习及公共环境；显式目录用于定向检查与测试。
const argDir =
  process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : null;
const targetFiles = argDir
  ? collectMdFiles(isAbsolute(argDir) ? resolve(argDir) : join(ROOT, argDir))
  : AI_TUTORIAL_FILES.map((path) => join(ROOT, path));
const strict = process.argv.includes("--strict");

// ── 事件协议白名单：跨章共享的广播事件名（新增必须先在 01/04 的类型定义处登记，再加进来）──
const SSE_EVENTS = new Set([
  // 实战01 SSE 基础协议（01: SSEEvent 类型定义 = 单一事实源）
  "delta",
  "sources",
  "done",
  "error",
  // 实战04 Agent 协议（04: AgentEvent 类型定义 = 单一事实源）
  "session",
  "step-start",
  "tool-call",
  "tool-result",
  "text-delta",
  "approval-required",
  "paused",
  // 实战09 Generative UI（done 事件带校验后 spec，形状与 01 兼容）
  "spec",
  "chart",
  // 实战14 LangGraph 桥（approval_request 是 14 侧对 04 approval-required 的映射，沿用原文命名）
  "node",
  "approval_request",
]);
// 消息/结构信封的 type 字段（多模态 content part、tool_calls、Worker postMessage 等）——
// 不是广播事件协议，只做「认识」登记，防止误报
const MSG_TYPES = new Set([
  "json_object",
  "json_schema", // openai response_format
  "text",
  "image_url",
  "file",
  "audio",
  "input_audio", // 多模态 content part
  "function", // OpenAI tool_calls 元素
  "index",
  "query",
  "progress",
  "indexed",
  "hits",
  "fallback", // 实战13 Worker 消息协议
  "module", // new Worker(url, { type: 'module' }) 构造参数
  "object",
  "string",
  "number",
  "boolean",
  "array",
  "integer", // JSON Schema 元类型
  "bar",
  "line",
  "pie",
  "table", // 实战09 ChartSpec type 枚举
  "category",
  "value", // ECharts 轴 type
  "finish", // AI SDK finish reason 相关
]);
// 章内自有扩展事件（各章正文定义了类型并注明「本篇自有协议」）：06 降级链、07 思考流
SSE_EVENTS.add("degraded").add("reasoning-delta");

// ── 黑名单形态：出现即 error（豁免规则见各函数内注释）──
const FORBIDDEN = [
  {
    name: "maxSteps（v4 已移除，应用 stopWhen: stepCountIs(n)）",
    // 豁免：讲解 v4→v5 迁移的对照行（02 的迁移表/坑表、README 约定节的规则说明合法引用）
    allow: (line) =>
      /v4|已移除|迁移|maxToolRoundtrips|照旧教程|根源|过期 API|黑名单|残留/.test(
        line,
      ),
  },
  {
    name: "done 事件发空串（01 协议约定 done.content 是全文，供前端校验）",
    pattern: /type:\s*(['"])done\1,\s*content:\s*(['"])\2/,
    allow: () => false,
  },
];

// ── 实现 ──

const REPORT = [];
let FILE_COUNT = 0;

targetFiles.forEach(checkFile);

// ── 汇总 ──
const errors = REPORT.filter((r) => r.level === "error");
const warns = REPORT.filter((r) => r.level === "warn");
for (const r of REPORT) {
  const tag = r.level === "error" ? "ERROR" : "WARN ";
  console.log(`${tag}  ${r.file}:${r.line}  ${r.msg}`);
}
console.log(
  `\n检查完成：${FILE_COUNT} 个文件，error=${errors.length}，warn=${warns.length}`,
);
if (errors.length || (strict && warns.length)) process.exit(1);

function collectMdFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...collectMdFiles(p));
    else if (name.endsWith(".md")) out.push(p);
  }
  return out;
}

function checkFile(path) {
  FILE_COUNT++;
  const rel = relative(ROOT, path);
  const lines = readFileSync(path, "utf-8").split("\n");

  // 过期的 API / 高危形态（按行扫，对全文件）
  lines.forEach((line, i) => {
    if (line.includes("maxSteps") && !FORBIDDEN[0].allow(line))
      report(rel, i + 1, `黑名单：${FORBIDDEN[0].name}`, "error");
    if (FORBIDDEN[1].pattern.test(line))
      report(rel, i + 1, `黑名单：${FORBIDDEN[1].name}`, "error");
    if (/npm init -y/.test(line) && !/type=module/.test(line))
      report(
        rel,
        i + 1,
        "`npm init -y` 后必须跟 `npm pkg set type=module`（教程大量顶层 await，CJS 直接报错）",
        "error",
      );
  });

  // 事件协议：广播形态（JSON.stringify/emit）用严格白名单；其余 type: 'xxx'（消息信封）用宽松白名单
  lines.forEach((line, i) => {
    const m = line.match(/type:\s*(['"])([a-zA-Z_-]+)\1/);
    if (!m) return;
    const [, , name] = m;
    if (name === "xxx") return; // 约定/规则文档里的说明性示例（如 README 第⑥条），非真实事件
    if (name.startsWith("data-")) return; // AI SDK 自定义 data part 的命名约定（02），不属跨章事件协议
    const isBroadcast = /(JSON\.stringify\(\{\s*type:|emit\(\{\s*type:)/.test(
      line,
    );
    if (isBroadcast && !SSE_EVENTS.has(name))
      report(
        rel,
        i + 1,
        `未知广播事件 '${name}'——新事件必须先登记进 01/04 的类型定义与本脚本白名单（协议漂移 = 03 的 sources 老路）`,
        "warn",
      );
    else if (!isBroadcast && !SSE_EVENTS.has(name) && !MSG_TYPES.has(name))
      report(
        rel,
        i + 1,
        `未知消息类型 '${name}'——若属跨章协议请登记白名单`,
        "warn",
      );
  });

  // 代码块逐段检查。分级：正文（照抄即跑的主线）语法错 = error；
  // 拓展/练习指导（刻意片段、diff 写法，「骨架是提示非答案」）降为 warn
  const isAuxiliary = /(拓展内容|练习指导)/.test(rel);
  const blocks = extractCodeBlocks(lines);
  for (const b of blocks) {
    const { lang, code, startLine } = b;
    if (lang === "json")
      checkJson(rel, code, startLine, false, isAuxiliary ? "warn" : "error");
    else if (lang === "jsonc")
      checkJson(rel, code, startLine, true, isAuxiliary ? "warn" : "error");
    else if (["ts", "tsx", "js", "javascript", "mjs"].includes(lang))
      checkTs(rel, code, startLine, lang, isAuxiliary);
  }
}

function extractCodeBlocks(lines) {
  const blocks = [];
  let i = 0;
  while (i < lines.length) {
    // Prettier 会为包含 ``` 字面的代码自动使用四反引号；不能悄悄漏检。
    const open = lines[i].match(/^(`{3,}|~{3,})\s*([a-zA-Z0-9]*)\s*$/);
    if (!open) {
      i++;
      continue;
    }
    const fence = open[1];
    const lang = open[2].toLowerCase();
    const close = new RegExp(`^${fence[0]}{${fence.length},}\\s*$`);
    const startLine = i + 2;
    const body = [];
    i++;
    while (i < lines.length && !close.test(lines[i])) {
      body.push(lines[i]);
      i++;
    }
    if (lang) blocks.push({ lang, code: body.join("\n"), startLine });
    i++;
  }
  return blocks;
}

function checkJson(rel, code, startLine, isJsonc, level) {
  if (isJsonc) {
    // 使用 TypeScript 的 JSONC 解析器，支持注释/尾逗号，不误删字符串中的 URL。
    const parsed = ts.parseConfigFileTextToJson(rel, code);
    if (parsed.error) {
      const offset = parsed.error.start ?? 0;
      const line = startLine + code.slice(0, offset).split("\n").length - 1;
      report(
        rel,
        line,
        `jsonc 代码块解析失败：${ts.flattenDiagnosticMessageText(parsed.error.messageText, "zh-CN")}`,
        level,
      );
    }
    return;
  }
  try {
    JSON.parse(code);
  } catch (err) {
    const posM = err.message.match(/position (\d+)/);
    let lineHint = "";
    if (posM) {
      const ln = code.slice(0, Number(posM[1])).split("\n").length;
      lineHint = `（json 第 ${ln} 行附近）`;
    }
    report(
      rel,
      startLine,
      `json 代码块 JSON.parse 失败${lineHint}：${err.message.split("\n")[0]} —— 严格 JSON 不允许注释或尾逗号`,
      level,
    );
  }
}

function checkTs(rel, code, startLine, lang, isAuxiliary) {
  // 片段豁免：块首注释注明「片段/节选/分支/只列差异/骨架/伪代码」的，视为刻意不可整体编译
  let level = isAuxiliary ? "warn" : "error";
  if (level === "error") {
    const head = code.split("\n").slice(0, 3).join("\n");
    if (/(片段|节选|分支|只列差异|骨架|伪代码)/.test(head)) level = "warn";
  }
  // transpileModule 只做词法/语法诊断，不解析类型与模块——片段缺 import 不会误报
  const out = ts.transpileModule(code, {
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      // 显式传 jsx: undefined 会被选项校验当成「无效值」报错——tsx 时才带该字段
      ...(lang === "tsx" ? { jsx: ts.JsxEmit.ReactJSX } : {}),
    },
  });
  for (const d of out.diagnostics ?? []) {
    if (d.category !== ts.DiagnosticCategory.Error) continue;
    const { line } = d.file
      ? d.file.getLineAndCharacterOfPosition(d.start)
      : { line: 0 };
    report(
      rel,
      startLine + line,
      `TS 语法错误：${ts.flattenDiagnosticMessageText(d.messageText, "zh-CN")} —— ${level === "error" ? "照抄即编译失败" : "片段/骨架写法（刻意省略时无视此条）"}`,
      level,
    );
  }
}

function report(file, line, msg, level) {
  REPORT.push({ file, line, msg, level });
}
