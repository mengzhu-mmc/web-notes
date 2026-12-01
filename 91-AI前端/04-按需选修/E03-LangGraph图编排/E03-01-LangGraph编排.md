# 实战14 · LangGraph.js：从「链」到「图」的有状态编排 · 第三系列

> 学习导航：**E03 · 选修 / LangGraph 图编排**｜[回到学习路线](../../00-🌟索引.md)
> 阅读时机：需要有状态图、检查点与复杂恢复
> 前置：[A01 · Agent 工具与审批](../../03-Agent与工程进阶/A01-Agent工具与审批/A01-01-Agent工具调用与审批流.md)、[E02 · LangChain 重写 RAG](../E02-LangChain重写RAG/E02-01-LangChain重写RAG.md)｜下一步：没有固定下一篇；[回到学习路线](../../00-🌟索引.md)，按目标选而非顺着 E 编号全读

> 目标：把「带写工具 + 人工审批的 RAG Agent」（实战04 手写 loop + 实战08 LCEL 的合体场景）用 LangGraph.js 重构成一张**图**——状态集中定义、节点各管一段、条件边负责分支、`interrupt` 一行搞定审批挂起（04 手搓 Promise 挂起的正式解法）、checkpointer 让多轮状态可恢复。核心结论先给你：**链是「流程写死」，图是「状态驱动」——当分支与回环一多，图就是那个唯一还读得懂的抽象**。
> 更新时间：2026-11-04 ｜ 前置：实战04 必做（审批流对照）、实战08（LangChain 生态与 LCEL 对照）、实战03（检索复用）
> 深入内容（reducer 与并发更新、subgraph、time travel 调试、LangSmith 联动）在 [实战14-拓展内容](E03-02-拓展内容.md)。

## 三种编排的对照站位

| 维度 | 实战04 手写 loop | 实战08 LCEL | 本篇 StateGraph |
| --- | --- | --- | --- |
| 心智模型 | while 循环 + if | 一条管道 `.pipe()` | 状态 + 节点 + 边的图 |
| 分支 | if/else 散在循环里 | 无（管道不分叉） | 条件边，一等公民 |
| 状态 | 函数参数手递手 | 输入输出隐式传递 | **集中声明 + reducer 合并** |
| 审批挂起 | 手搓 Promise Map | 无 | `interrupt()` / `Command({ resume })` |
| 持久化 | 无（进程内存） | 无 | checkpointer（MemorySaver → Postgres） |

包地图（LangChain.js 1.x 生态，对照实战08）：`@langchain/langgraph`（图编排，本篇）、`@langchain/langgraph-checkpoint`（checkpointer 基座，随主包装入）、`@langchain/openai` + `zod`（复用实战08 的装法）。

## Step 0：装包与心智模型

```bash
cd ai-chart/server && pnpm add @langchain/langgraph@1 @langchain/openai@1 @langchain/core@1 zod
```

> [!NOTE]
> 环境变量三件事：**文件**在 `server/.env`，复用 `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `MODEL` 三键（检索复用实战08 时另需 `EMBED_*`）；**加载**依旧 `import 'dotenv/config'`；**安全**——`.gitignore` 含 `.env`，密钥只住服务端。

图的心智模型三句话：

1. **State 是唯一事实源**——节点只读 state、只返回增量，合并规则（reducer）全局声明一次；
2. **边决定下一步**——普通边固定走向，条件边按 state 返回节点名或 `END`；
3. **checkpointer 记住每一步**——每走完一个节点存一次快照，`thread_id` 串联一个会话的全部历史。

## Step 1：最小图——把 RAG 变成三个节点

```ts
// server/graph.ts —— 检索 → 判断 →（拒答 | 生成）的分支图
import { StateGraph, Annotation, START, END } from '@langchain/langgraph'
import { ChatOpenAI } from '@langchain/openai'
import { buildStore, retrieveWithFallback } from './lc-rag'   // 实战08 的统一出口（re-export 自 lc-build-index / lc-retrieve，见 08 的文件树 NOTE）

// 状态声明：每个字段的 reducer 说明「新值怎么和旧值合并」
const RagState = Annotation.Root({
  question: Annotation<string>({ reducer: (_, y) => y, default: () => '' }),   // 覆盖式：新值直接替换
  hits: Annotation<Hit[] | null>({ reducer: (_, y) => y, default: () => null }),
  answer: Annotation<string>({ reducer: (_, y) => y, default: () => '' }),
})
type Hit = { content: string; source: string; score: number }

const llm = new ChatOpenAI({ model: process.env.MODEL!, temperature: 0.3, configuration: { baseURL: process.env.OPENAI_BASE_URL, apiKey: process.env.OPENAI_API_KEY } })
const store = await buildStore(process.env.NOTES_DIR ?? '../web-notes')   // 与实战08 相同：启动时构建一次；NOTES_DIR 指向你的笔记目录

const retrieveNode = async (state: typeof RagState.State) => {
  const hits = await retrieveWithFallback(store, state.question)
  return { hits }                                        // ★ 节点只返回增量，框架负责合并进 state
}

const refuseNode = async () => ({
  answer: '知识库中没有找到相关内容，换个问法试试？',
})

const generateNode = async (state: typeof RagState.State) => {
  const context = state.hits!.map((h, i) => `[${i + 1}] ${h.source}\n${h.content}`).join('\n\n')
  const res = await llm.invoke([
    { role: 'system', content: '你是知识库问答助手，只依据参考资料回答，引用标注 [编号]；没有依据就明确说没有。' },
    { role: 'user', content: `<参考资料>\n${context}\n</参考资料>\n\n问题：${state.question}` },
  ])
  return { answer: String(res.content) }
}

// 条件边：按 state 决定去哪个节点
const routeByHits = (state: typeof RagState.State) => (state.hits && state.hits.length ? 'generate' : 'refuse')

export const ragGraph = new StateGraph(RagState)
  .addNode('retrieve', retrieveNode)
  .addNode('refuse', refuseNode)
  .addNode('generate', generateNode)
  .addEdge(START, 'retrieve')
  .addConditionalEdges('retrieve', routeByHits, ['generate', 'refuse'])   // 分支是一等公民，不再是 if 散在循环里
  .addEdge('generate', END)
  .addEdge('refuse', END)
  .compile()
```

跑一次：

```ts
const result = await ragGraph.invoke({ question: 'SSE 事件怎么分隔？' })
console.log(result.answer)
```

对照实战03/08：**流程的骨架从「代码顺序」变成了「图的声明」**——想在拒答后加一个「建议改写问题再检索」的回环，不用重排函数调用，加一条边就行（练习 1）。

## Step 2：checkpointer 与 thread——多轮状态恢复

```ts
import { MemorySaver } from '@langchain/langgraph'

const checkpointer = new MemorySaver()
// 同一张图换个 compile 参数：StateGraph 实例不能二次 .compile，把 Step 1 的构建链
// 原样复制过来（节点与边一行不变），只改结尾一行 ↓
export const ragGraph2 = new StateGraph(RagState)
  .addNode('retrieve', retrieveNode)
  .addNode('refuse', refuseNode)
  .addNode('generate', generateNode)
  .addEdge(START, 'retrieve')
  .addConditionalEdges('retrieve', routeByHits, ['generate', 'refuse'])
  .addEdge('generate', END)
  .addEdge('refuse', END)
  .compile({ checkpointer })

// 同一 thread 的每次 invoke 自动带上历史快照；state 里的 messages 类字段会累积（reducer 是 concat 时）
const config = { configurable: { thread_id: 'user-42-session-1' } }
await ragGraph2.invoke({ question: 'SSE 事件怎么分隔？' }, config)
await ragGraph2.invoke({ question: '那 heartbeat 又是什么？' }, config)   // 「那」能被理解，因为快照都在
```

> [!NOTE]
> `MemorySaver` 存进程内存——重启即丢（和实战03 的 `index.json` 之痛同款）。生产换 `@langchain/langgraph-checkpoint-postgres` 的 PostgresSaver，**接口不变，换一个构造参数**——这正是实战08 说的「向量库接口抽象」在编排层的重演。thread_id 是多租户的钥匙：一个用户一个线程，隔离状态（练习 3）。

## Step 3：interrupt——实战04 审批挂起的正式解法

加一个写工具节点，审批挂起从「手搓 Promise Map」变成一行：

```ts
import { interrupt, Command } from '@langchain/langgraph'
import { Annotation } from '@langchain/langgraph'

const AgentState = Annotation.Root({
  messages: Annotation<any[]>({ reducer: (x, y) => x.concat(y), default: () => [] }),  // 累积式：消息追加
  pendingWrite: Annotation<any>({ reducer: (_, y) => y, default: () => null }),
})

const writeNoteNode = async (state: typeof AgentState.State) => {
  // ★ 挂起：图在这里停住，把 {tool, args} 交给宿主；graph.invoke 直接返回（带 interrupt 元信息）
  const approved = interrupt({ tool: 'add_note', args: state.pendingWrite })
  if (!approved) {
    return { messages: [{ role: 'tool', content: '用户拒绝了本次写入' }] }   // 拒绝也是结果（实战04 原则）
  }
  return { messages: [{ role: 'tool', content: `已写入：${state.pendingWrite.title}` }] }
}

// 讲义省略：agentGraph = 在 Step 1 的构建链上加 writeNote 节点（addNode）和对应条件边
// （完整接线见拓展内容），结尾 compile 换成 ↓ —— 注意 compile 前必须挂着 builder 实例，
// `/* 注释 */ .compile()` 是语法错误，别照抄成那样
const agentGraph = builder.compile({ checkpointer: new MemorySaver() })

// ——宿主侧（server/index.ts）——
// 第一次调用：走到 write_note 时 interrupt，返回值里带着挂起信息
const config = { configurable: { thread_id: 's1' } }
const r1 = await agentGraph.invoke({ /* … */ pendingWrite: { title: 'MCP 是工具协议' } }, config)
const calls = r1.__interrupt__                       // SDK 把挂起请求放在这里（结构以版本为准，console.dir 看一眼）
// 发给前端审批 UI（复用实战04 的 approval_request 事件）

// 用户批准后：resume 同一 thread，图从 write_note 的挂起点继续——不是重跑！
await agentGraph.invoke(new Command({ resume: true }), config)
```

对照实战08 练习 2 的手搓版：**挂起、状态保存、恢复执行三件事被 `interrupt` + checkpointer 包掉**；你的 `Promise Map`、`callId` 关联、断线清理全部消失。框架包掉的是「有状态中断」的机制，审批 UI 与策略（哪些工具要审）依旧你的事。

## Step 4：接 SSE——节点级事件流

`stream` 以「节点完成」为单位吐出增量，接实战01 的 SSE 协议只做一层翻译：

```ts
app.post('/api/agent-graph', async (req, res) => {
  writeSSEHeader(res)
  const abort = new AbortController()
  req.on('close', () => abort.abort())   // ★ 用户断开就中止图——不传 signal 的话连接断了图还在跑，token 照烧
  const config = { configurable: { thread_id: req.body.threadId } }
  const stream = await agentGraph.stream(req.body.input, { ...config, streamMode: 'updates', signal: abort.signal })
  for await (const update of stream) {
    // LangGraph 的中断以 __interrupt__ 特殊键混在 updates 里：它不是真实节点，
    // 先拦截处理（否则 Object.entries 会先发一条 node='__interrupt__'，前端时间线多出幽灵节点）
    if (update.__interrupt__) {
      // 挂起信息原样透传：前端审批 UI（实战04 的 approval_required）按 interrupts 渲染
      res.write(`data: ${JSON.stringify({ type: 'approval_request', interrupts: update.__interrupt__ })}\n\n`)
      continue
    }
    // 节点完成即发事件：前端时间线（实战04 的 AgentEvent）天然对上
    const [node, patch] = Object.entries(update)[0]
    res.write(`data: ${JSON.stringify({ type: 'node', node, state: patch })}\n\n`)
  }
  res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`)
  res.end()
})
```

**验收清单**：

- 问答走 retrieve →（拒答 | generate）两条路都通；拒答问题不进 LLM
- 同 thread_id 第二次提问能理解「那…」指代；换 thread_id 互不串
- 触发写工具 → 图停在中断点 → 前端审批 → 批准后从挂起点继续（console 日志确认 retrieve 没有重跑）
- 重启进程 → MemorySaver 的 thread 丢失（预期行为），练习 3 换 Postgres 后恢复

## 深入理解：reducer、subgraph、time travel（已移至拓展内容）

- **reducer 是图的灵魂**——覆盖式 vs 累积式的选择，并发节点同时写一个字段怎么办；
- **subgraph**——把本篇的 RAG 图当「节点」嵌进更大的图（多 Agent 的正确姿势）；
- **time travel**——checkpointer 的快照序列支持「回到第 3 步换个输入重跑」，调试利器；
- **LangSmith 联动**——图的每步自动进 trace，比 LCEL 更细。

## 常见坑

| 症状 | 原因 | 解法 |
| --- | --- | --- |
| invoke 报缺 thread_id | 配了 checkpointer 就必须带 | config 里永远带 `configurable.thread_id`（Session 多轮的钥匙） |
| 节点里改的字段丢了 | 返回的不是 state 增量 / reducer 写错 | 节点**只返回增量对象**；reducer 声明与字段类型对齐 |
| messages 历史不累积 | reducer 用了覆盖式 | 消息类字段用 `(x, y) => x.concat(y)`，覆盖式只给单值字段 |
| interrupt 后重跑全图 | resume 没带原 thread_id / 用了新 checkpointer | resume 必须**同 thread 同 checkpointer**，快照才找得到挂起点 |
| 重启后状态全丢 | MemorySaver 在内存 | 生产 PostgresSaver / SQLiteSaver，接口不变 |
| 条件边返回值无效 | 返回了不存在的节点名 | 返回值必须 ∈ `addConditionalEdges` 第三参列表 ∪ `{END}` |
| 并发节点写同字段互踩 | 两个节点同时 update 一个覆盖式字段 | 拓展内容：要么改累积式，要么串行化（边决定） |
| 模型调用没流式 | generate 里用了 `invoke` | 节点内用 `llm.stream`/LCEL `.stream()`，配 streamEvents（练习 4） |

## 延伸练习

1. **拒答回环**：refuse 后接一个 rewrite 节点改写问题并回到 retrieve，最多两轮（state 加轮次计数防死循环）。
2. **interrupt 双工具**：两个写工具各自 interrupt，审批 UI 按 tool 渲染不同文案——验证挂起点的可重入。
3. **Postgres checkpointer**：MemorySaver 换 PostgresSaver，重启后同 thread 继续；体会「接口不变换构造参数」。
4. **token 级流式**：generate 节点内用 LCEL `.stream()`，外层用 `streamEvents` 捕获 token，SSE 协议补一个 `delta` 事件——把实战01 的打字机效果还给图。

> 本篇练习的分步指导（思路 / 骨架代码 / 验收点 / 坑）见 [延伸练习指导/实战14-练习指导](E03-03-练习指导.md)。

## 原课程下一篇（查编号用）

React 推荐顺序以文首“学习导航”为准；下面保留原课程编号链路。

→ 实战15：**上下文工程与记忆**——用 14 的 checkpointer 当会话记忆的地基，再往上盖摘要压缩与跨会话长期记忆。
