import "server-only";

import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { ProviderError } from "@/features/key-providers/input";
import type { ProviderKey } from "@/features/key-providers/service";

type Meter = {
  periods: Record<string, { spent: number; unknown: boolean }>;
  pending: Record<string, number>;
};

function periodIds(at: string) {
  return { day: at.slice(0, 10), month: at.slice(0, 7), total: "total" };
}

function reportedCost(payload: unknown) {
  if (!payload || typeof payload !== "object" || !("usage" in payload)) return null;
  const usage = payload.usage;
  if (!usage || typeof usage !== "object" || !("cost" in usage)) return null;
  const cost = usage.cost;
  return typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : null;
}

// Check and reserve in a single conditional write, including across server processes.
async function changeMeter(key: string, mutate: (meter: Meter) => boolean) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const current = await prisma.appConfig.findUnique({ where: { key } });
    const meter: Meter = current ? JSON.parse(current.value) : { periods: {}, pending: {} };
    if (!mutate(meter)) return false;
    const value = JSON.stringify(meter);
    if (current) {
      const result = await prisma.appConfig.updateMany({ where: { key, value: current.value }, data: { value } });
      if (result.count) return true;
    } else {
      try {
        await prisma.appConfig.create({ data: { key, value } });
        return true;
      } catch (error) {
        if (!(error && typeof error === "object" && "code" in error && error.code === "P2002")) throw error;
      }
    }
  }
  throw new ProviderError("密钥请求繁忙，请稍后重试。", 429);
}

export async function withChatKey<T>(providerId: string, keys: ProviderKey[],
  run: (key: ProviderKey, recordUsage: (payload: unknown) => void) => Promise<T>,
) {
  const active = keys.filter((key) => key.enabled !== false);
  if (!active.length) throw new ProviderError("请为当前供应商配置可用的 API Key。");
  let reason = "已达到密钥并发上限，请稍后重试。";
  for (const key of active) {
    if (!key.concurrency && !key.spendLimit) return run(key, () => {});
    const name = "chat_key_usage:" + providerId + ":" + key.id;
    const ticket = randomUUID();
    const periods = periodIds(new Date().toISOString());
    const reserved = await changeMeter(name, (meter) => {
      for (const [id, expiry] of Object.entries(meter.pending)) {
        if (expiry < Date.now()) delete meter.pending[id];
      }
      const count = Object.keys(meter.pending).length;
      if (key.concurrency && count >= key.concurrency) return false;
      if (key.spendLimit) {
        const usage = meter.periods[periods[key.spendPeriod ?? "total"]];
        if (usage?.unknown || usage?.spent >= key.spendLimit) {
          reason = usage?.unknown ? "供应商未返回费用，已暂停使用限额密钥。请检查消费上限。" : "密钥已达到聊天消费上限。";
          return false;
        }
      }
      meter.pending[ticket] = Date.now() + 180_000;
      return true;
    });
    if (!reserved) continue;
    let cost: number | null | undefined;
    try {
      return await run(key, (payload) => { cost = reportedCost(payload); });
    } finally {
      await changeMeter(name, (meter) => {
        delete meter.pending[ticket];
        if (key.spendLimit && cost !== undefined) {
          for (const id of Object.keys(meter.periods)) {
            if (id !== "total" && id < periods.month) delete meter.periods[id];
          }
          for (const id of Object.values(periods)) {
            const usage = meter.periods[id] ??= { spent: 0, unknown: false };
            if (cost === null) usage.unknown = true;
            else usage.spent += cost;
          }
        }
        return true;
      });
    }
  }
  throw new ProviderError(reason, 429);
}
