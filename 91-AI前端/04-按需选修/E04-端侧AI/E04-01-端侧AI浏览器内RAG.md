# 实战13 · 端侧 AI：浏览器内跑 RAG（Transformers.js + WebGPU）· 第三系列开篇

> 学习导航：**E04 · 选修 / 端侧 AI**｜[回到学习路线](../../00-🌟索引.md)
> 阅读时机：需要浏览器计算、隐私边界与离线能力
> 前置：[M09 · RAG 知识库问答](../../02-ReactAI应用主线/M09-RAG知识库问答/M09-01-RAG知识库问答.md)、[M10 · Eval 质量评估](../../02-ReactAI应用主线/M10-Eval质量评估/M10-01-Eval质量评估.md)｜下一步：没有固定下一篇；[回到学习路线](../../00-🌟索引.md)，按目标选而非顺着 E 编号全读

> 目标：把实战03 的 RAG 搬进浏览器——切片、Embedding、向量检索全部在端侧跑（Transformers.js，WebGPU 加速），语料文件**永不出浏览器**；只有你亲眼确认过的检索结果（context 白名单）才会发给服务端 LLM 生成。核心结论先给你：**端侧不是噱头，是把「隐私边界」从服务器挪到设备**——企业内网、医疗、法务场景里这是能不能上线的分界线。
> 更新时间：2026-11-04 ｜ 前置：实战03 必做（切片/检索/拒答逻辑处处对照）、实战01（SSE 生成链路复用）、实战09（Worker 里的流式解析思想）
> 深入内容（WebGPU vs WASM 性能、模型量化、IndexedDB 持久化、模型选型清单）在 [实战13-拓展内容](E04-02-拓展内容.md)，正文只留动手主线。

## 同一个 RAG，数据在哪算

| 工序 | 实战03（服务器 RAG） | 实战13（端侧 RAG，本篇） |
| --- | --- | --- |
| 切片 | Node 脚本 | 浏览器 JS（同一套逻辑） |
| Embedding | 服务器调 API（付费 + 语料上传） | 浏览器内跑模型（免费 + 语料不出设备） |
| 存储 | `index.json` 落盘 | 内存数组（练习 2 → IndexedDB） |
| 检索 | 服务器余弦相似度 | 浏览器内点积（数学一样） |
| 生成 | 服务器 LLM | 服务器 LLM，**但只发白名单 context** |

隐私边界的精确表述：主线版里，**语料全文与向量永不出浏览器**；离开设备的只有两样——公开的模型参数（首次下载）和你在 UI 里亲眼看到的那几条检索结果。要做到「连 context 都不出设备」，接 WebLLM 全端侧生成（练习 4）。

## Step 0：装包与环境自检

```bash
cd ai-chart/client/web && pnpm add @huggingface/transformers@3   # 锁 @3：正文按 v3 API 写（4.x 已发布、未实测兼容，包名演变见下方 NOTE）
```

> [!NOTE]
> 包名演变：老教程里的 `@xenova/transformers` 是 2.x；v3 起改名为 `@huggingface/transformers`（新增 WebGPU 支持），import 路径以 v3 为准。它底层是 ONNX Runtime Web——模型是 ONNX 格式，不是 PyTorch 原版。

先自检 WebGPU（决定后面走哪条推理后端）：

```ts
// 浏览器控制台直接跑
console.log('WebGPU:', 'gpu' in navigator)   // Chrome 113+ / Edge 支持；Firefox 部分版本未开
```

> [!NOTE]
> 环境变量三件事：**文件**在 `server/.env`——本篇前端不需要任何密钥（模型公开下载、嵌入免费），服务端只沿用 `OPENAI_*` 三件套做生成；**加载**依旧 `import 'dotenv/config'`；**安全**——因为语料不出浏览器，服务端连语料都接触不到，`.env` 里没有新增敏感面。

> [!WARNING]
> 国内网络从 HuggingFace CDN 拉模型大概率超时。在创建 pipeline 前设置镜像（GitHub 生态常用的 hf-mirror）：`env.remoteHost = 'https://hf-mirror.com'`。首次下载模型约 100-300MB，之后浏览器 Cache API 缓存、秒开——**这个「第一次很慢」不是代码问题，是模型分发**，跟用户要提前说清。

## Step 1：选语料 → 切片

```tsx
// client/web/src/slice.ts —— 实战03 的 splitWithOverlap 浏览器版（逻辑一致，零服务器）
export function splitWithOverlap(text: string, size = 500, overlap = 50): string[] {
  const chunks: string[] = []
  for (let i = 0; i < text.length; i += size - overlap) {
    chunks.push(text.slice(i, i + size))
    if (i + size >= text.length) break
  }
  return chunks.filter((c) => c.trim().length > 20)   // 太碎的尾巴没有检索价值
}
```

选文件用 `<input type="file" multiple accept=".md,.txt">` 读本地文件（`await file.text()`——是 **`File.text()`**，返回 Promise；`FileReader` 没有这个方法，别写混）——**注意浏览器拿到的语料也不会进任何服务器日志**。要整目录就用 `showDirectoryPicker()`（Chrome 系），降级方案是 `webkitdirectory` 属性（拓展内容）。

## Step 2：模型搬进 Worker——嵌入在后台线程跑

批量嵌入 100 个切片在 WASM 上要数秒，放主线程必然卡死 UI——**进 Web Worker 不是优化项，是必选项**：

```ts
// client/web/src/embed.worker.ts —— 模型、向量库、检索全部住在这里
import { pipeline, env } from '@huggingface/transformers'

env.remoteHost = 'https://hf-mirror.com'          // 国内镜像（见 Step 0 WARNING）

let extractor: Awaited<ReturnType<typeof pipeline>> | null = null
type Chunk = { file: string; text: string; vec: Float32Array }
const store: Chunk[] = []

async function getExtractor() {
  if (!extractor) {
    // device: WebGPU 优先，异常回落 WASM——不同显卡/驱动对算子的支持参差，回落比报错体面。
    // ★ `'gpu' in navigator` 只说明浏览器支持 WebGPU，不保证 pipeline() 初始化成功
    //   （算子不支持、驱动异常都可能在初始化时抛）——所以必须有 catch 回落，光靠布尔判断兜不住
    // ★ dtype 必须跟 device 一起切：e5-small fp32 ≈ 470MB（WASM 上慢到不可用），q8 ≈ 118MB；
    //   而 WebGPU 对 q8 量化算子支持参差（见拓展表）——所以 WebGPU 配 fp32、WASM 配 q8
    const makePipeline = (device: 'webgpu' | 'wasm', dtype: 'fp32' | 'q8') =>
      pipeline('feature-extraction', 'Xenova/multilingual-e5-small', {
        device,
        dtype,
        progress_callback: (p: any) =>
          postMessage({ type: 'progress', stage: 'download', data: p }),   // 模型下载进度给 UI 画条
      })
    extractor = await ('gpu' in navigator
      ? makePipeline('webgpu', 'fp32').catch(() => makePipeline('wasm', 'q8'))   // 回落会重新下载 q8 模型（体积更小），UI 进度条照常走
      : makePipeline('wasm', 'q8'))
  }
  return extractor
}

// multilingual-e5 约定：查询加 "query: " 前缀、文档加 "passage: " 前缀——不加，召回率显著劣化（坑表）
async function embed(text: string, kind: 'query' | 'passage') {
  const e = await getExtractor()
  const out = await e(`${kind}: ${text}`, { pooling: 'mean', normalize: true })  // mean pooling + 归一化成单位向量
  return out.data as Float32Array                                                                  // 384 维
}

onmessage = async ({ data: msg }) => {
  if (msg.type === 'index') {
    for (let i = 0; i < msg.chunks.length; i++) {
      const c = msg.chunks[i]
      store.push({ ...c, vec: await embed(c.text, 'passage') })
      postMessage({ type: 'progress', stage: 'embed', done: i + 1, total: msg.chunks.length })
    }
    postMessage({ type: 'indexed', total: store.length })
  }
  if (msg.type === 'query') {
    const qv = await embed(msg.question, 'query')
    // 向量已归一化：余弦相似度 = 点积，省掉两次模长开方（实战03 的 cosine 全量版在这里降级成点积）
    // ★ 回主线程只带 {file, text, score}，不带 vec——postMessage 会结构化克隆整个向量，
    //   大库一次检索就是几 MB 的白拷贝，主线程拿它也没用
    const hits = store
      .map((c) => ({ file: c.file, text: c.text, score: c.vec.reduce((s, v, j) => s + v * qv[j], 0) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
    postMessage({ type: 'hits', hits: hits.filter((h) => h.score > 0.35) })  // 阈值沿用 03 的量级——换模型要重校准（实战12）
  }
}
```

```ts
// client/web/src/useLocalRag.ts —— 主线程只做调度与 UI
import { useRef } from 'react'

export function useLocalRag() {
  const workerRef = useRef<Worker | null>(null)   // React 19 起 useRef 必须传初始值（无参重载已移除）
  // 回调登记表 + onmessage 只挂一次：每次调用重设 w.onmessage 会互相顶掉——
  // 先 indexFiles 再 search，索引进度的回调就被检索回调覆盖，下载条卡死
  const handlers = useRef<{ progress?: (p: any) => void; hits?: (h: any[]) => void }>({})

  const ensureWorker = () => {
    if (workerRef.current) return workerRef.current
    const w = new Worker(new URL('./embed.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e) => {
      const d = e.data
      if (d.type === 'progress' || d.type === 'indexed') handlers.current.progress?.(d)   // 下载/嵌入进度
      if (d.type === 'hits') handlers.current.hits?.(d.hits)                             // 检索结果
    }
    return (workerRef.current = w)
  }

  const indexFiles = (chunks: { file: string; text: string }[], onProgress: (p: any) => void) => {
    handlers.current.progress = onProgress
    ensureWorker().postMessage({ type: 'index', chunks })
  }
  const search = (question: string, onHits: (hits: any[]) => void) => {
    handlers.current.hits = onHits
    ensureWorker().postMessage({ type: 'query', question })
  }
  return { indexFiles, search }
}
```

> [!NOTE]
> `new Worker(new URL('./embed.worker.ts', import.meta.url))` 是 Vite 的 Worker 写法——`type: 'module'` 让 Worker 里能用 import。Worker 里不能用 DOM（没有 document/window），transformers.js 纯计算，正好。**为什么模型不下载进 node_modules 离线打包？** 也可以（`env.allowLocalModels` + public 目录放 ONNX），代价是构建产物暴涨几百 MB——按需 CDN + 浏览器缓存通常更优，权衡见拓展内容。

## Step 3：生成——context 白名单与隐私审计面板

检索结果先展示给用户，用户「放行」后才发给服务端 LLM——把隐私决定权做成 UI：

```tsx
// ChatUI 片段：检索命中 → 审计面板 → 放行后才调 SSE
const onHits = (hits: Hit[]) => {
  setPending(hits)                       // 不自动发送！先进审计面板
}

// 面板列出每条命中（来源文件 + 前 80 字），按钮「发送这 2 条给模型」
const release = async () => {
  const context = pending.map((h, i) => `[${i + 1}] ${h.file}\n${h.text}`).join('\n\n')
  send(`${prompt}\n\n参考资料（仅限以下内容，禁止编造）：\n${context}`)   // 复用实战01 的 SSE send
}
```

这就是本篇的架构要点：**「哪些数据可以离开设备」成为用户可见、可点头的操作**——对比实战03 全文语料直接上传索引，隐私边界从「信任服务器」变成「信任自己的眼睛」。企业场景里这个面板就是合规证据。

**验收清单**：

- 选入本仓库几个 `.md` → 进度条两段（模型下载 → 嵌入）→ 断网重试问题，检索照常工作（纯端侧）
- 问「SSE 事件怎么分隔」→ 命中网络篇切片，审计面板放行 → 服务端生成带引用的回答
- 问一个语料里没有的问题 → 阈值拒答触发（检索层就拦下，LLM 根本收不到）
- DevTools Network 面板：全程没有语料全文出站（只有模型下载与 SSE 生成请求）

## 深入理解：后端、量化与持久化（已移至拓展内容）

- **WebGPU vs WASM 差多少**——嵌入吞吐实测口径与 `dtype` 的关系；
- **模型选型清单**——多语言/中文嵌入在 ONNX 生态的可用清单与维度/体积对照；
- **IndexedDB 持久化索引**——向量与切片落库，刷新免重算（练习 2 骨架）；
- **模型分发的两条路**——CDN 按需 + Cache API vs 打包进产物，各自适用场景。

## 常见坑

| 症状 | 原因 | 解法 |
| --- | --- | --- |
| 模型下载卡死 / 超时 | HuggingFace CDN 国内不可达 | `env.remoteHost = 'https://hf-mirror.com'`（Step 0） |
| 检索质量明显差于实战03 | multilingual-e5 少了 `query:` / `passage:` 前缀 | e5 系列按前缀区分意图，两处都要加（Step 2） |
| 嵌入时页面卡死几秒 | pipeline 跑在主线程 | 搬进 Web Worker（本篇主线做法，不是可选项） |
| WebGPU 报错 / 黑屏 | 驱动/浏览器不支持某算子 | try/catch 回落 `device: 'wasm'`；`dtype: 'fp32'` 比 q8 兼容性好 |
| 刷新后要重新嵌入几分钟 | 内存向量库不落盘 | 练习 2 的 IndexedDB；索引键要含语料指纹（文件改动即失效） |
| 阈值 0.35 全部拒答 | 换了嵌入模型，分数分布变了 | 每换模型重跑实战12 的检索 eval 重校准——阈值是模型属性不是常量 |
| `showDirectoryPicker` 报错 | Firefox/Safari 未实现 | 降级 `<input webkitdirectory>`；两者 API 形状不同要适配 |
| Float32Array 比较 `===` 永假 | TypedArray 是引用 | 逐元素点积（Step 2 写法）；别想用 JSON 序列化比较 |

## 延伸练习

1. **批处理吞吐**：嵌入改成 8 条一批并发（`Promise.all` 分桶），对比单条串行的总耗时——Worker 里也能并发。
2. **IndexedDB 持久化**：向量 + 切片 + 语料指纹落库，二次进入免重算；文件变更时按指纹失效重建。
3. **混合检索**：关键词包含匹配与向量分数做 RRF 融合（实战03 拓展的 RRF 思想端侧复刻），对「精确术语」类问题召回显著提升。
4. **全端侧生成（WebLLM）**：`@mlc-ai/web-llm` 在浏览器内跑 1-3B 小模型，做到连 context 都不出设备——记录下载体积、首 token 延迟与质量代价，给出「什么场景值得全端侧」的判断。

> 本篇练习的分步指导（思路 / 骨架代码 / 验收点 / 坑）见 [延伸练习指导/实战13-练习指导](E04-03-练习指导.md)。

## 原课程下一篇（查编号用）

React 推荐顺序以文首“学习导航”为准；下面保留原课程编号链路。

→ 实战14：**LangGraph.js**——从「链」到「图」的有状态编排：StateGraph、条件边、checkpointer，以及实战04 审批挂起的正式解法 `interrupt`。
