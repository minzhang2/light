import { defaultGptModel, maxProviderModels, type ModelCatalog, type ModelKind, type ProviderProtocol } from "./types";

export function importedModels(protocol: ProviderProtocol, models: string[]) {
  if (protocol === "anthropic" || (!models.length && protocol !== "responses")) return models;
  if (models.length && !/^(?:gpt-\d|codex-mini)/i.test(models[0])) return models;
  const rest = models.filter((model) => model !== defaultGptModel && model !== "gpt-5.5");
  return rest.length >= maxProviderModels ? rest : [defaultGptModel, ...rest];
}

export function modelKind(id: string): ModelKind {
  if (/image[-_]?edit|inpaint|outpaint|upscal|remove-background/i.test(id)) return "edit";
  if (/gpt-image|chatgpt-image|dall-e|midjourney|stable-diffusion|flux[.-]|imagen[-_]|nano-banana|text-to-image|(?:-|^)image(?:-|$)/i.test(id)) return "image";
  if (/embedding|whisper|rerank|transcri|moderat|(?:^|-)tts|audio|video|sora-|realtime/i.test(id)) return "other";
  return /vision|(?:^|[-_])vl(?:[-_]|$)|llava/i.test(id) ? "vision" : "chat";
}

export function isImageModel(kind: ModelKind) {
  return kind === "image" || kind === "edit";
}

export function splitModels(ids: string[], details: ReadonlyMap<string, { kind: ModelKind }>) {
  const main: string[] = [];
  const images: string[] = [];
  for (const id of new Set(ids)) {
    const kind = details.get(id)?.kind ?? modelKind(id);
    if (isImageModel(kind)) images.push(id);
    else main.push(id);
  }
  return { main, images };
}

export function isConversational(kind: ModelKind) {
  return kind === "chat" || kind === "vision";
}

export function chatModels(ids: string[], catalog: ModelCatalog) {
  const kinds = new Map(catalog.entries.map((item) => [item.id, item.kind]));
  const models = ids.filter((id) => isConversational(kinds.get(id) ?? modelKind(id)));
  return catalog.defaultOnly ? models.slice(0, 1) : models;
}

export function composerModels(ids: string[], catalog: ModelCatalog, protocol: string) {
  const text = chatModels(ids, catalog);
  const details = new Map(catalog.entries.map((entry) => [entry.id, entry]));
  const visionModels = text.filter((id) => (details.get(id)?.kind ?? modelKind(id)) === "vision");
  const imageModels = protocol === "anthropic" ? [] : splitModels(ids, details).images;
  const editModels = imageModels.filter((id) => (details.get(id)?.kind ?? modelKind(id)) === "edit");
  return { models: [...text, ...imageModels], visionModels, imageModels, editModels };
}

// A capped response may omit valid models. Only retire a previous vendor pick
// when the refreshed list is complete and the user hasn't added it manually.
export function refreshSelection(previous: string[], current: string[], selected: string[], manualIds: string[] = []) {
  const before = new Set(previous);
  const after = new Set(current);
  const manual = new Set(manualIds);
  const added = current.filter((id) => !before.has(id));
  const limited = current.length >= maxProviderModels;
  const removed = limited ? [] : previous.filter((id) => !after.has(id));
  const retained = selected.filter((id) => limited || !before.has(id) || after.has(id) || manual.has(id));
  return { added, removed, retained, limited };
}

export function latestModels(ids: string[]) {
  const groups = new Map<string, { id: string; version: string }>();
  const compare = new Intl.Collator("en", { numeric: true });
  for (const id of ids) {
    const version = id.match(/\d+(?:[.-]\d+)*/g)?.join(".") ?? "";
    const family = id.toLowerCase().replace(/\d+(?:[.-]\d+)*/g, "").replace(/[-._]+/g, "-").replace(/-$/, "");
    const best = groups.get(family);
    if (!best || compare.compare(version, best.version) > 0) groups.set(family, { id, version });
  }
  return Array.from(groups.values(), (item) => item.id);
}

export function modelLabel(id: string) {
  const name = id.split("/").pop() ?? id;
  if (!/^(?:gpt-(?:\d|image)|claude-|gemini-|deepseek-)/i.test(name)) return id;
  const brand = (word: string) => word.toLowerCase() === "deepseek" ? "DeepSeek" : word.charAt(0).toUpperCase() + word.slice(1);
  return name.replace(/^(claude-[a-z]+-\d+)-(\d{1,2})(?=-|$)/i, "$1.$2")
    .split("-").map(brand).join(" ").replace(/^Gpt Image\b/i, "GPT Image").replace(/^Gpt (?=\d)/i, "GPT-");
}

export function contextLabel(n: number) {
  if (n < 1000) return String(n);
  return n >= 1_000_000 ? Number((n / 1_000_000).toFixed(2)) + "M" : Math.round(n / 1000) + "K";
}
