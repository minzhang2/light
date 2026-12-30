import "server-only";

import { imageTargets } from "@/features/chat/service/image-request";
import { imageErrorMessage } from "@/features/chat/image-message";
import { requestChatProvider } from "@/features/chat/service/provider-request";
import { joinBaseUrl } from "@/features/chat/service/utils";
import { buildOpenAiRequestBody, buildRelativePaths, resolveOpenAiRequestTargets } from "@/lib/openai-compatible";
import { prisma } from "@/lib/prisma";
import { extractAnthropicText, extractOpenAiText } from "@/lib/provider-response-parser";
import { ProviderError } from "./input";
import { readBalance } from "./balance";
import { discoverModels } from "./model-discovery";
import { readProviderKeys } from "./service";
import type { CheckRequest, ModelTest, ProviderProtocol } from "./types";

async function resolveSecret(ownerId: string, input: CheckRequest) {
  if (input.key.secret) return input.key.secret;
  if (!input.providerId) throw new ProviderError("请选择供应商。");
  const saved = await prisma.keyProvider.findUnique({
    where: { id: input.providerId, ownerId, deletedAt: null },
    select: { credentials: true, baseUrl: true, updatedAt: true },
  });
  if (!saved) throw new ProviderError("供应商不存在。", 404);
  if (saved.updatedAt.toISOString() !== input.updatedAt) {
    throw new ProviderError("供应商已变更，请刷新后重试。", 409);
  }
  if (new URL(saved.baseUrl).origin !== new URL(input.baseUrl).origin) {
    throw new ProviderError("更换接口域名后，请重新输入密钥。");
  }
  const key = readProviderKeys(saved.credentials).find((item) => item.id === input.key.id);
  if (!key) throw new ProviderError("密钥已变更，请刷新后重试。", 409);
  return key.secret;
}

// A 256px white PNG for explicitly requested image tests.
const samplePng = "iVBORw0KGgoAAAANSUhEUgAAAQAAAAEACAYAAABccqhmAAACWUlEQVR42u3UMQEAAAzCMPybBgNzsERCj6bAW5EADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwAMADAAwAAAAwADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAwAMADAAAADAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMADAAwAMAAAAMALgPmUDvF0QYlBwAAAABJRU5ErkJggg==";

type ModelRequest = Exclude<CheckRequest, { action: "balance" }>;
type Target = { url: URL; body?: string | Buffer; contentType?: string };

async function requestTargets(input: ModelRequest): Promise<Target[]> {
  const { baseUrl, protocol } = input;
  if (input.action === "detect") {
    return buildRelativePaths(baseUrl, "models").map((path) => ({ url: joinBaseUrl(baseUrl, path) }));
  }
  if (input.action === "image" || input.action === "edit") {
    if (protocol === "anthropic") throw new ProviderError("图片生成与编辑测试需要 OpenAI 兼容的图片接口。");
    const edit = input.action === "edit";
    const prompt = edit ? "Change this image to a solid blue square." : "A simple solid blue square.";
    const image = edit ? new Blob([Buffer.from(samplePng, "base64")], { type: "image/png" }) : undefined;
    return imageTargets(baseUrl, input.model, prompt, image);
  }
  const vision = input.action === "vision";
  const prompt = vision ? "Name the color in this picture in one word." : "Reply with OK.";
  const model = input.model;
  const maxTokens = 128;
  if (protocol === "anthropic") {
    return buildRelativePaths(baseUrl, "messages").map((path) => ({
      url: joinBaseUrl(baseUrl, path),
      body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: "user", content: vision ? [
        { type: "image", source: { type: "base64", media_type: "image/png", data: samplePng } },
        { type: "text", text: prompt },
      ] : prompt }] }),
    }));
  }
  return resolveOpenAiRequestTargets(baseUrl, protocol)
    .map((target) => ({
      url: target.url,
      body: JSON.stringify(buildOpenAiRequestBody({
        target, model, prompt, maxTokens,
        messages: vision ? [{ role: "user", content: [
          { type: "text", text: prompt },
          { type: "image_url", image_url: { url: "data:image/png;base64," + samplePng } },
        ] }] : undefined,
      })),
    }));
}

function statusMessage(status: number) {
  const messages: Record<number, string> = {
    400: "请检查模型名称和接口协议",
    401: "密钥验证失败",
    402: "账户余额不足",
    403: "当前密钥无权访问",
    404: "未找到接口或模型",
    405: "接口不支持该请求方式",
    429: "请求过于频繁或额度已用尽",
  };
  return (messages[status] ?? "供应商请求失败") + "（HTTP " + status + "）";
}

async function sendCheck(input: ModelRequest, secret: string, signal: AbortSignal) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (input.protocol === "anthropic") {
    headers["anthropic-version"] = "2023-06-01";
    headers["x-api-key"] = secret;
  } else {
    headers.authorization = "Bearer " + secret;
  }
  const targets = await requestTargets(input);
  for (const [index, { url, body, contentType }] of targets.entries()) {
    const response = await requestChatProvider(url, {
      method: body ? "POST" : "GET", body, signal,
      headers: contentType ? { ...headers, "content-type": contentType } : headers,
      maxBytes: input.action === "image" || input.action === "edit" ? 20 * 1024 * 1024 : undefined,
    });
    if (!response.ok) {
      if ([404, 405].includes(response.status) && index + 1 < targets.length) continue;
      if (input.action === "image" || input.action === "edit") {
        throw new ProviderError(imageErrorMessage(response.status, (await response.text()).slice(0, 8192)), 502);
      }
      throw new ProviderError(statusMessage(response.status), 502);
    }
    if (response.headers.get("content-type")?.includes("text/html")) {
      throw new ProviderError("接口返回了网页，请检查 Base URL。", 502);
    }
    return await response.text();
  }
  throw new ProviderError("没有可用的接口。", 502);
}

function parsePayload(raw: string): Record<string, unknown> {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new ProviderError("供应商没有返回有效的 JSON 数据。", 502);
  }
  if (!data || typeof data !== "object" || "error" in data && data.error ||
      "status" in data && data.status === "failed" || "type" in data && data.type === "error") {
    throw new ProviderError("供应商返回错误，请检查密钥、模型和协议。", 502);
  }
  return data as Record<string, unknown>;
}

function validateImage(raw: string) {
  const { data } = parsePayload(raw);
  const image = Array.isArray(data) ? data[0] : undefined;
  if (typeof image?.url === "string" && URL.parse(image.url)?.protocol === "https:") return;
  if (typeof image?.b64_json === "string" && /^(iVBORw0KGgo|\/9j\/|UklGR)/.test(image.b64_json)) return;
  throw new ProviderError("图片接口未返回有效图片。", 502);
}

function validateReply(raw: string, protocol: ProviderProtocol) {
  const frames = raw.split(/\r?\n/).filter((line) => line.startsWith("data:"));
  const replies = frames.length
    ? frames.map((line) => line.slice(5).trim()).filter((line) => line && line !== "[DONE]")
    : [raw];
  let valid = false;
  for (const reply of replies) {
    const data = parsePayload(reply);
    if (protocol === "anthropic") {
      valid ||= Boolean((data.content || data.delta) && extractAnthropicText(data));
    } else if (protocol === "responses") {
      valid ||= Boolean((data.output || data.output_text) && extractOpenAiText(data)) ||
        (data.type === "response.output_text.delta" && typeof data.delta === "string" && !!data.delta.trim());
    } else {
      valid ||= Array.isArray(data.choices) && Boolean(extractOpenAiText({ choices: data.choices }));
    }
  }
  if (!valid) throw new ProviderError("没有收到符合当前协议的文本回复。", 502);
}

export async function checkProvider(ownerId: string, input: CheckRequest, requestSignal: AbortSignal) {
  const secret = await resolveSecret(ownerId, input);
  if (input.action === "balance") return readBalance(input.baseUrl, secret, requestSignal);
  const image = input.action === "image" || input.action === "edit";
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(image ? 120_000 : 30_000)]);
  const start = Date.now();
  let failure: ProviderError | undefined;
  try {
    const raw = await sendCheck(input, secret, signal);
    if (input.action === "detect") return discoverModels(parsePayload(raw), secret);
    if (image) validateImage(raw);
    else validateReply(raw, input.protocol);
  } catch (error) {
    failure = error instanceof ProviderError ? error : new ProviderError(
      signal.aborted ? "连接超时或已取消。" : "无法连接供应商，请检查接口地址和网络。", 502,
    );
  }
  if (input.action === "detect") throw failure;
  const label = { image: "图片生成", edit: "图片编辑", vision: "图片理解", test: "" }[input.action];
  return {
    model: input.model, ok: !failure, message: (label ? label + " · " : "") + (failure?.message ?? "测试通过"),
    latency: Date.now() - start, at: new Date().toISOString(),
  } satisfies ModelTest;
}
