import { useEffect, useRef, useState } from "react";
import { CopyIcon, EyeIcon, EyeOffIcon, LoaderCircleIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ProviderSummary } from "@/features/key-providers/types";
import { messageFor, providerRequest } from "./use-provider-manager";

type Props = {
  number: number;
  value: string;
  inputMode: boolean;
  saved?: { provider: ProviderSummary; keyId: string };
  disabled: boolean;
  visible: boolean;
  onVisible: (show: boolean) => void;
  report: (message: string, error?: boolean) => void;
};

export function KeyActions({ number, value, inputMode, saved, disabled, visible, onVisible, report }: Props) {
  const [revealed, setRevealed] = useState("");
  const [busy, setBusy] = useState<"copy" | "show">();
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  const display = revealed || (!inputMode && visible ? value : "");
  const shown = visible || !!revealed;
  const label = shown ? "隐藏密钥" : "显示密钥";
  const available = !!value || !!saved;

  async function handle(action: "copy" | "show") {
    if (action === "show" && (shown || !saved)) {
      setRevealed("");
      onVisible(!shown);
      return;
    }
    const task = new AbortController();
    pending.current = task;
    setBusy(action);
    let text = value || revealed;
    try {
      if (!text && saved) {
        const { provider, keyId } = saved;
        const data = await providerRequest<{ secret: string }>(`/${encodeURIComponent(provider.id)}/reveal`, {
          method: "POST", cache: "no-store", signal: task.signal,
          body: JSON.stringify({ keyId, updatedAt: provider.updatedAt }),
        });
        text = data.secret;
      }
      if (!text || task.signal.aborted) return;
      if (action === "copy") {
        await navigator.clipboard.writeText(text);
        report("密钥已复制。");
      } else {
        setRevealed(text);
      }
    } catch (error) {
      if (!task.signal.aborted) report(text ? "复制失败，请检查剪贴板权限。" : messageFor(error), true);
    } finally {
      pending.current = null;
      setBusy(undefined);
    }
  }

  return (
    <>
      <Button variant="ghost" size="icon-xs" title="复制密钥" aria-label={"复制密钥 " + number}
        disabled={disabled || !!busy || !available} onClick={() => handle("copy")}>
        {busy === "copy" ? <LoaderCircleIcon className="animate-spin" /> : <CopyIcon />}
      </Button>
      <Button variant="ghost" size="icon-xs" title={label} aria-label={label + " " + number} aria-pressed={shown}
        disabled={!shown && (disabled || !!busy)} onClick={() => handle("show")}>
        {busy === "show" ? <LoaderCircleIcon className="animate-spin" /> : shown ? <EyeOffIcon /> : <EyeIcon />}
      </Button>
      {display && <code className="order-last w-full rounded-md bg-muted px-2 py-1.5 text-xs break-all select-all">{display}</code>}
    </>
  );
}
