import { NextResponse } from "next/server";

import {
  deleteChatSession,
  getChatSession,
  renameChatSession,
  replaceChatMessages,
  updateChatSessionModel,
} from "@/features/chat/service";
import type { ChatHistoryMessage } from "@/features/chat/types";
import { ProviderError } from "@/features/key-providers/input";
import { getApiErrorMessage } from "@/lib/api-error";
import { getSessionOrNull } from "@/lib/auth/require-session";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSessionOrNull();

  if (!session?.user) {
    return NextResponse.json({ message: "请先登录。" }, { status: 401 });
  }

  const { id } = await params;
  try {
    const chatSession = await getChatSession(id, session.user.id);

    if (!chatSession) {
      return NextResponse.json({ message: "会话不存在。" }, { status: 404 });
    }

    return NextResponse.json(chatSession);
  } catch (error) {
    const message = getApiErrorMessage(error, "获取会话详情失败，请稍后重试。");
    return NextResponse.json({ message }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSessionOrNull();

  if (!session?.user) {
    return NextResponse.json({ message: "请先登录。" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as
    | { title?: unknown; messages?: unknown; keyId?: unknown; model?: unknown }
    | null;

  const { id } = await params;
  try {
    if (body?.keyId !== undefined || body?.model !== undefined) {
      if (typeof body.keyId !== "string" || !body.keyId.trim() ||
          typeof body.model !== "string" || !body.model.trim()) {
        return NextResponse.json({ message: "请选择供应商和模型。" }, { status: 400 });
      }
      await updateChatSessionModel(id, session.user.id, body.keyId.trim(), body.model.trim());
      return NextResponse.json({ success: true });
    }

    if (typeof body?.title === "string" && body.title.trim()) {
      await renameChatSession(id, session.user.id, body.title.trim());
      return NextResponse.json({ ok: true });
    }

    if (Array.isArray(body?.messages)) {
      const messages = body.messages
        .filter((item): item is ChatHistoryMessage => {
          if (!item || typeof item !== "object") {
            return false;
          }

          const value = item as { role?: unknown; content?: unknown };
          return (
            (value.role === "user" || value.role === "assistant" || value.role === "error") &&
            typeof value.content === "string"
          );
        })
        .map((item) => ({ role: item.role, content: item.content.trim() }))
        .filter((item) => item.content.length > 0);

      await replaceChatMessages(id, session.user.id, messages);
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ message: "参数不完整。" }, { status: 400 });
  } catch (error) {
    if (error instanceof ProviderError) {
      return NextResponse.json({ message: error.message }, { status: error.status });
    }
    console.error("Failed to update chat session", error);
    return NextResponse.json({ message: "更新会话失败，请稍后重试。" }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSessionOrNull();

  if (!session?.user) {
    return NextResponse.json({ message: "请先登录。" }, { status: 401 });
  }

  const { id } = await params;
  try {
    await deleteChatSession(id, session.user.id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = getApiErrorMessage(error, "删除会话失败，请稍后重试。");
    return NextResponse.json({ message }, { status: 500 });
  }
}
