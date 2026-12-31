import { useId, useRef, useState, type RefObject } from "react";
import { CheckIcon, CirclePlusIcon, PencilIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { maskProviderKey } from "@/features/key-providers/mask-key";
import { maxProviderKeys, type KeySettings, type ProviderSummary } from "@/features/key-providers/types";
import { cn } from "@/lib/utils";
import { balanceText, balanceTitle } from "./balance-label";
import { Field } from "./provider-field";
import { KeyActions } from "./key-actions";

export type KeyRow = KeySettings & { rowId: string; id?: string; masked?: string; value: string };

export function keyInput(row: KeyRow) {
  const { id, note, enabled, concurrency, manualBalance, balance, spendLimit, spendPeriod } = row;
  return { id, secret: row.value.trim() || undefined, note, enabled, concurrency, manualBalance, balance, spendLimit, spendPeriod };
}

type Props = {
  rows: KeyRow[];
  provider: ProviderSummary | null;
  copying: boolean;
  sameOrigin: boolean;
  sameEndpoint: boolean;
  disabled: boolean;
  focusRef: RefObject<HTMLInputElement | null>;
  change: (rows: KeyRow[]) => void;
  onBalance: (row: KeyRow) => void;
  report: (message: string, error?: boolean) => void;
};

const pill = "h-5 rounded-md px-1 text-[11px]! text-muted-foreground";

function KeyEntry({ row, index, config }: { row: KeyRow; index: number; config: Props }) {
  const { provider, copying, sameOrigin, sameEndpoint, disabled, rows, change, focusRef, report, onBalance } = config;
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const replacement = useRef<HTMLInputElement>(null);
  const editorId = useId();
  const [visible, setVisible] = useState(false);
  const isDraft = copying || !provider?.keys.length;
  const active = row.enabled !== false;
  const others = rows.filter((item) => item !== row);
  const several = rows.filter((item) => item.enabled !== false).length > 1;
  const fallback = row.masked && (sameOrigin
    ? row.masked + " · 沿用 " + provider?.name + " 的密钥，或粘贴新的"
    : "接口域名已更换，请输入新密钥");
  const patch = (fields: Partial<KeyRow>) => change(rows.map((item) => item === row ? { ...item, ...fields } : item));
  function replaceValue(value: string) {
    if (value.trim() === row.value.trim()) return patch({ value });
    const saved = sameEndpoint && !copying && !value.trim() && provider?.keys.find((key) => key.id === row.id);
    patch({ value, balance: saved ? saved.balance : null });
  }
  const promote = () => change([{ ...row, enabled: true }, ...others]);
  function removeOrDisable(remove: boolean) {
    if (index === 0 && !several && !remove) return report("至少保留一个使用中的密钥，或关闭整个供应商。", true);
    const next = others.find((item) => item.enabled !== false) ?? others[0];
    if (!next) return;
    if (index !== 0) return remove ? change(others) : patch({ enabled: !active });
    change([{ ...next, enabled: true }, ...others.filter((item) => item !== next), ...(remove ? [] : [{ ...row, enabled: false }])]);
  }
  const secret = row.value.trim();
  const expanded = editing || !sameOrigin;
  const inputMode = isDraft || !row.id || expanded;
  const saved = !secret && row.id && provider && sameOrigin && (!editing || copying)
    ? { provider, keyId: row.id } : undefined;
  const actions = (
    <KeyActions key={saved ? "saved" : inputMode ? "input" : "replacement"} number={index + 1}
      value={secret} inputMode={inputMode} saved={saved} disabled={disabled} visible={visible} onVisible={setVisible} report={report} />
  );
  const onlineBalance = (
    <Button variant="ghost" className={pill} disabled={disabled || (!row.value.trim() && (!row.id || !sameOrigin))}
      aria-label={"查询密钥 " + (index + 1) + " 的余额"}
      aria-description={row.balance ? balanceTitle(row.balance) : undefined}
      title={row.balance ? balanceTitle(row.balance) : "查询在线余额"} onClick={() => onBalance(row)}>
      <RefreshCwIcon /><span className="max-w-48 truncate">{row.balance ? balanceText(row.balance, true) : "查余额"}</span>
    </Button>
  );
  if (isDraft || !row.id) return (
    <div className={cn("flex w-full flex-wrap items-center gap-1", !isDraft && "px-2.5 py-2")}>
      <Input ref={index === 0 ? focusRef : undefined} aria-label={isDraft ? "API 密钥" : "新密钥"}
        autoFocus={!isDraft} type={visible ? "text" : "password"} autoComplete="new-password"
        className="min-w-28 flex-1" spellCheck={false} disabled={disabled} maxLength={4096}
        placeholder={fallback || "输入 API Key"} value={row.value}
        onPaste={(event) => {
          const values = [...new Set(event.clipboardData.getData("text").trim().split(/[,;，；\s]+/).filter(Boolean))];
          if (values.length < 2) return;
          event.preventDefault();
          if (others.length + values.length > maxProviderKeys) return report("最多配置 20 个密钥。", true);
          change([...rows.slice(0, index), { ...row, value: values[0], balance: values[0] === row.value.trim() ? row.balance : null }, ...values.slice(1).map((value) =>
            ({ value, rowId: crypto.randomUUID() })), ...rows.slice(index + 1)]);
        }}
        onChange={(event) => replaceValue(event.target.value)} />
      {actions}
      {rows.length > 1 && <Button variant="ghost" size="icon-xs" disabled={disabled} aria-label={"移除密钥 " + (index + 1)}
        onClick={() => removeOrDisable(true)}><XIcon /></Button>}
      {onlineBalance}
    </div>
  );
  const masked = secret && !expanded ? maskProviderKey(secret) : row.masked;
  function closeEditor() {
    setVisible(false);
    setEditing(false);
    if (sameOrigin) trigger.current?.focus();
    else replacement.current?.focus();
  }

  return (
    <div className="flex min-h-[38px] flex-wrap items-center gap-x-1 gap-y-1.5 px-2.5 py-[5px]">
      <Button variant="outline" size="icon-xs" aria-label={"使用密钥 " + (index + 1)} aria-pressed={active}
        disabled={disabled} className={cn("mr-1 size-4 rounded-full", active && "border-foreground bg-foreground text-background hover:bg-foreground hover:text-background")}
        onClick={() => removeOrDisable(false)}>{active && <CheckIcon />}</Button>
      <Button ref={trigger} variant="ghost" size="xs" className="gap-1.5 px-1" disabled={disabled}
        aria-expanded={expanded} aria-controls={expanded ? editorId : undefined}
        aria-label={`${editing && sameOrigin ? "收起" : "更换"}密钥 ${index + 1} ${masked}`}
        onClick={() => {
          if (!sameOrigin) return replacement.current?.select();
          if (editing) return closeEditor();
          setVisible(false);
          setEditing(true);
        }}>
        <span className="font-mono">{masked}</span>
        <span className="flex items-center gap-1 text-indigo-600 dark:text-indigo-300">
          <PencilIcon />{editing && sameOrigin ? "收起" : "更换"}
        </span>
      </Button>
      {!expanded && actions}
      {onlineBalance}
      <span className="ml-auto flex items-center gap-1">
        {index === 0
          ? <span className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">{several ? "首选" : "使用中"}</span>
          : <Button size="xs" variant="ghost" disabled={disabled} onClick={promote}>{active ? "设为首选" : "启用并首选"}</Button>}
        {rows.length > 1 && <Button variant="ghost" size="icon-xs" disabled={disabled} aria-label={"移除密钥 " + (index + 1)}
          onClick={() => removeOrDisable(true)}><XIcon /></Button>}
      </span>
      {expanded && (
        <div id={editorId} className="mb-1 w-full min-w-0 space-y-1.5 rounded-lg bg-muted/60 p-2"
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            closeEditor();
          }}>
          <div className="flex items-center gap-1">
            <Input ref={replacement} aria-label={"新密钥 " + (index + 1)} aria-describedby={editorId + "-hint"}
              autoFocus={editing} type={visible ? "text" : "password"} autoComplete="new-password"
              autoCapitalize="none" spellCheck={false} disabled={disabled} maxLength={4096}
              className="h-9! flex-1 bg-background font-mono" placeholder="粘贴新的 API Key" value={row.value}
              onChange={(event) => replaceValue(event.target.value)}
              onKeyDown={(event) => {
                if (!event.nativeEvent.isComposing && event.key === "Enter" && sameOrigin) {
                  event.preventDefault();
                  closeEditor();
                }
              }}
              onPaste={(event) => {
                event.preventDefault();
                const text = event.clipboardData.getData("text").trim();
                if (!text || /[,;，；\s]/.test(text)) return report("请一次粘贴一个完整的密钥。", true);
                if (!/^[!-~]{1,4096}$/.test(text)) return report("密钥包含无效字符或超过 4096 个字符。", true);
                replaceValue(text);
              }} />
            {actions}
          </div>
          <p id={editorId + "-hint"} className="text-[11px] text-muted-foreground">
            {sameOrigin ? "留空保留原密钥。" : "接口域名已更换，请填写新密钥。"}
          </p>
        </div>
      )}
    </div>
  );
}

export function KeyAccounts(props: Props) {
  const { rows, disabled, provider, copying, change } = props;
  const draft = copying || !provider?.keys.length;
  return (
    <Field label={draft ? "API 密钥" : "账号"}>
      <div className={draft ? "space-y-2" : "divide-y overflow-hidden rounded-[10px] border"}>
        {rows.map((row, index) => <KeyEntry key={row.rowId} row={row} index={index} config={props} />)}
        {!copying && <Button variant="ghost" size="lg" className="h-[37px] max-h-none! w-full justify-start gap-2 rounded-none px-2.5 text-foreground/80"
          disabled={disabled || rows.length >= maxProviderKeys}
          onClick={() => change([...rows, { rowId: crypto.randomUUID(), value: "" }])}>
          <CirclePlusIcon className="size-4" />添加另一个密钥
        </Button>}
        {draft && <p className="text-[11px] text-muted-foreground">可一次粘贴多个密钥，用逗号或换行分隔。</p>}
      </div>
    </Field>
  );
}
