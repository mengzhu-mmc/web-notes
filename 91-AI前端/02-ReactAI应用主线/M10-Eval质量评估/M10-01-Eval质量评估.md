# 实战12 · AI 功能的 Eval：输出质量可测量、可回归 · 第二系列收官

> 学习导航：**M10 · 主线 / Eval 质量评估**｜[回到学习路线](../../00-🌟索引.md)
> 阅读时机：把协议、检索与生成质量分层验证
> 前置：[M09 · RAG 知识库问答](../M09-RAG知识库问答/M09-01-RAG知识库问答.md)；检索层代码还需 [E02 · LangChain 重写 RAG](../../04-按需选修/E02-LangChain重写RAG/E02-01-LangChain重写RAG.md) 的 Step 1–2 准备工程（不要求精读选修全文）｜下一步：主线完成后做成果复盘；需要工具/长任务时进入 [A01 · Agent 工具与审批](../../03-Agent与工程进阶/A01-Agent工具与审批/A01-01-Agent工具调用与审批流.md)

> 原理前置：[模型原理主线](../../01-基础认知与研发方法/M01-模型原理主线-从Token到前端工程决策.md)；可运行回归：[实验入口](../../配套实验/README.md)。
> 目标：给前 11 篇做出来的 AI 功能装上「体检表」——组件层确定性测试、检索层指标（recall@k / MRR）、生成层 LLM-as-judge，最后做成 CI 门禁。核心判断先给你：**AI 功能不敢改的根因是没有回归基线；eval 集是资产，和代码同等对待**。
> 更新时间：2026-11-04 ｜ 前置：实战03/08（有 RAG 可测检索）、实战05（parser 可做确定性测试）、实战02/09（结构化输出思想在 judge 里复用）
> 深入内容（judge 的系统偏差、eval 集从哪来、LangSmith datasets 与手搓的分工、judge 的元评估）在 [实战12-拓展内容](M10-02-拓展内容.md)。

## 什么测什么：三层体检表

不是所有环节都该用同一种方法测——「输出不确定」不等于「全都不确定」：

| 层     | 对象                       | 方法                                        | 确定性       |
| ------ | -------------------------- | ------------------------------------------- | ------------ |
| 组件层 | parser、降级逻辑、协议分帧 | 确定性单测 + **mock LLM**（喂固定字节序列） | 100% 可断言  |
| 检索层 | RAG 召回质量               | 标注集 + recall@k / MRR 脚本                | 指标可复现   |
| 生成层 | 最终回答质量               | LLM-as-judge 打分 + 人工抽检校准            | 只能统计可信 |

判断准则：**mock 掉 LLM 后剩下的纯逻辑，全部进单测；没有正确答案只有好坏的，进 judge**。最贵的错误是拿 LLM-as-judge 去测本可确定性断言的东西。

## Step 0：装依赖与目录约定

```bash
cd ai-chart/server && pnpm add -D vitest
```

eval 相关代码与数据都住在 `server/eval/` 下：

```text
server/eval/
├── cases.rag.json        # 检索标注集（资产！进 git）
├── cases.judge.json      # 生成层评测集（资产！进 git）
├── parser.test.ts        # 组件层单测
├── rag-eval.ts           # 检索层跑分
├── judge.ts              # judge 实现
├── run-all.ts            # 总入口：跑全部 → 汇总报告 → 退出码
└── records/              # 历次报告（带时间戳入 git，回归时翻旧账）
```

> [!NOTE]
> 环境变量三件事：**文件**在 `server/.env`，本篇可新增 `JUDGE_MODEL`（选一个比被评模型强的，如两者可用 DeepSeek-R1 / 更大的对话模型；不配则回落 `MODEL`）；**加载**依旧 `import 'dotenv/config'`；**安全**——评测集与报告里可能含真实用户语料，若语料敏感，eval 仓库权限要收紧。

## Step 1：组件层——mock 流、测 parser

把 LLM mock 成固定字节序列，实战05 的 partial JSON 解析器就必须 100% 可复现：

```ts
// server/eval/parser.test.ts
import { describe, it, expect } from "vitest";
// 把实战05 的解析器复制到 server/shared/partial-json.ts 再 import（eval 与 web 渲染共用同一
// 实现；别让 server 跨包去 import web/src 下的模块，前端依赖会被一起拖进来）。
// 导出名统一 parsePartialJson——全系列一个名字，别再造 tryParsePartial
import { parsePartialJson } from "../shared/partial-json";

describe("partial JSON 解析器（确定性层）", () => {
  const full =
    '{"type":"bar","title":"营收","data":[{"label":"Q1","value":32},{"label":"Q2","value":41}]}';

  it("任意字节位置截断都不抛异常", () => {
    for (let i = 1; i < full.length; i++) {
      expect(() => parsePartialJson(full.slice(0, i))).not.toThrow(); // 补闭合的健壮性底线
    }
  });

  it("字段到齐的瞬间就能被解析出", () => {
    // title 完整出现后，任何截断位置都必须能拿到 title
    // 截断点 = 「"营收"」起点 + 整个字面量的长度——只 +1 会截在 `"title":"`，
    // title 的值根本没进来，parsed.title 是 undefined，断言必红
    const pivot = full.indexOf('"营收"') + '"营收"'.length;
    const parsed = parsePartialJson(full.slice(0, pivot))!;
    expect(parsed.title).toBe("营收");
  });

  it("字符串中段截断（引号内）不产生脏数据", () => {
    const half = '{"type":"bar","title":"营'; // 截在字符串中间
    expect(() => parsePartialJson(half)).not.toThrow();
  });
});
```

这一层的精神：**LLM 是黑的，你的解析/渲染/降级是白的**——白的就要有白的纪律。顺带把实战06 的降级链也 mock 成三种超时场景测掉（练习 1）。

## Step 2：检索层——标注集与 recall@k / MRR

实战03 Step 6 做过一版 recall@4——那是调参时的临时目测；这里把它**资产化**：标注集落盘、指标升级为 recall@k + MRR、结果写进 `records/` 可回归。做过 03 的读者不是重复劳动，是升级。

给 RAG 建一张 10-20 条的标注集（问题 → 期望命中的来源文件），两个指标：

- **recall@k**：前 k 条检索结果里有没有期望来源（0/1，平均）——「该找到的找到了吗」
- **MRR**：期望来源排名倒数的均值（0-1）——「不仅找到，还要排前面」

`server/eval/cases.rag.json` —— 10 条起步，问题覆盖高频问法 + 边界问法。★ `.json` 文件里不能写 `//` 注释（那是 JSONC 的语法，`JSON.parse` 直接抛错），说明写在文档里：

```json
[
  {
    "q": "SSE 事件怎么分隔？",
    "expectFile": "WebSocket",
    "keywords": ["空行"]
  },
  {
    "q": "React Compiler 能解决什么问题？",
    "expectFile": "React",
    "keywords": []
  },
  {
    "q": "0.35 这个阈值是怎么定的？",
    "expectFile": "RAG",
    "keywords": ["余弦"]
  }
]
```

```ts
// server/eval/rag-eval.ts —— 换 embedding、调阈值、改切片，先跑它再改代码
import { readFileSync } from "node:fs";
import { buildStore } from "../lc-rag"; // 实战08 的索引构建，语料路径以你的实现为准
// ★ 08 是选修：跳过 08 的读者先把 08 产出的 server/lc-rag 目录复制过来（README 有说明），否则本文件缺依赖跑不起来

const CASES = JSON.parse(
  readFileSync(new URL("./cases.rag.json", import.meta.url), "utf-8"),
);

export async function runRagEval(k = 4) {
  const store = await buildStore(process.env.NOTES_DIR ?? "../web-notes"); // 目录不存在时 buildStore 抛可读错误（实战08 的守卫）
  let hit = 0,
    rrSum = 0;
  for (const c of CASES) {
    const results = await store.similaritySearchWithScore(c.q, k);
    const files: string[] = results.map(([d]) =>
      String((d.metadata as any).source),
    );
    const rank = files.findIndex((f) => f.includes(c.expectFile)); // expectFile 是子串匹配，够教学用
    if (rank >= 0) {
      hit++;
      rrSum += 1 / (rank + 1);
    }
  }
  const report = {
    cases: CASES.length,
    k,
    recallAtK: hit / CASES.length,
    mrr: rrSum / CASES.length,
  };
  console.table(report);
  return report;
}
```

> [!NOTE]
> 指标没有「及格线」，只有「自己的历史基线」——第一次跑出来的数字就是基线，之后每次改动（换模型、调 chunkSize、改阈值）都对着它比较。**报告必须记录元数据**（embedding 模型、阈值、语料版本），否则换模型后旧数字没有可比性。

## Step 3：生成层——LLM-as-judge

最终回答的好坏没有标准答案，让一个**更强的模型**按 rubric 打分——输出本身也走结构化（实战09 的 schema 思想复用）：

```ts
// server/eval/judge.ts
import { z } from "zod";

const Verdict = z.object({
  score: z.number().min(0).max(10),
  reasons: z.array(z.string()).min(1), // 每条一句话：扣分/加分理由，方便人复核
});

const JUDGE_PROMPT = (
  question: string,
  context: string,
  answer: string,
) => `你是严格的评测员，依据评分标准给"回答"打 0-10 整数分，只输出 JSON {"score":N,"reasons":["…"]}。

评分标准（RAG 问答场景）：
① 只依据参考资料回答——出现资料外的具体事实/数字，直接 ≤3 分
② 回答里按 [编号] 标注了引用来源——缺引用扣 2 分
③ 没有依据时明确说"知识库中没有相关内容"——拒答优于编造，正确拒答得 9-10 分

[参考资料]
${context}

[问题]
${question}

[回答]
${answer}`;

export async function judge(c: {
  question: string;
  context: string;
  answer: string;
}) {
  const r = await client.chat.completions.create({
    model: process.env.JUDGE_MODEL ?? process.env.MODEL!,
    temperature: 0, // judge 必须可复现，别让它发挥
    response_format: { type: "json_object" }, // 模型侧约束（实战09 拓展内容）
    messages: [
      { role: "user", content: JUDGE_PROMPT(c.question, c.context, c.answer) },
    ],
  });
  const parsed = Verdict.safeParse(JSON.parse(r.choices[0].message.content!));
  if (!parsed.success)
    throw new Error("judge 输出不符合格式——先修 judge prompt");
  return parsed.data;
}
```

> [!WARNING]
> judge prompt 里要**给锚点**：附一个 10 分样例与一个 3 分样例（各配预期分数），没有锚点的 judge 会往 7-8 分「和稀泥」。锚点样例来自你人工标注的两条——这又是 eval 资产。

跑评测集（`cases.judge.json`：每条含 question，跑完整 RAG 链路拿回答与 context，再过 judge），汇总输出：

```ts
// server/eval/run-all.ts —— 总入口
import { writeFileSync, mkdirSync } from "node:fs";
import { JUDGE_CASES } from "./cases.judge"; // Step 3 的标注集（含锚点样例）
import { judge } from "./judge"; // 上一节的 judge 实现

const rows: { q: string; score: number; reason: string }[] = [];
for (const c of JUDGE_CASES) {
  const { answer, context } = await runRagOnce(c.question); // 主线 RAG 的一次完整调用：实战08 的 ragChain（或 03 的手写流），封装成返回 { answer, context } 即可
  const verdict = await judge({ question: c.question, context, answer });
  rows.push({
    q: c.question,
    score: verdict.score,
    reason: verdict.reasons[0],
  });
}
// 空集保护：rows.length === 0 时除法得 NaN，下游的门禁比较恒为 false——分数静默"通过"
const avg = rows.length
  ? rows.reduce((s, r) => s + r.score, 0) / rows.length
  : 0;
console.table(rows);
const report = {
  time: new Date().toISOString(),
  model: process.env.MODEL,
  judgeModel: process.env.JUDGE_MODEL,
  avg,
  rows,
};
mkdirSync(new URL("./records/", import.meta.url), { recursive: true }); // records/ 不入库，CI 机器上首次运行也要能建出来
writeFileSync(
  new URL(`./records/${Date.now()}.json`, import.meta.url),
  JSON.stringify(report, null, 2),
);
```

## Step 4：CI 门禁——分数不过，PR 报红

`server/package.json` 的 scripts 加一行（JSON 里不能写注释，路径说明放这里）：

```json
{
  "scripts": {
    "eval": "tsx eval/run-all.ts"
  }
}
```

```yaml
# .github/workflows/eval.yml（骨架）
- name: AI eval gate
  run: pnpm -C server run eval
  env:
    OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }} # 评测也要花 token——量小但别用 prod 大额度
```

`run-all.ts` 末尾加门槛判断：`mrr < 基线 - 0.05` 或 `avg < 基线 - 0.5` 就 `process.exit(1)`——**允许波动区间内浮动，跌破区间才是回归**。从此 prompt 改动的 commit message 里带上 eval 报告编号，团队里「这个 prompt 更好吗」的争论变成查表。

**验收清单**：

- `vitest run` 组件层全绿，且**故意改坏 parser** 能被测出
- 换一个 embedding 模型重跑 `rag-eval.ts`，报告能看出 recall@k / MRR 的变化并附元数据
- judge 对同一条输出跑 3 次，分数一致（temperature 0 生效）
- 人为在 RAG prompt 里删掉「拒答」要求 → eval 平均分明显下跌 → CI 门禁红灯

## 深入理解：judge 可信吗（已移至拓展内容）

- **judge 的三类系统偏差**——偏好长答案、偏袒自家模型输出、和稀泥打中分；
- **judge 的元评估**——judge 和人工标注的一致率低于 80% 时，先修 rubric 再谈自动化（练习 2 就做这个）；
- **eval 集的来源配方**——真实日志抽样 70% + 人工构造边界 30%；
- **LangSmith datasets / experiments 与手搓脚本的分工**。

## 常见坑

| 症状                             | 原因                                        | 解法                                                           |
| -------------------------------- | ------------------------------------------- | -------------------------------------------------------------- |
| judge 每次分数都不同             | temperature 非 0，或 judge 模型默认随机     | `temperature: 0` + `response_format`；关键集跑 3 次取中位      |
| 分数全是 7-8 分没区分度          | 无锚点、rubric 不可量化                     | rubric 拆条 + 少样本锚点（一个满分一个差评）                   |
| 自己的模型越评越高               | judge 与被评是同一个模型（self-preference） | judge 换更强模型；定期人工抽检 20 条校准（练习 2）             |
| prompt 对 eval 集过拟合          | 同一小集反复迭代 prompt                     | 保留 20% holdout 集不参与日常迭代，只在定版时跑                |
| 换 embedding 后指标全崩、没法比  | 报告没记元数据                              | 报告强制记录模型名/阈值/语料版本；跨模型比较只看排名不看绝对值 |
| 对生成内容做 snapshot 测试天天红 | 拿确定性工具测不确定层                      | 生成内容走 judge/指标；快照只给 mock 后的确定性层              |
| eval 跑一次就丢                  | 没把 eval 当资产                            | cases 与 records 入 git；改动必跑、回归必翻旧账                |

## 延伸练习

1. **降级链的确定性测试**：mock 实战06 的双超时/降级链三种场景（主模型超时→备模型接管→全挂→离线提示），纯逻辑断言。
2. **judge 的元评估**：你人工给 20 条输出打分，算 judge 与你的一致率（同分 ±1 内算一致），低于 80% 改 rubric 再测。
3. **模型对比报告**：同 eval 集跑两个模型，输出成本（token × 单价）× 质量（MRR / judge 平均分）二维表——选型争论的终点。
4. **holdout 集**：把评测集按 80/20 拆成迭代集与 holdout，日常只跑迭代集，验证两个集分数走势是否同步（过拟合检测）。

> 本篇练习的分步指导（思路 / 骨架代码 / 验收点 / 坑）见 [延伸练习指导/实战12-练习指导](M10-03-练习指导.md)。

## 原课程下一篇（查编号用）

React 推荐顺序以文首“学习导航”为准；下面保留原课程编号链路。

→ 第三系列开篇：**实战13 · 端侧 AI（Web AI）**——WebGPU + Transformers.js，浏览器内跑嵌入与向量检索，做出「数据不出本地」的隐私版 RAG。第三系列路线：13 端侧 AI → 14 LangGraph.js 编排 → 15 上下文工程与记忆 → 16 Prompt injection 防御。
