import { readProviderBody, withProviderSession } from "@/features/key-providers/api";
import { parseProviderInput, parseProviderMutation, ProviderError } from "@/features/key-providers/input";
import { updateProvider } from "@/features/key-providers/service";

type Context = { params: Promise<{ id: string }> };

export function PATCH(request: Request, { params }: Context) {
  return withProviderSession("update", async (user) => {
    const { id } = await params;
    const { value, updatedAt } = parseProviderMutation(await readProviderBody(request));
    if (value.input !== undefined) {
      return updateProvider(user.id, id, updatedAt, { input: parseProviderInput(value.input) });
    }
    if (typeof value.enabled !== "boolean") throw new ProviderError("缺少启用状态。");
    return updateProvider(user.id, id, updatedAt, { enabled: value.enabled });
  });
}

export function DELETE(request: Request, { params }: Context) {
  return withProviderSession("delete", async (user) => {
    const { id } = await params;
    const { updatedAt } = parseProviderMutation(await readProviderBody(request));
    await updateProvider(user.id, id, updatedAt, { delete: true });
    return null;
  });
}
