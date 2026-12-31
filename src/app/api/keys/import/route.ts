import { withProviderSession } from "@/features/key-providers/api";
import { importBackup } from "@/features/key-providers/backup/import";
import { parseBackup } from "@/features/key-providers/backup/parse";
import { maxRows } from "@/features/key-providers/backup/shared";
import { ProviderError } from "@/features/key-providers/input";
import { maxBackupBytes } from "@/features/key-providers/types";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return withProviderSession("import", async (user) => {
    const action = request.headers.get("x-provider-import");
    if (action !== "preview" && action !== "confirm" && action !== "restore-order") {
      throw new ProviderError("请选择导入操作。");
    }
    const length = Number(request.headers.get("content-length"));
    if (!length || length > maxBackupBytes + 128 * 1024) throw new ProviderError("请选择 64 MB 以内的备份。", 413);
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ProviderError("无法接收备份文件，请重试。");
    }
    const file = form.get("file");
    const password = form.get("password") ?? "";
    if (!(file instanceof File) || !file.size) throw new ProviderError("请先选择备份文件。");
    if (typeof password !== "string" || password.length > 1024) throw new ProviderError("备份密码格式无效。");
    const ids = form.getAll("selected");
    if (action === "confirm" && (!ids.length || ids.length > maxRows || new Set(ids).size !== ids.length ||
        ids.some((id) => typeof id !== "string" || !/^row-\d{1,4}$/.test(id)))) {
      throw new ProviderError("请重新选择要导入的供应商。");
    }
    const backup = await parseBackup(Buffer.from(await file.arrayBuffer()), password);
    if (action === "restore-order") return importBackup(user.id, backup, action);
    return importBackup(user.id, backup, action === "confirm" ? ids.map(String) : undefined);
  });
}
