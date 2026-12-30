import "server-only";

import { getPostgresPrisma, hasPostgresDatabase, prisma, useLocalSqlite } from "@/lib/prisma";
import { parseBalance, parseCatalog, parseModelTests, ProviderError } from "./input";
import { readProviderKeys, readProviderModels } from "./service";
import { orderKey } from "./provider-order";
import type { ProviderSyncStatus } from "./types";

type Owner = { id: string; email?: string | null };

export function providerSyncStatus(owner: Owner): ProviderSyncStatus {
  if (!useLocalSqlite) return "remote";
  if (!hasPostgresDatabase || !owner.email || process.env.KEY_SYNC_USER_ID !== owner.id) {
    return "unconfigured";
  }
  return "available";
}

export async function syncProviders(owner: Owner) {
  if (providerSyncStatus(owner) !== "available" || !owner.email) {
    throw new ProviderError("当前账号未配置远程同步。", 503);
  }

  const remote = getPostgresPrisma();
  const remoteOwner = await remote.user.findUnique({
    where: { email: owner.email.trim().toLowerCase() },
    select: { id: true },
  });
  if (!remoteOwner) {
    throw new ProviderError("远程数据库中没有与当前邮箱对应的账号。", 404);
  }

  const providers = await prisma.keyProvider.findMany({ where: { ownerId: owner.id } });
  let synced = 0;
  for (const provider of providers) {
    const { id, createdAt, updatedAt, deletedAt, name, baseUrl, protocol, enabled } = provider;
    const data = {
      name, baseUrl, protocol, enabled, updatedAt, deletedAt,
      models: readProviderModels(provider.models),
      modelCatalog: parseCatalog(provider.modelCatalog),
      balance: parseBalance(provider.balance) ?? {},
      detectedModels: readProviderModels(provider.detectedModels),
      modelTests: parseModelTests(provider.modelTests),
      credentials: deletedAt ? [] : readProviderKeys(provider.credentials),
    };

    // Each write is safe to retry. The timestamp condition also protects updates
    // made on the remote installation while this sync is in progress.
    const created = await remote.keyProvider.createMany({
      data: { ...data, id, ownerId: remoteOwner.id, createdAt },
      skipDuplicates: true,
    });
    if (created.count) {
      synced += created.count;
      continue;
    }

    const updated = await remote.keyProvider.updateMany({
      where: { id, ownerId: remoteOwner.id, updatedAt: { lt: updatedAt } },
      data,
    });
    synced += updated.count;
  }

  const order = await prisma.appConfig.findUnique({ where: { key: orderKey(owner.id) } });
  if (order) {
    const key = orderKey(remoteOwner.id);
    const data = { value: order.value, updatedAt: order.updatedAt };
    await remote.appConfig.createMany({ data: { key, ...data }, skipDuplicates: true });
    await remote.appConfig.updateMany({ where: { key, updatedAt: { lt: order.updatedAt } }, data });
  }
  return { synced, unchanged: providers.length - synced };
}
