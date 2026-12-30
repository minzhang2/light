import "server-only";

import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ProviderError } from "../input";
import { orderKey, readOrder } from "../provider-order";
import { providerData, readProviderKeys } from "../service";
import type { BackupPreview, ProviderInput } from "../types";
import { keysForImport, type ParsedBackup } from "./shared";

type Existing = { protocol: string; baseUrl: string; credentials: Prisma.JsonValue };

function planImport(backup: ParsedBackup, existing: Existing[]) {
  const seen = new Map<string, Set<string>>();
  function credentials(url: string) {
    // The same endpoint/key should not be imported twice when an older record
    // used the legacy OpenAI protocol label and the backup uses Responses.
    // Protocol is still preserved on the imported record, but is not part of
    // duplicate detection.
    const id = url.replace(/\/+$/, "");
    const keys = seen.get(id) ?? new Set<string>();
    if (!seen.has(id)) seen.set(id, keys);
    return keys;
  }
  for (const provider of existing) {
    const known = credentials(provider.baseUrl);
    known.add("");
    for (const key of readProviderKeys(provider.credentials)) known.add(key.secret);
  }
  const skipped = new Map<string, number>();
  const inputs = new Map<string, ProviderInput>();
  const validIds = new Set<string>();
  const items: BackupPreview["items"] = [];
  function skip(reason: string) {
    skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
  }
  backup.entries.forEach((entry, index) => {
    if ("reason" in entry) return skip(entry.reason);
    const { input } = entry;
    const id = "row-" + index;
    validIds.add(id);
    const known = credentials(input.baseUrl);
    const keys = input.keys.filter(({ secret }) => secret && !known.has(secret));
    if (input.keys.length ? !keys.length : known.has("")) return skip("地址、协议及密钥已存在");
    known.add("");
    for (const key of keys) if (key.secret) known.add(key.secret);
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
  return { preview, inputs, validIds };
}

function retryableTransactionConflict(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error &&
    (error.code === "P2034" || error.code === "P2002"));
}

export async function importBackup(ownerId: string, backup: ParsedBackup, selection?: string[]) {
  const query = {
    where: { ownerId, deletedAt: null },
    select: { protocol: true, baseUrl: true, credentials: true },
  };
  if (!selection) {
    const existing = await prisma.keyProvider.findMany(query);
    return planImport(backup, existing).preview;
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        // Serialize imports per account. Two confirm requests can arrive before
        // either one sees the other's rows, so dedupe must run after this lock.
        const lockKey = orderKey(ownerId) + "_import_lock";
        await tx.appConfig.upsert({
          where: { key: lockKey },
          create: { key: lockKey, value: randomUUID() },
          update: { value: randomUUID() },
        });
        const existing = await tx.keyProvider.findMany({
          ...query, select: { ...query.select, id: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        const { inputs, validIds } = planImport(backup, existing);
        const selected = new Set(selection);
        if ([...selected].some((id) => !validIds.has(id))) {
          throw new ProviderError("供应商列表已变更，请重新预览。", 409);
        }
        const data = Array.from(inputs).filter(([id]) => selected.has(id))
          .map(([, input]) => ({ id: randomUUID(), ownerId, ...providerData(input) }));
        const result = await tx.keyProvider.createMany({ data });
        // Same-batch rows share createdAt. Store the preview order explicitly.
        const key = orderKey(ownerId);
        const config = await tx.appConfig.findUnique({ where: { key } });
        const order = readOrder(existing.map(({ id }) => id), config?.value);
        order.normal.unshift(...data.map(({ id }) => id).reverse());
        const value = JSON.stringify(order);
        await tx.appConfig.upsert({ where: { key }, create: { key, value }, update: { value } });
        return { imported: result.count };
      }, { isolationLevel: "Serializable", timeout: 15000 });
    } catch (error) {
      if (!retryableTransactionConflict(error) || attempt === 2) throw error;
    }
  }
  throw new ProviderError("导入请求冲突，请刷新后重试。", 409);
}
