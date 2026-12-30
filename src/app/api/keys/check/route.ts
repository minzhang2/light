import { readProviderBody, withProviderSession } from "@/features/key-providers/api";
import { checkProvider } from "@/features/key-providers/checks";
import { parseCheckRequest } from "@/features/key-providers/input";

export async function POST(request: Request) {
  return withProviderSession("check", async (user) =>
    checkProvider(user.id, parseCheckRequest(await readProviderBody(request)), request.signal),
  );
}
