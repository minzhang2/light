import "server-only";

import { ProviderError } from "@/features/key-providers/input";
import { buildRelativePaths } from "@/lib/openai-compatible";
import { imageErrorMessage, imagePrefix, imageSizeForPrompt, imageSource, validateImageInput, type ImageSize } from "../image-message";
import type { ChatAttachmentInput } from "../types";
import { requestChatProvider } from "./provider-request";
import { joinBaseUrl } from "./utils";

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

export async function imageTargets(baseUrl: string, model: string, prompt: string, image?: Blob, size?: ImageSize) {
  let body: string | Buffer;
  let contentType = "application/json";
  if (image) {
    const form = new FormData();
    form.set("model", model);
    form.set("prompt", prompt);
    if (size) form.set("size", size);
    form.set("image", image, "image." + image.type.split("/")[1]);
    const encoded = new Response(form);
    contentType = encoded.headers.get("content-type")!;
    body = Buffer.from(await encoded.arrayBuffer());
  } else {
    body = JSON.stringify({ model, prompt, n: 1, ...(size ? { size } : {}) });
  }
  const route = image ? "images/edits" : "images/generations";
  return buildRelativePaths(baseUrl, route).map((path) => ({
    url: joinBaseUrl(baseUrl, path), body, contentType,
  }));
}

export async function requestImage(input: {
  baseUrl: string;
  model: string;
  secret: string;
  prompt: string;
  editOnly: boolean;
  attachments: ChatAttachmentInput[];
  signal?: AbortSignal;
  recordUsage: (payload: unknown) => void;
}) {
  const { baseUrl, model, prompt, attachments, secret } = input;
  const issue = validateImageInput(prompt, attachments.map((file) => file.mimeType), input.editOnly);
  if (issue) throw new ProviderError(issue);
  const [file] = attachments;
  if (file && imageMime(file.data) !== file.mimeType) throw new ProviderError("图片格式与文件类型不符。");
  const image = file ? new Blob([Buffer.from(file.data, "base64")], { type: file.mimeType }) : undefined;
  const size = imageSizeForPrompt(prompt);
  const targets = await imageTargets(baseUrl, model, prompt, image, size);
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
        const message = imageErrorMessage(response.status, (await response.text()).slice(0, 8192));
        throw new ProviderError(message, response.status === 400 ? 400 : 502);
      }
      const payload: unknown = await response.json();
      input.recordUsage(payload);
      const result: unknown = payload && typeof payload === "object" && "data" in payload &&
        Array.isArray(payload.data) && payload.data[0];
      if (result && typeof result === "object") {
        if ("b64_json" in result && typeof result.b64_json === "string") {
          const data = decodeBase64(result.b64_json);
          const mime = data && imageMime(data);
          if (data && mime) return imagePrefix + "data:" + mime + ";base64," + data;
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
  throw new ProviderError(image ? "供应商未提供该模型的图片编辑接口。" : "供应商未提供该模型的图片生成接口。", 502);
}
