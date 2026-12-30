import { readProviderBody, withProviderSession } from "@/features/key-providers/api";
import { syncProviders } from "@/features/key-providers/sync";

export function POST(request: Request) {
  return withProviderSession("sync", async (user) => {
    await readProviderBody(request);
    return syncProviders(user);
  });
}
