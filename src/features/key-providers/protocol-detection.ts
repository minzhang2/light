import { parseProviderEndpoint } from "./input";
import { isConversational } from "./models";
import type { Discovery, ModelCatalog, ModelTest, ProviderProtocol } from "./types";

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
  const path = url.pathname.replace(/\/+$/, "").replace(/\/(?:chat\/completions|responses|messages|models)$/i, "");
  return (Object.keys(protocolLabels) as ProviderProtocol[]).map((protocol) => ({
    protocol,
    // The Anthropic client adds v1/messages itself and can also try messages.
    baseUrl: url.origin + (protocol === "anthropic" ? path.replace(/\/v1$/i, "") : path),
    state: "waiting",
  }));
}

type ProbeOptions = {
  targets: ProtocolProbe[];
  trial: string;
  fallback: string[];
  catalog: ModelCatalog;
  signal: AbortSignal;
  discover: (target: ProtocolProbe) => Promise<Discovery>;
  test: (target: ProtocolProbe, model: string) => Promise<ModelTest>;
  onChange: (rows: ProtocolProbe[]) => void;
  messageFor: (error: unknown) => string;
};

export async function probeProtocols(options: ProbeOptions) {
  const { targets, signal, trial, catalog, fallback, discover, test, onChange, messageFor } = options;
  const rows = [...targets];
  const overrides = new Map(catalog.entries.filter((entry) => entry.custom).map((entry) => [entry.id, entry.kind]));
  // Chat Completions and Responses use the same model list and authentication.
  const lists = new Map<string, { ids: string[]; error?: string }>();
  for (const [index, target] of targets.entries()) {
    signal.throwIfAborted();
    const update = (patch: Partial<ProtocolProbe>) => {
      rows[index] = { ...rows[index], ...patch };
      onChange([...rows]);
    };
    update({ state: "running" });
    const anthropic = target.protocol === "anthropic";
    const family = anthropic ? "anthropic" : "openai";
    let model = trial.trim();
    if (!model) {
      let list = lists.get(family);
      if (!list) {
        try {
          const data = await discover(target);
          const ids = data.catalog.entries.filter((entry) => isConversational(overrides.get(entry.id) ?? entry.kind))
            .map((entry) => entry.id);
          list = { ids };
        } catch (error) {
          signal.throwIfAborted();
          list = { ids: [], error: messageFor(error) };
        }
        lists.set(family, list);
      }
      signal.throwIfAborted();
      const ids = list.error ? [...(lists.get("openai")?.ids ?? []), ...fallback] : list.ids;
      const match = anthropic ? /(?:^|\/)claude/i : /(?:^|\/)(?:gpt-|o\d)/i;
      model = ids.find((id) => match.test(id)) ?? ids[0];
      if (!model) {
        update({ state: "done", error: list.error ?? "没有可试用的对话模型，请手动填写试用模型。" });
        continue;
      }
    }
    update({ model });
    try {
      const result = await test(target, model);
      signal.throwIfAborted();
      update({ state: "done", result, error: result.ok ? undefined : result.message });
    } catch (error) {
      signal.throwIfAborted();
      update({ state: "done", error: messageFor(error) });
    }
  }
  return rows;
}
