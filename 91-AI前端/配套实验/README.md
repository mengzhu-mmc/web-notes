# AI 原理与 React 状态实验

> 学习导航：**C01 · 配套实验**｜[回到学习路线](../00-🌟索引.md)
> 阅读时机：与 M01 同步跑 token/数值实验；协议/状态回归贯穿主线，联网探测到 M06 后再按需做
> 前置：[M01 · 模型原理](../01-基础认知与研发方法/M01-模型原理主线-从Token到前端工程决策.md)｜下一步：完成当前实验后返回对应主文；不是单独的必修章节

> 更新时间：2026-11-18。
> 原理入口：[从 Token 到前端工程决策](../01-基础认知与研发方法/M01-模型原理主线-从Token到前端工程决策.md)。本目录提供可运行代码，不只是伪代码；真实模型探测仍是显式选修。

## 环境与运行

在仓库根目录执行，Node >=20；开发依赖按根锁文件安装。`js-tiktoken@1.0.21` 只用于学习/验证，不引入浏览器业务构建。

```bash
npm ci --ignore-scripts
npm run test:ai
npm run lab:tokens
npm run lab:mechanics
```

运行器先对本目录执行严格 TypeScript 类型检查，再临时编译到同目录 `.generated-*`，最后自动清理。默认测试与前两个实验没有模型 API 请求，不读取 `.env`，也不下载模型权重。依赖安装本身需要网络/缓存；tokenizer 所需数据来自安装的包。

## 实验 1 · Token、字符与预算

源码：[token-budget.ts](token-budget.ts)。默认使用真实 `o200k_base`，测试另覆盖 `cl100k_base`。包含中文、英文、代码、JSON、emoji/组合字符与序列化差异。

输出字段：编码名、UTF-16单位、code point、UTF-8字节、token数、token ID、还原校验。

验收：解释这些口径为何不同；说明文本计数与服务商 chat template / 工具序列化 / usage 的差别。**不要把 o200k_base 计数冒充所有 OpenAI 兼容模型的账单。**

## 实验 2 · Attention 与采样

源码：[attention-sampling.ts](attention-sampling.ts)。人为给定 Q/K/V 与 logits，输出因果注意力和温度/top-p 分布。

验收：未来位置权重为0、权重归一化、输出按权重求和；固定 logits 低温度更集中；top-p 包含越过阈值的候选并重新归一化。

限制：这是数值机制实验，没有语料训练，没有 React 理解能力，也没有实际回答准确率。

## 实验 3 · 客户端延迟与缓存观测（显式联网）

源码：[request-probe.ts](request-probe.ts)，共用 [SSE分帧](sse.ts)。只支持 Chat Completions 文本 SSE，不适配 Responses / Realtime。

直接执行 `npm run lab:probe` 会在任何网络请求之前拒绝。只有你明确配置以下变量才运行：

```bash
# 在当前 shell 安全设置；不要把真实 key 写进笔记/截图/命令历史。
export OPENAI_BASE_URL='https://your-provider.example/v1'
export MODEL='your-supported-chat-model'
# OPENAI_API_KEY 通过现有安全方式注入，不在这里给出明文命令。
export AI_PROBE_PARAMS='{"max_tokens":64}'
export AI_PROBE_REPEATS=1
export AI_LABS_ALLOW_NETWORK=1
npm run lab:probe
```

必须核对供应商是否支持 `max_tokens`（或改为 `max_completion_tokens`）、`stream_options.include_usage` 和标准 `[DONE]` 终态。本实验并不承诺任意兼容接口零修改接入；选择支持这些字段的普通文本模型，不用于大预算 reasoning 探测。

保护约束：

- HTTPS、不跟随重定向，不允许 URL 中携带凭据。
- 只接受输出上限与少量采样参数，不能覆写 model/messages/tools。
- 每次输出上限1..256；重复次数1..3，共2..6次顺序调用，无自动重试。
- 输入为代码内公开合成案例，不读取本地代码/日志；输入同样计费，没有总费用保证。
- 超时中断并释放流；报告不保存 API key、原始模型输出或原始服务端错误。
- 缺完整终态视为失败；`length` 明确记为截断，不冒充正常完成。

短/长两组输入按轮次交替执行顺序，输出请求 ID、模型、首文本耗时、总耗时、文本 delta 数、finish reason 和 usage。没有缓存字段记 `null`；不能把第一次当冷缓存、第二次当命中。

### 怎么读报告

| 字段              | 含义                         | 不要推出                |
| ----------------- | ---------------------------- | ----------------------- |
| firstTextMs       | 请求发出到首个有效文本 delta | 纯模型 TTFT             |
| textDeltaCount    | 文本片段数                   | 输出 token 数           |
| outputCodePoints  | 收到文本的 code point 数     | 服务商精确账单          |
| cachedInputTokens | 服务商返回的缓存计数或 null  | null等于0、第二次必命中 |
| finishReason      | 接口的完成/截断原因          | 结束等于事实/业务正确   |

模板：日期、环境、模型快照/响应型号、参数、输入案例版本、逐次结果、按实际缓存 usage 分组、样本量、结论与混杂因素。没有真实数据时保留空值，不写占位“提高80%”。

## 额外验证资产：React 状态内核

源码：[react-assistant.ts](react-assistant.ts)，说明见 [React 业务内嵌 AI](../02-ReactAI应用主线/M08-React业务内嵌AI/M08-01-预览确认与状态一致性.md)。它不依赖 React 运行时，也不调用提交接口，便于先验证预览、确认、冲突和撤销。

默认测试在 [ai_labs.test.mjs](../../scripts/ai_labs.test.mjs)，包含真实 tokenizer、数学性质、SSE逐字节/多行/CRLF、旧解析器回归、React状态与 mock模型探测。所有请求测试使用传入的 fake fetch，不访问外网。另有完整轮次预算与代码审查器的围栏/JSONC回归，验证机器检查不会因格式化漏掉代码。

### 修改后的验收

```bash
npm run test:ai
npm test
npm run audit:code
npm run audit:stale
```

修改实际浏览器 UI、真实接口适配或服务端权限后，应另加对应集成/浏览器测试，不能把本目录离线测试当成上线认证。
