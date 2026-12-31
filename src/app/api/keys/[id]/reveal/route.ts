import { readProviderBody, withProviderSession } from "@/features/key-providers/api";
import { parseProviderMutation, ProviderError } from "@/features/key-providers/input";
import { readProviderKeys } from "@/features/key-providers/service";
import { prisma } from "@/lib/prisma";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withProviderSession("reveal", async (user) => {
    const origin = URL.parse(request.headers.get("origin") ?? "");
    if (!origin || origin.host !== request.headers.get("host") || request.headers.get("sec-fetch-site") !== "same-origin") {
      throw new ProviderError("请在当前站点查看密钥。", 403);
    }
    const { id } = await params;
    const { value, updatedAt } = parseProviderMutation(await readProviderBody(request));
    if (!id || id.length > 64 || typeof value.keyId !== "string" || !value.keyId || value.keyId.length > 64) {
      throw new ProviderError("请选择一个密钥。");
    }
    const provider = await prisma.keyProvider.findUnique({
      where: { id, ownerId: user.id, deletedAt: null, updatedAt }, select: { credentials: true },
    });
    const key = provider && readProviderKeys(provider.credentials).find((item) => item.id === value.keyId);
    if (!key) throw new ProviderError("密钥已变更，请刷新后重试。", 409);
    return { secret: key.secret };
  });
}
