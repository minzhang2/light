"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PlusIcon, Trash2Icon } from "lucide-react";
import type { ChatSessionListItem } from "@/features/chat/types";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
} from "@/components/ui/alert-dialog";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
  TooltipProvider,
} from "@/components/ui/tooltip";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

function groupSessions(sessions: ChatSessionListItem[]) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const sevenDaysAgo = new Date(today);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

  const groups: { label: string; items: ChatSessionListItem[] }[] = [
    { label: "今天", items: [] },
    { label: "昨天", items: [] },
    { label: "最近 7 天", items: [] },
    { label: "更早", items: [] },
  ];

  for (const s of sessions) {
    const d = new Date(s.updatedAt);
    if (d >= today) {
      groups[0].items.push(s);
    } else if (d >= yesterday) {
      groups[1].items.push(s);
    } else if (d >= sevenDaysAgo) {
      groups[2].items.push(s);
    } else {
      groups[3].items.push(s);
    }
  }

  return groups.filter((g) => g.items.length > 0);
}

export function ChatHistoryList({
  activeSessionId,
  onNewChat,
  onSessionSelect,
  onSessionDeleted,
  refreshKey = 0,
}: {
  activeSessionId: string | null;
  onNewChat: () => void;
  onSessionSelect: (id: string) => void;
  onSessionDeleted: (id: string) => void;
  refreshKey?: number;
}) {
  const [sessions, setSessions] = useState<ChatSessionListItem[]>([]);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const { toast } = useToast();
  const hasLoadedOnceRef = useRef(false);

  useEffect(() => {
    let cancelled = false;

    async function fetchSessions() {
      setIsInitialLoading(!hasLoadedOnceRef.current);
      try {
        const res = await fetch("/api/chat/sessions", { cache: "no-store" });
        if (cancelled) return;
        if (!res.ok) throw new Error();

        const data = (await res.json()) as ChatSessionListItem[];
        if (!cancelled) {
          setSessions(data);
        }
      } catch {
        if (!cancelled) toast({ tone: "error", message: "加载历史会话失败，请稍后重试。" });
      } finally {
        if (!cancelled) {
          hasLoadedOnceRef.current = true;
          setIsInitialLoading(false);
        }
      }
    }

    void fetchSessions();

    return () => {
      cancelled = true;
    };
  }, [refreshKey, toast]);

  async function handleDelete(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    setPendingDeleteId(id);
  }

  async function confirmDelete() {
    if (!pendingDeleteId) return;
    const id = pendingDeleteId;
    setPendingDeleteId(null);
    try {
      const response = await fetch(`/api/chat/sessions/${id}`, { method: "DELETE" });
      if (!response.ok) throw new Error();
      setSessions((prev) => prev.filter((s) => s.id !== id));
      onSessionDeleted(id);
    } catch {
      toast({ tone: "error", message: "删除会话失败，请稍后重试。" });
    }
  }

  const groups = useMemo(() => groupSessions(sessions), [sessions]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="p-3">
        <Button
          variant="outline"
          size="sm"
          className="w-full justify-start gap-2"
          onClick={onNewChat}
        >
          <PlusIcon className="h-4 w-4" />
          新建对话
        </Button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-4">
        {isInitialLoading && (
          <p className="px-2 py-4 text-center text-xs text-muted-foreground">加载中...</p>
        )}
        {!isInitialLoading && sessions.length === 0 && (
          <p className="px-2 py-4 text-center text-xs text-muted-foreground">暂无历史对话</p>
        )}
        {groups.map((group) => (
          <div key={group.label} className="mb-3">
            <p className="px-2 py-1 text-xs font-medium text-muted-foreground">{group.label}</p>
            {group.items.map((s) => (
              <Button
                variant="ghost"
                key={s.id}
                onClick={() => onSessionSelect(s.id)}
                className={cn(
                  "group my-1 flex h-auto w-full items-center gap-2 rounded-md border-0 px-2 py-1.5 text-left text-sm font-normal hover:bg-accent",
                  s.id === activeSessionId && "bg-accent font-medium",
                )}
              >
                <span className="flex-1 truncate">{s.title}</span>
                <TooltipProvider>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(e) => void handleDelete(s.id, e)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.stopPropagation();
                              void handleDelete(s.id, e as unknown as React.MouseEvent);
                            }
                          }}
                          className="flex shrink-0 rounded p-0.5 text-muted-foreground hover:text-destructive md:hidden md:group-hover:flex"
                        />
                      }
                    >
                      <Trash2Icon className="h-3.5 w-3.5" />
                    </TooltipTrigger>
                    <TooltipContent side="top">删除对话</TooltipContent>
                  </Tooltip>
                </TooltipProvider>
              </Button>
            ))}
          </div>
        ))}
      </div>
      <AlertDialog open={pendingDeleteId !== null} onOpenChange={(open) => { if (!open) setPendingDeleteId(null); }}>
        <AlertDialogContent onConfirm={() => void confirmDelete()}>
          <AlertDialogHeader>
            <AlertDialogTitle>删除对话</AlertDialogTitle>
            <AlertDialogDescription>确定要删除这个对话吗？此操作无法撤销。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setPendingDeleteId(null)}>取消</Button>
            <Button variant="destructive" onClick={() => void confirmDelete()}>删除</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
