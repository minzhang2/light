import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { QueuedChatTurn } from "./types";
import { formatAttachmentNames } from "./utils";

export function QueuedMessages({
  queue,
  onRemove,
}: {
  queue: QueuedChatTurn[];
  onRemove: (id: string) => void;
}) {
  if (!queue.length) return null;

  return (
    <div className="mb-2 rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-xs">
      <div role="status" className="mb-1 px-1 font-medium text-muted-foreground">
        {queue.length} 条消息排队中
      </div>
      <ol className="max-h-28 space-y-1 overflow-y-auto">
        {queue.map((turn) => (
          <li key={turn.id} className="flex items-center gap-2 rounded-md px-1">
            <span className="min-w-0 flex-1 truncate" title={turn.content}>
              {turn.content || formatAttachmentNames(turn.files)}
              {turn.content && turn.files.length > 0 && ` · ${turn.files.length} 个附件`}
            </span>
            <Button type="button" variant="ghost" size="icon-xs" aria-label="移除排队消息" onClick={() => onRemove(turn.id)}>
              <XIcon className="size-3.5" />
            </Button>
          </li>
        ))}
      </ol>
    </div>
  );
}
