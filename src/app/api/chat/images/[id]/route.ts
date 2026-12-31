import { NextResponse } from "next/server";

import { getSessionOrNull } from "@/lib/auth/require-session";
import { readGeneratedImage } from "@/lib/r2";

export const dynamic = "force-dynamic";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await getSessionOrNull();
  if (!session?.user.id) {
    return NextResponse.json({ message: "请先登录。" }, { status: 401 });
  }

  const { id } = await context.params;
  try {
    const image = await readGeneratedImage(session.user.id, id);
    if (!image) return NextResponse.json({ message: "图片不存在。" }, { status: 404 });
    return new Response(image.body, {
      headers: {
        "Content-Type": image.mimeType,
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("Failed to read generated image from R2", error);
    return NextResponse.json({ message: "图片暂时无法读取。" }, { status: 500 });
  }
}
