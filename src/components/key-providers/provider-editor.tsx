"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRightIcon, BoxIcon, ChevronLeftIcon, LoaderCircleIcon,
} from "lucide-react";
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  defaultGptModel, providerProtocols, type ProviderCopySource, type ProviderInput, type ProviderProtocol, type ProviderSummary,
} from "@/features/key-providers/types";
import { ProtocolResults } from "./protocol-results";
import { cn } from "@/lib/utils";
import { KeyAccounts, keyInput, type KeyRow } from "./key-accounts";
import { Field } from "./provider-field";
import { ModelPicker, segmentStyle } from "./model-picker";
import { useProviderChecks } from "./use-provider-checks";

type EditorProps = {
  provider: ProviderSummary | null;
  saving: boolean;
  onSave: (input: ProviderInput, copyOf?: ProviderCopySource) => void;
  onRemove: (provider: ProviderSummary) => void;
  onClose: () => void;
};

export function ProviderEditor({ provider, saving, onSave, onClose, onRemove }: EditorProps) {
  const [copyOf, setCopyOf] = useState<ProviderCopySource>();
  const keyRef = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [name, setName] = useState(provider?.name ?? "");
  const [enabled, setEnabled] = useState(provider?.enabled ?? true);
  const [baseUrl, setBaseUrl] = useState(provider?.baseUrl ?? "");
  const [keys, setKeys] = useState<KeyRow[]>(() => provider?.keys.length
    ? provider.keys.map((key) => ({ ...key, rowId: key.id, value: "" }))
    : [{ rowId: "initial", value: "" }]);
  const [chosen, setModels] = useState(provider?.models);
  const checks = useProviderChecks(provider, setModels);
  const { protocol, detectedModels, catalog, modelTests, progress, report } = checks;
  const models = chosen ?? (protocol === "anthropic" ? [] : [defaultGptModel]);
  const disabled = saving || !!progress;
  const endpoint = URL.parse(baseUrl);
  const origin = endpoint?.protocol === "https:" && !endpoint.username && !endpoint.password ? endpoint : null;

  const sameOrigin = !provider || origin?.origin === new URL(provider.baseUrl).origin;
  const sameEndpoint = endpoint?.href.replace(/\/+$/, "") === provider?.baseUrl;

  useEffect(() => {
    if (!copyOf) return;
    const frame = requestAnimationFrame(() => {
      body.current?.scrollTo({ top: 0 });
      keyRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [copyOf]);

  function updateAddress(next: string) {
    const nextEndpoint = URL.parse(next)?.href.replace(/\/+$/, "");
    if (nextEndpoint !== endpoint?.href.replace(/\/+$/, "")) {
      const savedKeys = provider?.baseUrl === nextEndpoint && !copyOf ? provider?.keys : undefined;
      setKeys((current) => current.map((key) => ({
        ...key,
        balance: (!key.value.trim() && savedKeys?.find((saved) => saved.id === key.id)?.balance) || null,
      })));
    }
    setBaseUrl(next);
  }

  function connection(row: KeyRow) {
    return {
      baseUrl, protocol, key: { id: row.id, secret: row.value.trim() || undefined },
      providerId: provider?.id, updatedAt: provider?.updatedAt,
    };
  }

  function check(mode: Parameters<typeof checks.run>[0], model?: string) {
    void checks.run(mode, connection(keys[0]), mode === "protocol" ? chosen ?? [] : models, { model });
  }

  function checkBalance(row: KeyRow) {
    void checks.run("balance", connection(row), [], {
      onBalance: (balance) => setKeys((current) => current.map((key) =>
        key.rowId === row.rowId ? { ...key, balance } : key)),
    });
  }

  function duplicate() {
    if (!provider || disabled || copyOf) return;
    body.current?.focus({ preventScroll: true });
    setCopyOf({ id: provider.id, updatedAt: provider.updatedAt });
    setName((name.trim() || provider.name).slice(0, 97).trimEnd() + " 副本");
    const first = provider.keys[0];
    setKeys([{ rowId: "copy", id: first?.id, masked: first?.masked, value: "" }]);
    checks.resetForCopy();
  }

  function save() {
    if (!name.trim()) return report("请填写供应商名称。", true);
    if (!origin || origin.search || origin.hash) return report("请填写有效的 HTTPS 接口地址。", true);
    if (!sameOrigin && keys.some((key) => !key.value.trim())) return report("更换接口域名后，请重新输入密钥。", true);
    const pending = provider?.keys.length === 0 && !enabled && keys.length === 1 && !keys[0].value.trim();
    if (!pending && keys.some((key) => !key.id && !key.value.trim())) return report("请补全或移除空白密钥。", true);
    onSave({ name, enabled, baseUrl, protocol, keys: pending ? [] : keys.map(keyInput),
      models, detectedModels, modelCatalog: catalog, modelTests }, copyOf);
  }

  return (
    <AlertDialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <AlertDialogContent className={cn(
        "flex max-h-[calc(100dvh-2rem)] max-w-[clamp(600px,56vw,880px)] flex-col overflow-hidden rounded-2xl bg-card p-0 text-[13px] shadow-2xl",
        "[&_[data-slot=button]]:max-h-[27px] [&_[data-slot=button]]:text-xs [&_[data-slot=button]]:font-normal",
        "[&_[data-slot=input]]:h-[27px] [&_[data-slot=input]]:rounded-[7px] [&_[data-slot=input]]:px-2 [&_[data-slot=input]]:py-0 [&_[data-slot=input]]:text-xs",
        "[&_[data-slot=select-trigger]]:h-[27px] [&_[data-slot=select-trigger]]:text-xs",
      )}>
        <div className="flex min-h-12 shrink-0 items-center gap-2 border-b px-3 sm:px-[18px]">
          <Button variant="ghost" disabled={saving} className="-ml-2 gap-0 px-1 text-muted-foreground" onClick={onClose}>
            <ChevronLeftIcon />供应商
          </Button>
          <BoxIcon className="hidden size-[19px] shrink-0 text-muted-foreground sm:block" />
          <AlertDialogTitle className="min-w-0 flex-1 truncate text-[13px]">
            {copyOf ? provider?.name + " 的副本" : name.trim() || (provider ? "编辑供应商" : "添加供应商")}
          </AlertDialogTitle>
          {origin && (
            <a href={origin.origin} rel="noopener noreferrer" target="_blank"
              className="hidden max-w-48 items-center gap-1 text-xs text-indigo-600 hover:underline sm:flex dark:text-indigo-300">
              <span className="truncate">{origin.host}</span><ArrowUpRightIcon className="size-4 shrink-0" />
            </a>
          )}
          <Switch size="sm" aria-label="启用供应商" checked={enabled} onCheckedChange={setEnabled} disabled={saving}
            className="bg-zinc-300 data-[checked=true]:bg-[#1b1b22] dark:data-[checked=true]:bg-indigo-500" />
        </div>
        <AlertDialogDescription className="sr-only">配置供应商地址、密钥和模型，保存后生效。</AlertDialogDescription>

        <div ref={body} tabIndex={-1} className="min-h-0 space-y-2.5 overflow-y-auto overscroll-contain px-3 py-3.5 outline-none sm:px-[18px]">
          <Field label="名称">
            <Input aria-label="供应商名称" value={name} disabled={saving} maxLength={100} placeholder="供应商名称"
              onChange={(event) => setName(event.target.value)} />
          </Field>

          <Field label="Base URL">
            <div className="space-y-1.5">
              <div className="flex flex-wrap rounded-lg bg-muted p-0.5">
                {(Object.keys(providerProtocols) as ProviderProtocol[]).map((choice) => (
                  <Button key={choice} variant="ghost" disabled={disabled} aria-pressed={choice === protocol}
                    className={segmentStyle(choice === protocol)}
                    onClick={() => { if (choice !== protocol) checks.reset(choice); }}>
                    {providerProtocols[choice]}
                  </Button>
                ))}
              </div>
              <Input aria-label="接口地址" value={baseUrl} placeholder="https://api.example.com/v1"
                autoComplete="off" spellCheck={false} disabled={disabled} maxLength={512}
                onChange={(event) => {
                  updateAddress(event.target.value);
                  checks.reset();
                }} />
              <div className="flex flex-wrap items-center gap-1.5">
                <Button variant="outline" disabled={disabled} onClick={() => check("protocol")}>检测协议</Button>
                <Input aria-label="试用模型" className="min-w-32 flex-1" value={checks.trial} disabled={disabled}
                  placeholder="试用模型，留空优先从已选模型中挑选" maxLength={160}
                  onChange={(event) => checks.setTrial(event.target.value)} />
                <Button variant="outline" disabled={disabled} onClick={() => check("single")}>测试单个模型</Button>
              </div>
              {checks.probes.length > 0 && <ProtocolResults rows={checks.probes} current={protocol} disabled={disabled}
                onApply={(row) => {
                  checks.applyProtocol(row, row.baseUrl !== endpoint?.href.replace(/\/+$/, ""));
                  updateAddress(row.baseUrl);
                }} />}
              <p className="text-[11.5px] leading-4 text-muted-foreground">检测会并行测试三种协议，可能产生费用。批量测试仅请求对话模型。</p>
            </div>
          </Field>

          <KeyAccounts rows={keys} copying={!!copyOf} provider={provider} disabled={disabled}
            sameOrigin={sameOrigin} sameEndpoint={sameEndpoint} focusRef={keyRef} report={report} onBalance={checkBalance} change={(next) => {
              if (keys[0].rowId !== next[0].rowId) checks.reset();
              else if (keys[0].value.trim() !== next[0].value.trim()) {
                if (keys[0].id && !copyOf) checks.changePrimarySecret(!!next[0].value.trim());
                else checks.reset();
              }
              setKeys(next);
            }} />

          <ModelPicker models={models} detected={detectedModels} tests={modelTests} disabled={disabled}
            testing={checks.testing} fresh={checks.fresh} onStop={checks.stop}
            key={copyOf ? "copy" : "original"} catalog={catalog} usage={copyOf ? undefined : provider?.usage}
            onCatalog={checks.setCatalog} onClear={checks.clear}
            onChange={setModels} onError={report} onDetect={() => check("detect")} onTest={check}
            onTestSelected={() => check("batch")} />
        </div>

        <AlertDialogFooter className="mt-0 min-h-12 shrink-0 items-center border-t px-3 sm:px-[18px]">
          {provider && !copyOf && (
            <div className="mr-auto flex items-center gap-1 text-muted-foreground">
              <Button variant="ghost" className="px-1.5 hover:text-destructive" disabled={disabled}
                onClick={() => onRemove(provider)}>移除</Button>
              <Button variant="ghost" className="px-1.5" disabled={disabled} onClick={duplicate}
                title="复制当前配置，编辑后另存为新供应商">复制</Button>
            </div>
          )}
          {progress && <Button variant="outline" aria-label="停止当前任务" onClick={checks.stop}>
            <LoaderCircleIcon className="animate-spin" />停止
          </Button>}
          <Button variant="ghost" className="text-muted-foreground" disabled={saving} onClick={onClose}>{copyOf ? "取消" : "关闭"}</Button>
          <Button className="h-6 rounded-md bg-[#5145e5] px-2.5 text-white hover:bg-[#473bd3]" disabled={disabled} onClick={save}>
            {saving && <LoaderCircleIcon className="animate-spin" />}{copyOf ? "添加" : "保存"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
