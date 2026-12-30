import type { ModelDetail } from "./types";

const makers = [
  ["Anthropic", /claude|anthropic/],
  ["OpenAI", /openai|(?:^|[/:._-])(?:chatgpt|gpt|o[1-9]\d*|codex|dall-e|whisper|sora)(?:$|[._-])/],
  ["Google", /google|gemini|gemma|imagen|nano-banana|^veo/],
  ["DeepSeek", /deepseek/],
  ["xAI", /grok|xai/],
  ["Qwen", /qwen|qwq|alibaba/],
  ["Moonshot AI", /kimi|moonshot/],
  ["Zhipu", /glm|zhipu|z\.ai/],
  ["MiniMax", /minimax/],
  ["Mistral", /mistral|mixtral|codestral|pixtral/],
  ["Xiaomi", /mimo|xiaomi/],
  ["StepFun", /stepfun|^step-/],
] as const;

export function modelMaker(id: string) {
  const value = id.toLowerCase();
  return makers.find(([, pattern]) => pattern.test(value))?.[0];
}

const natural = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

function sortKey(id: string, detail?: ModelDetail) {
  const name = id.toLowerCase().split("/").pop() ?? id;
  const snapshot = name.match(/(?:^|[-_])(\d{4}(?:[-_]\d{2}[-_]\d{2})?|\d{8})(?=$|[-_])/)?.[1];
  const version = (snapshot ? name.replace(snapshot, "") : name)
    .replace(/(?:^|[-_])[a-z]?\d+(?:\.\d+)?[bmkt](?=$|[-_])/g, "")
    .match(/\d+/g)?.map(Number) ?? [];
  return {
    id, version, snapshot: snapshot?.replace(/[-_]/g, "") ?? "",
    preview: /(?:^|[-_])(preview|experimental|exp|alpha|beta)(?:$|[-_])/.test(name),
    released: detail?.released ?? "",
  };
}

type SortKey = ReturnType<typeof sortKey>;

function newest(a: SortKey, b: SortKey) {
  const release = b.released.localeCompare(a.released);
  if (release) return release;
  for (let i = 0; i < Math.max(a.version.length, b.version.length); i++) {
    const diff = (b.version[i] ?? -1) - (a.version[i] ?? -1);
    if (diff) return diff;
  }
  if (a.preview !== b.preview) return a.preview ? 1 : -1;
  if (!!a.snapshot !== !!b.snapshot) return a.snapshot ? 1 : -1;
  return natural.compare(b.snapshot, a.snapshot);
}

// Group only the display list. Selection order also determines the default model.
export function groupModels(ids: string[], details: ReadonlyMap<string, ModelDetail>) {
  const groups = new Map<string, SortKey[]>();
  for (const id of ids) {
    const detail = details.get(id);
    const maker = modelMaker(id) ?? detail?.maker ?? "其他";
    const group = groups.get(maker) ?? [];
    group.push(sortKey(id, detail));
    groups.set(maker, group);
  }
  const order = [...makers.map(([name]) => name), "其他"];
  return order.flatMap((name) => {
    const group = groups.get(name);
    if (!group) return [];
    if (name !== "其他") group.sort(newest);
    else if (groups.size > 1) group.sort((a, b) => natural.compare(a.id, b.id));
    else group.sort((a, b) => b.released.localeCompare(a.released));
    return [{ name, ids: group.map((model) => model.id) }];
  });
}
