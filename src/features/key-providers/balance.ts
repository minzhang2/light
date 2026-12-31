import "server-only";

import { requestChatProvider } from "@/features/chat/service/provider-request";
import { balanceProbes, is88Api, parseBalanceResponse } from "./balance-formats";
import { parseProviderEndpoint, ProviderError } from "./input";
import type { Balance } from "./types";

export async function readBalance(baseUrl: string, secret: string, parent: AbortSignal): Promise<Balance> {
  const base = parseProviderEndpoint(baseUrl);
  const probes = balanceProbes(base);
  const signal = AbortSignal.any([parent, AbortSignal.timeout(15000)]);
  let denied = false;
  let timedOut = false;
  let received = false;
  let connectionError: ProviderError | undefined;

  for (const probe of probes) {
    if (signal.aborted) break;
    const attempt = AbortSignal.any([signal, AbortSignal.timeout(probes.length <= 2 ? 7500 : 2800)]);
    try {
      const response = await requestChatProvider(probe.url, {
        method: "GET",
        headers: { authorization: "Bearer " + secret, accept: "application/json" },
        maxBytes: 256 * 1024,
        signal: attempt,
      });
      received = true;
      if (response.status === 429) throw new ProviderError("余额查询频繁，请稍后重试。", 429);
      denied ||= response.status === 401 || response.status === 403;
      if (!response.ok || response.headers.get("content-type")?.includes("text/html")) continue;
      const result = parseBalanceResponse(probe, await response.json());
      if (result && !signal.aborted) return { ...result, source: "API", at: new Date().toISOString() };
    } catch (error) {
      timedOut ||= attempt.aborted;
      if (!attempt.aborted && error instanceof ProviderError) {
        if (error.status === 429) throw error;
        connectionError = error;
      }
    }
  }
  if (signal.aborted) throw new ProviderError("余额查询超时或已取消。", 504);
  if (!received && timedOut) throw new ProviderError("查询余额超时，请稍后重试。", 504);
  if (!received && connectionError) throw connectionError;
  if (denied) throw new ProviderError("余额查询未获授权，请检查密钥及其余额查询权限。", 403);
  if (is88Api(base.hostname)) throw new ProviderError("未获取到余额，请在 88API 控制台为此密钥开启「允许查询用户额度」。", 502);
  throw new ProviderError("未获取到余额，请确认供应商支持余额查询。", 502);
}
