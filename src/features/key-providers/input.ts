import { modelMaker } from "./model-order";
import {
  balanceLabels, maxProviderKeys, maxProviderModels, modelKinds, type ModelTest, type ProviderInput, type CheckRequest,
  type ModelCatalog, type Balance, type ModelKind, type ProviderCopySource, type KeySettings,
} from "./types";

export class ProviderError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function readObject(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new ProviderError("请求格式不正确。");
  }
  return input as Record<string, unknown>;
}

export function parseProviderEndpoint(value: unknown) {
  const url = typeof value === "string" && value.length <= 512 ? URL.parse(value.trim()) : null;
  if (!url || url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new ProviderError("请输入不含账号、查询参数或片段的 HTTPS 接口地址。");
  }
  return url;
}

function parseConnection(value: Record<string, unknown>) {
  const { protocol } = value;
  if (protocol !== "openai" && protocol !== "responses" && protocol !== "anthropic") {
    throw new ProviderError("请选择有效的接口协议。");
  }
  const baseUrl = parseProviderEndpoint(value.baseUrl).href.replace(/\/+$/, "");
  return { protocol, baseUrl } as const;
}

function parseKey(item: unknown) {
  const { id, secret } = readObject(item);
  if (id !== undefined && (typeof id !== "string" || !id || id.length > 64)) {
    throw new ProviderError("密钥编号无效。");
  }
  const trimmed = typeof secret === "string" ? secret.trim() : "";
  if (secret !== undefined && (typeof secret !== "string" || !/^[!-~]{1,4096}$/.test(trimmed))) {
    throw new ProviderError("请输入有效的 API Key，密钥中不能包含空格。");
  }
  if (!id && !trimmed) throw new ProviderError("请输入 API Key。");
  return { id, secret: trimmed || undefined };
}

function parseAccount(item: unknown) {
  const key = parseKey(item);
  const value = readObject(item);
  const settings: KeySettings = {};
  if (value.note !== undefined) {
    if (typeof value.note !== "string" || value.note.length > 80 || /[\r\n]/.test(value.note)) {
      throw new ProviderError("密钥备注最多 80 个字符。");
    }
    if (value.note.trim()) settings.note = value.note.trim();
  }
  if (value.enabled !== undefined) {
    if (typeof value.enabled !== "boolean") throw new ProviderError("密钥启用状态无效。");
    settings.enabled = value.enabled;
  }
  const { concurrency, manualBalance, spendLimit, spendPeriod } = value;
  if (value.balance !== undefined) settings.balance = parseBalance(value.balance);
  if (concurrency !== undefined) {
    if (typeof concurrency !== "number" || !Number.isInteger(concurrency) || concurrency < 0 || concurrency > 1000) {
      throw new ProviderError("并发数须为 0 至 1000 的整数。");
    }
    if (concurrency) settings.concurrency = concurrency;
  }
  if (manualBalance !== undefined) {
    if (typeof manualBalance !== "number" || !Number.isFinite(manualBalance) || manualBalance < 0 || manualBalance > 1e12) {
      throw new ProviderError("密钥余额无效。");
    }
    settings.manualBalance = manualBalance;
  }
  if (spendLimit !== undefined) {
    if (typeof spendLimit !== "number" || !Number.isFinite(spendLimit) || spendLimit <= 0 || spendLimit > 1e6 ||
      (spendPeriod !== "day" && spendPeriod !== "month" && spendPeriod !== "total")) {
      throw new ProviderError("请设置有效的消费上限和周期。");
    }
    settings.spendLimit = spendLimit;
    settings.spendPeriod = spendPeriod;
  }
  return { ...key, ...settings };
}

export function isModelId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 160 && !/[\r\n]/.test(value);
}

function parseModels(list: unknown) {
  if (!Array.isArray(list) || list.length > maxProviderModels || !list.every(isModelId)) {
    throw new ProviderError("最多配置 500 个模型，每个模型名称须为 1 至 160 个字符。");
  }
  return [...new Set(list.map((item) => item.trim()))];
}

export function parseModelTests(list: unknown): ModelTest[] {
  if (!Array.isArray(list) || list.length > maxProviderModels) throw new ProviderError("测试记录无效。");
  return list.map((item: unknown) => {
    const { model, ok, latency, message, at } = readObject(item);
    if (!isModelId(model) || typeof ok !== "boolean" || typeof latency !== "number" ||
        !Number.isFinite(latency) || latency < 0 || typeof message !== "string" || message.length > 200 ||
        typeof at !== "string" || !Number.isFinite(Date.parse(at))) {
      throw new ProviderError("测试记录无效。");
    }
    return { model, ok, latency, message, at: new Date(at).toISOString() };
  });
}

function timestamp(value: unknown) {
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new ProviderError("时间格式无效。");
  return new Date(value).toISOString();
}

export function parseCatalog(input: unknown): ModelCatalog {
  if (input == null) return { entries: [] };
  const { entries, at, defaultOnly, manualIds } = readObject(input);
  if (!Array.isArray(entries) || entries.length > 2 * maxProviderModels) throw new ProviderError("模型属性列表无效。");
  return {
    ...(at ? { at: timestamp(at) } : {}), defaultOnly: defaultOnly === true,
    ...(manualIds !== undefined ? { manualIds: parseModels(manualIds) } : {}),
    entries: entries.map((item) => {
      const { id, kind, context, custom, maker, released, probeCost } = readObject(item);
      if (!isModelId(id) || typeof kind !== "string" || !Object.hasOwn(modelKinds, kind) ||
          (context !== undefined && (typeof context !== "number" || !Number.isSafeInteger(context) || context <= 0))) {
        throw new ProviderError("模型类型或上下文长度无效。");
      }
      return {
        ...(typeof probeCost === "number" && Number.isFinite(probeCost) && probeCost >= 0 && { probeCost }),
        id, kind: kind as ModelKind, ...(context ? { context } : {}), custom: custom === true,
        ...(typeof maker === "string" && modelMaker(maker) === maker && { maker }),
        ...(typeof released === "string" && /^\d{4}-\d\d-\d\d$/.test(released) && Number.isFinite(Date.parse(released)) && { released }),
      };
    }),
  };
}

export function parseBalance(input: unknown): Balance | null {
  if (input == null) return null;
  const { value, at, source, kind, otherValues } = readObject(input);
  if (value === undefined) return null;
  if (!isBalanceValue(value) || (source !== "API" && source !== "Magpie") ||
      (kind !== undefined && (typeof kind !== "string" || !Object.hasOwn(balanceLabels, kind))) ||
      (otherValues !== undefined && (!Array.isArray(otherValues) ||
        otherValues.length > 5 || !otherValues.every(isBalanceValue)))) throw new ProviderError("余额格式无效。");
  return {
    value, source, at: timestamp(at),
    ...(kind !== undefined && { kind: kind as NonNullable<Balance["kind"]> }),
    ...(otherValues !== undefined && { otherValues }),
  };
}

function isBalanceValue(value: unknown): value is string {
  return typeof value === "string" && value.length <= 50 &&
    /^(?:[$¥€]?[-\d,.]+(?: credits| tokens| 次|%)?|不限额)$/.test(value);
}

export function parseProviderInput(input: unknown): ProviderInput {
  const value = readObject(input);
  if (typeof value.name !== "string" || !value.name.trim() || value.name.trim().length > 100) {
    throw new ProviderError("供应商名称须为 1 至 100 个字符。");
  }
  if (typeof value.enabled !== "boolean") throw new ProviderError("请选择启用状态。");
  if (!Array.isArray(value.keys) || (value.enabled && !value.keys.length) || value.keys.length > maxProviderKeys) {
    throw new ProviderError("最多配置 20 个密钥，启用前请至少填写一个。");
  }
  const keys = value.keys.map(parseAccount);
  if (keys.length && keys[0].enabled === false) throw new ProviderError("请指定一个启用的首选密钥。");
  return {
    ...parseConnection(value),
    name: value.name.trim(),
    enabled: value.enabled,
    models: parseModels(value.models),
    modelCatalog: value.modelCatalog === undefined ? undefined : parseCatalog(value.modelCatalog),
    balance: value.balance === undefined ? undefined : parseBalance(value.balance),
    detectedModels: value.detectedModels === undefined ? undefined : parseModels(value.detectedModels),
    modelTests: value.modelTests === undefined ? undefined : parseModelTests(value.modelTests),
    keys,
  };
}

export function parseProviderMutation(input: unknown) {
  const value = readObject(input);
  const updatedAt = typeof value.updatedAt === "string" ? new Date(value.updatedAt) : null;
  if (!updatedAt || !Number.isFinite(updatedAt.getTime())) {
    throw new ProviderError("缺少有效的供应商版本，请刷新后重试。");
  }
  return { value, updatedAt };
}

export function parseClearProviders(input: unknown) {
  const { confirm, providers } = readObject(input);
  if (confirm !== "clear-all" || !Array.isArray(providers)) {
    throw new ProviderError("请确认要清空的供应商。");
  }
  const versions = new Map<string, number>();
  for (const item of providers) {
    const { value: { id }, updatedAt } = parseProviderMutation(item);
    if (typeof id !== "string" || !id.trim() || id.length > 64 || versions.has(id)) {
      throw new ProviderError("供应商列表无效，请刷新后重试。");
    }
    versions.set(id, updatedAt.getTime());
  }
  return versions;
}

export function parseProviderCreation(input: unknown) {
  const value = readObject(input);
  const provider = parseProviderInput(value);
  if (value.copyOf === undefined) return { provider };
  const { value: source, updatedAt } = parseProviderMutation(value.copyOf);
  if (typeof source.id !== "string" || !source.id.trim() || source.id.length > 64) {
    throw new ProviderError("请选择要复制的供应商。");
  }
  const copyOf: ProviderCopySource = { id: source.id, updatedAt: updatedAt.toISOString() };
  return { provider, copyOf };
}

export function parseCheckRequest(input: unknown): CheckRequest {
  const value = readObject(input);
  const key = parseKey(value.key);
  const connection = { ...parseConnection(value), key };
  let saved: { providerId?: string; updatedAt?: string } = {};
  if (!key.secret) {
    if (typeof value.providerId !== "string" || !value.providerId || value.providerId.length > 64) {
      throw new ProviderError("请选择供应商。");
    }
    saved = { providerId: value.providerId, updatedAt: parseProviderMutation(value).updatedAt.toISOString() };
  }
  const { action } = value;
  if (action === "detect" || action === "balance") return { ...connection, ...saved, action };
  if ((action === "probe" || action === "test" || action === "vision" || action === "image" || action === "edit") && isModelId(value.model)) {
    return { ...connection, ...saved, action, model: value.model.trim() };
  }
  throw new ProviderError("请选择要测试的模型。");
}
