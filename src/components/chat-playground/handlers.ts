import type { ChatMessage, QueuedChatTurn } from "./types";
import * as api from "./api";
import { buildUserMessagePreview, formatAttachmentNames, getMessagesForRequest, makeMessageId, withoutMessage } from "./utils";

export function prepareChatTurn(turn: QueuedChatTurn, messages: ChatMessage[]) {
  const retryIndex = turn.retryMessageId
    ? messages.findIndex((message) => message.id === turn.retryMessageId && message.role === "user")
    : -1;
  if (turn.retryMessageId && retryIndex === -1) return null;

  const history = retryIndex === -1 ? messages : withoutMessage(messages, retryIndex);
  const userMessage: ChatMessage = {
    id: turn.id,
    role: "user",
    content: buildUserMessagePreview(turn.content, turn.files),
  };
  return {
    messages: [...history, userMessage],
    retryIndex: retryIndex === -1 ? undefined : retryIndex,
    requestMessages: [
      ...(turn.sendingImage ? [] : getMessagesForRequest(history)),
      { role: "user" as const, content: turn.content },
    ],
  };
}

export async function sendQueuedTurn({
  turn, prepared, sessionId, signal, onCreated,
}: {
  turn: QueuedChatTurn;
  prepared: NonNullable<ReturnType<typeof prepareChatTurn>>;
  sessionId: string | null;
  signal: AbortSignal;
  onCreated: (id: string) => void;
}): Promise<ChatMessage> {
  let id = sessionId;
  if (!id) {
    id = await api.createSession({
      title: (turn.content || formatAttachmentNames(turn.files)).slice(0, 60).trim() || "新会话",
      keyId: turn.keyId,
      model: turn.model,
    });
    if (!id) throw new Error("创建会话失败，请重试。");
    onCreated(id);
  }

  signal.throwIfAborted();
  const result = await api.sendChatMessage({
    keyId: turn.keyId,
    model: turn.model,
    autoImage: turn.autoImage,
    messages: prepared.requestMessages,
    sessionId: id,
    files: turn.files,
    retryIndex: prepared.retryIndex,
    signal,
  });
  return { id: makeMessageId(), role: "assistant", ...result };
}
