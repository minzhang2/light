import { readProviderBody, withProviderSession } from "@/features/key-providers/api";
import { parseClearProviders, parseProviderCreation } from "@/features/key-providers/input";
import { clearProviders, createProvider, listProviders, reorderProviders } from "@/features/key-providers/service";
import { parseOrderChange } from "@/features/key-providers/provider-order";
import { providerSyncStatus } from "@/features/key-providers/sync";

export function GET() {
  return withProviderSession("list", async (user) => ({
    ...await listProviders(user.id),
    syncStatus: providerSyncStatus(user),
  }));
}

export function PATCH(request: Request) {
  return withProviderSession("order", async (user) =>
    reorderProviders(user.id, parseOrderChange(await readProviderBody(request))));
}

export function DELETE(request: Request) {
  return withProviderSession("clear", async (user) =>
    clearProviders(user.id, parseClearProviders(await readProviderBody(request))));
}

export function POST(request: Request) {
  return withProviderSession("create", async (user) => {
    const { provider, copyOf } = parseProviderCreation(await readProviderBody(request));
    return createProvider(user.id, provider, copyOf);
  }, 201);
}
