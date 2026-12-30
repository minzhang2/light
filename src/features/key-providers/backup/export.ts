import "server-only";

import { prisma } from "@/lib/prisma";
import { parseBalance, parseCatalog, parseModelTests } from "../input";
import { orderKey, readOrder } from "../provider-order";
import { readProviderKeys, readProviderModels } from "../service";

export async function exportProviders(ownerId: string) {
  const providers = await prisma.keyProvider.findMany({
    where: { ownerId, deletedAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
  const config = await prisma.appConfig.findUnique({ where: { key: orderKey(ownerId) } });
  const order = readOrder(providers.map(({ id }) => id), config?.value);
  const byId = new Map(providers.map((provider) => [provider.id, provider]));
  const ordered = [...order.pinned, ...order.normal]
    .map((id) => byId.get(id))
    .filter((provider): provider is typeof providers[number] => Boolean(provider));

  return {
    format: "light-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    providers: ordered.map((provider) => ({
      name: provider.name,
      baseUrl: provider.baseUrl,
      protocol: provider.protocol,
      enabled: provider.enabled,
      models: readProviderModels(provider.models),
      detectedModels: readProviderModels(provider.detectedModels),
      modelCatalog: parseCatalog(provider.modelCatalog),
      balance: parseBalance(provider.balance),
      modelTests: parseModelTests(provider.modelTests),
      keys: readProviderKeys(provider.credentials),
    })),
  };
}
