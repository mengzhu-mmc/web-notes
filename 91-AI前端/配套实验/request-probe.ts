import { SSEDecoder } from "./sse.js";

export type ProbeConfig = {
  baseURL: string;
  apiKey: string;
  model: string;
  params: Record<string, unknown>;
  allowNetwork: boolean;
  timeoutMs?: number;
};

export function validateProbeConfig(config: ProbeConfig) {
  if (!config.allowNetwork)
    throw new Error("默认离线：必须显式设置 AI_LABS_ALLOW_NETWORK=1");
  const url = new URL(config.baseURL);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("baseURL 必须是无凭据/查询串的 HTTPS URL");
  if (!config.apiKey || !config.model)
    throw new Error("必须设置 API key 和模型");
  const allowed = new Set([
    "max_tokens",
    "max_completion_tokens",
    "temperature",
    "top_p",
  ]);
  if (Object.keys(config.params).some((key) => !allowed.has(key)))
    throw new Error("实验只允许经过核验的采样与输出上限参数");
  const hasMax = Object.hasOwn(config.params, "max_tokens");
  const hasCompletionMax = Object.hasOwn(
    config.params,
    "max_completion_tokens",
  );
  if (hasMax === hasCompletionMax)
    throw new Error("必须且只能提供一种输出上限参数");
  const cap = config.params[hasMax ? "max_tokens" : "max_completion_tokens"];
  if (typeof cap !== "number" || !Number.isInteger(cap) || cap < 1 || cap > 256)
    throw new Error("输出上限必须是 1..256");
  for (const [key, high] of [
    ["temperature", 2],
    ["top_p", 1],
  ] as const) {
    const value = config.params[key];
    if (
      value !== undefined &&
      (typeof value !== "number" ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > high ||
        (key === "top_p" && value === 0))
    )
      throw new Error(`${key} 超出实验范围`);
  }
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

// 仅支持 Chat Completions 文本 SSE；Responses/realtime 需要单独适配，不能套用字段。
export async function probeRequest(
  config: ProbeConfig,
  prompt: string,
  fetcher: typeof fetch = fetch,
) {
  validateProbeConfig(config);
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(new Error("实验请求超时")),
    config.timeoutMs ?? 30_000,
  );
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let firstTextMs: number | null = null;
  let deltas = 0,
    characters = 0,
    finished = false;
  let finishReason: string | null = null,
    responseModel: string | null = null,
    fingerprint: string | null = null;
  let usage: Record<string, unknown> | null = null;
  try {
    const response = await fetcher(
      `${config.baseURL.replace(/\/$/, "")}/chat/completions`,
      {
        method: "POST",
        redirect: "error",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: config.model,
          messages: [{ role: "user", content: prompt }],
          ...config.params,
          stream: true,
          stream_options: { include_usage: true },
        }),
      },
    );
    if (!response.ok || !response.body)
      throw new Error(`模型接口失败：HTTP ${response.status}`);
    reader = response.body.getReader();
    const parser = new SSEDecoder((frame) => {
      if (finished) return;
      if (frame.data === "[DONE]") {
        finished = true;
        return;
      }
      let event;
      try {
        event = JSON.parse(frame.data);
      } catch {
        throw new Error("模型返回非法 JSON（原始内容不写入报告）");
      }
      if (event.error || frame.event === "error")
        throw new Error("模型返回流内错误（原始错误不写入报告）");
      responseModel =
        typeof event.model === "string" ? event.model : responseModel;
      fingerprint =
        typeof event.system_fingerprint === "string"
          ? event.system_fingerprint
          : fingerprint;
      if (event.usage && typeof event.usage === "object") usage = event.usage;
      const choice = event.choices?.[0];
      if (typeof choice?.finish_reason === "string")
        finishReason = choice.finish_reason;
      const content = choice?.delta?.content;
      if (typeof content === "string" && content.length) {
        firstTextMs ??= performance.now() - started;
        deltas++;
        characters += [...content].length;
      }
    });
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      parser.push(value);
    }
    parser.finish();
    if (!finished || !finishReason)
      throw new Error("没有完整业务终态，不能把 EOF 当作生成成功");
    const receivedUsage = usage as Record<string, unknown> | null;
    const details = receivedUsage?.prompt_tokens_details as
      | Record<string, unknown>
      | undefined;
    return {
      requestedModel: config.model,
      responseModel,
      fingerprint,
      requestId: response.headers.get("x-request-id"),
      firstTextMs,
      totalMs: performance.now() - started,
      textDeltaCount: deltas,
      outputCodePoints: characters,
      finishReason,
      inputTokens: count(receivedUsage?.prompt_tokens),
      outputTokens: count(receivedUsage?.completion_tokens),
      cachedInputTokens: count(
        details?.cached_tokens ?? receivedUsage?.prompt_cache_hit_tokens,
      ),
    };
  } finally {
    clearTimeout(timer);
    controller.abort();
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        /* 已中断的流无需再次清理 */
      }
      reader.releaseLock();
    }
  }
}
