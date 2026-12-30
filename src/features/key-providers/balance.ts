import "server-only";

import { requestChatProvider } from "@/features/chat/service/provider-request";
import { ProviderError } from "./input";
import type { Balance } from "./types";

function record(value: unknown) {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function money(value: unknown, divisor = 1) {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return null;
  const amount = Number(value) / divisor;
  if (!Number.isFinite(amount) || Math.abs(amount) > 1e20) return null;
  return "$" + amount.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

export function balanceValue(path: string, payload: unknown) {
  const result = record(payload);
  if (result.error || result.success === false) return null;
  const data = record(result.data);
  if (path === "/api/usage/token") {
    if (data.unlimited_quota === true) return "不限额";
    return money(data.total_available, 500000);
  }
  if (path.endsWith("/credit_grants")) return money(result.total_available);
  if (result.type === "subscription" || result.mode === "subscription") return null;
  return money(result.remaining ?? data.balance ?? result.balance);
}

export async function readBalance(baseUrl: string, secret: string, parent: AbortSignal): Promise<Balance> {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(15000)]);
  for (const path of ["/v1/usage", "/api/usage/token", "/dashboard/billing/credit_grants"]) {
    try {
      const response = await requestChatProvider(new URL(path, baseUrl), {
        method: "GET", headers: { authorization: "Bearer " + secret }, signal,
      });
      if (response.status === 429) throw new ProviderError("查询频繁，请稍后重试。", 429);
      if (!response.ok || response.headers.get("content-type")?.includes("text/html")) continue;
      const value = balanceValue(path, await response.json());
      if (value) return { value, source: "API", at: new Date().toISOString() };
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      if (signal.aborted) throw new ProviderError("余额查询超时或已取消。", 504);
      if (!(error instanceof SyntaxError)) throw new ProviderError("无法连接供应商。", 502);
    }
  }
  throw new ProviderError("未获取到余额，请检查密钥或确认供应商是否支持余额查询。", 502);
}
