import type { ChatHistoryMessage, ChatMessageInput } from "@/features/chat/types";

export async function createSession(data: {
  title: string;
  keyId: string | null;
  model: string;
}) {
  const res = await fetch("/api/chat/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });

  if (!res.ok) {
    return null;
  }

  const newSession = (await res.json().catch(() => null)) as { id?: string } | null;
  return newSession?.id ?? null;
}

export async function sendChatMessage(data: {
  keyId: string;
  model: string;
  messages: ChatMessageInput[];
  sessionId: string | null;
  files?: File[];
  retryIndex?: number;
  autoImage?: boolean;
  signal?: AbortSignal;
}) {
  const formData = new FormData();
  formData.set("keyId", data.keyId);
  formData.set("model", data.model);
  formData.set("messages", JSON.stringify(data.messages));

  if (data.sessionId) {
    formData.set("sessionId", data.sessionId);
  }

  if (data.autoImage) formData.set("autoImage", "true");

  if (data.retryIndex !== undefined) {
    formData.set("retryIndex", String(data.retryIndex));
  }

  if (data.files) {
    for (const file of data.files) {
      formData.append("attachments", file, file.name);
    }
  }

  const response = await fetch("/api/chat", {
    method: "POST",
    body: formData,
    signal: data.signal,
  });

  const payload = (await response.json().catch(() => null)) as
    | {
        message?: string;
        result?: {
          content: string;
          keyName: string;
          model: string;
        };
      }
    | null;

  if (!response.ok || !payload?.result) {
    throw new Error(payload?.message ?? "聊天请求失败。");
  }

  return payload.result;
}

export async function updateSessionMessages(
  sessionId: string,
  messages: ChatHistoryMessage[],
) {
  const response = await fetch(`/api/chat/sessions/${sessionId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: messages.map(({ role, content }) => ({ role, content })) }),
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(payload?.message ?? "更新消息失败。");
  }
}

export async function updateSessionModel(sessionId: string, keyId: string, model: string) {
  try {
    const response = await fetch(`/api/chat/sessions/${encodeURIComponent(sessionId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ keyId, model }),
      keepalive: true,
    });
    if (response.ok) return;
    const payload = await response.json() as { message?: string };
    throw new Error(payload.message || "保存会话模型失败。");
  } catch (error) {
    if (error instanceof TypeError || error instanceof SyntaxError) {
      throw new Error("保存会话模型失败，请检查网络后重新选择。");
    }
    throw error;
  }
}

export async function deleteMessage(
  sessionId: string,
  messageId: string,
) {
  const response = await fetch(`/api/chat/sessions/${sessionId}/messages/${messageId}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new Error(payload?.message ?? "删除消息失败。");
  }
}
