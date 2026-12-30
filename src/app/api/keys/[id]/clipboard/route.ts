import { execFile } from "node:child_process";
import { readProviderBody, withProviderSession } from "@/features/key-providers/api";
import { parseProviderMutation, ProviderError } from "@/features/key-providers/input";
import { readProviderKeys } from "@/features/key-providers/service";
import { prisma, useLocalSqlite } from "@/lib/prisma";

// Local development only. Never return the saved key in an HTTP response.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withProviderSession("clipboard", async (user) => {
    const origin = URL.parse(request.headers.get("origin") ?? "");
    if (process.env.NODE_ENV !== "development" || !useLocalSqlite || process.platform !== "darwin" ||
      !origin || !["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) ||
      origin.host !== request.headers.get("host") || request.headers.get("sec-fetch-site") !== "same-origin") {
      throw new ProviderError("已保存的密钥仅支持在本机 Mac 开发环境中复制。", 403);
    }
    const { id } = await params;
    const { value, updatedAt } = parseProviderMutation(await readProviderBody(request));
    if (typeof value.keyId !== "string" || !value.keyId || value.keyId.length > 64) {
      throw new ProviderError("请选择一个密钥。");
    }
    const provider = await prisma.keyProvider.findUnique({
      where: { id, ownerId: user.id, deletedAt: null, updatedAt }, select: { credentials: true },
    });
    const key = provider && readProviderKeys(provider.credentials).find((item) => item.id === value.keyId);
    if (!key) throw new ProviderError("密钥已变更，请刷新后重试。", 409);
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(new ProviderError("写入本机剪贴板失败。", 500));
      const child = execFile("/usr/bin/pbcopy", [], { timeout: 3000 }, (error) => error ? fail() : resolve());
      child.stdin?.on("error", fail);
      child.stdin?.end(key.secret);
    });
    return { copied: true };
  });
}
