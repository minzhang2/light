import { ProviderError } from "./input";

export class UpstreamProviderError extends ProviderError {}

function textField(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function errorMessage(body: string, contentType: string | null) {
  if (contentType?.toLowerCase().includes("text/html") || /^\s*</.test(body)) {
    const page = body.slice(0, 16_384);
    return page.match(/\berror(?:\s+code)?\s*:?\s*10\d{2}\b/i)?.[0] ??
      page.match(/<title\b[^>]*>([^<]{1,240})<\/title>/i)?.[1] ?? "供应商返回了错误页面";
  }

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return body;
  }
  if (!payload || typeof payload !== "object") return textField(payload);
  const error = "error" in payload ? payload.error : undefined;
  if (error && typeof error === "object" && "message" in error) return textField(error.message);
  return textField(error) ?? ("message" in payload ? textField(payload.message) : undefined);
}

export async function upstreamCheckError(response: Response, secret: string) {
  const upstream = errorMessage(await response.text(), response.headers.get("content-type"));
  const detail = upstream?.trim().split(/[\r\n]/, 1)[0]
    .replaceAll(secret, "[已隐藏]")
    .replace(/\b(?:sk|rk|pk)[-_][\w-]{8,}/gi, "[已隐藏]")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim();
  const internalDetail = detail && /<[^>]+>|\b(?:stack trace|traceback)\b|^at\s|[a-z]:\\|(?:^|[\s"'(])\/(?:app|etc|home|mnt|opt|root|srv|tmp|usr|users|var|workspace)\//i.test(detail);
  const message = detail && !internalDetail ? detail.slice(0, 160) : "供应商请求失败";
  return new UpstreamProviderError(`${message}（HTTP ${response.status}）`, response.status);
}
