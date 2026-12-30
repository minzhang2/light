import { parseProviderInput, ProviderError } from "../input";
import { object, parseRows, type ParsedBackup, type Row } from "./shared";

function provider(row: Row) {
  const keys = Array.isArray(row.keys) ? row.keys : [];
  return parseProviderInput({
    name: row.name,
    baseUrl: row.baseUrl,
    protocol: row.protocol,
    enabled: row.enabled,
    models: row.models,
    detectedModels: row.detectedModels,
    modelCatalog: row.modelCatalog,
    balance: row.balance,
    modelTests: row.modelTests,
    keys: keys.map((key) => object(key)),
  });
}

export function lightBackup(value: unknown): ParsedBackup {
  const root = object(value);
  if (root.format !== "light-backup" || root.version !== 1 || !Array.isArray(root.providers)) {
    throw new ProviderError("Light 备份格式无效。");
  }
  return { source: "Light", entries: parseRows(root.providers, provider) };
}
