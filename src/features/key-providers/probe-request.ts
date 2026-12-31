import type { requestChatProvider } from "@/features/chat/service/provider-request";
import { ProviderError } from "./input";
import { upstreamCheckError } from "./upstream-error";
import type { CheckRequest, ProbeResult, ProviderProtocol } from "./types";

type Probe = Extract<CheckRequest, { action: "probe" }>;
type Transport = typeof requestChatProvider;
const paths = { openai: "/chat/completions", responses: "/responses", anthropic: "/v1/messages" };

function headers(protocol: ProviderProtocol, host: string, secret: string) {
  const result: Record<string, string> = { "content-type": "application/json", accept: "text/event-stream" };
  const azure = /\.(?:openai\.azure\.com|services\.ai\.azure\.com)$/.test(host);
  if (protocol === "anthropic") {
    result["x-api-key"] = secret;
    result["anthropic-version"] = "2023-06-01";
    if (azure || /(?:^|\.)(?:anthropic\.com|amazonaws\.com)$/.test(host)) return result;
  }
  if (azure) result["api-key"] = secret;
  else result.authorization = "Bearer " + secret;
  return result;
}

function body({ model, protocol }: Probe, completionTokens: boolean) {
  const common = { model, stream: true };
  if (protocol === "responses") {
    return JSON.stringify({
      ...common, max_output_tokens: 16,
      input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] }],
    });
  }
  return JSON.stringify({
    ...common, messages: [{ role: "user", content: "hi" }],
    [protocol === "openai" && completionTokens ? "max_completion_tokens" : "max_tokens"]: 16,
  });
}

function eventState(line: string) {
  if (!line.startsWith("data:")) return;
  try {
    const event = JSON.parse(line.slice(5));
    if (event?.error || event?.type === "error" || event?.type === "response.failed") return "error";
    if (/^(?:content_block_(?:start|delta)|response\.output_item\.added|response\..+\.delta)$/.test(event?.type)) return "answer";
    const delta = event?.choices?.[0]?.delta;
    if (delta?.content || delta?.reasoning || delta?.reasoning_content || delta?.tool_calls) return "answer";
  } catch {
    // Empty heartbeat, [DONE], or an incomplete frame.
  }
}

function accepted(text: string) {
  if (/^data:/m.test(text)) {
    for (const line of text.split("\n")) {
      const state = eventState(line);
      if (state) return state === "answer";
    }
    return false;
  }
  try {
    const data = JSON.parse(text);
    // A 16-token reasoning reply can finish before any visible text.
    return !!data && typeof data === "object" && !data.error && data.status !== "failed" &&
      data.type !== "error" && data.type !== "response.failed" &&
      (Array.isArray(data.choices) || Array.isArray(data.output) || typeof data.output_text === "string" ||
        Array.isArray(data.content) || data.object === "response" || data.type === "message");
  } catch {
    return false;
  }
}

export async function runProtocolProbe(
  input: Probe, secret: string, requestSignal: AbortSignal, send: Transport,
): Promise<ProbeResult> {
  const { baseUrl, protocol, model } = input;
  const host = new URL(baseUrl).hostname;
  const auth = headers(protocol, host, secret);
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(20_000)]);
  const started = Date.now();
  const result = (ok: boolean, message: string, resolvedBase?: string): ProbeResult => ({
    ok, model, message, latency: Date.now() - started, at: new Date().toISOString(), resolvedBase,
  });
  const post = async (base: string, completion: boolean, requestHeaders = auth) => {
    signal.throwIfAborted();
    return await send(new URL(base + paths[protocol]), {
      method: "POST", headers: requestHeaders, signal, body: body(input, completion),
      stopAfterLine: (line) => !!eventState(line),
    });
  };

  try {
    const bases = [baseUrl];
    if (protocol !== "anthropic" && !/\/v\d+[a-z]*(?:\/|$)/i.test(new URL(baseUrl).pathname)) bases.push(baseUrl + "/v1");
    let firstFailure: string | undefined;
    for (const base of bases) {
      const completion = /(?:^|\.)(?:openai\.com|openai\.azure\.com|amazonaws\.com)$/.test(host);
      let response = await post(base, completion);
      if (protocol === "openai" && response.status === 400) {
        const detail = await response.clone().text();
        const alternate = completion ? /\bmax_tokens\b/i : /\bmax_completion_tokens\b/i;
        if (alternate.test(detail)) response = await post(base, !completion);
      }
      if (protocol === "anthropic" && auth.authorization && [400, 401].includes(response.status)) {
        const detail = await response.clone().text();
        if (/x-api-key/i.test(detail) && /authorization|bearer/i.test(detail) && /both|multiple|only one|cannot/i.test(detail)) {
          const single = { ...auth };
          delete single.authorization;
          response = await post(base, false, single);
          if ([401, 403].includes(response.status)) {
            const bearer = { ...auth };
            delete bearer["x-api-key"];
            response = await post(base, false, bearer);
          }
        }
      }
      if (!response.ok) {
        const error = await upstreamCheckError(response, secret);
        if (response.status !== 404) return result(false, error.message);
        if (/model(?:_| ).*(?:not[_ ](?:supported|found|available)|does not exist)|不支持.*模型|模型.*(?:不可用|不存在|不支持)/i.test(error.message)) {
          return result(false, "试用模型不可用，协议尚未确认。请换模型重试。" + error.message);
        }
        firstFailure ??= error.message;
        continue;
      }
      const text = (await response.text()).trim();
      if (response.headers.get("content-type")?.includes("text/html") || text.startsWith("<")) {
        firstFailure ??= "接口返回了网页，请检查 Base URL。";
        continue;
      }
      if (!accepted(text)) return result(false, "未收到有效的协议响应，请检查模型和接口。");
      return result(true, "测试通过", base);
    }
    return result(false, firstFailure ?? "未找到可用的协议接口。");
  } catch (error) {
    if (requestSignal.aborted) throw error;
    if (signal.aborted) return result(false, "协议检测超时（20 秒）。");
    return result(false, error instanceof ProviderError ? error.message : "无法连接供应商，请检查接口地址和网络。");
  }
}
