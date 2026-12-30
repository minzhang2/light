import { NextResponse } from "next/server";

import { exportProviders } from "@/features/key-providers/backup/export";
import { getSessionOrNull } from "@/lib/auth/require-session";

export const runtime = "nodejs";

export async function GET() {
  const session = await getSessionOrNull();
  if (!session?.user.id) return NextResponse.json({ message: "请先登录。" }, { status: 401 });
  try {
    const backup = await exportProviders(session.user.id);
    return new NextResponse(JSON.stringify(backup, null, 2), {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="light-providers-${new Date().toISOString().slice(0, 10)}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Provider export failed", error);
    return NextResponse.json({ message: "导出供应商失败，请稍后重试。" }, { status: 500 });
  }
}
