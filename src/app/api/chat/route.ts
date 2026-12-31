import { imageSource } from "@/features/chat/image-message";
import { NextResponse } from "next/server";

import {
  appendChatMessage,
  buildStoredChatUserMessage,
  createChatCompletion,
} from "@/features/chat/service";
import type { ChatAttachmentInput, ChatMessageInput } from "@/features/chat/types";
import { ProviderError } from "@/features/key-providers/input";
import { getSessionOrNull } from "@/lib/auth/require-session";
import { storeGeneratedImage } from "@/lib/r2";

const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_SIZE = 20 * 1024 * 1024;

function filterMessages(input: unknown) {
  if (!Array.isArray(input)) {
    return [];
  }

  return input.filter((item): item is ChatMessageInput => {
    if (!item || typeof item !== "object") {
      return false;
    }

    const value = item as { role?: unknown; content?: unknown };
    return (
      (value.role === "user" || value.role === "assistant") &&
      typeof value.content === "string"
    );
  });
}

async function parseAttachments(files: File[]) {
  const attachments: ChatAttachmentInput[] = [];
  let totalSize = 0;

  for (const file of files) {
    if (!file.size) {
      continue;
    }

    if (file.size > MAX_ATTACHMENT_SIZE) {
      throw new ProviderError(`文件过大：${file.name}，请控制在 10MB 以内。`);
    }

    totalSize += file.size;
    if (totalSize > MAX_TOTAL_ATTACHMENT_SIZE) {
      throw new ProviderError("附件总体积过大，请控制在 20MB 以内。");
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    attachments.push({
      name: file.name,
      mimeType: file.type || "application/octet-stream",
      data: buffer.toString("base64"),
      size: file.size,
    });
  }

  return attachments;
}

export async function POST(request: Request) {
  const session = await getSessionOrNull();

  if (!session?.user.id) {
    return NextResponse.json({ message: "请先登录。" }, { status: 401 });
  }

  const contentType = request.headers.get("content-type") ?? "";
  let keyId: string | null = null;
  let model: string | null = null;
  let sessionId: string | null = null;
  let messages: ChatMessageInput[] = [];
  let files: File[] = [];
  let retryIndex: number | undefined;
  let imageTool = false;
  let autoImage = false;

  if (contentType.includes("multipart/form-data")) {
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return NextResponse.json({ message: "无法读取消息或附件。" }, { status: 400 });
    }
    imageTool = formData.get("imageTool") === "true";
    autoImage = formData.get("autoImage") === "true";
    const rawMessages = formData.get("messages");
    const rawKeyId = formData.get("keyId");
    const rawModel = formData.get("model");
    const rawSessionId = formData.get("sessionId");
    const rawRetryIndex = formData.get("retryIndex");
    if (typeof rawRetryIndex === "string" && /^\d{1,8}$/.test(rawRetryIndex)) {
      retryIndex = Number(rawRetryIndex);
    }

    keyId = typeof rawKeyId === "string" ? rawKeyId : null;
    model = typeof rawModel === "string" ? rawModel : null;
    sessionId = typeof rawSessionId === "string" && rawSessionId ? rawSessionId : null;

    let parsedMessages: unknown = null;
    if (typeof rawMessages === "string") {
      try {
        parsedMessages = JSON.parse(rawMessages) as unknown;
      } catch {
        parsedMessages = null;
      }
    }
    messages = filterMessages(parsedMessages);
    files = formData.getAll("attachments").filter((item): item is File => item instanceof File);
  } else {
    const body = (await request.json().catch(() => null)) as
      | {
          keyId?: unknown;
          model?: unknown;
          messages?: unknown;
          sessionId?: unknown;
          imageTool?: unknown;
          autoImage?: unknown;
        }
      | null;

    keyId = body && typeof body.keyId === "string" ? body.keyId : null;
    model = body && typeof body.model === "string" ? body.model : null;
    sessionId = body && typeof body.sessionId === "string" ? body.sessionId : null;
    messages = filterMessages(body?.messages);
    imageTool = body?.imageTool === true;
    autoImage = body?.autoImage === true;
  }

  if (!keyId || !model || messages.at(-1)?.role !== "user") {
    return NextResponse.json({ message: "参数不完整。" }, { status: 400 });
  }

  let savedQuestion = false;
  try {
    const attachments = await parseAttachments(files);
    const lastUserMsg = messages[messages.length - 1];

    if (sessionId && lastUserMsg) {
      await appendChatMessage(sessionId, session.user.id, {
        role: lastUserMsg.role,
        content: buildStoredChatUserMessage(lastUserMsg.content, attachments),
      }, retryIndex);
      savedQuestion = lastUserMsg.role === "user";
    }

    const result = await createChatCompletion({
      ownerId: session.user.id,
      keyId,
      model,
      messages,
      attachments,
      imageTool,
      autoImage,
      sessionId,
      signal: request.signal,
    });

    request.signal.throwIfAborted();
    const storedContent = await storeGeneratedImage(session.user.id, result.content);
    const storedResult = { ...result, content: storedContent };
    if (sessionId) {
      await appendChatMessage(sessionId, session.user.id, { role: "assistant", content: storedContent });
    }

    return NextResponse.json({ message: imageSource({ role: "assistant", content: storedContent }) ? "图片已生成" : storedContent, result: storedResult });
  } catch (error) {
    if (request.signal.aborted) {
      return new Response(null, { status: 499 });
    }

    const expected = error instanceof ProviderError;
    if (!expected) console.error("Chat request failed", error);
    const message = expected ? error.message : "聊天请求失败，请稍后再试。";
    if (sessionId && savedQuestion) {
      try {
        await appendChatMessage(sessionId, session.user.id, { role: "error", content: message });
      } catch (storageError) {
        console.error("Failed to save chat error", storageError);
      }
    }

    return NextResponse.json({ message }, { status: expected ? error.status : 500 });
  }
}
