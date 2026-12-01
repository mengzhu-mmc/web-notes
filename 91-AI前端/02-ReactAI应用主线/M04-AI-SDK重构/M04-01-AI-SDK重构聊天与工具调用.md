# 实战02 · 用 AI SDK 重构聊天与工具调用

> 学习导航：**M04 · 主线 / AI SDK 重构**｜[回到学习路线](../../00-🌟索引.md)
> 阅读时机：对照手写实现理解 SDK 抽象
> 前置：[M03 · 手写流式聊天](../M03-手写流式聊天/M03-01-手写流式聊天.md)｜下一步：[M05 · 流式渲染与解析](../M05-流式渲染与解析/M05-01-AI输出的流式渲染与容错解析.md)

> 目标：用 [Vercel AI SDK](https://ai-sdk.dev)（v5）把 [实战01](../M03-手写流式聊天/M03-01-手写流式聊天.md) 的功能重做一遍，并加上实战01 没做到的：**工具调用**和**生成式 UI**。做完你能分清"哪些问题框架解决了、哪些还得自己来"，技术选型时心里有底。
> 更新时间：2026-11-06 ｜ 前置：完成实战01
> 本篇的原理深挖（线协议逐帧拆解、tool part 四态、自定义 Transport）集中在 [实战02-拓展内容](M04-02-拓展内容.md)，正文只保留动手主线。

## 为什么值得学 AI SDK

对照实战01 你手写的东西，看 AI SDK 替你做了哪些：

| 实战01 手写的 | AI SDK 对应 |
| --- | --- |
| `useChatStream` hook（状态机 + 中断 + 错误） | `useChat`（一个 hook 全包） |
| 自定义 SSE 事件协议 + `readSSE` 解析 | UIMessage Stream 协议（内置） |
| 手写 `AbortController` 停止 | `stop()` |
| 手写 retry（截断历史重发） | `regenerate()` |
| Function Calling 循环 | `tools` + `stopWhen: stepCountIs(n)`（自动多步；v4 的 `maxSteps` 已移除） |
| 工具结果渲染成组件 | message `parts` 直接渲染 React 组件 |

代价：引入一层抽象，出问题时必须能看懂它吐出的流。**所以先做实战01 再做本篇**。

安装（v5 大版本，API 与 v4 差异见文末坑表）：

```bash
# ★ 大版本必须锁死：ai 不锁会装到最新大版本（实测 ai@7 已发布），其 API 与本文的 v5 写法不保证兼容；
#   @ai-sdk/react@2、@ai-sdk/openai-compatible@1 是与 ai@5 同期发布的配套大版本
npm i ai@5 @ai-sdk/react@2 @ai-sdk/openai-compatible@1 zod
```

> [!NOTE]
> 环境变量：Next.js 项目约定写在**项目根目录** `.env.local`（格式同实战01 的 `.env`，一行一个 `KEY=value`）。区别于 Express 项目的一点：Next.js **自动加载** `.env.local`，不需要 dotenv，也不用 import。变量名沿用实战01 的三个（`OPENAI_BASE_URL` / `OPENAI_API_KEY` / `MODEL`）。`.gitignore` 已被 create-next-app 预置好排除规则，无需手动加。

## Step 1：最小可用版（30 行跑通）

后端（Next.js App Router；Express 适配见文末）：

```ts
// app/api/chat/route.ts
import { streamText, convertToModelMessages } from 'ai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'

const provider = createOpenAICompatible({
  name: 'deepseek',
  baseURL: process.env.OPENAI_BASE_URL!,   // 任何 OpenAI 兼容平台
  apiKey: process.env.OPENAI_API_KEY!,
})

export async function POST(req: Request) {
  const { messages } = await req.json()    // UIMessage[]（前端视角的消息）

  const result = streamText({
    model: provider(process.env.MODEL!),
    system: '你是一个简洁的前端技术助手，用中文回答。',
    messages: convertToModelMessages(messages), // UIMessage → ModelMessage
  })

  return result.toUIMessageStreamResponse()
}
```

前端：

```tsx
// app/page.tsx（或 Vite 里的任何组件）
'use client'
import { useChat } from '@ai-sdk/react'
import { DefaultChatTransport } from 'ai'

export default function Chat() {
  const { messages, sendMessage, status, stop, error, regenerate } = useChat({
    transport: new DefaultChatTransport({ api: '/api/chat' }),
  })

  return (
    <>
      {messages.map((m) => (
        <div key={m.id}>
          {m.parts.map((part, i) =>
            part.type === 'text' ? <p key={i}>{part.text}</p> : null,
          )}
        </div>
      ))}
      {/* status: 'submitted' | 'streaming' | 'ready' | 'error' —— 就是实战01 你手写的那套状态机 */}
      {status === 'error' && <button onClick={() => regenerate()}>重试</button>}
      {(status === 'submitted' || status === 'streaming') && <button onClick={stop}>停止</button>}
    </>
  )
}
```

**注意两个 v5 核心概念**（对照 [AI SDK 5 发布说明](https://vercel.com/blog/ai-sdk-5)）：

- **UIMessage / ModelMessage 分离**：前端消息（UIMessage，含 parts、id）和发给模型的消息（ModelMessage）是两种结构，`convertToModelMessages` 负责转换。实战01 里它们是同一个对象，一旦工具调用和生成式 UI 进来就会分叉。
- **消息是 `parts` 而不是一整段 text**：一条 AI 消息可以由「文本 + 工具调用 + 工具结果 + 文本」组成，渲染时逐 part 处理。

## Step 2：工具调用——让模型查真实数据

场景：用户问「北京今天适合穿什么」，模型自己不知道天气，但可以调用你提供的 `getWeather` 工具。

**后端**：定义工具 + `stopWhen`（模型调完工具还能继续推理，循环由 SDK 驱动——实战04 会手写这个循环）：

```ts
import { streamText, convertToModelMessages, tool, stepCountIs } from 'ai'
import { z } from 'zod'

const result = streamText({
  model: provider(process.env.MODEL!),
  messages: convertToModelMessages(messages),
  stopWhen: stepCountIs(5),   // 工具调用→结果→再推理，最多 5 步，防失控
                              // ★ v5 默认 stopWhen 是 stepCountIs(1)：不配它，工具调完一轮就停；
                              //   v4 的 maxSteps 在 v5 已移除，照旧教程写不报错但循环不生效

  tools: {
    getWeather: tool({
      description: '获取指定城市当前天气。当用户问题涉及真实天气时调用。',
      inputSchema: z.object({
        city: z.string().describe('城市名，如"北京"'),
      }),
      execute: async ({ city }) => {
        // 真实项目里换成天气 API；这里用假数据保证教程可跑
        const db: Record<string, { temp: number; condition: string }> = {
          北京: { temp: 12, condition: '晴' },
          上海: { temp: 18, condition: '多云' },
        }
        return db[city] ?? { temp: 20, condition: '未知城市，返回默认数据' }
      },
    }),
  },
})
```

要点：

- `description` 和 `.describe()` 是给**模型**看的，写清楚"什么时候该用、参数什么含义"，质量直接决定模型调用得对不对——这就是提示工程在工具上的应用（对照指南 §5）。
- `inputSchema` 用 zod 定义，SDK 自动转成 JSON Schema 下发，**模型返回的参数也会先过校验**，不合法直接报错而不是把脏数据带进你的业务代码。

## Step 3：前端渲染工具过程（生成式 UI 入门）

工具调用会折叠成消息里的一个 tool part：静态工具的 `part.type` 是 **`tool-` + 工具名**（如 `tool-getWeather`），调用进度在 **`part.state`** 字段上（`input-streaming` → `input-available` → `output-available` / `output-error`）。**直接渲染成组件**，而不是让模型把天气写成一段文字：

```tsx
function MessageParts({ message }: { message: UIMessage }) {
  return (
    <>
      {message.parts.map((part, i) => {
        switch (part.type) {
          case 'text':
            return <p key={i}>{part.text}</p>

          // part.type = "tool-" + 工具名；四态在 part.state 上（不是流帧的 tool-input-available）
          case 'tool-getWeather':
            switch (part.state) {
              case 'input-streaming':
              case 'input-available':
                return <div key={i}>正在查询天气…</div>   // 调用中
              case 'output-available':
                return <WeatherCard key={i} {...(part.output as { temp: number; condition: string })} />
              case 'output-error':
                return <div key={i}>查询失败：{part.errorText}</div>
              default:
                return null // approval-* 等审批相关态，本教程的工具用不到
            }

          default:
            return null // file / data-* 等 part 先忽略
        }
      })}
    </>
  )
}

const WeatherCard = ({ temp, condition }: { temp: number; condition: string }) => (
  <div className="rounded-lg border p-3">
    🌤 {condition} · {temp}°C
  </div>
)
```

这就是**生成式 UI**：模型决定"这里该出现一张卡片"，组件长什么样由你掌控。用户看到的是结构化信息而不是一段话，这是 AI 产品体验的分水岭。

## 深入理解：拆开 useChat 的黑盒（已移至拓展内容）

`useChat` 的**线协议逐帧拆解**（`tool-input-available` 这些帧长什么样、和实战01 手写协议的对应关系）与 **tool part 四态状态机**（每态该渲染什么 UI）收进了 [实战02-拓展内容](M04-02-拓展内容.md)——调试"卡片不出现 / 文本重复"时，第一站就是那里。

## Step 4：自定义数据——服务端主动推 UI 建议

不只是模型输出可以流式，**服务端代码也能往流里塞自定义事件**。典型用法：回答结束后推"猜你想问"：

```ts
// 后端：把 streamText 和自定义 data part 合并到一个流
import { createUIMessageStream, createUIMessageStreamResponse } from 'ai'

const stream = createUIMessageStream({
  execute: async ({ writer }) => {
    const result = streamText({ /* 同上 */ })
    writer.merge(result.toUIMessageStream())           // 模型的输出
    writer.write({
      type: 'data-suggestions',                        // data-* 前缀 = 自定义 part
      data: { items: ['上海呢？', '需要带伞吗？'] },
    })
  },
})

return createUIMessageStreamResponse({ stream })
```

```tsx
// 前端渲染分支节选（套回 useChat 的 parts.map switch）：part.type 就是 data-suggestions
case 'data-suggestions':
  return (
    <div key={i}>
      {part.data.items.map((s: string) => (
        <button key={s} onClick={() => sendMessage(s)}>{s}</button>
      ))}
    </div>
  )
```

## Step 5：补齐生产细节

对照实战01 的验收点逐个补上：

```tsx
const { messages, sendMessage, status, stop, error, regenerate, setMessages } =
  useChat({
    transport: new DefaultChatTransport({ api: '/api/chat' }),
    onFinish: ({ message, isAbort }) => {
      // 每条消息完成时持久化（存 localStorage / 调后端接口）
      // ★ v5 的 onFinish 收的是 options 对象（{ message, messages, isAbort, isError, … }），
      //   按旧教程写成 (message) => 会把整个对象存进历史
      if (!isAbort) saveToHistory(message)
    },
  })

// 恢复历史：setMessages(loadedMessages)
```

服务端侧，实战01 讲过的**代理层该做的事 AI SDK 不管**，仍然要自己做：

```ts
export async function POST(req: Request) {
  // 1. 鉴权：没登录直接 401
  // 2. 限流：AI SDK 不带限流，按实战01 的方式做
  // 3. 输入校验：messages 结构、长度上限
  const result = streamText({
    // 4. 成本控制：maxOutputTokens 限制输出长度
    maxOutputTokens: 2000,
    // 5. 中断传递：请求断开时停止上游生成
    abortSignal: req.signal,
  })
}
```

## Express / Vite 用户适配

AI SDK 文档默认 Next.js，但 `toUIMessageStreamResponse()` 返回标准 `Response`，任何 Node 框架都能接。Express 写法：

```ts
import { Readable } from 'node:stream'

app.post('/api/chat', async (req, res) => {
  const abort = new AbortController()
  req.on('close', () => abort.abort())   // 用户断开就中止上游——实战01 的结论在这同样成立，不传会继续烧 token
  const result = streamText({ /* 同上，记得传 abortSignal: abort.signal */ })
  const uiStream = result.toUIMessageStream()

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',           // nginx 缓冲是流式杀手（实战01 生产化清单里的结论照搬）
  })
  res.flushHeaders()                     // 实战01 同款：立刻把响应头发出去，前端第一时间建立读流
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000)   // SSE 注释行，防 15s+ 无数据被代理掐断（AI SDK 的解析器自动忽略非 data: 行）
  res.on('close', () => clearInterval(heartbeat))                        // 流结束/断开清掉，别攒定时器
  Readable.fromWeb(uiStream as any).pipe(res) // Web ReadableStream → Node 流
})
```

Vite 端不用改，`useChat` 走的还是 `/api/chat`。SSE 经手 Node Stream 的原理见 `07-Node/Node.js-Stream流与中间件机制.md`。

## 自定义 Transport（已移至拓展内容）

把 `useChat` 接到 Dify/Coze 等第三方平台：**后端转换**（推荐，密钥不出后端）与**前端自定义 Transport** 两条路线的实现骨架与选型表 → [实战02-拓展内容](M04-02-拓展内容.md)。

## v4 → v5 迁移坑表

网上大量教程还是 v4 写法，对着抄会报错：

| v4（旧教程常见） | v5（当前） |
| --- | --- |
| `const { input, handleSubmit, isLoading } = useChat()` | `sendMessage` / `status === 'streaming'`（input 自己管理） |
| `result.toDataStreamResponse()` | `result.toUIMessageStreamResponse()` |
| `message.content` | `message.parts`（UIMessage 已无 `content` 字段；取纯文本用 `parts.filter(p => p.type === 'text')`） |
| `streamText({ messages })` 直接传前端消息 | 先 `convertToModelMessages()` |
| `maxToolRoundtrips` / `maxSteps` | `stopWhen: stepCountIs(n)` |

## 常见坑

| 症状 | 原因 | 解法 |
| --- | --- | --- |
| 工具卡片不渲染 / switch 不命中 | part.type 是 `tool-工具名`（如 `tool-getWeather`），四态在 `part.state` 上，不是流帧名 `tool-input-available` | 按 `part.type === 'tool-getWeather'` + `part.state` 分支（Step 3） |
| 工具永不被调用 | `description` 太模糊 / 问题里没体现需要外部数据 | description 写清"什么时候用"；问题明确提"今天" |
| 自定义卡片停在 loading 不更新 | 只渲染了 input-available 一态 | 按四态状态机全量处理（拓展内容②） |
| 模型调了不存在的工具 | 网上抄的旧 API，v4 的 `functions` 写法 | 用 v5 `tools` + `tool()` |
| 流式在本地好好的，部署后变一次性 | 部署平台缓冲（同实战01） | 无服务器函数需开启流式返回（Vercel 默认支持）；检查代理 |
| zod 报版不兼容 | AI SDK v5 对 zod 大版本有要求 | 按官方文档装匹配的 zod 版本 |

## 延伸练习

1. 加第二个工具 `searchNotes`（传入关键词，返回假数据），观察模型如何在两个工具间选择。
2. 把 `getWeather` 的 `execute` 换成真实 API（如 wttr.in），处理请求失败——在 `execute` 里 throw，观察前端 part 变成 `output-error` 的过程。
3. 用 `streamObject` 生成结构化 JSON（表单预填场景），对比手写「JSON 解析 + 失败重试」的差异。
4. 用 `curl -N` 或 DevTools 看一次带工具调用的原始响应流，对照拓展内容①数一数完整帧序列，验证四态状态机的先后顺序。

> 本篇练习的分步指导（思路 / 骨架代码 / 验收点 / 坑）见 [延伸练习指导/实战02-练习指导](M04-03-练习指导.md)。

## 原课程下一篇（查编号用）

React 推荐顺序以文首“学习导航”为准；下面保留原课程编号链路。

→ [实战03：RAG 知识库问答](../M09-RAG知识库问答/M09-01-RAG知识库问答.md)：模型不知道你的私有知识，给它接一个可检索的「外挂大脑」。
