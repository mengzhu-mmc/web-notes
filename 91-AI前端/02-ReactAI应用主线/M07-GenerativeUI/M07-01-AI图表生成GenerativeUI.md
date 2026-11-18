# 实战09 · AI 图表生成：Generative UI 入门（Schema 约束 + 流式渲染）· 第二系列开篇

> 学习导航：**M07 · 主线 / Generative UI**｜[回到学习路线](../../00-🌟索引.md)
> 阅读时机：用受控 Schema 生成图表数据与 UI
> 前置：[M06 · 容错与弱网](../M06-容错与弱网/M06-01-容错降级与弱网策略.md)｜下一步：[M08 · React 业务内嵌 AI](../M08-React业务内嵌AI/M08-01-预览确认与状态一致性.md)

> 原理前置：[模型原理主线](../../01-基础认知与研发方法/M01-模型原理主线-从Token到前端工程决策.md)；可运行回归：[实验入口](../../配套实验/README.md)。
> 目标：做出「一句话 → AI 流式生成图表」的完整链路。重点不是图表本身，而是 Generative UI 的正确姿势——**AI 只输出受 Schema 约束的数据，像素由受控组件渲染**，两者之间只有一份 JSON 契约。
> 更新时间：2026-11-04 ｜ 前置：实战01（SSE 流式协议）、实战05（partial JSON 思路，本篇再用一次）
> 项目底座：`91-AI前端/ai-chart/`——server 是实战01 式流式聊天雏形（openai SDK + SSE），client 是 Vite + React 19 + React Compiler 脚手架，本篇从这份底座出发。
> 深入内容（为什么不直出 ECharts option、AI SDK useObject 对照、response_format 进阶、AI 生成代码的边界）在 [实战09-拓展内容](M07-02-拓展内容.md)，正文只留动手主线。

## 先想清楚：AI 输出的三档做法

让 AI「画图」有三档做法，边界完全不同：

| 做法                     | AI 输出                  | 前端做的事            | 问题                                                                   |
| ------------------------ | ------------------------ | --------------------- | ---------------------------------------------------------------------- |
| 直接生成 HTML / JSX 代码 | `<div>…</div>` 字符串    | innerHTML / eval      | 注入面失控、样式不可约束、没法渐进渲染（实战05 的 XSS 净化为什么存在） |
| 直接输出图表库配置       | ECharts option 全量 JSON | setOption             | option 几百个字段 AI 乱填；从此绑死图表库                              |
| **受控 Schema（本篇）**  | 自定义 ChartSpec JSON    | 校验 → 映射成受控组件 | 要花功夫设计 schema，换来边界清晰、渲染器随便换                        |

一句话定调：**Generative UI 的本质是「AI 出数据，组件出像素」，schema 是两者之间唯一的合同。** 合同越小，AI 越不容易越界；渲染器只认识合同、不认识 AI——哪天从手写 SVG 换成 ECharts、再换成 AntV，AI 侧一行不用动。

## Step 0：把底座跑通

server 已有 `/api/chat`（实战01 同款 SSE 骨架），开工前先修两处（都是高频坑，踩过才算学过）：

1. **SSE 事件以空行收尾**——每条 `data: …` 必须跟 `\n\n`。没有空行，浏览器把多行当成同一个事件的 payload，前端「什么都收不到」或黏成一坨。
2. **字段统一叫 `messages`**——对齐实战01 协议（底座里写成了 `message`），改完 `test-body.json` 可直接用于验收。

> 模型字段底座里已是正确的 `model: process.env.MODEL!`——如果看到 `mode:` 的旧写法（openai SDK 类型直接标红，硬跑会报 `model is required`），改成 `model:` 即可。

修完验收：

```bash
# ai-chart/server 目录下
curl -N -X POST http://localhost:3000/api/chat -H "Content-Type: application/json" -d @test-body.json
# 看到 data: {"type":"delta",...} 一条条、每条之间隔一个空行地蹦出来，底座就通了
```

装依赖（ai-chart 用 pnpm，client 与 server 各自装）：

```bash
cd ai-chart/server && pnpm add zod cors
cd ../client/web && pnpm add zod
```

> [!NOTE]
> 环境变量三件事：**文件**在 `server/.env`（`OPENAI_API_KEY` / `OPENAI_BASE_URL` / `MODEL` 三键，约定同系列 README）；**加载**靠代码顶部 `import 'dotenv/config'`（Node ≥ 20.6 也可用 `node --env-file=.env` 代替）；**安全**——`.gitignore` 必须包含 `.env`，密钥只住服务端，前端代码里永远不出现。

> [!NOTE]
> client 用的是 Vite 脚手架自带的 **React Compiler**（`vite.config.ts` 里 `babel({ presets: [reactCompilerPreset()] })`）。它自动做组件 memo 化，但**不救高频 setState**——本篇 delta 一秒几十个，Step 3 的节流照做，别指望编译器兜底。

## Step 1：定契约——ChartSpec

schema 先行。这是全篇唯一要「设计」的地方，也是 Generative UI 的全部功力所在：

```ts
// server/chart-spec.ts —— AI 与前端之间唯一的契约
import { z } from "zod";

export const ChartSpecSchema = z.object({
  type: z.enum(["bar", "line", "pie"]), // enum 收窄输出空间：AI 只能三选一；想加新图表就加分支（练习1）
  title: z.string().min(1),
  yLabel: z.string().optional(), // 纵轴单位（如「亿元」）；pie 没有轴，所以可省
  data: z
    .array(
      z.object({
        label: z.string(),
        value: z.number(), // 强制 number：模型若输出 "32"（字符串），校验直接拦下
      }),
    )
    .min(2), // 少于两个点不构成图；也顺带把「数据不足」逼进统一的错误路径
});

export type ChartSpec = z.infer<typeof ChartSpecSchema>;
```

设计理由三条（每条都是血泪）：

- **面积最小**：字段越少、取值越窄，模型越界概率越低。ECharts option 有几百个字段，ChartSpec 只有 4 个。
- **收窄取值**：`enum` 而不是自由字符串；`number` 而不是 `number | string`；`min(2)` 挡住退化输出。
- **不承载表现**：schema 里没有颜色、没有坐标配置——那是渲染器的事。合同只约定「画什么数据」，不约定「怎么画」。

client 侧放一份同形文件 `client/web/src/chart-spec.ts`（外加流式半成品类型）：

```ts
// client/web/src/chart-spec.ts —— 与 server/chart-spec.ts 保持同形（练习4 抽成共享包，消灭手工同步）
import { z } from "zod";

export const ChartSpecSchema = z.object({
  type: z.enum(["bar", "line", "pie"]),
  title: z.string().min(1),
  yLabel: z.string().optional(),
  data: z.array(z.object({ label: z.string(), value: z.number() })).min(2),
});
export type ChartSpec = z.infer<typeof ChartSpecSchema>;

// 流式过程中的「半成品」：每个字段都可能还没到，到多少渲染多少
export type PartialChart = {
  type?: ChartSpec["type"];
  title?: string;
  yLabel?: string;
  data?: ChartSpec["data"];
};
```

## Step 2：服务端 /api/chart——prompt 约束 + SSE 透传 + 终检

三段式：**prompt 里把 schema 用自然语言说清楚 → 流式透传 delta（协议原样复用实战01）→ 流结束做 zod 终检**。

````ts
// server/index.ts 追加
import cors from "cors";
import { ChartSpecSchema } from "./chart-spec";

app.use(cors()); // vite dev(5173) → node(3000) 跨源；SSE 接口同样受 CORS 管辖，别只想到普通接口

const CHART_SYSTEM_PROMPT = `你是图表数据生成器。根据用户描述输出一个 JSON 对象：
{"type":"bar|line|pie","title":"图表标题","yLabel":"纵轴单位","data":[{"label":"类目","value":数字}]}
规则：
- 只输出 JSON 本体：不要 markdown 代码围栏，不要任何解释文字
- value 一律是数字，不是字符串
- 数据不足以成图时，输出 {"type":"bar","title":"数据不足","data":[]}`;

app.post("/api/chart", async (req, res) => {
  const prompt =
    typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  if (!prompt) return res.status(400).json({ error: "prompt 必填" });

  writeSSEHeader(res); // 复用实战01 的响应头三件套
  const abort = new AbortController();
  req.on("close", () => abort.abort()); // 用户关页/点停止 → 掐断模型请求，不再白烧 token
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000); // 注释行心跳：防代理掐空闲连接

  let full = "";
  try {
    const stream = await client.chat.completions.create(
      {
        model: process.env.MODEL!,
        stream: true,
        messages: [
          { role: "system", content: CHART_SYSTEM_PROMPT },
          { role: "user", content: prompt },
        ],
      },
      { signal: abort.signal },
    );
    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta?.content ?? "";
      if (delta) {
        full += delta;
        res.write(
          `data: ${JSON.stringify({ type: "delta", content: delta })}\n\n`,
        );
      }
    }

    // 流结束先服务端终检：烂数据当场拦截，不放给前端
    const parsed = ChartSpecSchema.safeParse(JSON.parse(extractJson(full)));
    if (!parsed.success) {
      res.write(
        `data: ${JSON.stringify({ type: "error", message: "AI 返回的数据不符合图表格式，换个问法试试" })}\n\n`,
      );
    } else {
      // 协议演进点：done 不再带全文 content，而是带校验通过的 spec——终态即数据
      res.write(
        `data: ${JSON.stringify({ type: "done", spec: parsed.data })}\n\n`,
      );
    }
  } catch (err: any) {
    if (err.name !== "AbortError") {
      res.write(
        `data: ${JSON.stringify({ type: "error", message: err?.message ?? "模型调用失败" })}\n\n`,
      );
    }
  } finally {
    clearInterval(heartbeat);
    res.end();
  }
});

// 从模型回复里抠 JSON：剥围栏 + 截取第一个 { 到最后一个 }（模型偶尔无视「不要解释」的叮嘱）
function extractJson(text: string): string {
  const s = text.replace(/```(?:json)?/g, "").trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  return start >= 0 && end > start ? s.slice(start, end + 1) : s;
}
````

> [!NOTE]
> `response_format: { type: 'json_object' }` 可以把「输出 JSON」约束下沉到模型侧（多数 OpenAI 兼容接口支持；DeepSeek 还要求 prompt 里出现 "json" 字样才生效）。本篇主线用 prompt 约束 + 终检兜底，兼容所有兼容接口；进阶用法与兼容性见[拓展内容](M07-02-拓展内容.md)。

对照实战01 的 `/api/chat`，本路由只多了三件事：**system prompt 换成 schema 的自然语言版**、**多了 extractJson + zod 终检**、**done 事件从「全文」升级成「校验后的数据」**。SSE 传输层一行没变——又一次验证：产品形态在变，协议层稳定。

## Step 3：前端——增量解析 + 节流出图

前端要解决两个问题：**半截 JSON 怎么画**（实战05 的 partial 思路）和 **delta 太密怎么渲染**（节流）。

先写两个解析工具：

````ts
// client/web/src/json-utils.ts —— 教学版：够用即可；生产可换实战05 的 partial-json 方案或 AI SDK（拓展内容）

// 与服务端同款：剥围栏 + 截取 {…}。模型若在 JSON 前输出了解释文字，
// 流式阶段可能解析失败——保持上一帧即可，终态以服务端校验过的 done 为准
export function extractJson(text: string): string {
  const s = text.replace(/```(?:json)?/g, "").trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  return start >= 0 && end > start ? s.slice(start, end + 1) : s;
}

// 把流式截断的 JSON 补闭合：数一数没配对的 { [，按相反顺序补上；截断在字符串中间时先补引号
export function closeOpenBraces(text: string): string {
  const stack: string[] = [];
  let inString = false;
  let escape = false;
  for (const ch of text) {
    if (escape) {
      escape = false;
      continue;
    } // \" 的引号不算字符串边界
    if (ch === "\\") {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue; // 字符串里的括号不是结构
    if (ch === "{") stack.push("}");
    if (ch === "[") stack.push("]");
    if (ch === "}" || ch === "]") stack.pop();
  }
  return (inString ? text + '"' : text) + stack.reverse().join("");
}
````

```ts
// client/web/src/useChartStream.ts —— 流式收数 + 增量解析 + rAF 节流
import { useCallback, useRef, useState } from "react";
import { closeOpenBraces, extractJson } from "./json-utils";
import type { PartialChart } from "./chart-spec";

function tryParsePartial(raw: string): PartialChart | null {
  try {
    return JSON.parse(closeOpenBraces(extractJson(raw))) as PartialChart;
  } catch {
    return null; // 补完也解析不了 → 调用方保持上一帧，别清屏
  }
}

export function useChartStream() {
  const [spec, setSpec] = useState<PartialChart | null>(null);
  const [status, setStatus] = useState<"idle" | "streaming" | "done" | "error">(
    "idle",
  );
  const [errorMsg, setErrorMsg] = useState("");
  const rawRef = useRef(""); // 原始文本累积放 ref：高频追加不触发渲染
  const rafRef = useRef(0);

  const generate = useCallback(async (prompt: string) => {
    cancelAnimationFrame(rafRef.current); // 上一轮还没排上的渲染任务作废
    setStatus("streaming");
    setSpec(null);
    setErrorMsg("");
    rawRef.current = "";
    try {
      const res = await fetch("http://localhost:3000/api/chart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      if (!res.ok) {
        setErrorMsg(`请求失败：${res.status}`);
        return setStatus("error");
      }

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      const flush = () => {
        const next = tryParsePartial(rawRef.current);
        if (next) setSpec(next); // 解析失败保持上一帧
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        // SSE 事件以 \n\n 分隔；一次 read 可能带回多个事件、也可能只带回半个事件——
        // 按事件边界切，末段（可能不完整）留到下一轮
        const events = buf.split("\n\n");
        buf = events.pop()!;
        for (const evt of events) {
          if (!evt.startsWith("data: ")) continue; // ': ping' 心跳注释行天然被跳过
          const payload = JSON.parse(evt.slice(6));
          if (payload.type === "delta") {
            rawRef.current += payload.content;
            if (!rafRef.current) {
              // 节流：delta 一秒几十个，合并到每帧最多解析 + setState 一次
              rafRef.current = requestAnimationFrame(() => {
                rafRef.current = 0;
                flush();
              });
            }
          } else if (payload.type === "done") {
            setSpec(payload.spec); // 服务端 zod 校验过的终态，直接用，不再自己 parse
            setStatus("done");
          } else if (payload.type === "error") {
            setErrorMsg(payload.message);
            setStatus("error");
          }
        }
      }
    } catch (e: any) {
      setErrorMsg(e?.message ?? "网络错误");
      setStatus("error"); // 弱网的深水区在实战06
    }
  }, []);

  return { spec, status, errorMsg, generate };
}
```

> [!NOTE]
> 为什么不全量 `JSON.parse(raw)`？两个原因：半截 JSON 会 parse 失败，白白丢掉已到达的部分（标题、前几根柱子本可以先用）；`closeOpenBraces` 把截断点补闭合后再 parse，**每个字段到齐的瞬间就能上屏**——这就是「流式图表」体感的来源。

两个容易省略的细节（省了会疼）：

- **buf 按 `\n\n` 切分**：一次 `read()` 和一次事件不是一一对应的，TCP 分包不看你的协议。按事件边界切 + 末段缓存是 SSE 客户端的标准姿势；实战01 事件稀疏时不做也凑合，本篇事件密度高，必须做对。
- **解析失败保持上一帧**：`tryParsePartial` 返回 null 时不清 spec——对半截数据的正确反应是「多等一帧」，不是闪成空白。

## Step 4：手写 SVG 渲染器——「AI 出数据，组件出像素」

渲染器只认识 `PartialChart`，不知道数据从哪来。三种图一个 switch，骨架（标题/坐标轴）先画，数据到了再长：

```tsx
// client/web/src/ChartView.tsx
import type { PartialChart } from "./chart-spec";

const W = 560,
  H = 320,
  P = 40; // SVG 逻辑坐标：viewBox 负责自适应缩放，不用关心容器像素
const COLORS = [
  "#4f7cff",
  "#22c55e",
  "#f59e0b",
  "#ef4444",
  "#a855f7",
  "#14b8a6",
];

export function ChartView({ spec }: { spec: PartialChart | null }) {
  if (!spec?.type)
    return (
      <div style={{ height: 240, background: "#f1f5f9", borderRadius: 8 }} />
    ); // 骨架占位
  const data = spec.data ?? [];
  const inner = { x: P, y: P, w: W - P * 2, h: H - P * 2 };

  // 横向网格线 + 纵轴刻度，bar/line 共用
  const grid = (max: number) =>
    [0, 0.25, 0.5, 0.75, 1].map((t) => (
      <g key={t}>
        <line
          x1={inner.x}
          x2={inner.x + inner.w}
          y1={inner.y + inner.h * t}
          y2={inner.y + inner.h * t}
          stroke="#e2e8f0"
        />
        <text
          x={inner.x - 6}
          y={inner.y + inner.h * t + 4}
          textAnchor="end"
          fontSize={10}
        >
          {Math.round(max * (1 - t))}
        </text>
      </g>
    ));

  const title = (
    <text x={W / 2} y={18} textAnchor="middle" fontSize={14}>
      {spec.title}
    </text>
  );

  if (spec.type === "bar") {
    const max = Math.max(1, ...data.map((d) => d.value)); // 基线固定 0 防视觉夸大；兜底 1 防空数组得 -Infinity
    const bw = (inner.w / Math.max(data.length, 1)) * 0.6; // 柱宽 = 类目带宽 × 60%，留 40% 间隙
    return (
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={spec.title}>
        {title}
        {grid(max)}
        {data.map((d, i) => {
          const bh = (d.value / max) * inner.h;
          const x = inner.x + (inner.w / data.length) * (i + 0.2);
          return (
            <g key={d.label}>
              <rect
                x={x}
                y={inner.y + inner.h - bh}
                width={bw}
                height={bh}
                fill={COLORS[i % COLORS.length]}
              />
              <text
                x={x + bw / 2}
                y={inner.y + inner.h + 14}
                textAnchor="middle"
                fontSize={11}
              >
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
    );
  }

  if (spec.type === "line") {
    const max = Math.max(1, ...data.map((d) => d.value));
    const px = (i: number) =>
      inner.x + (data.length > 1 ? (inner.w / (data.length - 1)) * i : 0); // 只有一个点时落在原点
    const py = (v: number) => inner.y + inner.h - (v / max) * inner.h; // SVG 的 y 向下，值越大 y 越小
    return (
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={spec.title}>
        {title}
        {grid(max)}
        {data.length > 1 && (
          <polyline
            points={data.map((d, i) => `${px(i)},${py(d.value)}`).join(" ")}
            fill="none"
            stroke={COLORS[0]}
            strokeWidth={2}
          />
        )}
        {data.map((d, i) => (
          <circle
            key={i}
            cx={px(i)}
            cy={py(d.value)}
            r={3.5}
            fill={COLORS[0]}
          />
        ))}
        {data.map((d, i) => (
          <text
            key={d.label}
            x={px(i)}
            y={inner.y + inner.h + 14}
            textAnchor="middle"
            fontSize={11}
          >
            {d.label}
          </text>
        ))}
      </svg>
    );
  }

  // pie：累计角度逐片画扇形（第一条从 12 点方向开始）
  const total = data.reduce((s, d) => s + d.value, 0);
  const r = Math.min(W, H) / 2 - P;
  let acc = -Math.PI / 2;
  const pt = (a: number) =>
    `${W / 2 + r * Math.cos(a)},${H / 2 + r * Math.sin(a)}`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={spec.title}>
      {title}
      {total > 0 &&
        data.map((d, i) => {
          const a0 = acc;
          const a1 = (acc += (d.value / total) * Math.PI * 2);
          const large = a1 - a0 > Math.PI ? 1 : 0; // SVG 弧线的「大弧标志」：这段弧是否超过半圆
          return (
            <path
              key={d.label}
              d={`M ${W / 2} ${H / 2} L ${pt(a0)} A ${r} ${r} 0 ${large} 1 ${pt(a1)} Z`}
              fill={COLORS[i % COLORS.length]}
            />
          );
        })}
      {data.map((d, i) => (
        <text
          key={d.label}
          x={P}
          y={P + 16 + i * 16}
          fontSize={11}
          fill={COLORS[i % COLORS.length]}
        >
          {d.label} {total > 0 ? `${Math.round((d.value / total) * 100)}%` : ""}
        </text>
      ))}
    </svg>
  );
}
```

> [!NOTE]
> 安全边界（呼应实战05 的 XSS）：渲染全程只用 React 元素——`<text>{d.label}</text>` 里的字符串由 React 转义，label 哪怕是 `<script>` 也只是文字。危险的是 `dangerouslySetInnerHTML` 和 eval 这类「把 AI 输出当代码」的口子——**受控组件方案天然没有这个面**。

组装 `App.tsx`：

```tsx
// client/web/src/App.tsx
import { useState } from "react";
import { useChartStream } from "./useChartStream";
import { ChartView } from "./ChartView";

export default function App() {
  const [prompt, setPrompt] = useState("");
  const { spec, status, errorMsg, generate } = useChartStream();

  return (
    <main
      style={{ maxWidth: 640, margin: "40px auto", fontFamily: "sans-serif" }}
    >
      <h1>AI 图表</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          generate(prompt);
        }}
      >
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="例：四个季度营收（亿元）：Q1 32、Q2 41、Q3 38、Q4 55，画成柱状图"
          style={{ width: "100%", padding: 10, boxSizing: "border-box" }}
        />
      </form>
      {status === "error" && <p style={{ color: "crimson" }}>{errorMsg}</p>}
      {status === "streaming" && <p style={{ color: "#64748b" }}>生成中…</p>}
      <ChartView spec={spec} />
    </main>
  );
}
```

**验收清单**：

- 输入数据描述回车 → 标题/坐标轴**先**出现，柱子（折线点、扇形）**一根根长出来**
- 故意说「帮我画个没有数据的东西」→ 收到错误卡片（schema `min(2)` 的拒答路径）
- 生成中途关掉页面 → server 控制台无未捕获异常（`AbortController` 生效）

## 深入理解：为什么不直出 option、为什么不让 AI 写代码（已移至拓展内容）

- **ChartSpec → ECharts option 的完整适配层**（练习 2 的答案预告），以及「直接让 AI 出 option」的三宗罪：字段面太宽、绑死供应商、校验成本高；
- **AI SDK `useObject` 对照版**：本篇手写的分帧解析、补闭合、终态校验，SDK 一把全包——删代码清单在拓展内容；
- **response_format json_object / json_schema 进阶**与供应商兼容性；
- **什么时候才允许 AI 生成代码**（v0 / artifacts 的沙箱形态）——和本篇是两种产品边界。

## 常见坑

| 症状                                    | 原因                                                             | 解法                                                                         |
| --------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 前端一条事件都收不到 / 多个事件黏成一坨 | `data:` 行末尾没写 `\n\n`                                        | SSE 事件以空行结尾是协议要求；见 Step 0 修复清单第 2 条                      |
| API 报 `model is required`              | 参数写成了 `mode`                                                | TS 类型会标红，别压着类型错误硬跑                                            |
| parse 报错 / 图里混进 ``` 字样          | 模型输出了代码围栏或前后解释文字                                 | `extractJson`：剥围栏 + 截第一个 `{` 到最后一个 `}`                          |
| 图形 NaN / 飞出画布                     | 空数组或全 0 时 `Math.max(...values)` 得 `-Infinity`，除零出 NaN | `Math.max(1, ...values)` 兜底；比例尺函数里防 max===min                      |
| 单一数据占 100% 的饼图画不出来          | 弧的起点终点重合，SVG 画不出整圆                                 | 特判 `data.length === 1` 或占满 100% 时改用 `<circle>`                       |
| 流式过程一卡一卡                        | 每个 delta 都 parse + setState，一秒几十次                       | rAF 节流合并到每帧一次（React Compiler 不救高频 setState）                   |
| 控制台 CORS 报错 / fetch 失败           | vite(5173) → node(3000) 跨源                                     | server `app.use(cors())`；SSE 接口同样受 CORS 管辖                           |
| 生成到一半画面闪空白                    | 半截 JSON parse 失败后清了 spec                                  | `tryParsePartial` 返回 null 时保持上一帧                                     |
| value 成了字符串导致终检失败            | 模型没守「数字」约定                                             | prompt 强调 + zod `number` 拦截 + 错误卡片兜底；json_object 模式可进一步压制 |

## 延伸练习

1. **schema 多态**：把 ChartSpec 升级为 `z.discriminatedUnion`，加 `type: 'table'` 分支（`headers: string[]`、`rows: string[][]`），渲染成表格组件。体会 Generative UI 的扩展公式：**加一种 UI = schema 加一个分支 + 一个受控组件**。
2. **ECharts 适配层**：写 `specToOption(spec)` 纯函数，用 `echarts/core` 按需引入替换 ChartView 内部实现——schema 一行不动。验收：三种图换库重渲，契约零改动。
3. **useObject 重构**：服务端换 `streamObject`、前端换 `useObject`，删掉 json-utils.ts 和 useChartStream.ts，对照两版代码行数与职责清单。
4. **抽共享包**：pnpm workspace 建 `packages/shared`，两端引用同一份 ChartSpec，消灭「手工同步两份 schema」。

> 本篇练习的分步指导（思路 / 骨架代码 / 验收点 / 坑）见 [延伸练习指导/实战09-练习指导](M07-03-练习指导.md)。

## 原课程下一篇（查编号用）

React 推荐顺序以文首“学习导航”为准；下面保留原课程编号链路。

→ 实战10：**MCP**——把实战04 的自定义工具协议标准化：让本应用能「挂载」任意 MCP server 的工具（工具动态发现 + 审批流复用实战04）。第二系列路线：09 Generative UI（本篇）→ 10 MCP → 11 语音多模态 → 12 Eval。
