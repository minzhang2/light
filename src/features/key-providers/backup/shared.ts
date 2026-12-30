import { parseProviderEndpoint, parseProviderInput, ProviderError } from "../input";
import { importedModels } from "../models";
import type { ProviderInput, ProviderProtocol } from "../types";

export const maxRows = 2000;
export type Row = Record<string, unknown>;
export type Candidate = { input: ProviderInput } | { reason: string };
export type ParsedBackup = { source: "CC Switch" | "Magpie" | "Light"; entries: Candidate[] };

export function keysForImport(keys: ProviderInput["keys"]): ProviderInput["keys"] {
  return keys.map((key) => {
    const importedKey = { ...key };
    delete importedKey.id;
    return importedKey;
  });
}

export function object(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
}

export function str(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

export function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError("无法解析备份，请检查文件是否完整。");
  }
}

export function parseRows(rows: unknown[], parse: (row: Row) => ProviderInput) {
  if (!rows.length) throw new ProviderError("备份中没有供应商记录。");
  if (rows.length > maxRows) throw new ProviderError("单次最多导入 2000 条供应商记录。");
  return rows.map((row): Candidate => {
    try {
      return { input: parse(object(row)) };
    } catch (error) {
      return { reason: error instanceof ProviderError ? error.message : "配置格式无效" };
    }
  });
}

export function candidate(options: {
  name: unknown; url: unknown; protocol: ProviderProtocol; keys: unknown[];
  models: unknown[]; disabled?: boolean;
}): ProviderInput {
  const url = str(options.url).replace(/\/+$/, "").replace(/\/(?:chat\/completions|responses|messages)$/i, "");
  if (!url) throw new ProviderError("缺少接口地址或使用登录授权");
  const endpoint = parseProviderEndpoint(url);
  const secrets = [...new Set(options.keys.map(str).filter((key) =>
    key && !/^(?:\$|env:|keychain:|\{env:|PROXY_MANAGED|YOUR_API_KEY)|\*{3}|…|•/i.test(key)))];
  const name = str(options.name) || endpoint.host;
  const models = options.models.map((item) => str(item) || str(object(item).id)).filter(Boolean);
  if (secrets.some((key) => key.length >= 8 && [name, url, ...models].some((value) => value.includes(key)))) {
    throw new ProviderError("名称、地址或模型中含有密钥");
  }
  return parseProviderInput({
    name, baseUrl: url, protocol: options.protocol, models: importedModels(options.protocol, models),
    enabled: !!secrets.length && !options.disabled, keys: secrets.map((secret) => ({ secret })),
  });
}
