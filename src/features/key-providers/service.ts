import "server-only";

import { randomUUID } from "node:crypto";
import type { KeyProvider, Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { moveProvider, orderKey, readOrder, type OrderChange } from "./provider-order";
import { parseBalance, parseCatalog, parseModelTests, ProviderError } from "./input";
import type { KeySettings, ProviderCopySource, ProviderInput, ProviderSummary } from "./types";

export type ProviderKey = { id: string; secret: string } & KeySettings;

export function readProviderKeys(value: Prisma.JsonValue): ProviderKey[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is ProviderKey =>
    Boolean(item && typeof item === "object" && !Array.isArray(item) &&
      typeof item.id === "string" && typeof item.secret === "string"),
  );
}

export function readProviderModels(value: Prisma.JsonValue): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function toProviderSummary(provider: KeyProvider): ProviderSummary {
  return {
    id: provider.id,
    name: provider.name,
    baseUrl: provider.baseUrl,
    protocol: provider.protocol === "anthropic" || provider.protocol === "responses" ? provider.protocol : "openai",
    models: readProviderModels(provider.models),
    detectedModels: readProviderModels(provider.detectedModels),
    modelCatalog: parseCatalog(provider.modelCatalog),
    balance: parseBalance(provider.balance),
    modelTests: parseModelTests(provider.modelTests),
    keys: readProviderKeys(provider.credentials).map(({ id, secret, note, concurrency, enabled, manualBalance, spendLimit, spendPeriod }) => ({
      id, note, concurrency, enabled, manualBalance, spendLimit, spendPeriod,
      masked: secret.length >= 12 ? `${secret.slice(0, 4)}…${secret.slice(-4)}` : "••••••••",
    })),
    enabled: provider.enabled,
    updatedAt: provider.updatedAt.toISOString(),
  };
}

export function providerData(input: ProviderInput, current?: KeyProvider) {
  const { keys, ...data } = input;
  const currentKeys = new Map(readProviderKeys(current?.credentials ?? []).map((key) => [key.id, key.secret]));
  const usedIds = new Set<string>();
  const nextKeys = keys.map(({ id, secret, ...settings }) => {
    const existing = id ? currentKeys.get(id) : undefined;
    if (id && (!existing || usedIds.has(id))) {
      throw new ProviderError("密钥已变更，请刷新后重试。", 409);
    }
    if (!secret && current && new URL(input.baseUrl).origin !== new URL(current.baseUrl).origin) {
      throw new ProviderError("更换接口域名后，请重新输入密钥。");
    }
    const nextSecret = secret ?? existing;
    if (!nextSecret) throw new ProviderError("请输入 API Key。");
    const keyId = id ?? randomUUID();
    usedIds.add(keyId);
    return { id: keyId, secret: nextSecret, ...settings };
  });
  if (new Set(nextKeys.map((key) => key.secret)).size !== nextKeys.length) throw new ProviderError("同一供应商不能重复添加相同密钥。");
  if (nextKeys.some(({ note }) => note && nextKeys.some(({ secret }) => secret.length >= 8 && note.includes(secret)))) {
    throw new ProviderError("备注不能包含密钥。");
  }
  const previous = current && current.baseUrl === input.baseUrl && current.protocol === input.protocol &&
    readProviderKeys(current.credentials)[0]?.secret === nextKeys[0]?.secret ? current : null;
  return {
    ...data,
    credentials: nextKeys,
    modelCatalog: input.modelCatalog ?? parseCatalog(previous?.modelCatalog),
    balance: (input.balance === undefined ? parseBalance(previous?.balance) : input.balance) ?? {},
    detectedModels: input.detectedModels ?? readProviderModels(previous?.detectedModels ?? []),
    modelTests: input.modelTests ?? parseModelTests(previous?.modelTests ?? []),
  };
}

export async function listProviders(ownerId: string) {
  const providers = await prisma.keyProvider.findMany({
    where: { ownerId, deletedAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  const sessions = await prisma.chatSession.groupBy({
    by: ["keyId", "model"], where: { userId: ownerId, keyId: { not: null }, model: { not: null } },
    _count: { _all: true },
  });
  const usage = new Map<string, { model: string; sessions: number }[]>();
  for (const row of sessions) {
    if (!row.keyId || !row.model) continue;
    const items = usage.get(row.keyId) ?? [];
    items.push({ model: row.model, sessions: row._count._all });
    usage.set(row.keyId, items);
  }
  const config = await prisma.appConfig.findUnique({ where: { key: orderKey(ownerId) } });
  const byId = new Map(providers.map((item) => [item.id, item]));
  const { pinned, normal } = readOrder([...byId.keys()], config?.value);
  return {
    pinned,
    providers: [...pinned, ...normal].map((id) => ({ ...toProviderSummary(byId.get(id)!), usage: usage.get(id) ?? [] })),
  };
}

export async function reorderProviders(ownerId: string, change: OrderChange) {
  const key = orderKey(ownerId);
  return prisma.$transaction(async (tx) => {
    const rows = await tx.keyProvider.findMany({
      where: { ownerId, deletedAt: null }, select: { id: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const existing = await tx.appConfig.findUnique({ where: { key } });
    const order = moveProvider(readOrder(rows.map(({ id }) => id), existing?.value), change);
    const value = JSON.stringify(order);
    if (existing) {
      const result = await tx.appConfig.updateMany({ where: { key, updatedAt: existing.updatedAt }, data: { value } });
      if (!result.count) throw new ProviderError("列表顺序已变更，请刷新后重试。", 409);
    } else {
      await tx.appConfig.create({ data: { key, value } });
    }
    return order;
  });
}

export async function createProvider(ownerId: string, input: ProviderInput, copyOf?: ProviderCopySource) {
  if (!copyOf) {
    return toProviderSummary(await prisma.keyProvider.create({ data: { ...providerData(input), ownerId } }));
  }
  return prisma.$transaction(async (tx) => {
    const source = await tx.keyProvider.findUnique({ where: { id: copyOf.id, ownerId, deletedAt: null } });
    if (!source) throw new ProviderError("原供应商不存在，请刷新列表。", 404);
    if (source.updatedAt.toISOString() !== copyOf.updatedAt) {
      throw new ProviderError("原供应商已变更，请刷新后重新复制。", 409);
    }
    // Resolve masked keys against the source using the same origin checks as edits.
    const data = providerData({ ...input, balance: input.balance ?? null, modelTests: input.modelTests ?? [] }, source);
    const credentials = data.credentials.map((key) => ({ ...key, id: randomUUID() }));
    return toProviderSummary(await tx.keyProvider.create({ data: { ...data, ownerId, credentials } }));
  });
}

function deletionData(updatedAt: Date) {
  return { deletedAt: updatedAt, updatedAt, enabled: false, credentials: [] };
}

export async function clearProviders(ownerId: string, versions: ReadonlyMap<string, number>) {
  return prisma.$transaction(async (tx) => {
    const where = { ownerId, deletedAt: null };
    const rows = await tx.keyProvider.findMany({ where, select: { id: true, updatedAt: true } });
    const conflict = () => new ProviderError("供应商列表已变更，请刷新后重新确认清空。", 409);
    if (!rows.length || rows.length !== versions.size) throw conflict();
    let timestamp = Date.now();
    for (const row of rows) {
      const version = row.updatedAt.getTime();
      if (versions.get(row.id) !== version) throw conflict();
      timestamp = Math.max(timestamp, version + 1);
    }
    const { count } = await tx.keyProvider.updateMany({ where, data: deletionData(new Date(timestamp)) });
    if (count !== rows.length) throw conflict();
    await tx.appConfig.deleteMany({ where: { key: orderKey(ownerId) } });
    return { deleted: count };
  }, { isolationLevel: "Serializable" });
}

export async function updateProvider(
  ownerId: string,
  id: string,
  updatedAt: Date,
  change: { input: ProviderInput } | { enabled: boolean } | { delete: true },
) {
  if ("delete" in change) {
    return prisma.$transaction(async (tx) => {
      const where = { id, ownerId, deletedAt: null };
      const current = await tx.keyProvider.findUnique({ where });
      if (!current) throw new ProviderError("供应商不存在。", 404);
      if (current.updatedAt.getTime() !== updatedAt.getTime()) {
        throw new ProviderError("供应商已变更，请刷新后重试。", 409);
      }
      const nextUpdatedAt = new Date(Math.max(Date.now(), updatedAt.getTime() + 1));
      const provider = await tx.keyProvider.update({
        where: { ...where, updatedAt },
        data: deletionData(nextUpdatedAt),
      });
      const key = orderKey(ownerId);
      const [config, rows] = await Promise.all([
        tx.appConfig.findUnique({ where: { key } }),
        tx.keyProvider.findMany({ where: { ownerId, deletedAt: null }, select: { id: true } }),
      ]);
      if (config) {
        const order = readOrder(rows.map(({ id: providerId }) => providerId), config.value);
        const result = await tx.appConfig.updateMany({
          where: { key, updatedAt: config.updatedAt },
          data: { value: JSON.stringify(order) },
        });
        if (!result.count) throw new ProviderError("供应商顺序刚刚变更，请刷新列表。", 409);
      }
      return toProviderSummary(provider);
    }, { isolationLevel: "Serializable" });
  }
  const where = { id, ownerId, deletedAt: null };
  const current = await prisma.keyProvider.findUnique({ where });
  if (!current) throw new ProviderError("供应商不存在。", 404);
  if (current.updatedAt.getTime() !== updatedAt.getTime()) {
    throw new ProviderError("供应商已变更，请刷新后重试。", 409);
  }
  if ("enabled" in change && change.enabled && !readProviderKeys(current.credentials).length) {
    throw new ProviderError("请先编辑供应商并补充密钥。");
  }

  const nextUpdatedAt = new Date(Math.max(Date.now(), updatedAt.getTime() + 1));
  const data = "input" in change
    ? providerData(change.input, current)
    : change;

  try {
    const provider = await prisma.keyProvider.update({
      where: { ...where, updatedAt },
      data: { ...data, updatedAt: nextUpdatedAt },
    });
    return toProviderSummary(provider);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      throw new ProviderError("供应商已变更，请刷新后重试。", 409);
    }
    throw error;
  }
}
