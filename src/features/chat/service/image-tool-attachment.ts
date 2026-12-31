import "server-only";

import { prisma } from "@/lib/prisma";
import { ProviderError } from "@/features/key-providers/input";
import { imagePrefix, imageSource } from "../image-message";
import type { ChatAttachmentInput } from "../types";
import { readGeneratedImage } from "@/lib/r2";

export async function previousGeneratedImage(sessionId: string | null | undefined, ownerId: string): Promise<ChatAttachmentInput> {
  const message = sessionId
    ? await prisma.chatMessage.findFirst({
      where: { sessionId, session: { userId: ownerId }, role: "assistant", content: { startsWith: imagePrefix } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { content: true },
    })
    : null;
  const source = message && imageSource({ role: "assistant", content: message.content });
  const objectId = source?.match(/^\/api\/chat\/images\/([0-9a-f-]{36})$/i)?.[1];
  if (objectId) {
    const image = await readGeneratedImage(ownerId, objectId);
    if (!image) throw new ProviderError("请重新上传要编辑的图片。");
    const bytes = Buffer.from(await new Response(image.body).arrayBuffer());
    return {
      name: `previous-image.${image.mimeType.split("/")[1]}`,
      mimeType: image.mimeType,
      data: bytes.toString("base64"),
      size: bytes.length,
    };
  }
  const [, mimeType, data] = source?.match(/^data:(image\/(?:png|jpeg|webp));base64,([a-z0-9+/=]+)$/i) ?? [];
  if (!mimeType || !data) throw new ProviderError("请重新上传要编辑的图片。");
  return {
    name: "previous-image." + mimeType.split("/")[1],
    mimeType,
    data,
    size: Buffer.byteLength(data, "base64"),
  };
}
