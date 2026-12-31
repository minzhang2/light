import "server-only";

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ProviderError } from "../input";
import { orderKey, readOrder } from "../provider-order";
import { providerData, readProviderKeys } from "../service";
import type { BackupPreview, ProviderInput } from "../types";
import { prependImport, reversedImportOrder } from "./order";
import { keysForImport, type ParsedBackup } from "./shared";

type Existing = { protocol: string; baseUrl: string; credentials: Prisma.JsonValue };

function planImport(backup: ParsedBackup, existing: Existing[]) {
  const seen = new Map<string, Set<string>>();
  function credentials(protocol: string, url: string) {
    const id = protocol + " " + url.replace(/\/+$/, "");
    const keys = seen.get(id) ?? new Set<string>();
    if (!seen.has(id)) seen.set(id, keys);
    return keys;
  }
  for (const provider of existing) {
    const known = credentials(provider.protocol, provider.baseUrl);
    known.add("");
    for (const key of readProviderKeys(provider.credentials)) known.add(key.secret);
  }
  const skipped = new Map<string, number>();
  const inputs = new Map<string, ProviderInput>();
  const items: BackupPreview["items"] = [];
  function skip(reason: string) {
    skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
  }
  backup.entries.forEach((entry, index) => {
    if ("reason" in entry) return skip(entry.reason);
    const { input } = entry;
    const known = credentials(input.protocol, input.baseUrl);
    const keys = input.keys.filter(({ secret }) => secret && !known.has(secret));
    if (input.keys.length ? !keys.length : known.has("")) return skip("地址、协议及密钥已存在");
    known.add("");
    for (const key of keys) if (key.secret) known.add(key.secret);
    const id = "row-" + index;
    // Backup key IDs belong to the source database. Generate fresh IDs on import.
    inputs.set(id, { ...input, keys: keysForImport(keys) });
    items.push({
      id, name: input.name, host: new URL(input.baseUrl).host, protocol: input.protocol,
      modelCount: input.models.length, keyCount: keys.length, enabled: input.enabled,
    });
  });
  const preview: BackupPreview = {
    source: backup.source, items, skipped: Array.from(skipped, ([reason, count]) => ({ reason, count })),
  };
  return { preview, inputs };
}

export async function importBackup(ownerId: string, backup: ParsedBackup, selection?: string[] | "restore-order") {
  const key = orderKey(ownerId);
  const query = {
    where: { ownerId, deletedAt: null },
    select: { id: true, name: true, protocol: true, baseUrl: true, credentials: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  } satisfies Prisma.KeyProviderFindManyArgs;
  function restore(rows: (Existing & { id: string; name: string })[], value: string) {
    const order = readOrder(rows.map(({ id }) => id), value);
    return reversedImportOrder(backup, rows.map((row) => ({ ...row, keys: readProviderKeys(row.credentials) })), order);
  }
  if (!selection) {
    const existing = await prisma.keyProvider.findMany(query);
    const { preview } = planImport(backup, existing);
    if (!preview.items.length && backup.source === "Light") {
      const config = await prisma.appConfig.findUnique({ where: { key } });
      if (config && restore(existing, config.value)) preview.canRestoreOrder = true;
    }
    return preview;
  }
  return prisma.$transaction(async (tx) => {
    const existing = await tx.keyProvider.findMany(query);
    const config = await tx.appConfig.findUnique({ where: { key } });
    if (selection === "restore-order") {
      const restored = config && restore(existing, config.value);
      if (!restored) throw new ProviderError("供应商或顺序已变更，请重新预览。", 409);
      await tx.appConfig.update({ where: { key }, data: { value: JSON.stringify(restored) } });
      return { imported: 0, restored: restored.normal.length };
    }
    const { inputs } = planImport(backup, existing);
    const selected = new Set(selection);
    const data = Array.from(inputs).filter(([id]) => selected.has(id))
      .map(([, input]) => ({ id: randomUUID(), ownerId, ...providerData(input) }));
    if (data.length !== selection.length) throw new ProviderError("供应商列表已变更，请重新预览。", 409);
    const result = await tx.keyProvider.createMany({ data });
    // Same-batch rows share createdAt. Store the preview order explicitly.
    const order = readOrder(existing.map(({ id }) => id), config?.value);
    const value = JSON.stringify(prependImport(order, data));
    await tx.appConfig.upsert({ where: { key }, create: { key, value }, update: { value } });
    return { imported: result.count };
  }, { isolationLevel: "Serializable", timeout: 15000 });
}
