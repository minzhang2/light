import "server-only";

import { prisma } from "@/lib/prisma";
import { ProviderError } from "@/features/key-providers/input";
import { imagePrefix, imageSource } from "../image-message";
import type { ChatAttachmentInput } from "../types";

export async function previousGeneratedImage(sessionId: string | null | undefined, ownerId: string): Promise<ChatAttachmentInput> {
  const message = sessionId
    ? await prisma.chatMessage.findFirst({
      where: { sessionId, session: { userId: ownerId }, role: "assistant", content: { startsWith: imagePrefix } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { content: true },
    })
    : null;
  const source = message && imageSource({ role: "assistant", content: message.content });
  const [, mimeType, data] = source?.match(/^data:(image\/(?:png|jpeg|webp));base64,([a-z0-9+/=]+)$/i) ?? [];
  if (!mimeType || !data) throw new ProviderError("请重新上传要编辑的图片。");
  return {
    name: "previous-image." + mimeType.split("/")[1],
    mimeType,
    data,
    size: Buffer.byteLength(data, "base64"),
  };
}
