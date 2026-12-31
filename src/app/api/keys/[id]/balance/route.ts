import { readProviderBody, withProviderSession } from "@/features/key-providers/api";
import { parseProviderMutation } from "@/features/key-providers/input";
import { updateProvider } from "@/features/key-providers/service";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withProviderSession("balance", async (user) => {
    const { id } = await params;
    const { updatedAt } = parseProviderMutation(await readProviderBody(request));
    return updateProvider(user.id, id, updatedAt, { refreshBalance: request.signal });
  });
}
