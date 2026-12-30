import { parse } from "smol-toml";
import { ProviderError } from "../input";
import { candidate, json, maxRows, object, parseRows, str, type ParsedBackup, type Row } from "./shared";

function parseProvider(row: Row) {
  const app = str(row.app_type || row.appType).toLowerCase();
  const raw = row.settings_config ?? row.settingsConfig ?? row.settings;
  const settings = object(typeof raw === "string" ? json(raw) : raw);
  const env = object(settings.env);
  const auth = object(settings.auth);
  const name = row.name;
  if (app === "codex" || (!app && settings.auth && settings.config)) {
    const config = object(typeof settings.config === "string" ? parse(settings.config) : settings.config);
    const providers = object(config.model_providers);
    const selected = str(config.model_provider);
    const source = object(selected ? providers[selected] : Object.values(providers).length === 1 ? Object.values(providers)[0] : null);
    const url = source.base_url || config.openai_base_url || config.base_url || settings.baseUrl || env.OPENAI_BASE_URL;
    const secret = source.experimental_bearer_token || auth.OPENAI_API_KEY || env.OPENAI_API_KEY || settings.apiKey;
    if (!url && !secret) throw new ProviderError("未配置 API Key 或使用登录授权");
    if (!url && selected && selected !== "openai") throw new ProviderError("缺少自定义供应商地址");
    return candidate({
      name, url: url || "https://api.openai.com/v1", keys: [secret],
      protocol: (source.wire_api ?? config.wire_api) === "chat" ? "openai" : "responses",
      models: [config.model, config.review_model],
    });
  }
  if (app === "claude" || app === "claude-desktop" || (!app && env.ANTHROPIC_BASE_URL)) {
    const secret = env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY;
    if (!secret && !env.ANTHROPIC_BASE_URL) throw new ProviderError("未配置 API Key 或使用登录授权");
    return candidate({
      name, url: env.ANTHROPIC_BASE_URL || "https://api.anthropic.com", keys: [secret], protocol: "anthropic",
      models: [env.ANTHROPIC_MODEL, env.ANTHROPIC_DEFAULT_SONNET_MODEL, env.ANTHROPIC_DEFAULT_OPUS_MODEL,
        env.ANTHROPIC_DEFAULT_HAIKU_MODEL, env.CLAUDE_CODE_SUBAGENT_MODEL],
    });
  }
  if (["opencode", "pi", "omp", "openclaw"].includes(app)) {
    const options = object(settings.options);
    const api = str(settings.api || settings.npm);
    const protocol = api === "@ai-sdk/openai" || api === "openai-responses" ? "responses"
      : ["anthropic-messages", "@ai-sdk/anthropic"].includes(api) ? "anthropic"
      : ["openai-completions", "@ai-sdk/openai-compatible", ""].includes(api) ? "openai" : null;
    if (protocol) {
      return candidate({
        name, protocol, url: options.baseURL || settings.baseUrl,
        keys: [options.apiKey || settings.apiKey || auth.apiKey],
        models: Array.isArray(settings.models) ? settings.models : Object.keys(object(settings.models)),
      });
    }
  }
  throw new ProviderError("暂不支持此应用或协议");
}

export function ccBackup(rows: unknown[]): ParsedBackup {
  if (rows.length > maxRows) throw new ProviderError("单次最多导入 2000 条供应商记录。");
  // CC Switch orders each application's list separately. Keep the original
  // app slots for mixed exports, and file order for exports without ranks.
  const grouped = new Map<string, { slot: number; row: Row; rank: number; created: number; id: string }[]>();
  const ordered = rows.slice();
  rows.forEach((value, slot) => {
    const row = object(value);
    const app = str(row.app_type ?? row.appType);
    const rank = row.sort_index ?? row.sortIndex;
    const created = row.created_at ?? row.createdAt;
    const group = grouped.get(app) ?? [];
    group.push({
      slot, row, id: str(row.id),
      rank: typeof rank === "number" && Number.isSafeInteger(rank) ? rank : 999999,
      created: typeof created === "number" && Number.isFinite(created) ? created : 0,
    });
    grouped.set(app, group);
  });
  for (const group of grouped.values()) {
    if (!group.some((item) => item.rank !== 999999)) continue;
    const sorted = [...group].sort((a, b) =>
      a.rank - b.rank || a.created - b.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    group.forEach(({ slot }, index) => { ordered[slot] = sorted[index].row; });
  }
  return { source: "CC Switch", entries: parseRows(ordered, parseProvider) };
}

export function ccJson(root: Row): ParsedBackup | null {
  const rows: unknown[] = [];
  for (const app of ["codex", "claude", "claude-desktop", "gemini", "opencode", "pi", "omp", "openclaw"]) {
    const section = object(root[app] ?? object(root.apps)[app]);
    for (const item of Object.values(object(section.providers))) rows.push({ ...object(item), app_type: app });
    if (Array.isArray(section.providers)) {
      for (const item of section.providers) rows.push({ ...object(item), app_type: app });
    }
  }
  return rows.length ? ccBackup(rows) : null;
}
