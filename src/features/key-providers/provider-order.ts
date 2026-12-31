import { ProviderError } from "./input";

export type ProviderOrder = { pinned: string[]; normal: string[] };
export type OrderChange = { id: string; pinned: boolean } | { id: string; target: string; after: boolean };

export const orderKey = (ownerId: string) => "keyProviders_order_" + ownerId;

export function parseOrderChange(input: unknown): OrderChange {
  if (input && typeof input === "object") {
    const { id, pinned, target, after } = input as Record<string, unknown>;
    if (typeof id === "string" && id.length > 0 && id.length <= 64) {
      if (typeof pinned === "boolean") return { id, pinned };
      if (typeof target === "string" && target.length <= 64 && typeof after === "boolean" && target !== id) {
        return { id, target, after };
      }
    }
  }
  throw new ProviderError("排序参数无效。");
}

export function readOrder(ids: string[], value?: string): ProviderOrder {
  const available = new Set(ids);
  const saved = value ? JSON.parse(value) as Partial<ProviderOrder> : {};
  // Keep membership checks pure. In production SWC inlined a mutating
  // filter after the spread of available, duplicating every saved normal ID.
  const valid = (items?: string[]) =>
    Array.isArray(items) ? [...new Set(items)].filter((id) => available.has(id)) : [];
  const pinned = valid(saved.pinned);
  const pinnedIds = new Set(pinned);
  const normal = valid(saved.normal).filter((id) => !pinnedIds.has(id));
  const ordered = new Set([...pinned, ...normal]);
  const added = [...available].filter((id) => !ordered.has(id));
  return { pinned, normal: [...added, ...normal] };
}

export function moveProvider(order: ProviderOrder, change: OrderChange): ProviderOrder {
  const { id } = change;
  const pinned = order.pinned.filter((item) => item !== id);
  const normal = order.normal.filter((item) => item !== id);
  if (pinned.length === order.pinned.length && normal.length === order.normal.length) {
    throw new ProviderError("供应商不存在，请刷新列表。", 404);
  }
  if ("pinned" in change) {
    if (change.pinned === order.pinned.includes(id)) return order;
    (change.pinned ? pinned : normal).unshift(id);
  } else {
    const group = order.pinned.includes(id) ? pinned : normal;
    const index = group.indexOf(change.target);
    if (index < 0) throw new ProviderError("请在同一置顶分组内拖动，或刷新列表后重试。", 409);
    group.splice(index + Number(change.after), 0, id);
  }
  return { pinned, normal };
}
