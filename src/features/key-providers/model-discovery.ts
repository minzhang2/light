import { isModelId, ProviderError } from "./input";
import { isImageModel, modelKind } from "./models";
import { modelMaker } from "./model-order";
import { maxProviderModels, type ModelDetail, type ModelKind, type Discovery } from "./types";

function record(value: unknown) {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function modalities(value: unknown) {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function detail(id: string, raw: unknown): ModelDetail {
  const entry = record(raw);
  const pricing = record(entry.pricing);
  const perToken = (value: unknown) => typeof value === "number" || (typeof value === "string" && value.trim())
    ? Number(value) : NaN;
  const prompt = perToken(pricing.prompt);
  const completion = perToken(pricing.completion);
  const probeCost = entry.free === true ? 0 : prompt >= 0 && completion >= 0
    ? (100 * prompt + 16 * completion) * 1_000_000 : NaN;
  const architecture = record(entry.architecture);
  const capabilities = record(entry.capabilities);
  const context = Number(entry.context_length ?? entry.context_window ?? entry.max_context_tokens ??
    entry.inputTokenLimit ?? record(entry.limits).context_window);
  const endpoints = modalities(entry.supported_endpoints ?? entry.endpoints);
  const input = modalities(entry.input_modalities ?? architecture.input_modalities);
  const output = modalities(entry.output_modalities ?? architecture.output_modalities);
  let kind: ModelKind = modelKind(id);
  if (endpoints.some((path) => path.endsWith("images/generations")) || capabilities.image_generation === true) {
    kind = "image";
  } else if (endpoints.some((path) => path.endsWith("images/edits")) || capabilities.image_edit === true) {
    kind = "edit";
  } else if (output.includes("image")) {
    kind = input.includes("image") ? "edit" : "image";
  } else if (!isImageModel(kind) && (input.includes("image") || capabilities.vision === true)) {
    kind = "vision";
  }
  const owner = entry.maker ?? entry.owned_by ?? entry.provider;
  const maker = typeof owner === "string" ? modelMaker(owner) : undefined;
  const date = entry.released ?? entry.release_date ?? entry.released_at;
  const released = typeof date === "string" && /^\d{4}-\d\d-\d\d/.test(date) && Number.isFinite(Date.parse(date))
    ? date.slice(0, 10) : undefined;
  return {
    id, kind, ...(Number.isFinite(probeCost) && { probeCost }), ...(Number.isSafeInteger(context) && context > 0 ? { context } : {}),
    ...(maker && { maker }), ...(released && { released }),
  };
}

export function discoverModels(payload: Record<string, unknown>, secret: string): Discovery {
  const entries = Array.isArray(payload) ? payload : payload.data ?? payload.models;
  const found = new Map<string, ModelDetail>();
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      const raw = typeof entry === "string" ? entry : record(entry).id ?? record(entry).name;
      if (!isModelId(raw) || raw.includes(secret)) continue;
      const id = raw.trim();
      if (!found.has(id)) found.set(id, detail(id, entry));
      if (found.size === maxProviderModels) break;
    }
  }
  if (!found.size) throw new ProviderError("未发现可用模型，请检查接口地址和密钥权限。", 502);
  return { models: [...found.keys()], catalog: { entries: [...found.values()], at: new Date().toISOString() } };
}
