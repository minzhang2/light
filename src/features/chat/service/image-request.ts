import "server-only";

import { ProviderError } from "@/features/key-providers/input";
import { parseOpenAiModelDirective, buildRelativePaths } from "@/lib/openai-compatible";
import { imageErrorMessage, imagePrefix, imageSizeForPrompt, imageSource, validateImageInput, type ImageSize } from "../image-message";
import type { ChatAttachmentInput } from "../types";
import { requestChatProvider } from "./provider-request";
import { attachmentToDataUrl, joinBaseUrl } from "./utils";

function decodeBase64(data: string) {
  const normalized = data.trim().replace(/^data:[^;]+;base64,/, "").replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(normalized) || normalized.length % 4 === 1) return null;
  return normalized;
}

function imageMime(data: string) {
  const normalized = decodeBase64(data);
  if (!normalized) return null;
  const bytes = Buffer.from(normalized.slice(0, 24), "base64");
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
  if (bytes.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

export async function imageTargets(baseUrl: string, model: string, prompt: string, images: Blob[] = [], size?: ImageSize) {
  let body: string | Buffer;
  let contentType = "application/json";
  if (images.length) {
    const form = new FormData();
    form.set("model", model);
    form.set("prompt", prompt);
    if (size) form.set("size", size);
    const field = images.length === 1 ? "image" : "image[]";
    images.forEach((image, index) => {
      form.append(field, image, `image-${index + 1}.${image.type.split("/")[1]}`);
    });
    const encoded = new Response(form);
    contentType = encoded.headers.get("content-type")!;
    body = Buffer.from(await encoded.arrayBuffer());
  } else {
    body = JSON.stringify({ model, prompt, n: 1, ...(size ? { size } : {}) });
  }
  const route = images.length ? "images/edits" : "images/generations";
  return buildRelativePaths(baseUrl, route).map((path) => ({
    url: joinBaseUrl(baseUrl, path), body, contentType,
  }));
}

type ImageRequest = {
  baseUrl: string;
  model: string;
  secret: string;
  prompt: string;
  editOnly: boolean;
  attachments: ChatAttachmentInput[];
  useResponsesTool?: boolean;
  signal?: AbortSignal;
  recordUsage: (payload: unknown) => void;
};

function imageResponseContent(value: unknown) {
  if (typeof value !== "string") return null;
  const data = decodeBase64(value);
  const mime = data && imageMime(data);
  return data && mime ? imagePrefix + "data:" + mime + ";base64," + data : null;
}

function responseToolResult(payload: unknown) {
  if (!payload || typeof payload !== "object" || !("output" in payload) || !Array.isArray(payload.output)) {
    return null;
  }
  for (const item of payload.output as unknown[]) {
    if (item && typeof item === "object" && "type" in item && item.type === "image_generation_call" && "result" in item) {
      const content = imageResponseContent(item.result);
      if (content) return content;
    }
  }
  return null;
}

function parseImageToolResponse(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    for (const line of raw.split(/\r?\n/)) {
      if (!line.startsWith("data:") || !line.includes('"response.completed"')) continue;
      try {
        const event = JSON.parse(line.slice(5)) as { type?: string; response?: unknown };
        if (event.type === "response.completed") return event.response;
      } catch {
        continue;
      }
    }
    return null;
  }
}

function imageToolTargets({ baseUrl, model, prompt, attachments }: ImageRequest, size?: ImageSize) {
  const { modelId } = parseOpenAiModelDirective(model);
  const body = JSON.stringify({
    model: modelId,
    input: [{
      role: "user",
      content: [
        { type: "input_text", text: prompt },
        ...attachments.map((file) => ({
          type: "input_image", image_url: attachmentToDataUrl(file),
        })),
      ],
    }],
    tools: [{ type: "image_generation", ...(size ? { size } : {}) }],
    tool_choice: { type: "image_generation" },
  });
  return buildRelativePaths(baseUrl, "responses").map((path) => ({
    url: joinBaseUrl(baseUrl, path), body, contentType: "application/json",
  }));
}

export async function requestImage(input: ImageRequest) {
  const { baseUrl, model, prompt, attachments, secret, useResponsesTool } = input;
  const issue = validateImageInput(prompt, attachments.map((file) => file.mimeType), input.editOnly);
  if (issue) throw new ProviderError(issue);
  if (attachments.some((file) => imageMime(file.data) !== file.mimeType)) {
    throw new ProviderError("图片格式与文件类型不符。");
  }

  const size = imageSizeForPrompt(prompt);
  const targets = useResponsesTool
    ? imageToolTargets(input, size)
    : await imageTargets(baseUrl, model, prompt, attachments.map((file) =>
      new Blob([Buffer.from(file.data, "base64")], { type: file.mimeType }),
    ), size);
  const timeout = AbortSignal.timeout(120_000);
  const signal = input.signal ? AbortSignal.any([input.signal, timeout]) : timeout;

  for (const { url, contentType, body } of targets) {
    try {
      const response = await requestChatProvider(url, {
        headers: { authorization: "Bearer " + secret, "content-type": contentType },
        body, signal, maxBytes: 16 * 1024 * 1024,
      });
      if ([404, 405].includes(response.status)) continue;
      if (!response.ok) {
        const body = (await response.text()).slice(0, 8192);
        const message = imageErrorMessage(response.status, body);
        if (useResponsesTool && (response.status === 400 || response.status === 422) && !/内容审核/.test(message)) {
          throw new ProviderError("当前供应商或模型未接受生图工具请求。可在 Key 管理中启用兼容的图像模型。", 400);
        }
        throw new ProviderError(message, response.status === 400 ? 400 : 502);
      }
      if (useResponsesTool) {
        const raw = await response.text();
        const payload = parseImageToolResponse(raw);
        if (payload) input.recordUsage(payload);
        const content = responseToolResult(payload);
        if (content) return content;
        const message = imageErrorMessage(400, raw.slice(0, 8192));
        if (/内容审核/.test(message)) throw new ProviderError(message, 400);
        throw new ProviderError("当前模型未返回图片。请使用支持生图工具的模型，或在 Key 管理中启用图像模型。", 502);
      }

      const payload: unknown = await response.json();
      input.recordUsage(payload);
      const result: unknown = payload && typeof payload === "object" && "data" in payload &&
        Array.isArray(payload.data) && payload.data[0];
      if (result && typeof result === "object") {
        if ("b64_json" in result && typeof result.b64_json === "string") {
          const content = imageResponseContent(result.b64_json);
          if (content) return content;
        }
        if ("url" in result && typeof result.url === "string" && result.url.startsWith("https://") && !result.url.includes(secret)) {
          const source = imageSource({ role: "assistant", content: imagePrefix + result.url });
          if (source) return imagePrefix + source;
        }
      }
      throw new ProviderError("供应商返回的数据不是可用图片，请检查图像模型和接口兼容性。", 502);
    } catch (error) {
      if (timeout.aborted) throw new ProviderError("图片请求超时，请稍后重试。", 504);
      if (error instanceof ProviderError) throw error;
      throw new ProviderError("无法读取供应商返回的图片。", 502);
    }
  }
  if (useResponsesTool) throw new ProviderError("当前供应商未提供支持生图工具的 Responses 接口。", 502);
  throw new ProviderError(attachments.length ? "供应商未提供该模型的图片编辑接口。" : "供应商未提供该模型的图片生成接口。", 502);
}
