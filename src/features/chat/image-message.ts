import type { ChatHistoryMessage } from "./types";

export const imageHistoryMarker = "[上一轮已生成图片]";
export const imagePrefix = "[生成图片]\n";
export const maxImageAttachments = 16;
export const imageTypes = ["image/png", "image/jpeg", "image/webp"];

export type ImageSize = "1024x1024" | "1024x1536" | "1536x1024";

export function imageSizeForPrompt(prompt: string): ImageSize | undefined {
  const text = prompt.toLowerCase();
  if (/(?:横版|横屏|宽屏|16\s*[:：比x×]\s*9|landscape|horizontal|16:9)/i.test(text)) {
    return "1536x1024";
  }
  if (/(?:抖音|快手|直播|手机|竖版|竖屏|短视频|9\s*[:：比x×]\s*16|portrait|vertical|phone|mobile|tiktok|9:16)/i.test(text)) {
    return "1024x1536";
  }
  if (/(?:方形|正方形|头像|图标|square|1\s*[:：比x×]\s*1|1:1)/i.test(text)) {
    return "1024x1024";
  }
  return undefined;
}

export function imageErrorMessage(status: number, body: string) {
  if (/内容政策|内容安全|安全审核|content[_ -]?policy|moderation_blocked|safety[_ -]?(?:system|filter|violation)/i.test(body)) {
    return "供应商的内容审核未通过，未生成图片。请修改描述后重试。";
  }
  if (status === 429) return "图片请求过于频繁或额度已用尽，请检查余额或稍后再试。";
  if (status === 401 || status === 403) return "请确认该密钥有权使用所选图像模型。";
  if (status === 402 || /insufficient_quota|余额不足/i.test(body)) return "图片生成额度不足，请检查供应商余额。";
  if (status === 400 && /model_not_found|unsupported.model|模型不存在/i.test(body)) return "该图像模型不可用，请获取最新模型列表。";
  if (status === 400) return "供应商未接受图片请求，请检查模型、描述和原图格式（HTTP 400）。";
  return "图片请求失败（HTTP " + status + "）。";
}

export function imageSource(message: Pick<ChatHistoryMessage, "role" | "content">) {
  if (message.role !== "assistant" || !message.content.startsWith(imagePrefix)) return null;
  const source = message.content.slice(imagePrefix.length);
  if (imageTypes.some((mime) => source.startsWith("data:" + mime + ";base64,"))) return source;
  if (/^\/api\/chat\/images\/[0-9a-f-]{36}$/i.test(source)) return source;
  if (source.length <= 8192 && source.startsWith("https://") && URL.canParse(source)) {
    const url = new URL(source);
    if (!url.username && !url.password) return url.href;
  }
  return null;
}

export function validateImageInput(prompt: string, types: string[], editOnly: boolean) {
  if (!prompt.trim()) return "请描述要生成或编辑的图片。";
  if (editOnly && !types.length) return "该模型仅支持图片编辑，请上传一张图片。";
  if (types.length > maxImageAttachments) return `最多支持 ${maxImageAttachments} 张原图。`;
  if (types.some((type) => !imageTypes.includes(type))) return "仅支持 PNG、JPEG 或 WebP 图片。";
  return null;
}
