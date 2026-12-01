export type HistoryMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: { id: string }[];
  tool_call_id?: string;
};

// 适用范围：system 前缀 + 从 user 开始的完整轮次；不处理未决审批/assistant prefix continuation。
export function fitHistory(
  history: HistoryMessage[],
  countRequestTokens: (messages: HistoryMessage[]) => number,
  budgetTokens = 3000,
): HistoryMessage[] {
  if (!Number.isInteger(budgetTokens) || budgetTokens < 1)
    throw new Error("输入预算必须为正整数");
  const withinBudget = (messages: HistoryMessage[]) => {
    const tokens = countRequestTokens(messages);
    if (!Number.isInteger(tokens) || tokens < 0)
      throw new Error("计数器必须返回非负整数");
    return tokens <= budgetTokens;
  };
  const prefix: HistoryMessage[] = [];
  const turns: HistoryMessage[][] = [];
  const pending = new Set<string>();
  for (const message of history) {
    if (message.role === "system" && !turns.length && !pending.size) {
      prefix.push(message);
      continue;
    }
    if (message.role === "system")
      throw new Error("system 仅允许在前缀；其他高优先级模板由适配器处理");
    if (message.role !== "tool" && pending.size)
      throw new Error("工具调用尚未完整回填");
    if (message.role === "user") turns.push([]);
    if (!turns.length) throw new Error("非 system 历史必须从 user 开始");
    if (message.role === "tool") {
      if (!message.tool_call_id || !pending.delete(message.tool_call_id))
        throw new Error("孤立或重复 tool 结果");
    } else if (message.role === "assistant") {
      for (const call of message.tool_calls ?? []) {
        if (!call.id || pending.has(call.id))
          throw new Error("无效或重复 tool call ID");
        pending.add(call.id);
      }
    }
    turns[turns.length - 1].push(message);
  }
  if (pending.size)
    throw new Error("等待工具/审批期间不能把未决调用裁剪为下一请求");
  const anchor = turns[0] ?? [];
  if (!withinBudget([...prefix, ...anchor]))
    throw new Error("system/任务锚本身超预算，请先压缩或拒绝");
  const tail: HistoryMessage[][] = [];
  for (let i = turns.length - 1; i > 0; i--) {
    const candidate = [...prefix, ...anchor, ...turns[i], ...tail.flat()];
    if (!withinBudget(candidate)) break;
    tail.unshift(turns[i]);
  }
  return [...prefix, ...anchor, ...tail.flat()];
}
