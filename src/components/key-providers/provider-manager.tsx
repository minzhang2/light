"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BoxIcon, ChevronRightIcon, FileUpIcon, PinIcon, PlusIcon,
  RefreshCwIcon, SearchIcon, DownloadIcon, Trash2Icon,
} from "lucide-react";

import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { ProviderSummary } from "@/features/key-providers/types";
import type { OrderChange } from "@/features/key-providers/provider-order";
import { ProviderDragHandle } from "./provider-drag-handle";
import { cn } from "@/lib/utils";
import { ProviderEditor } from "./provider-editor";
import { BackupImporter } from "./backup-importer";
import { balanceText, balanceTitle } from "./balance-label";
import { useProviderManager } from "./use-provider-manager";
import { useToast } from "@/components/ui/toast";

const listStyle = "overflow-hidden rounded-xl border border-[#e3e3e9] bg-card dark:border-border";
const closedListKey = "keyProviders_closedOpen";

export function ProviderManager() {
  const { list, loading, loadError, busy, reload, save, toggle, remove, clearAll, reorder, refreshBalance, refreshing } = useProviderManager();
  const { toast } = useToast();
  const [query, setQuery] = useState("");
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<ProviderSummary | null>();
  const [pendingRemoval, setPendingRemoval] = useState<ProviderSummary | "all" | null>(null);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const [closedOpen, setClosedOpen] = useState(false);
  const searching = !!query.trim();

  async function confirmRemoval() {
    if (!pendingRemoval || !list || busy) return;
    const all = pendingRemoval === "all";
    const removed = all ? await clearAll(list.providers) : await remove(pendingRemoval);
    if (!removed) return;
    if (all) setQuery("");
    setPendingRemoval(null);
    setEditing(undefined);
  }

  async function exportBackup() {
    try {
      const response = await fetch("/api/keys/export", { cache: "no-store" });
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `light-providers-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast({ tone: "success", message: "供应商备份已导出。" });
    } catch {
      toast({ tone: "error", message: "导出供应商失败，请稍后重试。" });
    }
  }

  useEffect(() => {
    try {
      if (localStorage.getItem(closedListKey) === "1") queueMicrotask(() => setClosedOpen(true));
    } catch {
      // Storage may be disabled. The toggle still works for this visit.
    }
  }, []);

  function toggleClosedList() {
    setClosedOpen(!closedOpen);
    try {
      localStorage.setItem(closedListKey, closedOpen ? "0" : "1");
    } catch {
      // Keep the in-memory preference.
    }
  }

  const { active, closed } = useMemo(() => {
    const term = query.trim().toLowerCase();
    const active: ProviderSummary[] = [];
    const closed: ProviderSummary[] = [];
    for (const provider of list?.providers ?? []) {
      if (term && ![provider.name, provider.baseUrl, ...provider.keys.map((key) => key.note ?? ""), ...provider.models].some((value) => value.toLowerCase().includes(term))) continue;
      (provider.enabled ? active : closed).push(provider);
    }
    return { active, closed };
  }, [list, query]);

  function rows(providers: ProviderSummary[]) {
    return (
      <ul className="divide-y divide-[#ebebf0] dark:divide-border">
        {providers.map((provider) => (
          <ProviderRow key={provider.id} provider={provider} disabled={Boolean(busy) || loading}
            pinned={list?.pinned.includes(provider.id) ?? false} onMove={reorder}
            refreshing={refreshing === provider.id} onRefreshBalance={() => void refreshBalance(provider)}
            onRemove={() => setPendingRemoval(provider)}
            onEdit={() => setEditing(provider)} onToggle={(value) => void toggle(provider, value)} />
        ))}
      </ul>
    );
  }

  return (
    <section className="flex-1 bg-[#f3f3f5] px-3 py-3 md:px-4 md:py-4 dark:bg-background">
      <div className="mx-auto max-w-6xl">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-base font-semibold tracking-tight">供应商</h1>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-1 sm:justify-end">
            <div className="relative w-full sm:max-w-[220px]">
              <SearchIcon aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" aria-label="查找供应商" placeholder="查找供应商" value={query}
                onChange={(event) => setQuery(event.target.value)} className="h-7 rounded-lg bg-card pl-7 text-xs md:text-xs" />
            </div>
            <Button variant="ghost" size="icon-sm" aria-label="刷新供应商" title="刷新供应商"
              disabled={loading || Boolean(busy)} onClick={() => void reload()}>
              <RefreshCwIcon className={loading ? "animate-spin" : undefined} />
            </Button>
            <Button variant="ghost" className="h-7 rounded-lg px-2 text-xs" disabled={loading || Boolean(busy) || !list}
              onClick={() => setImporting(true)}>
              <FileUpIcon /> 导入备份
            </Button>
            <Button variant="ghost" className="h-7 rounded-lg px-2 text-xs" disabled={loading || Boolean(busy) || !list}
              onClick={() => void exportBackup()}>
              <DownloadIcon /> 导出备份
            </Button>
            <Button variant="ghost" className="h-7 rounded-lg px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={loading || Boolean(busy) || Boolean(loadError) || !list}
              onClick={() => setPendingRemoval("all")}>
              <Trash2Icon /> 清空所有
            </Button>
            <Button size="sm" disabled={loading || Boolean(busy) || !list}
              onClick={() => setEditing(null)}>
              <PlusIcon /> 添加供应商
            </Button>
          </div>
        </div>

        <div className={cn(listStyle, !loading && !loadError && !active.length && closed.length > 0 && "hidden")} aria-busy={loading}>
          {loading ? (
            <div role="status" aria-label="正在加载供应商" className="divide-y divide-border">
              {["one", "two", "three"].map((row) => (
                <div key={row} className="flex items-center h-[49px] gap-3 px-3.5">
                  <Skeleton className="size-[22px] rounded-md" />
                  <div className="flex flex-1 flex-col gap-1">
                    <Skeleton className="h-4 w-44 max-w-full" />
                    <Skeleton className="h-3 w-28" />
                  </div>
                  <Skeleton className="h-[19px] w-8 rounded-full" />
                </div>
              ))}
            </div>
          ) : loadError ? (
            <div className="flex flex-col items-center gap-3 px-6 py-14 text-center">
              <p role="alert" className="text-sm text-muted-foreground">{loadError}</p>
              <Button variant="outline" onClick={() => void reload()}>重新加载</Button>
            </div>
          ) : !active.length && !closed.length ? (
            <div className="flex flex-col items-center gap-3 px-6 py-16 text-center sm:py-20">
              <div className="grid size-12 place-items-center rounded-xl bg-muted text-muted-foreground">
                <BoxIcon aria-hidden="true" className="size-6" />
              </div>
              <p className="text-sm font-medium">{query.trim() ? "没有符合条件的供应商" : "还没有供应商"}</p>
              {query.trim() ? (
                <Button variant="outline" onClick={() => setQuery("")}>清除搜索</Button>
              ) : (
                <p className="text-sm text-muted-foreground">添加 API 地址和密钥后，即可在这里管理供应商。</p>
              )}
            </div>
          ) : rows(active)}
        </div>
        {!loading && !loadError && closed.length > 0 && (
          <div className="mt-4">
            <Button variant="ghost" size="sm" className="mb-2 h-6 gap-1 rounded-md px-1.5 text-[11.5px] text-[#686872] disabled:opacity-100 dark:text-muted-foreground"
              aria-expanded={searching || closedOpen} aria-controls="closed-providers" disabled={searching} onClick={toggleClosedList}>
              已关闭的供应商 <span className="font-normal tabular-nums">{closed.length}</span>
              <ChevronRightIcon className={cn("size-3 transition-transform", (searching || closedOpen) && "rotate-90")} />
            </Button>
            <div id="closed-providers" hidden={!searching && !closedOpen} className={listStyle}>
              {(searching || closedOpen) && rows(closed)}
            </div>
          </div>
        )}
      </div>

      {importing && (
        <BackupImporter onClose={() => setImporting(false)} onImported={() => {
          setImporting(false);
          setQuery("");
          void reload();
        }} />
      )}
      {editing !== undefined && (
        <ProviderEditor provider={editing} saving={busy === "save"} onClose={() => setEditing(undefined)}
          onRemove={setPendingRemoval} onSave={async (input, copyOf) => {
            if (await save(input, copyOf ? null : editing, copyOf)) {
              if (copyOf) setQuery("");
              setEditing(undefined);
            }
          }} />
      )}
      {pendingRemoval && (
        <AlertDialog open onOpenChange={(open) => { if (!open && !busy) setPendingRemoval(null); }}>
          <AlertDialogContent
            initialFocus={pendingRemoval === "all" ? undefined : deleteButtonRef}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.repeat || event.nativeEvent.isComposing)) {
                event.preventDefault();
              }
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>{pendingRemoval === "all" ? "清空所有供应商？" : "删除供应商？"}</AlertDialogTitle>
              <AlertDialogDescription className="break-words">
                {pendingRemoval === "all" ? (
                  <>将永久删除当前账号在数据库中的全部供应商记录及密钥，包括已关闭、已置顶、搜索结果之外和此前已删除的记录。当前列表显示 <strong>{list?.providers.length ?? 0}</strong> 个。此操作无法撤销，建议先导出备份。</>
                ) : (
                  <>将删除「{pendingRemoval.name}」及其保存的 {pendingRemoval.keys.length} 个密钥。
                    <span className="mt-1 block">{new URL(pendingRemoval.baseUrl).host}
                      {pendingRemoval.keys.length === 1 && " · " + pendingRemoval.keys[0].masked}
                    </span>
                  </>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <Button variant="outline" disabled={Boolean(busy)} onClick={() => setPendingRemoval(null)}>取消</Button>
              <Button ref={deleteButtonRef} variant="destructive" disabled={Boolean(busy)} onClick={() => void confirmRemoval()}>
                {busy ? "删除中…" : pendingRemoval === "all" ? "确认清空所有" : "删除供应商"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </section>
  );
}

function ProviderRow({ provider, disabled, onEdit, onRemove, onToggle, pinned, onMove, refreshing, onRefreshBalance }: {
  provider: ProviderSummary;
  pinned: boolean;
  onMove: (change: OrderChange) => void;
  disabled: boolean;
  refreshing: boolean;
  onRefreshBalance: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onToggle: (value: boolean) => void;
}) {
  const { keys, models, modelTests, balance, enabled } = provider;
  const results = modelTests.filter((test) => models.includes(test.model));
  const passed = results.filter((result) => result.ok).length;
  const status = !keys.length ? "待补密钥" : !results.length ? null :
    !passed ? "测试失败" : passed < results.length ? "部分通过" : "测试通过";
  const keyCount = keys.length + " 个密钥";
  const keyLabel = keys.length === 1 ? keys[0].masked : keyCount;
  const manualBalance = keys[0]?.manualBalance;
  const onlineBalance = manualBalance !== undefined && balance?.kind === "usage" ? null : balance;
  const displayedBalance = onlineBalance ? balanceText(onlineBalance) : manualBalance === undefined ? null : "手动 $" + manualBalance;
  const keyTitle = [keyCount, status, results[0]?.message].filter(Boolean).join(" · ");
  const host = new URL(provider.baseUrl).host;
  const dot = status && (
    <span className={cn("size-1.5 shrink-0 rounded-full", !keys.length
      ? "bg-muted-foreground/60" : !passed ? "bg-red-500" : passed < results.length ? "bg-amber-500" : "bg-emerald-600")}
      role="img" aria-label={status} />
  );

  return (
    <li data-provider-id={provider.id} data-pinned={pinned} data-enabled={enabled}
      className="group/row relative data-[dragging]:opacity-45 data-[drop=before]:shadow-[inset_0_2px_#5145e5] data-[drop=after]:shadow-[inset_0_-2px_#5145e5]">
      <Button variant="ghost" aria-label={`编辑 ${provider.name}`}
        aria-description={displayedBalance ? keyTitle + " · " + displayedBalance : keyTitle} disabled={disabled} onClick={onEdit}
        className={cn("h-auto min-h-12 w-full cursor-pointer justify-start gap-2 rounded-none border-0 py-[7px] pr-3 pl-3.5 text-left font-normal text-[#1b1b22] hover:bg-muted/50 focus-visible:ring-inset active:translate-y-0 sm:gap-3 dark:text-foreground",
          !enabled && "text-muted-foreground dark:text-muted-foreground")}>
        <span className="w-[22px] shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-[13px] leading-[18px] font-medium tracking-[-0.005em]">
            <span className="truncate" title={provider.name}>{provider.name}</span>
            {!enabled && <span className="shrink-0 rounded bg-muted px-1 text-[10px] leading-[15px]">已关闭</span>}
            <span className="ml-auto flex shrink-0 items-center gap-1 text-[11px] font-normal text-muted-foreground sm:hidden">
              {dot}{keyCount}
            </span>
          </span>
          <span className="mt-px flex gap-1 text-[11.5px] leading-4 text-[#686872] group-data-[enabled=false]/row:opacity-50 dark:text-muted-foreground">
            <span className="truncate" title={host}>{host}</span>
            <span className="shrink-0">· {models.length} 个模型</span>
            {displayedBalance && <span className="truncate" title={onlineBalance ? balanceTitle(onlineBalance) : "首选密钥手动余额"}>
              · {displayedBalance}
            </span>}
          </span>
        </span>
        <span className="hidden h-[22px] w-32 shrink-0 items-center gap-1.5 px-2 text-[11.5px] text-[#686872] group-data-[enabled=false]/row:opacity-50 sm:flex dark:text-muted-foreground"
          title={keyTitle}>
          {dot}
          <span className={cn("truncate", !dot && "pl-3", keys.length === 1 && "font-mono text-[11px]")}>{keyLabel}</span>
        </span>
        <span className={cn("shrink-0", keys.length ? "w-[7.5rem]" : "w-24")} aria-hidden="true" />
      </Button>
      <ProviderDragHandle id={provider.id} name={provider.name} disabled={disabled} onMove={onMove} onEdit={onEdit} />
      <span className="absolute top-1/2 right-[54px] flex -translate-y-1/2 items-center gap-0.5">
        {!!keys.length && <Button variant="ghost" size="icon-xs" disabled={disabled} aria-busy={refreshing}
          aria-label={`刷新 ${provider.name} 的首选密钥余额`} title="刷新首选密钥余额"
          className="text-muted-foreground" onClick={onRefreshBalance}>
          <RefreshCwIcon className={cn("size-3.5", refreshing && "animate-spin")} />
        </Button>}
        <Button variant="ghost" size="icon-xs" disabled={disabled} aria-pressed={pinned}
          aria-label={(pinned ? "取消置顶 " : "置顶 ") + provider.name} title={pinned ? "取消置顶" : "置顶"}
          onClick={() => onMove({ id: provider.id, pinned: !pinned })}
          className={pinned ? "text-indigo-600 dark:text-indigo-300" : "text-muted-foreground"}>
          <PinIcon className={cn("size-3.5", pinned && "fill-current")} />
        </Button>
        <Button variant="ghost" size="icon-xs" disabled={disabled} aria-label={`删除 ${provider.name}`}
          title="删除供应商" onClick={onRemove}
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive">
          <Trash2Icon className="size-3.5" />
        </Button>
      </span>
      <span className="absolute top-1/2 right-2 flex -translate-y-1/2">
        <Switch size="sm" checked={enabled} disabled={disabled || !keys.length}
          className="cursor-pointer bg-zinc-300 data-[checked=true]:bg-[#1b1b22] dark:bg-muted dark:data-[checked=true]:bg-[#6559f5]"
          aria-label={`启用 ${provider.name}`} onCheckedChange={onToggle} />
      </span>
    </li>
  );
}
