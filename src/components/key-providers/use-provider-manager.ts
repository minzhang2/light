"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/ui/toast";
import type { ProviderCopySource, ProviderInput, ProviderList, ProviderSummary } from "@/features/key-providers/types";
import type { OrderChange, ProviderOrder } from "@/features/key-providers/provider-order";
import { balanceText } from "./balance-label";

export class RequestError extends Error {
  constructor(message: string, readonly status: number, readonly upstreamStatus?: number) {
    super(message);
  }
}

export async function providerRequest<T>(path = "", init?: RequestInit) {
  const response = await fetch(`/api/keys${path}`, {
    ...init,
    headers: init?.headers ?? (init?.body ? { "Content-Type": "application/json" } : undefined),
  });
  const result = await response.json().catch(() => null) as
    | { success: true; data?: T; message?: string }
    | { success?: false; data?: { upstreamStatus?: number }; message?: string }
    | null;
  if (!response.ok || !result?.success || result.data === undefined) {
    const upstreamStatus = result?.success === false ? result.data?.upstreamStatus : undefined;
    throw new RequestError(result?.message ?? "供应商操作失败，请稍后重试。", response.status, upstreamStatus);
  }
  return result.data;
}

export function messageFor(error: unknown) {
  return error instanceof RequestError ? error.message : "网络请求失败，请稍后重试。";
}

export function useProviderManager() {
  const { toast } = useToast();
  const [list, setList] = useState<ProviderList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"save" | "toggle" | "delete" | "order" | "balance" | null>(null);
  const [refreshing, setRefreshing] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoadError(null);
    setLoading(true);
    try {
      const data = await providerRequest<ProviderList>("", { signal });
      setList({ ...data, pinned: data.pinned ?? [] });
    } catch (error) {
      if (signal?.aborted) return;
      const message = messageFor(error);
      setLoadError(message);
      toast({ tone: "error", message });
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const run = useCallback(async <T,>(operation: NonNullable<typeof busy>, action: () => Promise<T>) => {
    setBusy(operation);
    try {
      return await action();
    } catch (error) {
      toast({ tone: "error", message: messageFor(error) });
      return null;
    } finally {
      setBusy(null);
    }
  }, [toast]);

  const save = useCallback((input: ProviderInput, provider: ProviderSummary | null, copyOf?: ProviderCopySource) =>
    run("save", async () => {
      const saved = await providerRequest<ProviderSummary>(provider ? `/${provider.id}` : "", {
        method: provider ? "PATCH" : "POST",
        body: JSON.stringify(provider ? { input, updatedAt: provider.updatedAt } : { ...input, copyOf }),
      });
      setList((current) => current && {
        ...current,
        providers: provider
          ? current.providers.map((item) => item.id === saved.id ? { ...saved, usage: item.usage } : item)
          : [...current.providers.slice(0, current.pinned.length), saved, ...current.providers.slice(current.pinned.length)],
      });
      toast({ tone: "success", message: copyOf ? "供应商副本已保存。" : "供应商已保存。" });
      return saved;
    }), [run, toast]);

  const toggle = useCallback((provider: ProviderSummary, enabled: boolean) =>
    run("toggle", async () => {
      const saved = await providerRequest<ProviderSummary>(`/${provider.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled, updatedAt: provider.updatedAt }),
      });
      setList((current) => current && {
        ...current,
        providers: current.providers.map((item) => item.id === saved.id ? { ...saved, usage: item.usage } : item),
      });
      return true;
    }), [run]);

  const refreshBalance = useCallback((provider: ProviderSummary) =>
    run("balance", async () => {
      setRefreshing(provider.id);
      try {
        const saved = await providerRequest<ProviderSummary>(`/${provider.id}/balance`, {
          method: "POST",
          body: JSON.stringify({ updatedAt: provider.updatedAt }),
        });
        setList((current) => current && {
          ...current,
          providers: current.providers.map((item) => item.id === saved.id ? { ...saved, usage: item.usage } : item),
        });
        if (saved.balance) toast({ tone: "success", message: balanceText(saved.balance) });
      } finally {
        setRefreshing(null);
      }
    }), [run, toast]);

  const remove = useCallback((provider: ProviderSummary) =>
    run("delete", async () => {
      await providerRequest<null>(`/${provider.id}`, {
        method: "DELETE",
        body: JSON.stringify({ updatedAt: provider.updatedAt }),
      });
      setList((current) => current && {
        ...current,
        pinned: current.pinned.filter((id) => id !== provider.id),
        providers: current.providers.filter((item) => item.id !== provider.id),
      });
      toast({ tone: "success", message: "供应商已删除。" });
      return true;
    }), [run, toast]);

  const clearAll = useCallback((providers: ProviderSummary[]) =>
    run("delete", async () => {
      const { deleted } = await providerRequest<{ deleted: number }>("", {
        method: "DELETE",
        body: JSON.stringify({
          confirm: "clear-all",
          providers: providers.map(({ id, updatedAt }) => ({ id, updatedAt })),
        }),
      });
      setList((current) => current && { ...current, providers: [], pinned: [] });
      toast({ tone: "success", message: `已清空 ${deleted} 个供应商。` });
      return true;
    }), [run, toast]);

  const reorder = useCallback((change: OrderChange) => run("order", async () => {
    const { pinned, normal } = await providerRequest<ProviderOrder>("", {
      method: "PATCH", body: JSON.stringify(change),
    });
    setList((current) => {
      if (!current) return current;
      const byId = new Map(current.providers.map((provider) => [provider.id, provider]));
      const providers = [...pinned, ...normal].flatMap((id) => byId.get(id) ?? []);
      return { ...current, pinned: pinned.filter((id) => byId.has(id)), providers };
    });
    return true;
  }), [run]);

  return { list, loading, loadError, busy, reload: load, save, toggle, remove, clearAll, reorder, refreshBalance, refreshing };
}
