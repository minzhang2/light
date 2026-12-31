import { NextResponse } from "next/server";

import { getSessionOrNull } from "@/lib/auth/require-session";
import { ProviderError } from "./input";
import { UpstreamProviderError } from "./upstream-error";

type ProviderUser = { id: string; email?: string | null };

export async function readProviderBody(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ProviderError("请求必须使用 JSON。", 415);
  }
  try {
    return await request.json();
  } catch {
    throw new ProviderError("请求格式不正确。");
  }
}

export async function withProviderSession<T>(
  operation: string,
  run: (user: ProviderUser) => Promise<T>,
  status = 200,
) {
  try {
    const session = await getSessionOrNull();
    if (!session?.user.id) throw new ProviderError("请先登录。", 401);
    const data = await run(session.user);
    return NextResponse.json({ success: true, data }, { status, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof UpstreamProviderError) {
      return NextResponse.json({ success: false, message: error.message, data: { upstreamStatus: error.status } }, {
        status: error.status, headers: { "Cache-Control": "no-store" },
      });
    }
    if (error instanceof ProviderError) {
      return NextResponse.json({ success: false, message: error.message }, { status: error.status });
    }

    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    // Prisma error messages may include the original credential payload.
    console.error("[key-providers]", operation, error instanceof Error ? error.name : "Error", code);
    return NextResponse.json(
      {
        success: false,
        message: operation === "sync" ? "远程同步失败，请检查远程数据库配置后重试。" : "供应商操作失败，请稍后重试。",
      },
      { status: 500 },
    );
  }
}
