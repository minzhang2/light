import { useState } from "react";
import { CheckIcon, LoaderCircleIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { protocolLabels, type ProtocolProbe } from "@/features/key-providers/protocol-detection";
import type { ProviderProtocol } from "@/features/key-providers/types";
import { cn } from "@/lib/utils";

type Props = {
  rows: ProtocolProbe[];
  current: ProviderProtocol;
  disabled: boolean;
  onApply: (row: ProtocolProbe) => void;
};

export function ProtocolResults({ rows, current, disabled, onApply }: Props) {
  const [choice, setChoice] = useState<ProviderProtocol>();
  const passed = rows.filter((row) => row.result?.ok);
  const selected = passed.find((row) => row.protocol === (choice ?? current)) ?? passed[0];
  return (
    <div className="space-y-1" aria-label="协议检测结果" role="group">
      {rows.map((row) => {
        const { protocol, result, state, model, baseUrl, error } = row;
        const active = selected === row;
        return (
          <div key={protocol}>
            <Button variant="ghost" aria-pressed={active} disabled={disabled || !result?.ok}
              aria-label={"选择 " + protocolLabels[protocol]} aria-description={baseUrl} onClick={() => setChoice(protocol)}
              className={cn("grid h-auto! max-h-none! w-full grid-cols-[5.75rem_minmax(0,1fr)_auto] gap-1 px-1.5 py-1 text-left disabled:opacity-100!",
                active && "border-indigo-500/40 bg-indigo-500/10 text-indigo-700 hover:bg-indigo-500/15 dark:text-indigo-300")}>
              <span className="flex items-center gap-1.5">
                <span className={cn("size-3 rounded-full border", active && "border-[4px] border-indigo-500")} />
                {protocolLabels[protocol]}
              </span>
              <span className="min-w-0 truncate font-mono text-[11px]" title={baseUrl}>{baseUrl}</span>
              <span className={cn("flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] tabular-nums",
                result?.ok ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" :
                  error ? "bg-destructive/10 text-destructive" : "text-muted-foreground")}>
                {state === "running" ? <><LoaderCircleIcon className="size-3 animate-spin" />检测中</> :
                  state === "waiting" ? "等待中" : <>
                    {result?.ok ? <CheckIcon className="size-3" /> : <XIcon className="size-3" />}
                    {result ? (result.latency < 1000 ? result.latency + " ms" : Number((result.latency / 1000).toFixed(2)) + " 秒") : "失败"}
                  </>}
              </span>
            </Button>
            {(model || error) && <p className="px-1.5 text-[11px] break-all text-muted-foreground sm:pl-[6.375rem]">
              {model}{model && error && " · "}<span className="text-destructive">{error}</span>
            </p>}
          </div>
        );
      })}
      <Button variant="outline" disabled={disabled || !selected} onClick={() => selected && onApply(selected)}>
        使用检测结果
      </Button>
    </div>
  );
}
