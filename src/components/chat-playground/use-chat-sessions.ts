"use client";

import { createRef, useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useSearchParams } from "next/navigation";
import type { ChatKeyOption, ChatSessionDetail } from "@/features/chat/types";
import type { ChatMessage } from "./types";
import { getInitialKeyId, getInitialModel, makeMessageId } from "./utils";

export type ChatState = {
  localId: string;
  sessionId: string | null;
  messages: ChatMessage[];
  selectedKeyId: string | null;
  selectedModel: string;
  input: string;
  manualModel?: boolean;
  sendingImage?: boolean;
  pendingFiles: File[];
  request: AbortController | null;
  isDeletingMessage: boolean;
  scrollPosition: RefObject<number | null>;
};

function createState(keys: ChatKeyOption[], localId: string, detail?: ChatSessionDetail | null): ChatState {
  const selectedKeyId = getInitialKeyId(keys, detail);
  return {
    localId,
    sessionId: detail?.id ?? null,
    messages: detail?.messages ?? [],
    selectedKeyId,
    selectedModel: getInitialModel(keys, selectedKeyId, detail),
    input: "",
    pendingFiles: [],
    request: null,
    isDeletingMessage: false,
    scrollPosition: createRef<number>(),
  };
}

function updateUrl(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("session", id);
  else url.searchParams.delete("session");
  if (url.href !== window.location.href) window.history.pushState(null, "", url);
}

// Keep recent conversations, and never evict unfinished work or drafts.
function activate(session: ChatState, sessions: ChatState[]) {
  const maxRecentSessions = 8;
  let remaining = maxRecentSessions - 1;
  return [session, ...sessions.filter((item) => {
    if (item.localId === session.localId) return false;
    if (item.request || item.isDeletingMessage || item.input || item.pendingFiles.length) return true;
    return remaining-- > 0;
  })];
}

export function useChatSessions(
  keys: ChatKeyOption[],
  initialSession: ChatSessionDetail | null,
  initialSessionId: string | null,
) {
  const urlId = useSearchParams().get("session");
  const [sessions, setSessions] = useState<ChatState[]>(() =>
    initialSession || !initialSessionId
      ? [createState(keys, initialSessionId ?? "draft", initialSession)]
      : [],
  );
  const [activeKey, setActiveKey] = useState(initialSessionId ?? "draft");
  const activeKeyRef = useRef<string | null>(activeKey);
  const [loadFailed, setLoadFailed] = useState(false);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const active = sessions.find((item) => item.localId === activeKey);
  const activeSessionId = active ? active.sessionId : activeKey;

  useEffect(() => {
    activeKeyRef.current = activeKey;
    return () => { activeKeyRef.current = null; };
  }, [activeKey]);

  const refreshHistory = useCallback(() => setHistoryRefreshKey((value) => value + 1), []);

  const select = useCallback((id: string | null) => {
    const cached = sessions.find((item) => item.sessionId === id && (id !== null || !item.request));
    const localId = cached?.localId ?? id ?? makeMessageId();
    activeKeyRef.current = localId;
    setActiveKey(localId);
    setLoadFailed(false);
    if (cached || !id) {
      const next = cached ?? createState(keys, localId);
      setSessions((current) => activate(current.find((item) => item.localId === localId) ?? next, current));
    }
  }, [keys, sessions]);

  const previousUrlId = useRef(initialSessionId);
  useEffect(() => {
    if (previousUrlId.current === urlId) return;
    previousUrlId.current = urlId;
    if (urlId !== activeSessionId) select(urlId);
  }, [urlId, activeSessionId, select]);

  useEffect(() => {
    if (active || loadFailed) return;
    // Only the history read is cancelled when switching conversations.
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/chat/sessions/${encodeURIComponent(activeKey)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error();
        const detail = (await response.json()) as ChatSessionDetail;
        if (detail.id !== activeKey) throw new Error();
        if (controller.signal.aborted) return;
        const next = createState(keys, activeKey, detail);
        setSessions((current) => activate(next, current));
      } catch {
        if (!controller.signal.aborted) setLoadFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [active, activeKey, keys, loadFailed]);

  // Each async callback retains the local ID of the conversation that started it.
  const update = useCallback((patch: Partial<Omit<ChatState, "localId">>) => {
    setSessions((current) => current.map((item) =>
      item.localId === activeKey ? { ...item, ...patch } : item,
    ));
  }, [activeKey]);

  function onCreated(id: string) {
    update({ sessionId: id });
    if (activeKeyRef.current === activeKey) updateUrl(id);
    refreshHistory();
  }

  function navigate(id: string | null) {
    if (id && id === activeSessionId && !loadFailed) return;
    select(id);
    updateUrl(id);
  }

  function onDeleted(id: string) {
    const removed = sessions.find((item) => item.sessionId === id);
    removed?.request?.abort();
    setSessions((current) => current.filter((item) => item.sessionId !== id));
    if (activeKeyRef.current === (removed?.localId ?? id)) navigate(null);
    refreshHistory();
  }

  return {
    active, activeSessionId, historyRefreshKey, loadFailed,
    update, navigate, onCreated, onDeleted, refreshHistory,
  };
}
