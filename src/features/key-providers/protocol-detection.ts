import { parseProviderEndpoint } from "./input";
import { isConversational, modelKind } from "./models";
import { probeCosts } from "./probe-costs";
import type { Discovery, ModelCatalog, ModelDetail, ModelTest, ProbeResult, ProviderProtocol } from "./types";

export const protocolLabels = {
  openai: "OpenAI",
  responses: "Responses",
  anthropic: "Anthropic",
} satisfies Record<ProviderProtocol, string>;

export type ProtocolProbe = {
  protocol: ProviderProtocol;
  baseUrl: string;
  state: "waiting" | "running" | "done";
  model?: string;
  result?: ModelTest;
  error?: string;
};

export function protocolTargets(address: string): ProtocolProbe[] {
  const url = parseProviderEndpoint(address);
  const path = url.pathname.replace(/\/+$/, "").replace(/\/(?:chat\/completions|responses|(?:v1\/)?messages|models)$/i, "");
  return (Object.keys(protocolLabels) as ProviderProtocol[]).map((protocol) => ({
    protocol,
    baseUrl: url.origin + (protocol === "anthropic" ? path.replace(/\/v1$/i, "") : path || "/v1"),
    state: "waiting",
  }));
}

type ProbeOptions = {
  targets: ProtocolProbe[];
  trial: string;
  selected: string[];
  detectedModels: string[];
  catalog: ModelCatalog;
  signal: AbortSignal;
  discover: (target: ProtocolProbe) => Promise<Discovery>;
  test: (target: ProtocolProbe, model: string) => Promise<ProbeResult>;
  onChange: (rows: ProtocolProbe[]) => void;
  messageFor: (error: unknown) => string;
};

function candidates(ids: string[], details: Map<string, ModelDetail>) {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))]
    .filter((id) => isConversational(details.get(id)?.kind ?? modelKind(id)))
    .map((id) => {
      const name = id.toLowerCase().split("/").pop() ?? "";
      const price = Object.hasOwn(probeCosts, name) ? probeCosts[name] : Infinity;
      const cost = /(?:^|[-_:])free$/i.test(name) ? 0 : details.get(id)?.probeCost ?? price;
      return { id, name, cost };
    })
    .sort((a, b) => a.cost === b.cost ? 0 : a.cost - b.cost);
}

function pick(models: ReturnType<typeof candidates>, protocol: ProviderProtocol) {
  const preferred = models.find(({ name }) => {
    if (protocol === "responses") return /^(?:gpt-|codex|o\d)/.test(name);
    return name.startsWith("claude") === (protocol === "anthropic");
  });
  return preferred?.id ?? models[0]?.id;
}

export async function probeProtocols(options: ProbeOptions) {
  const { targets, signal, trial, catalog, selected, detectedModels, discover, test, onChange, messageFor } = options;
  signal.throwIfAborted();
  const rows = [...targets];
  const details = new Map(catalog.entries.map((entry) => [entry.id, entry]));
  let models = candidates(selected, details);
  if (!models.length) models = candidates(detectedModels, details);
  let listError: string | undefined;
  if (!trial.trim() && !models.length) {
    onChange([...rows]);
    // Both OpenAI protocols share the same list. Merge the Anthropic list if available.
    const lists = await Promise.allSettled(targets.filter((row) => row.protocol !== "responses").map(discover));
    signal.throwIfAborted();
    const ids: string[] = [];
    for (const list of lists) {
      if (list.status === "rejected") {
        listError ??= messageFor(list.reason);
        continue;
      }
      ids.push(...list.value.models);
      for (const entry of list.value.catalog.entries) {
        if (!details.get(entry.id)?.custom) details.set(entry.id, entry);
      }
    }
    models = candidates(ids, details);
  }

  await Promise.all(targets.map(async (target, index) => {
    signal.throwIfAborted();
    const model = trial.trim() || pick(models, target.protocol);
    const update = (patch: Partial<ProtocolProbe>) => {
      rows[index] = { ...target, model, state: "done", ...patch };
      onChange([...rows]);
    };
    if (!model) return update({ error: listError ?? "没有可试用的对话模型，请手动填写试用模型。" });
    update({ state: "running" });
    try {
      const { resolvedBase, ...result } = await test(target, model);
      signal.throwIfAborted();
      update({ result, baseUrl: resolvedBase ?? target.baseUrl, error: result.ok ? undefined : result.message });
    } catch (error) {
      signal.throwIfAborted();
      update({ error: messageFor(error) });
    }
  }));
  return rows;
}
