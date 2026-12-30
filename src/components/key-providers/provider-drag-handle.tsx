import { useCallback, useEffect, useRef, type PointerEvent } from "react";
import { BoxIcon, GripVerticalIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { OrderChange } from "@/features/key-providers/provider-order";

type Drag = { y: number; active: boolean; source: HTMLElement; target?: HTMLElement };

export function ProviderDragHandle({ id, name, disabled, onMove, onEdit }: {
  id: string; name: string; disabled: boolean; onMove: (change: OrderChange) => void; onEdit: () => void;
}) {
  const drag = useRef<Drag | null>(null);
  const ignoreClick = useRef(false);
  const cancel = useCallback(() => {
    const current = drag.current;
    if (!current) return;
    delete current.source.dataset.dragging;
    if (current.target) delete current.target.dataset.drop;
    drag.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  function move(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current) return;
    const { clientX, clientY } = event;
    if (!current.active && Math.abs(clientY - current.y) < 5) return;
    current.active = true;
    ignoreClick.current = true;
    current.source.dataset.dragging = "true";
    if (current.target) delete current.target.dataset.drop;
    current.target = undefined;
    const target = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-provider-id]");
    if (!target || target === current.source || target.parentElement !== current.source.parentElement ||
        target.dataset.pinned !== current.source.dataset.pinned) return;
    const rect = target.getBoundingClientRect();
    target.dataset.drop = clientY >= rect.top + rect.height / 2 ? "after" : "before";
    current.target = target;
    if (clientY < 60 || clientY > window.innerHeight - 60) target.scrollIntoView({ block: "nearest" });
  }

  return (
    <Button variant="ghost" disabled={disabled} aria-label={"拖动排序 " + name} title="拖动排序，也可用上下方向键移动"
      className="absolute top-1/2 left-0 h-10 w-10 -translate-y-1/2 cursor-grab touch-none gap-0 rounded-lg p-0 text-[#686872] hover:bg-transparent active:translate-y-[-50%] active:cursor-grabbing dark:text-muted-foreground"
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        ignoreClick.current = false;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { y: event.clientY, active: false, source: event.currentTarget.parentElement! };
      }}
      onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={cancel}
      onPointerUp={() => {
        const target = drag.current?.target;
        const targetId = target?.dataset.providerId;
        const after = target?.dataset.drop === "after";
        cancel();
        if (targetId) onMove({ id, target: targetId, after });
      }}
      onClick={(event) => { if (!ignoreClick.current || event.detail === 0) onEdit(); }}
      onKeyDown={(event) => {
        if (event.key === "Escape") return cancel();
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        const row = event.currentTarget.parentElement!;
        const after = event.key === "ArrowDown";
        const adjacent = after ? row.nextElementSibling : row.previousElementSibling;
        if (adjacent instanceof HTMLElement && adjacent.dataset.pinned === row.dataset.pinned && adjacent.dataset.providerId) {
          onMove({ id, target: adjacent.dataset.providerId, after });
        }
      }}>
      <GripVerticalIcon className="absolute left-px size-3 opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100" />
      <BoxIcon className="ml-2.5 size-[22px] group-data-[enabled=false]/row:opacity-50" strokeWidth={2.1} />
    </Button>
  );
}
