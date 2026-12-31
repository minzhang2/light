"use client";

import { createRef, useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useSearchParams } from "next/navigation";
import { useToast } from "@/components/ui/toast";
import { updateSessionModel } from "./api";
import type { ChatKeyOption, ChatSessionDetail } from "@/features/chat/types";
import type { ChatMessage, QueuedChatTurn } from "./types";
import { prepareChatTurn, sendQueuedTurn } from "./handlers";
import { getInitialKeyId, getInitialModel, makeMessageId } from "./utils";

export type ChatState = {
  localId: string;
  sessionId: string | null;
  messages: ChatMessage[];
  selectedKeyId: string | null;
  selectedModel: string;
  modelSavePending: boolean;
  input: string;
  sendingImage?: boolean;
  pendingFiles: File[];
  request: AbortController | null;
  queue: QueuedChatTurn[];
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
    modelSavePending: false,
    input: "",
    pendingFiles: [],
    request: null,
    queue: [],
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
    if (item.sessionId && item.modelSavePending) return true;
    if (item.request || item.queue.length || item.isDeletingMessage || item.input || item.pendingFiles.length) return true;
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
    const cached = sessions.find((item) => item.sessionId === id && (id !== null || (!item.request && !item.queue.length)));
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

  const runningTurns = useRef(new Map<string, AbortController>());
  type SessionPatch = Partial<Omit<ChatState, "localId">>;
  const updateSession = useCallback((localId: string, patch: SessionPatch | ((item: ChatState) => SessionPatch)) => {
    setSessions((current) => current.map((item) =>
      item.localId === localId ? { ...item, ...(typeof patch === "function" ? patch(item) : patch) } : item,
    ));
  }, []);

  const update = useCallback((patch: Partial<Omit<ChatState, "localId">>) => {
    updateSession(activeKey, patch);
  }, [activeKey, updateSession]);

  const { toast } = useToast();
  const savingModels = useRef(new Set<string>());
  useEffect(() => {
    // Serialize writes per conversation, even when its composer has unmounted.
    async function save(localId: string, sessionId: string, keyId: string, model: string) {
      savingModels.current.add(localId);
      try {
        await updateSessionModel(sessionId, keyId, model);
      } catch (error) {
        toast({ tone: "error", message: error instanceof Error ? error.message : "保存会话模型失败。" });
      } finally {
        savingModels.current.delete(localId);
        updateSession(localId, (item) => ({
          modelSavePending: item.selectedKeyId !== keyId || item.selectedModel !== model,
        }));
      }
    }

    for (const { localId, sessionId, selectedKeyId, selectedModel, modelSavePending } of sessions) {
      if (modelSavePending && sessionId && selectedKeyId && !savingModels.current.has(localId)) {
        void save(localId, sessionId, selectedKeyId, selectedModel);
      }
    }
  }, [sessions, toast, updateSession]);

  const enqueue = useCallback((turn: QueuedChatTurn) => {
    setSessions((current) => current.map((item) => {
      if (item.localId !== activeKey || item.isDeletingMessage) return item;
      return {
        ...item,
        queue: [...item.queue, turn],
        ...(turn.retryMessageId ? {} : { input: "", pendingFiles: [] }),
      };
    }));
  }, [activeKey]);

  const removeQueuedTurn = useCallback((turnId: string) => {
    setSessions((current) => current.map((item) =>
      item.localId === activeKey ? { ...item, queue: item.queue.filter((turn) => turn.id !== turnId) } : item,
    ));
  }, [activeKey]);

  useEffect(() => {
    async function run(session: ChatState, turn: QueuedChatTurn) {
      const { localId } = session;
      const prepared = prepareChatTurn(turn, session.messages);
      const remainingQueue = (item: ChatState) => item.queue.filter(({ id }) => id !== turn.id);
      if (!prepared) {
        updateSession(localId, (item) => ({ queue: remainingQueue(item) }));
        return;
      }

      const controller = new AbortController();
      runningTurns.current.set(localId, controller);
      updateSession(localId, (item) => ({
        queue: remainingQueue(item),
        messages: prepared.messages,
        request: controller,
        sendingImage: turn.sendingImage,
      }));

      let messages = prepared.messages;
      try {
        const reply = await sendQueuedTurn({
          turn, prepared, sessionId: session.sessionId, signal: controller.signal,
          onCreated(id) {
            updateSession(localId, (item) => ({
              sessionId: id,
              modelSavePending: item.selectedKeyId !== turn.keyId || item.selectedModel !== turn.model,
            }));
            if (activeKeyRef.current === localId) updateUrl(id);
            refreshHistory();
          },
        });
        if (!controller.signal.aborted) messages = [...messages, reply];
      } catch (error) {
        if (!controller.signal.aborted) {
          const content = error instanceof TypeError
            ? "网络连接失败，请检查网络后重试。"
            : (error instanceof Error && error.message.trim()) || "聊天请求失败。";
          messages = [...messages, { id: makeMessageId(), role: "error", content }];
        }
      } finally {
        runningTurns.current.delete(localId);
        updateSession(localId, { messages, request: null, sendingImage: false });
        refreshHistory();
      }
    }

    for (const session of sessions) {
      const [turn] = session.queue;
      if (turn && !session.request && !session.isDeletingMessage && !runningTurns.current.has(session.localId)) {
        void run(session, turn);
      }
    }
  }, [sessions, updateSession, refreshHistory]);

  function navigate(id: string | null) {
    if (id && id === activeSessionId && !loadFailed) return;
    select(id);
    updateUrl(id);
  }

  function onDeleted(id: string) {
    const removed = sessions.find((item) => item.sessionId === id);
    if (removed) runningTurns.current.get(removed.localId)?.abort();
    setSessions((current) => current.filter((item) => item.sessionId !== id));
    if (activeKeyRef.current === (removed?.localId ?? id)) navigate(null);
    refreshHistory();
  }

  return {
    active, activeSessionId, historyRefreshKey, loadFailed,
    update, enqueue, removeQueuedTurn, navigate, onDeleted, refreshHistory,
  };
}
