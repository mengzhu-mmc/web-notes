// AI 笔记的物理路径与课程编号注册表；阅读顺序仍由中文主索引解释。
export const AI_DIR = "91-AI前端";
export const AI_LABS_DIR = `${AI_DIR}/配套实验`;
export const AI_COURSE_INDEX = `${AI_DIR}/00-实战索引与环境约定.md`;
export const AI_LESSONS = [
  {
    code: "M00",
    title: "AI前端工程师指南",
    file: "91-AI前端/01-基础认知与研发方法/M00-AI前端工程师指南.md",
  },
  {
    code: "M01",
    title: "模型原理主线",
    file: "91-AI前端/01-基础认知与研发方法/M01-模型原理主线-从Token到前端工程决策.md",
  },
  {
    code: "M02",
    title: "AI辅助研发闭环",
    file: "91-AI前端/01-基础认知与研发方法/M02-AI辅助研发闭环-从需求到验证.md",
  },
  {
    code: "M03",
    title: "手写流式聊天",
    file: "91-AI前端/02-ReactAI应用主线/M03-手写流式聊天/M03-01-手写流式聊天.md",
    courseNumber: 1,
    expansion:
      "91-AI前端/02-ReactAI应用主线/M03-手写流式聊天/M03-02-拓展内容.md",
    exercise:
      "91-AI前端/02-ReactAI应用主线/M03-手写流式聊天/M03-03-练习指导.md",
  },
  {
    code: "M04",
    title: "AI-SDK重构",
    file: "91-AI前端/02-ReactAI应用主线/M04-AI-SDK重构/M04-01-AI-SDK重构聊天与工具调用.md",
    courseNumber: 2,
    expansion: "91-AI前端/02-ReactAI应用主线/M04-AI-SDK重构/M04-02-拓展内容.md",
    exercise: "91-AI前端/02-ReactAI应用主线/M04-AI-SDK重构/M04-03-练习指导.md",
  },
  {
    code: "M05",
    title: "流式渲染与解析",
    file: "91-AI前端/02-ReactAI应用主线/M05-流式渲染与解析/M05-01-AI输出的流式渲染与容错解析.md",
    courseNumber: 5,
    expansion:
      "91-AI前端/02-ReactAI应用主线/M05-流式渲染与解析/M05-02-拓展内容.md",
    exercise:
      "91-AI前端/02-ReactAI应用主线/M05-流式渲染与解析/M05-03-练习指导.md",
  },
  {
    code: "M06",
    title: "容错与弱网",
    file: "91-AI前端/02-ReactAI应用主线/M06-容错与弱网/M06-01-容错降级与弱网策略.md",
    courseNumber: 6,
    expansion: "91-AI前端/02-ReactAI应用主线/M06-容错与弱网/M06-02-拓展内容.md",
    exercise: "91-AI前端/02-ReactAI应用主线/M06-容错与弱网/M06-03-练习指导.md",
  },
  {
    code: "M07",
    title: "GenerativeUI",
    file: "91-AI前端/02-ReactAI应用主线/M07-GenerativeUI/M07-01-AI图表生成GenerativeUI.md",
    courseNumber: 9,
    expansion:
      "91-AI前端/02-ReactAI应用主线/M07-GenerativeUI/M07-02-拓展内容.md",
    exercise:
      "91-AI前端/02-ReactAI应用主线/M07-GenerativeUI/M07-03-练习指导.md",
  },
  {
    code: "M08",
    title: "React业务内嵌AI",
    file: "91-AI前端/02-ReactAI应用主线/M08-React业务内嵌AI/M08-01-预览确认与状态一致性.md",
  },
  {
    code: "M09",
    title: "RAG知识库问答",
    file: "91-AI前端/02-ReactAI应用主线/M09-RAG知识库问答/M09-01-RAG知识库问答.md",
    courseNumber: 3,
    expansion:
      "91-AI前端/02-ReactAI应用主线/M09-RAG知识库问答/M09-02-拓展内容.md",
    exercise:
      "91-AI前端/02-ReactAI应用主线/M09-RAG知识库问答/M09-03-练习指导.md",
  },
  {
    code: "M10",
    title: "Eval质量评估",
    file: "91-AI前端/02-ReactAI应用主线/M10-Eval质量评估/M10-01-Eval质量评估.md",
    courseNumber: 12,
    expansion:
      "91-AI前端/02-ReactAI应用主线/M10-Eval质量评估/M10-02-拓展内容.md",
    exercise:
      "91-AI前端/02-ReactAI应用主线/M10-Eval质量评估/M10-03-练习指导.md",
  },
  {
    code: "A01",
    title: "Agent工具与审批",
    file: "91-AI前端/03-Agent与工程进阶/A01-Agent工具与审批/A01-01-Agent工具调用与审批流.md",
    courseNumber: 4,
    expansion:
      "91-AI前端/03-Agent与工程进阶/A01-Agent工具与审批/A01-02-拓展内容.md",
    exercise:
      "91-AI前端/03-Agent与工程进阶/A01-Agent工具与审批/A01-03-练习指导.md",
  },
  {
    code: "A02",
    title: "MCP工具标准化",
    file: "91-AI前端/03-Agent与工程进阶/A02-MCP工具标准化/A02-01-MCP工具标准化.md",
    courseNumber: 10,
    expansion:
      "91-AI前端/03-Agent与工程进阶/A02-MCP工具标准化/A02-02-拓展内容.md",
    exercise:
      "91-AI前端/03-Agent与工程进阶/A02-MCP工具标准化/A02-03-练习指导.md",
  },
  {
    code: "A03",
    title: "上下文与记忆",
    file: "91-AI前端/03-Agent与工程进阶/A03-上下文与记忆/A03-01-上下文工程与记忆.md",
    courseNumber: 15,
    expansion:
      "91-AI前端/03-Agent与工程进阶/A03-上下文与记忆/A03-02-拓展内容.md",
    exercise:
      "91-AI前端/03-Agent与工程进阶/A03-上下文与记忆/A03-03-练习指导.md",
  },
  {
    code: "A04",
    title: "PromptInjection防御",
    file: "91-AI前端/03-Agent与工程进阶/A04-PromptInjection防御/A04-01-PromptInjection防御.md",
    courseNumber: 16,
    expansion:
      "91-AI前端/03-Agent与工程进阶/A04-PromptInjection防御/A04-02-拓展内容.md",
    exercise:
      "91-AI前端/03-Agent与工程进阶/A04-PromptInjection防御/A04-03-练习指导.md",
  },
  {
    code: "E01",
    title: "推理流与逻辑链",
    file: "91-AI前端/04-按需选修/E01-推理流与逻辑链/E01-01-推理链与前端逻辑链编排.md",
    courseNumber: 7,
    expansion: "91-AI前端/04-按需选修/E01-推理流与逻辑链/E01-02-拓展内容.md",
    exercise: "91-AI前端/04-按需选修/E01-推理流与逻辑链/E01-03-练习指导.md",
  },
  {
    code: "E02",
    title: "LangChain重写RAG",
    file: "91-AI前端/04-按需选修/E02-LangChain重写RAG/E02-01-LangChain重写RAG.md",
    courseNumber: 8,
    expansion: "91-AI前端/04-按需选修/E02-LangChain重写RAG/E02-02-拓展内容.md",
    exercise: "91-AI前端/04-按需选修/E02-LangChain重写RAG/E02-03-练习指导.md",
  },
  {
    code: "E03",
    title: "LangGraph图编排",
    file: "91-AI前端/04-按需选修/E03-LangGraph图编排/E03-01-LangGraph编排.md",
    courseNumber: 14,
    expansion: "91-AI前端/04-按需选修/E03-LangGraph图编排/E03-02-拓展内容.md",
    exercise: "91-AI前端/04-按需选修/E03-LangGraph图编排/E03-03-练习指导.md",
  },
  {
    code: "E04",
    title: "端侧AI",
    file: "91-AI前端/04-按需选修/E04-端侧AI/E04-01-端侧AI浏览器内RAG.md",
    courseNumber: 13,
    expansion: "91-AI前端/04-按需选修/E04-端侧AI/E04-02-拓展内容.md",
    exercise: "91-AI前端/04-按需选修/E04-端侧AI/E04-03-练习指导.md",
  },
  {
    code: "E05",
    title: "语音多模态",
    file: "91-AI前端/04-按需选修/E05-语音多模态/E05-01-语音多模态.md",
    courseNumber: 11,
    expansion: "91-AI前端/04-按需选修/E05-语音多模态/E05-02-拓展内容.md",
    exercise: "91-AI前端/04-按需选修/E05-语音多模态/E05-03-练习指导.md",
  },
];
export const AI_TUTORIALS = AI_LESSONS.filter(
  (note) => note.courseNumber !== undefined,
);
export const AI_TUTORIAL_FILES = [
  AI_COURSE_INDEX,
  ...AI_TUTORIALS.flatMap((note) => [note.file, note.expansion, note.exercise]),
];
