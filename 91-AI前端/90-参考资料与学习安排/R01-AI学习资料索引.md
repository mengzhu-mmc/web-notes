# AI 学习资料索引

> 学习导航：**R01 · 资料随查**｜[回到学习路线](../00-🌟索引.md)
> 阅读时机：找外部资料、版本和官方文档时使用；不必先读完
> 前置：需要解决的问题｜下一步：查完回到当前主线/进阶文档

> 维护原则：官方 / 一手资料优先；社区文章用于拓展视角；每条资料都要标注学习用途，避免收藏后不复习。

## 〇、仓库内的最小完整主线

- [模型原理主线：从 Token 到前端工程决策](../01-基础认知与研发方法/M01-模型原理主线-从Token到前端工程决策.md)
- [AI 辅助研发闭环：从需求到验证](../01-基础认知与研发方法/M02-AI辅助研发闭环-从需求到验证.md)
- [React 业务内嵌 AI：预览、确认与状态一致性](../02-ReactAI应用主线/M08-React业务内嵌AI/M08-01-预览确认与状态一致性.md)
- [原理实验与运行命令](../配套实验/README.md)
- [验证记录与成果入口](../成果与验证索引.md)

先做本地主线与离线实验，再用官方课程补深度。课程链接不等于已经沉淀的原理笔记，实验计划不等于实际测试报告。

## 系统课程（原理打底）

### 微软《面向初学者的生成式 AI》（中文版）

- [generative-ai-for-beginners / translations / zh-CN](https://github.com/microsoft/generative-ai-for-beginners/tree/main/translations/zh-CN)
  - 用途：A 线（原理）主教材，21 课系统覆盖 GenAI 概念到应用落地。
  - 重点章节：01 简介、04/05 提示工程、07 聊天应用、08 搜索与向量库、11 函数调用、13 安全、15 RAG、17 AI 代理。
  - 课程同时提供 Python 与 TypeScript 代码示例，适合前端工程师边学边写。
  - 配套执行计划见 `91-AI前端/90-参考资料与学习安排/R03-AI学习计划-原理与应用细版.md`。

## 一、Agent 协议与工具连接

### Model Context Protocol（MCP）

- [What is the Model Context Protocol (MCP)?](https://modelcontextprotocol.io/docs/getting-started/intro)
  - 用途：理解 MCP 的定位、生态和基本能力。
  - 重点：AI 应用连接外部系统、工具、数据源和工作流的标准化方式。
- 仓库内配套笔记：`09-工程化/MCP协议原理与协作流程.md`
  - 用途：复习 Host / Client / Server / Tool 的分工和完整协作流程。

### Agent2Agent（A2A）

- [Announcing the Agent2Agent Protocol (A2A)](https://developers.googleblog.com/en/a2a-a-new-era-of-agent-interoperability/)
  - 用途：理解多 Agent 互操作协议的背景。
  - 重点：能力发现、任务管理、消息协作、artifact、长任务与企业级认证授权。

### Agent User Interaction（AG-UI）

- [AG-UI Overview](https://docs.ag-ui.com/introduction)
  - 用途：理解 Agent 与用户界面之间的事件协议。
  - 重点：流式事件、共享状态、工具输出渲染、人工中断、生成式 UI。

## 二、AI 前端与 TypeScript 工具链

### Vercel AI SDK

- [AI SDK by Vercel](https://ai-sdk.dev/docs/introduction)
  - 用途：学习 TypeScript AI 应用开发的主流抽象。
  - 重点：AI SDK Core、AI SDK UI、工具调用、流式输出、MCP、Agent、RAG。
- [AI SDK 5](https://vercel.com/blog/ai-sdk-5)
  - 用途：理解 type-safe chat、Agentic Loop Control、工具状态、消息持久化等实践方向。
  - 重点：UIMessage / ModelMessage 分离、Data Parts、工具调用状态和前后端类型安全。

### LangChain.js（全栈 AI · 选修）

> 定位：对应知识地图「选修方向 → 全栈 AI」。React + Node 主线（AI SDK）完成后再投入；不适合作为第一套 AI 框架。

- [LangChain.js 官方文档](https://docs.langchain.com/oss/javascript/langchain/overview)
  - 用途：LangChain.js 1.x 主框架（`createAgent`、`tool`、模型集成）。
  - 重点：1.0 断代重构后的包结构——`langchain`（Agent 主入口）、`@langchain/core`（消息与 LCEL）、`@langchain/classic`（经典组件如 MemoryVectorStore）、`@langchain/textsplitters`（切分器）。
- [LangGraph.js](https://docs.langchain.com/oss/javascript/langgraph/overview)
  - 用途：有状态的多步 Agent 编排（挂起/恢复、检查点、人工介入）。
  - 重点：StateGraph、interrupt、agentic RAG；对照实战04 的手写审批挂起。
- [LangSmith](https://docs.langchain.com/langsmith/home)
  - 用途：Agent/链路可观测平台（trace、token、延迟）。
  - 重点：只需两个环境变量即可接入，观察一次 RAG 调用全链路。
- 仓库内配套教程：`91-AI前端/04-按需选修/E02-LangChain重写RAG/E02-01-LangChain重写RAG.md`
  - 用途：与实战03 手写 RAG 逐工序对照，验证框架抽象的等价物。

## 三、仓库内学习入口

- `91-AI前端/01-基础认知与研发方法/M00-AI前端工程师指南.md`
  - 当前 AI 前端总纲，适合从 LLM 基础、Prompt、API 调用、流式输出开始复习。
- `91-AI前端/91-历史资讯与观点归档/H02-AI知识归档-2026-06.md`
  - 本周 AI / Agent / AI 前端认知归档。
- `91-AI前端/90-参考资料与学习安排/R02-AI学习计划-4周快版.md`
  - 4 周学习计划，适合按天执行。
- `09-工程化/MCP协议原理与协作流程.md`
  - MCP 深入原理与协作流程。
- `92-前端周报/技术雷达-2026Q1.md`
  - AI 与前端融合趋势观察。
- `91-AI前端/00-实战索引与环境约定.md`
  - 16 篇 React + Node 渐进式实战教程（主线 A 01-04 跑通请求、主线 B 05-07 做稳产品、选修 08 LangChain、第二系列 09-12 产品形态、第三系列 13-16 工程深水区）。**篇目清单以 [00-🌟索引](../00-🌟索引.md) 与 [实战教程 README](../00-实战索引与环境约定.md) 为准**，此处不复制明细。

## 四、项目练习资料

### 练习 1：流式聊天 UI

- 输入：用户问题。
- 输出：逐字/逐块显示的回答。
- 重点：取消、重试、错误恢复、消息持久化。
- 配套教程：[实战01 · 手写流式聊天应用](../02-ReactAI应用主线/M03-手写流式聊天/M03-01-手写流式聊天.md)、[实战02 · AI SDK 重构](../02-ReactAI应用主线/M04-AI-SDK重构/M04-01-AI-SDK重构聊天与工具调用.md)。

### 练习 2：知识库 RAG

- 输入：本地 Markdown 知识库。
- 输出：带引用来源的问答。
- 重点：切片、召回、引用、拒答、文档投毒防护。
- 配套教程：[实战03 · RAG 知识库问答](../02-ReactAI应用主线/M09-RAG知识库问答/M09-01-RAG知识库问答.md)；进阶对照 [实战08 · LangChain 重写 RAG](../04-按需选修/E02-LangChain重写RAG/E02-01-LangChain重写RAG.md)（选修）。

### 练习 3：AI 表单助手

- 输入：用户填写的表单草稿。
- 输出：字段补全、错误解释、风险提示。
- 重点：Schema 与业务校验、脏字段、旧响应隔离、人工确认、撤销；不可直接替用户提交。
- 可运行状态内核与设计：[React 业务内嵌 AI](../02-ReactAI应用主线/M08-React业务内嵌AI/M08-01-预览确认与状态一致性.md)。
- 配套教程：[实战04 · Agent 审批流](../03-Agent与工程进阶/A01-Agent工具与审批/A01-01-Agent工具调用与审批流.md)（人工确认的协议层实现）+ 实战02 延伸练习 3（`streamObject` 结构化输出）。

### 练习 4：AI 代码审查助手

- 输入：Git diff。
- 输出：风险分类、修改建议、可选 patch。
- 重点：不自动提交、不自动推送，先让用户审阅。
- 工作流：[AI 辅助研发闭环](../01-基础认知与研发方法/M02-AI辅助研发闭环-从需求到验证.md)，要求独立验收、最小 diff、实际验证与失败案例。

## 五、复习节奏

1. 每周选 1 个官方资料做精读，输出 10 条要点。
2. 每周选 1 个小项目补一段代码或一张架构图。
3. 每周复盘一次安全边界：密钥、权限、工具调用、引用来源、日志脱敏。
4. 每月把碎片资料合并到主干文档，避免周报和收藏夹堆积。
