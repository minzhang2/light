import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import {
  ChevronDownIcon, EyeIcon, ImageIcon, PencilIcon, MessageCircleIcon,
  SearchIcon, SlidersHorizontalIcon, XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { ChatKeyOption } from "@/features/chat/types";
import { modelLabel } from "@/features/key-providers/models";
import { cn } from "@/lib/utils";

type MenuProps = {
  keys: ChatKeyOption[];
  selectedKey: ChatKeyOption | null;
  selectedModel: string;
  disabled: boolean;
  onSelect: (key: ChatKeyOption, model: string) => void;
};

const categories = {
  chat: { name: "对话", icon: MessageCircleIcon, color: "bg-sky-500/10 text-sky-700 dark:text-sky-300" },
  vision: { name: "视觉", icon: EyeIcon, color: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" },
  image: { name: "生图", icon: ImageIcon, color: "bg-violet-500/10 text-violet-700 dark:text-violet-300" },
  edit: { name: "仅编辑", icon: PencilIcon, color: "bg-orange-500/10 text-orange-700 dark:text-orange-300" },
};
type Category = keyof typeof categories;

function providerGroup(provider: ChatKeyOption) {
  const vision = new Set(provider.visionModels);
  const images = new Set(provider.imageModels);
  const edits = new Set(provider.editModels);
  const models = provider.models.map((id) => {
    const kind: Category = edits.has(id) ? "edit" : images.has(id) ? "image" : vision.has(id) ? "vision" : "chat";
    const label = modelLabel(id);
    return { id, kind, label, search: [provider.name, label, id].join(" ").toLowerCase() };
  });
  return { provider, models };
}

export function ChatModelMenu({ disabled, selectedKey, selectedModel, keys, onSelect }: MenuProps) {
  const [open, setOpen] = useState(false);
  const label = selectedModel ? modelLabel(selectedModel) : "选择模型";
  const title = selectedKey ? `${label}（${selectedKey.name}）` : label;

  return (
    <Popover open={open && !disabled} onOpenChange={setOpen}>
      <PopoverTrigger
        disabled={disabled}
        render={<Button id="chat-model" variant="ghost" size="sm" title={title} aria-label={`选择模型，${title}`}
          className="min-w-0 shrink gap-1.5 rounded-full px-2 text-[13px]" />}
      >
        <span className="min-w-0 max-w-56 truncate">{label}</span>
        {selectedKey && (
          <span className="hidden max-w-40 truncate pl-1 font-normal text-muted-foreground sm:block">
            {selectedKey.name}
          </span>
        )}
        <ChevronDownIcon className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent
        side="top" align="start" sideOffset={8} aria-label="选择聊天模型"
        initialFocus={(type) => type !== "touch"}
        className="w-[25rem] max-w-[calc(100vw-1.5rem)] max-h-[min(30rem,var(--available-height,80dvh))] gap-0 overflow-hidden rounded-xl p-0 shadow-lg"
      >
        <ModelList keys={keys} selectedKey={selectedKey} selectedModel={selectedModel}
          onSelect={(provider, model) => {
            onSelect(provider, model);
            setOpen(false);
          }} />
      </PopoverContent>
    </Popover>
  );
}

function ModelList({ keys, selectedKey, selectedModel, onSelect }: Omit<MenuProps, "disabled">) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Category | null>(null);
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const groups = useMemo(() => keys.map(providerGroup), [keys]);
  const rowCount = groups.reduce((count, group) => count + group.models.length + 1, 0);
  const available = useMemo(() => (Object.keys(categories) as Category[]).filter((kind) =>
    groups.some(({ models }) => models.some((model) => model.kind === kind)),
  ), [groups]);
  const term = query.trim().toLowerCase();
  const visible = useMemo(() => {
    const words = term.split(/\s+/);
    return groups.flatMap(({ provider, models }) => {
      const matches = models.filter((model) =>
        (!filter || model.kind === filter) && words.every((word) => model.search.includes(word)));
      return matches.length ? [{ provider, models: matches }] : [];
    });
  }, [groups, term, filter]);

  useLayoutEffect(() => {
    const panel = list.current;
    if (!panel) return;
    // Wait for the popover positioner to constrain the scroll area.
    const frame = requestAnimationFrame(() => {
      const active = panel.querySelector<HTMLElement>('[aria-current="true"]');
      panel.scrollTop = !term && !filter && active ? active.offsetTop - panel.clientHeight / 2 : 0;
    });
    return () => cancelAnimationFrame(frame);
  }, [term, filter]);

  function navigate(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
    const rows = Array.from(list.current?.querySelectorAll<HTMLElement>("[data-model-row]") ?? []);
    const index = rows.indexOf(event.target as HTMLElement);
    const next = index + (event.key === "ArrowDown" ? 1 : -1);
    event.preventDefault();
    if (next < 0) search.current?.focus();
    else rows[next]?.focus();
  }

  return (
    <>
      <div className="flex shrink-0 items-center gap-2 border-b border-border/70 px-3 py-1">
        <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
        <Input ref={search} aria-label="搜索模型或供应商" placeholder="搜索模型或供应商…" value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setCollapsed(new Set());
          }}
          onKeyDown={navigate}
          className="border-0 px-0 shadow-none focus-visible:ring-0 dark:bg-transparent" />
        {query && (
          <Button variant="ghost" size="icon-xs" aria-label="清空搜索" onClick={() => {
            setQuery("");
            setCollapsed(new Set());
            search.current?.focus();
          }}>
            <XIcon />
          </Button>
        )}
      </div>
      {available.length > 1 && (
        <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-border/70 px-3 py-2">
          {available.map((kind) => {
            const { icon: Icon, name, color } = categories[kind];
            const active = filter === kind;
            return (
              <Button key={kind} variant="ghost" size="xs" aria-pressed={active}
                className={cn("rounded-full bg-muted font-normal text-muted-foreground", active && color)}
                onClick={() => {
                  setFilter(active ? null : kind);
                  setCollapsed(new Set());
                }}>
                <Icon />{name}
              </Button>
            );
          })}
        </div>
      )}
      <div ref={list} className="relative min-h-0 overflow-y-auto overscroll-contain scroll-pt-9 p-1.5"
        style={{ height: `${Math.min(rowCount * 38 + 12, 360)}px` }} onKeyDown={navigate}>
        {!visible.length && <p role="status" className="py-8 text-center text-muted-foreground">没有匹配的模型</p>}
        {visible.map(({ provider, models }) => {
          const expanded = !collapsed.has(provider.id);
          return (
            <div key={provider.id} role="group" aria-label={provider.name}>
              <div className="sticky top-0 z-10 bg-popover">
                <Button variant="ghost" size="sm" aria-expanded={expanded} data-model-row=""
                  className="w-full justify-start gap-1.5 px-1.5 font-normal text-muted-foreground aria-expanded:bg-transparent aria-expanded:text-muted-foreground"
                  onClick={() => {
                    const next = new Set(collapsed);
                    if (expanded) next.add(provider.id);
                    else next.delete(provider.id);
                    setCollapsed(next);
                  }}>
                  <ChevronDownIcon className={cn("size-3.5 transition-transform", !expanded && "-rotate-90")} />
                  <span className="truncate">{provider.name}</span>
                  <span className="ml-auto text-xs tabular-nums">{models.length}</span>
                </Button>
              </div>
              {expanded && (
                <div className="my-1 ml-5 space-y-0.5">
                  {models.map(({ id, label, kind }) => {
                    const current = provider.id === selectedKey?.id && id === selectedModel;
                    const { icon: Icon, name, color } = categories[kind];
                    return (
                      <Button key={id} variant="ghost" data-model-row="" title={id}
                        aria-current={current || undefined} onClick={() => onSelect(provider, id)}
                        className={cn("flex h-9 w-full justify-start gap-2.5 pl-3 pr-2 font-normal", current && "bg-muted font-medium")}>
                        <span className="truncate">{label}</span>
                        <span className={cn("ml-auto inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px]", color)}>
                          <Icon className="size-3" />{name}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <Link href="/dashboard/keys"
        className="flex shrink-0 items-center gap-2 border-t border-border/70 px-4 py-2.5 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground">
        <SlidersHorizontalIcon className="size-4" />配置自定义模型
      </Link>
    </>
  );
}
