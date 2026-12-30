import { createDecipheriv, createHash, pbkdf2 } from "node:crypto";
import { promisify } from "node:util";
import { ProviderError } from "../input";
import { candidate, json, object, parseRows, str, type ParsedBackup, type Row } from "./shared";

const derive = promisify(pbkdf2);

// Interoperate with the authenticated envelope in Magpie internal/backup/backup.go.
export async function openMagpie(file: Row, password: string) {
  if (!password) throw new ProviderError("请输入 Magpie 导出备份时设置的密码。", 422);
  const { version, kdf, iterations } = file;
  if (kdf !== "pbkdf2-sha256" || ![1, 2, 3].includes(Number(version)) ||
      typeof iterations !== "number" || !Number.isInteger(iterations) || iterations < 100000 || iterations > 10000000) {
    throw new ProviderError("不支持此版本的 Magpie 备份。");
  }
  const salt = Buffer.from(str(file.salt), "base64");
  const nonce = Buffer.from(str(file.nonce), "base64");
  const data = Buffer.from(str(file.data), "base64");
  if (salt.length < 16 || salt.length > 1024 || nonce.length !== 12 || data.length < 16) {
    throw new ProviderError("Magpie 备份不完整。");
  }
  const key = await derive(password, salt, iterations, 32, "sha256");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(Buffer.from([file.format, version, kdf, iterations, salt.toString("hex")].join("/")));
    decipher.setAuthTag(data.subarray(-16));
    const plain = Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]);
    return object(json(plain.toString("utf8")));
  } catch {
    throw new ProviderError("备份密码不正确或文件已损坏。", 422);
  } finally {
    key.fill(0);
  }
}

// Auto backups checksum the original JSON bytes, including Go's string escaping.
export function autoBundle(file: Row, text: string) {
  const marker = /"bundle"\s*:\s*(?=\{)/g;
  if (marker.exec(text)) {
    const start = marker.lastIndex;
    let depth = 0;
    let quoted = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (quoted && c === "\\") { i++; continue; }
      if (c === '"') quoted = !quoted;
      if (quoted) continue;
      if (c === "{") depth++;
      if (c === "}" && --depth === 0) {
        const raw = text.slice(start, i + 1);
        if (createHash("sha256").update(raw).digest("hex") === file.sum) return object(json(raw));
        break;
      }
    }
  }
  throw new ProviderError("Magpie 自动备份校验失败，请选择完整的原始文件。");
}

function provider(row: Row, withKeys: boolean) {
  const preferred = str(row.baseAPI);
  const endpoints = ["responses", "chat", "anthropic"];
  const api = endpoints.includes(preferred) && str(row[preferred]) ? preferred :
    endpoints.find((kind) => str(row[kind]));
  if (!api) throw new ProviderError("仅支持包含 OpenAI 或 Anthropic 地址的供应商");
  const keys: unknown[] = [];
  if (withKeys) {
    if (!row.keyProtocol || row.keyProtocol === api) keys.push(row.key);
    if (Array.isArray(row.keys)) {
      for (const item of row.keys) {
        const key = object(item);
        if (!key.off && (!key.protocol || key.protocol === api)) keys.push(str(item) || key.key);
      }
    }
  }
  return candidate({
    name: row.name, url: row[api], disabled: row.off === true,
    protocol: api === "chat" ? "openai" : api === "anthropic" ? "anthropic" : "responses",
    keys, models: Array.isArray(row.models) ? row.models : [],
  });
}

export function magpieBackup(bundle: Row): ParsedBackup {
  if (!Array.isArray(bundle.providers)) throw new ProviderError("未找到 Magpie 供应商列表。");
  const withKeys = (bundle.providersKeys ?? bundle.keys) !== false;
  return { source: "Magpie", entries: parseRows(bundle.providers, (row) => provider(row, withKeys)) };
}
