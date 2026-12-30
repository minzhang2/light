import { ProviderError } from "../input";
import { maxBackupBytes } from "../types";
import { readDump, readSnapshot } from "./cc-database";
import { ccBackup, ccJson } from "./cc-switch";
import { autoBundle, magpieBackup, openMagpie } from "./magpie";
import { json, object, type ParsedBackup } from "./shared";
import { lightBackup } from "./light";

export async function parseBackup(buffer: Buffer, password: string): Promise<ParsedBackup> {
  if (!buffer.length || buffer.length > maxBackupBytes) throw new ProviderError("请选择 64 MB 以内的非空备份文件。", 413);
  if (buffer.subarray(0, 16).toString() === "SQLite format 3\0") return ccBackup(readSnapshot(buffer));
  const text = buffer.toString("utf8").trimStart();
  if (/^(?:--|\/\*|PRAGMA|BEGIN|CREATE|INSERT|DROP)/i.test(text)) return ccBackup(readDump(text));
  const value = json(text);
  const root = object(value);
  if (root.format === "light-backup") return lightBackup(root);
  if (root.format === "magpie-backup") return magpieBackup(await openMagpie(root, password));
  if (root.format === "magpie-auto-backup") return magpieBackup(autoBundle(root, text));
  const legacy = ccJson(root);
  if (legacy) return legacy;
  const bundle = root.bundle ? object(root.bundle) : root;
  const providers = Array.isArray(value) ? value : bundle.providers;
  if (Array.isArray(providers)) {
    if (providers.some((item) => "settings_config" in object(item) || "settingsConfig" in object(item))) {
      return ccBackup(providers);
    }
    return magpieBackup({ ...bundle, providers });
  }
  throw new ProviderError("没有识别到 CC Switch 或 Magpie 供应商备份。");
}
