import { useState, type RefObject } from "react";
import { CheckIcon, CirclePlusIcon, CopyIcon, PencilIcon, RefreshCwIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { maxProviderKeys, type KeySettings, type ProviderSummary } from "@/features/key-providers/types";
import { cn } from "@/lib/utils";
import { balanceText, balanceTitle } from "./balance-label";
import { Field } from "./provider-field";
import { messageFor, providerRequest } from "./use-provider-manager";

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

const periods = { day: "每日", month: "每月", total: "累计" };
const pill = "h-5 rounded-md px-1 text-[11px]! text-muted-foreground";
type Setting = "note" | "concurrency" | "manualBalance" | "spendLimit";
const labels = { note: "备注", concurrency: "并发数", manualBalance: "手动余额（美元）", spendLimit: "聊天消费上限（美元）" };

function SettingEditor({ row, field, onChange, close, report }: {
  row: KeyRow; field: Setting; onChange: (patch: KeySettings) => void;
  close: () => void; report: Props["report"];
}) {
  const [value, setValue] = useState(String(row[field] ?? ""));
  const [period, setPeriod] = useState(row.spendPeriod ?? "total");
  function apply() {
    const text = value.trim();
    if (field === "note") onChange({ note: text });
    else {
      const n = Number(text);
      if (text && (!/^\d{1,13}(?:\.\d{1,6})?$/.test(text) || !Number.isFinite(n) ||
        (field === "concurrency" && (!Number.isInteger(n) || n > 1000)) ||
        (field === "spendLimit" && (n <= 0 || n > 1e6)) || n > 1e12)) {
        return report(field === "concurrency" ? "并发数须为 0 至 1000 的整数。" : "请输入有效金额。", true);
      }
      onChange({ [field]: text ? n : undefined, ...(field === "spendLimit" && { spendPeriod: text ? period : undefined }) });
    }
    close();
  }
  return (
    <div className="w-full space-y-1 pb-1">
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-xs">{labels[field]}</span>
        {field === "spendLimit" && (Object.keys(periods) as (keyof typeof periods)[]).map((unit) => (
          <Button key={unit} size="xs" variant={unit === period ? "secondary" : "ghost"} aria-pressed={unit === period}
            onClick={() => setPeriod(unit)}>{periods[unit]}</Button>
        ))}
        <Input autoFocus className="min-w-28 flex-1" aria-label={labels[field]} value={value} maxLength={field === "note" ? 80 : 20}
          placeholder={field === "note" ? "名称，例如个人或团队" : "留空清除"}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") apply();
            if (event.key === "Escape") { event.stopPropagation(); close(); }
          }} />
        <Button size="xs" variant="ghost" onClick={close}>取消</Button>
        <Button size="xs" variant="outline" onClick={apply}>确定</Button>
      </div>
      {field === "spendLimit" && <p className="text-[11px] text-muted-foreground">
        按聊天接口返回的美元费用累计，达到上限或未返回费用后暂停此密钥。单次请求可能超限，周期按 UTC 重置，不含模型测试。
      </p>}
      {field === "manualBalance" && <p className="text-[11px] text-muted-foreground">仅作记录，手动余额不会随请求自动扣减。</p>}
    </div>
  );
}

function KeyEntry({ row, index, config }: { row: KeyRow; index: number; config: Props }) {
  const { provider, copying, sameOrigin, sameEndpoint, disabled, rows, change, focusRef, report, onBalance } = config;
  const [editing, setEditing] = useState(false);
  const [visible, setVisible] = useState(false);
  const [setting, setSetting] = useState<Setting>();
  const [busy, setBusy] = useState(false);
  const isDraft = copying || !provider?.keys.length;
  const active = row.enabled !== false;
  const others = rows.filter((item) => item !== row);
  const several = rows.filter((item) => item.enabled !== false).length > 1;
  const fallback = row.masked && (sameOrigin
    ? row.masked + (copying ? " · 沿用 " + provider?.name + " 的密钥，或粘贴新的" : " · 粘贴新密钥以替换")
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
  async function copy() {
    if (!provider || !row.id) return;
    setBusy(true);
    try {
      await providerRequest("/" + encodeURIComponent(provider.id) + "/clipboard", {
        method: "POST", body: JSON.stringify({ keyId: row.id, updatedAt: provider.updatedAt }),
      });
      report("密钥已复制。");
    } catch (error) {
      report(messageFor(error), true);
    } finally {
      setBusy(false);
    }
  }
  const onlineBalance = (
    <Button variant="ghost" className={pill} disabled={disabled || (!row.value.trim() && (!row.id || !sameOrigin))}
      aria-label={"查询密钥 " + (index + 1) + " 的余额"}
      aria-description={row.balance ? balanceTitle(row.balance) : undefined}
      title={row.balance ? balanceTitle(row.balance) : "查询在线余额"} onClick={() => onBalance(row)}>
      <RefreshCwIcon /><span className="max-w-48 truncate">{row.balance ? balanceText(row.balance, true) : "查余额"}</span>
    </Button>
  );
  const input = (
    <div className="flex w-full items-center gap-1">
      <Input ref={index === 0 ? focusRef : undefined} aria-label={isDraft ? "API 密钥" : row.id ? "替换密钥 " + (index + 1) : "新密钥"}
        autoFocus={editing || (!isDraft && !row.id)} type={visible ? "text" : "password"} autoComplete="new-password"
        className="flex-1" spellCheck={false} disabled={disabled} maxLength={4096}
        placeholder={fallback || "输入 API Key"} value={row.value}
        onPaste={(event) => {
          const values = [...new Set(event.clipboardData.getData("text").trim().split(/[,;，；\s]+/).filter(Boolean))];
          if (values.length < 2 || (row.id && !copying)) return;
          event.preventDefault();
          if (others.length + values.length > maxProviderKeys) return report("最多配置 20 个密钥。", true);
          change([...rows.slice(0, index), { ...row, value: values[0], balance: values[0] === row.value.trim() ? row.balance : null }, ...values.slice(1).map((value) =>
            ({ value, rowId: crypto.randomUUID() })), ...rows.slice(index + 1)]);
        }}
        onChange={(event) => replaceValue(event.target.value)} />
      <Button size="xs" variant="ghost" disabled={disabled} className="text-muted-foreground" onClick={() => setVisible(!visible)}>
        {visible ? "隐藏" : "显示"}
      </Button>
      {editing && <Button variant="ghost" size="xs" disabled={disabled} onClick={() => { replaceValue(""); setEditing(false); setVisible(false); }}>取消</Button>}
      {rows.length > 1 && !editing && (isDraft || !row.id) && <Button variant="ghost" size="icon-xs" disabled={disabled} aria-label={"移除密钥 " + (index + 1)}
        onClick={() => removeOrDisable(true)}><XIcon /></Button>}
    </div>
  );
  if (isDraft || !row.id) return (
    <div className={cn("space-y-1.5", !isDraft && "px-2.5 py-2")}>
      {input}
      <div className="flex items-center gap-1">
        <Input aria-label={"密钥备注 " + (index + 1)} placeholder="名称（可选），例如团队" disabled={disabled}
          maxLength={80} value={row.note ?? ""} onChange={(event) => patch({ note: event.target.value })} />
        {onlineBalance}
      </div>
    </div>
  );
  return (
    <div className="flex min-h-[38px] flex-wrap items-center gap-x-1 gap-y-1.5 px-2.5 py-[5px]">
      <Button variant="outline" size="icon-xs" aria-label={"使用密钥 " + (index + 1)} aria-pressed={active}
        disabled={disabled} className={cn("mr-1 size-4 rounded-full", active && "border-foreground bg-foreground text-background hover:bg-foreground hover:text-background")}
        onClick={() => removeOrDisable(false)}>{active && <CheckIcon />}</Button>
      <Button variant="ghost" size="xs" className="max-w-40 truncate px-0.5 font-mono" title="修改备注" disabled={disabled}
        onClick={() => setSetting("note")}><span className="truncate">{row.note || row.masked}</span></Button>
      {row.note ? <span className="font-mono text-[11px] text-muted-foreground">{row.masked}</span> :
        <Button size="xs" variant="secondary" className={pill} disabled={disabled} onClick={() => setSetting("note")}>加备注</Button>}
      <Button variant="ghost" size="icon-xs" title="复制" aria-label={"复制密钥 " + (index + 1)} disabled={disabled || busy || !!row.value}
        onClick={copy}><CopyIcon /></Button>
      <Button variant="ghost" size="icon-xs" title="替换密钥" aria-label={"编辑密钥 " + (index + 1)} disabled={disabled}
        onClick={() => { setEditing(!editing); setVisible(false); }}><PencilIcon /></Button>
      <Button variant="ghost" className={pill} disabled={disabled} onClick={() => setSetting("concurrency")}>
        {row.concurrency ? "并发 " + row.concurrency : "并发不限"}
      </Button>
      {onlineBalance}
      <Button variant="ghost" className={pill} disabled={disabled} onClick={() => setSetting("manualBalance")}>
        {row.manualBalance === undefined ? "手动余额" : "手动 $" + row.manualBalance}
      </Button>
      <Button variant="ghost" className={pill} disabled={disabled} onClick={() => setSetting("spendLimit")}>
        {row.spendLimit ? periods[row.spendPeriod ?? "total"] + " $" + row.spendLimit : "无消费上限"}
      </Button>
      <span className="ml-auto flex items-center gap-1">
        {index === 0
          ? <span className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">{several ? "首选" : "使用中"}</span>
          : <Button size="xs" variant="ghost" disabled={disabled} onClick={promote}>{active ? "设为首选" : "启用并首选"}</Button>}
        {rows.length > 1 && <Button variant="ghost" size="icon-xs" disabled={disabled} aria-label={"移除密钥 " + (index + 1)}
          onClick={() => removeOrDisable(true)}><XIcon /></Button>}
      </span>
      {setting && !disabled && <SettingEditor key={setting} field={setting} row={row} onChange={patch} report={report} close={() => setSetting(undefined)} />}
      {(editing || row.value || !sameOrigin) && input}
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
