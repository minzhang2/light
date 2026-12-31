import type { ProviderOrder } from "../provider-order";
import type { ProviderInput } from "../types";
import type { ParsedBackup } from "./shared";

export function prependImport(order: ProviderOrder, rows: { id: string }[]): ProviderOrder {
  return { pinned: order.pinned, normal: [...rows.map(({ id }) => id), ...order.normal] };
}

type Identity = Pick<ProviderInput, "name" | "baseUrl" | "keys"> & { protocol: string };

// Compare only on the server. Key IDs are regenerated on import.
function identity(row: Identity) {
  return JSON.stringify([row.name, row.baseUrl, row.protocol, row.keys.map(({ secret }) => secret)]);
}

export function reversedImportOrder(
  backup: ParsedBackup, existing: (Identity & { id: string })[], order: ProviderOrder,
): ProviderOrder | null {
  if (backup.source !== "Light" || backup.entries.length !== existing.length || order.normal.length < 2) {
    return null;
  }
  const ids = new Map(existing.map((row) => [identity(row), row.id]));
  if (ids.size !== existing.length) return null;
  const pinned = new Set(order.pinned);
  const normal: string[] = [];
  for (const entry of backup.entries) {
    if ("reason" in entry) return null;
    const key = identity(entry.input);
    const id = ids.get(key);
    if (!id) return null;
    ids.delete(key);
    if (!pinned.has(id)) normal.push(id);
  }
  // Do not offer to overwrite a manually rearranged list.
  if (!normal.every((id, index) => id === order.normal[order.normal.length - 1 - index])) return null;
  return { pinned: order.pinned, normal };
}
