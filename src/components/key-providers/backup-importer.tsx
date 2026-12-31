"use client";

import { useMemo, useRef, useState } from "react";
import { CheckIcon, FileUpIcon, LoaderCircleIcon } from "lucide-react";
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { maxBackupBytes, providerProtocols, type BackupPreview } from "@/features/key-providers/types";
import { cn } from "@/lib/utils";
import { messageFor, providerRequest } from "./use-provider-manager";

export function BackupImporter({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const { toast } = useToast();
  const picker = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<BackupPreview>();
  const restoring = preview?.canRestoreOrder;
  const [selected, setSelected] = useState(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    return preview?.items.filter((item) => [item.name, item.host, providerProtocols[item.protocol]]
      .some((field) => field.toLowerCase().includes(term))) ?? [];
  }, [preview, query]);

  function select(ids: string[], checked: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function choose(next?: File) {
    if (busy || !next) return;
    if (password.current) password.current.value = "";
    if (!next.size || next.size > maxBackupBytes) {
      setFile(undefined);
      setError("请选择非空且不超过 64 MB 的备份文件。");
      return;
    }
    setError("");
    setFile(next);
  }

  async function submit() {
    if (!file || busy) return;
    setError("");
    setBusy(true);
    try {
      const body = new FormData();
      body.set("file", file);
      body.set("password", password.current?.value ?? "");
      const headers = { "X-Provider-Import": restoring ? "restore-order" : preview ? "confirm" : "preview" };
      const options = { method: "POST", body, headers };
      if (!preview) {
        const result = await providerRequest<BackupPreview>("/import", options);
        setPreview(result);
        setSelected(new Set(result.items.map((item) => item.id)));
        return;
      }
      for (const id of selected) body.append("selected", id);
      const result = await providerRequest<{ imported: number }>("/import", options);
      toast({ tone: "success", message: restoring ? "已按备份恢复顺序。" : "已导入 " + result.imported + " 个供应商。" });
      onImported();
    } catch (cause) {
      const message = messageFor(cause);
      setError(message);
      toast({ tone: "error", message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <AlertDialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-[660px] flex-col overflow-hidden rounded-[20px] bg-card p-0">
        <div className="shrink-0 space-y-1 border-b px-5 py-4">
          <AlertDialogTitle>{preview ? preview.source + " · 导入预览" : "导入备份"}</AlertDialogTitle>
          <AlertDialogDescription>
            {restoring ? "未置顶的供应商顺序与备份相反。恢复只调整顺序，保留置顶、配置和密钥。" :
              preview ? "仅添加勾选的供应商，已有配置保持不变。缺少密钥的供应商将停用。" :
              "从 Light、CC Switch 或 Magpie 迁移供应商、接口地址、模型和 API Key。"}
          </AlertDialogDescription>
        </div>
        <div className="min-h-0 space-y-4 overflow-y-auto px-5 py-4">
          <div className={cn("space-y-4", preview && "hidden")}>
            <Input type="file" aria-label="备份文件" className="hidden" ref={picker}
              accept=".db,.sqlite,.sqlite3,.sql,.json,.magpie-backup,.bak"
              onChange={(event) => { choose(event.target.files?.[0]); event.target.value = ""; }} />
            <Button variant="outline" disabled={busy}
              className="h-28 w-full flex-col gap-2 overflow-hidden rounded-xl border-dashed bg-muted/30"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => { event.preventDefault(); choose(event.dataTransfer.files[0]); }}
              onClick={() => picker.current?.click()}>
              <FileUpIcon className="size-6 text-indigo-500" />
              <span className="max-w-full truncate">{file?.name ?? "选择或拖入备份文件"}</span>
              <span className="text-xs font-normal text-muted-foreground">
                {file ? "点击更换文件" : "单个文件，最大 64 MB"}
              </span>
            </Button>
            <div className="space-y-1.5 text-sm leading-5 text-muted-foreground">
              <p><strong className="text-foreground">CC Switch</strong>　选择导出的 .sql 或自动备份的 .db 文件。</p>
              <p><strong className="text-foreground">Magpie</strong>　选择 .magpie-backup、providers.json 或自动备份 JSON。</p>
              <p><strong className="text-foreground">Light</strong>　选择从 Key 管理导出的 light-providers JSON 文件。</p>
              <p>Magpie 自动备份通常不含密钥。要一起迁移密钥，请在导出时勾选包含密钥。</p>
            </div>
            <Input ref={password} type="password" autoComplete="new-password" maxLength={1024}
              aria-label="备份密码" placeholder="备份密码（仅 Magpie 加密备份需要）" disabled={busy}
              onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) void submit(); }} />
            <p className="text-xs leading-5 text-muted-foreground">
              预览和导入时，文件会交给当前应用服务器解析。确认后只保存所选供应商，原文件与备份密码不入库。
            </p>
          </div>
          {restoring && <p className="text-sm">已匹配备份中的全部供应商，无需重复导入。</p>}
          {preview && !restoring && (
            <>
              <div className="space-y-1 text-sm">
                <p className="font-medium">可导入 {preview.items.length} 个 · 已选 {selected.size} 个</p>
                {preview.skipped.map(({ reason, count }) => (
                  <p key={reason} className="text-xs text-muted-foreground">跳过 {count} 个 · {reason}</p>
                ))}
              </div>
              {!!preview.items.length && (
                <>
                  <div className="flex items-center gap-2">
                    <Input className="h-8 flex-1" aria-label="筛选供应商" placeholder="搜索名称、域名或协议"
                      value={query} onChange={(event) => setQuery(event.target.value)} />
                    <Button variant="outline" disabled={busy} onClick={() => select(visible.map((item) => item.id), true)}>
                      {query ? "选中匹配项" : "全选"}
                    </Button>
                    <Button variant="outline" disabled={busy} onClick={() => select(visible.map((item) => item.id), false)}>
                      {query ? "取消匹配项" : "全不选"}
                    </Button>
                  </div>
                  <div className="max-h-[42dvh] divide-y overflow-y-auto rounded-xl border">
                    {!visible.length && <p className="p-4 text-sm text-muted-foreground">没有匹配的供应商</p>}
                    {visible.map((item) => {
                      const checked = selected.has(item.id);
                      return (
                        <Button key={item.id} variant="ghost" role="checkbox" aria-checked={checked}
                          disabled={busy} className="h-auto w-full justify-start gap-3 rounded-none px-3 py-3 text-left font-normal"
                          onClick={() => select([item.id], !checked)}>
                          <span className={cn("grid size-5 shrink-0 place-items-center rounded-md border",
                            checked && "border-indigo-600 bg-indigo-600 text-white")}>
                            {checked && <CheckIcon className="size-3.5" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium">{item.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {item.host} · {providerProtocols[item.protocol]}
                            </span>
                          </span>
                          <span className="text-right text-xs text-muted-foreground">
                            <span className="block">{item.modelCount} 个模型</span>
                            {item.keyCount ? item.keyCount + " 个密钥" + (item.enabled ? "" : " · 已停用") : "待补密钥"}
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </div>
        <AlertDialogFooter className="mt-0 shrink-0 border-t px-5 py-3">
          {preview && <Button variant="ghost" className="mr-auto" disabled={busy}
            onClick={() => { setPreview(undefined); setQuery(""); setError(""); }}>上一步</Button>}
          <Button variant="ghost" disabled={busy} onClick={onClose}>取消</Button>
          <Button className="bg-[#5145e5] text-white hover:bg-[#473bd3]" disabled={busy || !file || (!!preview && !restoring && !selected.size)}
            onClick={() => void submit()}>
            {busy && <LoaderCircleIcon className="animate-spin" />}
            {restoring ? "按备份恢复顺序" : preview ? "确认导入 " + selected.size + " 个" : "预览备份"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
