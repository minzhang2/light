"use client";

import { useState } from "react";
import { MenuIcon, PlusIcon } from "lucide-react";

import { ChatHistoryList } from "@/components/chat-history-list";
import { ChatPlayground } from "@/components/chat-playground";
import { Button } from "@/components/ui/button";
import { useChatSessions } from "./chat-playground/use-chat-sessions";
import type { ChatKeyOption, ChatSessionDetail } from "@/features/chat/types";

export function ChatContainer({
  keys,
  initialSession,
  initialSessionId,
}: {
  keys: ChatKeyOption[];
  initialSession: ChatSessionDetail | null;
  initialSessionId: string | null;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const {
    active, activeSessionId, historyRefreshKey, loadFailed,
    update, navigate, onCreated, onDeleted, refreshHistory,
  } = useChatSessions(keys, initialSession, initialSessionId);

  function handleSessionChange(id: string | null) {
    setSidebarOpen(false);
    navigate(id);
  }

  const history = (
    <ChatHistoryList
      activeSessionId={activeSessionId}
      onNewChat={() => handleSessionChange(null)}
      onSessionSelect={handleSessionChange}
      onSessionDeleted={(id) => {
        setSidebarOpen(false);
        onDeleted(id);
      }}
      refreshKey={historyRefreshKey}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-1 gap-0 overflow-hidden">
      <aside className="hidden min-h-0 w-72 shrink-0 border-r border-border/70 bg-background md:flex md:flex-col overflow-hidden">
        {history}
      </aside>

      {/* Mobile sidebar drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="absolute left-0 top-0 h-full w-72 bg-background shadow-xl flex flex-col overflow-hidden">
            {history}
          </aside>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
        {/* Mobile top bar */}
        <div className="flex items-center border-b border-border/70 px-2 py-2 md:hidden">
          <Button
            variant="ghost"
            size="icon"
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
            aria-label="打开历史记录"
          >
            <MenuIcon className="h-5 w-5" />
          </Button>
          <span className="flex-1 text-center text-sm font-medium">聊天</span>
          <Button
            variant="ghost"
            size="icon"
            type="button"
            onClick={() => handleSessionChange(null)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition hover:bg-accent hover:text-foreground"
            aria-label="新建对话"
          >
            <PlusIcon className="h-5 w-5" />
          </Button>
        </div>
        {active ? (
          <ChatPlayground
            key={active.localId}
            keys={keys}
            session={active}
            update={update}
            onSessionCreated={onCreated}
            onSessionUpdated={refreshHistory}
          />
        ) : (
          <div role="status" className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
            {loadFailed ? (
              <>
                加载会话失败
                <Button variant="outline" size="sm" onClick={() => navigate(activeSessionId)}>重试</Button>
              </>
            ) : "正在加载会话…"}
          </div>
        )}
      </div>
    </div>
  );
}
