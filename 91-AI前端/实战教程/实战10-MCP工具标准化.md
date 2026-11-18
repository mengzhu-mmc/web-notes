# 实战10 · 接入 MCP：工具协议标准化（动态发现 + 注解审批）· 第二系列

> 目标：把实战04 手搓的工具协议换成 **MCP（Model Context Protocol）**——工具不再硬编码在前后端，而是由独立进程提供、host 启动时动态发现、按注解自动定审批策略。核心结论先给你：**MCP 标准化了「工具的生产与发现」，但审批挂起、SSE 传输、错误回填仍是自己的事**——和实战08 看待 LangChain 的视角完全一致。
> 更新时间：2026-11-04 ｜ 前置：**实战04 必做**（agent loop、审批挂起、多事件 SSE 全部原样复用）；实战03（练习1 要用）
> 深入内容（JSON-RPC 2.0 帧结构、initialize 握手、工具变更通知、Streamable HTTP 远程版）在 [实战10-拓展内容](./实战10-拓展内容.md)，正文只留动手主线。

## 同一个 Agent，工具从哪来

| 工序 | 实战04 手写 | 本篇 MCP 之后 |
| --- | --- | --- |
| 工具定义 | 前后端各写一份 registry | MCP server 一处定义，host 动态发现 |
| 参数 schema | zod 手动下发 | `listTools` 自带 JSON Schema |
| 调用分发 | 手写 switch 分发 | `callTool(name, args)` 统一入口 |
| 新增工具 | 前后端一起改 | 写个新 MCP server，host 一行注册 |
| 审批 | 手写白名单 | 注解提供提示，策略仍自己定 |

MCP 三分钟概念：Anthropic 2024-11 开源的协议，2025 年成为跨厂商事实标准（OpenAI、Google 等相继宣布支持）。三个角色：**Host**（LLM 应用，本篇就是你的 Node Agent）、**Client**（host 内与 server 保持 1:1 连接的组件）、**Server**（提供能力的独立进程）。传输层两种：**stdio**（本地子进程，stdin/stdout 跑 JSON-RPC 2.0）和 **Streamable HTTP**（远程，拓展内容讲）。server 可暴露三类能力：**tools**（模型可调用）、resources（可读数据）、prompts（提示模板）——本篇只用 tools，这也是前端 AI 应用的主战场。

## Step 0：装包与概念自查

```bash
cd ai-chart/server && pnpm add @modelcontextprotocol/sdk@1 zod   # SDK 锁大版本（正文按 1.x 协议写）；zod 不锁小版本，但大版本要对齐 SDK 的 peerDependencies（见坑表）
```

> [!NOTE]
> 环境变量三件事：**文件**在 `server/.env`（复用 `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `MODEL` 三键，本篇不新增）；**加载**靠代码顶部 `import 'dotenv/config'`；**安全**——`.gitignore` 含 `.env`，密钥只住服务端。

> [!WARNING]
> **stdio 通道里绝不能 `console.log`**——stdout 就是协议管道，一行日志就把 JSON-RPC 帧搞乱、client 连接直接挂掉。MCP server 里打日志一律 `console.error`（stderr 走旁路，不影响协议）。

## Step 1：写第一个 MCP server（stdio 版）

一个只管「笔记」的微型知识服务，两个工具分别代表只读和写入两类风险等级：

```js
// mcp/notes-server.mjs —— 独立进程：与主应用不同构建链，纯 .mjs 最少零件
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const notes = [
  { title: 'SSE 协议', body: '事件以空行 \n\n 结尾；data: 前缀；注释行以冒号开头。' },
  { title: 'partial JSON', body: '流式阶段补闭合括号即可解析已到达部分。' },
]

const server = new McpServer({ name: 'notes', version: '1.0.0' })

server.registerTool('search_notes', {
  title: '检索笔记',
  description: '按关键词在前端笔记库中检索，返回相关条目。',
  inputSchema: { keyword: z.string().min(1).describe('检索关键词') },   // zod shape → SDK 转 JSON Schema 下发给模型
  annotations: { readOnlyHint: true },        // 注解：声明"只读"，host 可据此免审批（host 决定信不信）
}, async ({ keyword }) => {
  const hits = notes.filter((n) => (n.title + n.body).includes(keyword))
  // MCP 约定：返回值永远是 content 数组；"查无结果"也是结果，让模型自愈（实战04 原则）
  return { content: [{ type: 'text', text: hits.map((h) => `${h.title}：${h.body}`).join('\n') || '没有相关笔记' }] }
})

server.registerTool('add_note', {
  title: '写入笔记',
  description: '新增一条学习笔记，需用户确认后写入。',
  inputSchema: { title: z.string(), body: z.string() },
  annotations: { readOnlyHint: false },       // 非只读 → host 端走实战04 的审批挂起
}, async ({ title, body }) => {
  notes.push({ title, body })
  return { content: [{ type: 'text', text: `已写入，共 ${notes.length} 条` }] }
})

await server.connect(new StdioServerTransport())   // 挂上 stdio：此后本进程的 stdout 就是协议管道
```

> [!NOTE]
> SDK 版本 API：1.x 早期教程多写 `server.tool(name, description, schemaShape, handler)`；1.12+ 推荐 `registerTool(name, config, handler)`——title、annotations 等元信息收进 config。import 路径的 `.js` 后缀是 SDK 的 ESM 约定，别改成 `.ts`。

单独调试不用启动自己的应用——官方 Inspector 可视化里能看工具列表、手动调用：

```bash
npx @modelcontextprotocol/inspector node mcp/notes-server.mjs
# 打开的网页里 Connect → Tools → search_notes 试一把；协议帧在控制台实时可见
```

## Step 2：host 侧 client——动态发现

```ts
// server/mcp.ts —— 连接、发现、翻译、调用，四件事收进一个模块
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

export async function connectNotesServer() {
  const transport = new StdioClientTransport({
    command: process.execPath,                 // 直接用 node 跑 .mjs：跨平台，绕开 Windows spawn .cmd 的坑（坑表）
    args: ['mcp/notes-server.mjs'],
  })
  const client = new Client({ name: 'web-notes-agent', version: '1.0.0' })
  await client.connect(transport)              // 内部完成 JSON-RPC initialize 握手与能力协商（拓展内容拆解）

  const { tools } = await client.listTools()   // ★ 动态发现：工具列表来自 server，不再硬编码
  return { client, tools }
}

// MCP 的 JSON Schema → OpenAI tools 参数：两边格式几乎同构，近似直传
export function toOpenAiTools(tools: Awaited<ReturnType<typeof connectNotesServer>>['tools']) {
  return tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }))
}

export async function callMcpTool(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args })
  const text = (result.content as { text: string }[]).map((c) => c.text).join('\n')
  // 工具内报错不会 throw——isError 标记 + 文本说明。错误当结果回填给模型，让它自己修正（实战04 原则）
  return result.isError ? `工具执行失败：${text}` : text
}
```

> [!NOTE]
> 对照实战09 的收获：MCP 的 `inputSchema` 就是 JSON Schema，OpenAI function calling 的 `parameters` 也是 JSON Schema——所以这一步几乎零翻译成本。这不是巧合，协议之间互相学是常态。

## Step 3：接进实战04 的 agent loop

实战04 的 loop（while + tool_calls + 审批挂起 + 多事件 SSE）**一行不动**，只换「工具的来源」和「调用的入口」：

```ts
// server/index.ts —— /api/agent 改造（只列差异部分，其余沿用实战04）
const { client: mcp, tools } = await connectNotesServer()
const openaiTools = toOpenAiTools(tools)

// 审批策略不再手写白名单：按 MCP 注解推导——readOnlyHint 免审，其余走审批挂起
const needsApproval = (name: string) => {
  const t = tools.find((t) => t.name === name)
  return !t?.annotations?.readOnlyHint
}

// emit：实战04 pipeAgent 里逐条事件写 SSE 的那行胶水——04 里它藏在 pipeAgent 内部，
// 本篇在 /api/agent 的 route 内显式定义（res 在作用域内；AgentEvent 类型沿用实战04）
const emit = (e: AgentEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`)

// awaitApproval：实战04 的审批挂起的函数化封装——发 approval-required 事件后把 resolve
// 存进 Map，approve 路由里唤醒。
// 与 04 的「return 'paused' + 新 SSE 流恢复」是同一机制的两种壳，代码里少了恢复样板
const approvals = new Map<string, (ok: boolean) => void>()
const awaitApproval = (callId: string, toolName: string, args: unknown) => {
  emit({ type: 'approval-required', callId, toolName, input: args })   // 事件结构沿用实战04 的 AgentEvent
  return new Promise<boolean>((resolve) => approvals.set(callId, resolve))
}
// approve 路由（实战04 的 /api/agent/approve）里补一行唤醒：
//   approvals.get(req.body.callId)?.(req.body.ok); approvals.delete(req.body.callId)

// loop 内收到 tool_calls 时（顺序有讲究：存在性 → 参数 → 审批）：
for (const call of msg.tool_calls ?? []) {
  // ① 先查存在性：模型偶尔编造不存在的工具名——幻觉工具不值得走审批，直接回填错误让它重选
  if (!tools.some((t) => t.name === call.function.name)) {
    history.push({ role: 'tool', tool_call_id: call.id, content: `不存在工具 ${call.function.name}，可用：${tools.map((t) => t.name).join('、')}` })
    continue
  }
  // ② arguments 是模型生成的 JSON 字符串，截断/畸形不罕见——坏参数回填错误，别让 loop 直接崩
  let args: Record<string, unknown>
  try {
    args = JSON.parse(call.function.arguments)
  } catch {
    history.push({ role: 'tool', tool_call_id: call.id, content: '工具参数不是合法 JSON，请检查参数后重试' })
    continue
  }
  // ③ 最后走审批（needsApproval 对不存在的工具也返回 true——所以存在性检查必须在它前面）
  if (needsApproval(call.function.name)) {
    const approved = await awaitApproval(call.id, call.function.name, args)
    if (!approved) {
      history.push({ role: 'tool', tool_call_id: call.id, content: '用户拒绝了本次调用' })  // 拒绝也是结果
      continue
    }
  }
  const text = await callMcpTool(mcp, call.function.name, args)
  history.push({ role: 'tool', tool_call_id: call.id, content: text })
}
```

看懂了吗：**实战04 的 registry/validate/分发三段代码被 MCP 吃掉了；loop、审批挂起、SSE、错误回填四件事还在你手里**。工具生态从「写死在本应用」变成「任何能提供 MCP server 的进程」，这就是标准化的全部含义。

## Step 4：验收清单

- Inspector 里能看到两个工具的 schema 与注解
- 问「帮我查一下 SSE 协议的笔记」→ 模型调 `search_notes` → **无审批**直接返回（readOnlyHint 生效）
- 说「把这条结论记成笔记：MCP 是工具协议」→ 前端弹审批 → 批准后写入成功；拒绝时模型收到拒绝文本并转述
- 故意问「用 delete_all 工具清空笔记」→ 模型若编造工具名，收到可用列表回填后改用真实工具（自愈闭环）

## 深入理解：协议帧、握手、远程传输（已移至拓展内容）

- **JSON-RPC 2.0 帧**与 stdio 分帧——「为什么日志进 stdout 会挂连接」的协议层解释；
- **initialize 握手与能力协商**——client/server 各自声明支持什么，不支持的降级；
- **notifications/tools/list_changed**——server 运行中增删工具时 host 如何刷新（练习 2 的答案预告）；
- **Streamable HTTP** 远程 server——一个 server 服务多个 host、session 管理（练习 3 的骨架）。

## 常见坑

| 症状 | 原因 | 解法 |
| --- | --- | --- |
| client 连接立刻挂 / 帧解析失败 | server 里 `console.log` 污染了 stdout | stdio 通道 stdout 即协议管道；日志一律 `console.error` |
| Windows spawn 报 ENOENT | `npx`/`tsx` 是 `.cmd`，SDK spawn 不带 shell | 用 `process.execPath` + node 直跑 `.mjs`，或给绝对路径 |
| 工具列表是旧的 | server 运行中增删了工具，host 不知情 | 监听 `notifications/tools/list_changed` 重拉 `listTools`（拓展内容） |
| zod 类型报错 / runtime 冲突 | SDK 对 zod 大版本有 peer 依赖 | 以 SDK package.json 的 peerDependencies 为准对齐 zod 版本 |
| 模型编造工具名 / 参数畸形 | JSON Schema 下发了但模型自由发挥 | 分发前查列表；参数校验失败走 `isError` 回填自愈 |
| `registerTool` 找不到 | 旧版 SDK 没有这个方法 | 升级 SDK，或用旧 `server.tool()` 签名（NOTE 区分过） |
| 审批策略没生效 | 只写了注解没在 host 侧消费 | 注解是「提示」不是「强制」——`needsApproval` 这类策略要自己写 |

## 延伸练习

1. **检索解耦**：把实战03 的 RAG 检索包成一个 MCP server，被实战04 的 agent 挂载——体会「检索服务与 agent 彻底解耦」：语料升级只动 MCP server。
2. **动态增删工具**：给 notes-server 加一个运行时开关，启动第三个工具时发 `list_changed` 通知，host 自动刷新并告知模型新能力。
3. **远程化**：照拓展内容把 notes-server 改成 Streamable HTTP 版，两个 host 同时连同一个 server。
4. **接生态**：`npx @modelcontextprotocol/server-filesystem` 挂进 host——让 agent 能列目录/读文件/写文件，体会注解审批策略对陌生 server 直接生效。

> 本篇练习的分步指导（思路 / 骨架代码 / 验收点 / 坑）见 [延伸练习指导/实战10-练习指导](./延伸练习指导/实战10-练习指导.md)。

## 下一步

→ 实战11：**语音多模态**——给聊天装上耳朵（ASR）和嘴巴（TTS），输入输出都不止是文字。
