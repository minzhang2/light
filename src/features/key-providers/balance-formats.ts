import type { Balance } from "./types";

type Reading = Pick<Balance, "value" | "kind" | "otherValues">;
type Payload = Record<string, unknown>;
type Format = "usage" | "wallet" | "token" | "grants" | "deepseek" | "stepfun" | "siliconflow" |
  "router-credits" | "router-key" | "novita" | "mimo" | "minimax";
type Probe = { format: Format; url: URL; unit?: string };

function record(value: unknown): Payload {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Payload : {};
}

function amount(value: unknown) {
  if (typeof value === "string" && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return null;
  if (typeof value !== "number" && typeof value !== "string") return null;
  const number = Number(value);
  return Number.isFinite(number) && Math.abs(number) <= 1e20 ? number : null;
}

function display(value: number, unit: unknown) {
  const number = (Object.is(value, -0) ? 0 : value).toLocaleString("en-US", { maximumFractionDigits: 6 });
  switch (typeof unit === "string" ? unit.trim().toUpperCase() : "") {
    case "$": case "USD": return "$" + number;
    case "¥": case "CNY": case "RMB": return "¥" + number;
    case "€": case "EUR": return "€" + number;
    case "CREDIT": case "CREDITS": return number + " credits";
    case "TOKEN": case "TOKENS": return number + " tokens";
    case "次": return number + " 次";
    case "%": return number + "%";
    default: return number;
  }
}

function reading(raw: unknown, unit: unknown, kind: Reading["kind"], divisor = 1): Reading | null {
  const number = amount(raw);
  return number === null ? null : { kind, value: display(number / divisor, unit) };
}

function wallets(payload: unknown, format: "deepseek" | "mimo"): Reading | null {
  if (!Array.isArray(payload)) return null;
  const entries = payload.flatMap((item: unknown) => {
    const wallet = record(item);
    const total = amount(format === "deepseek" ? wallet.total_balance : wallet.total_available);
    if (total === null) return [];
    const available = total - (format === "mimo" ? amount(wallet.frozen_balance) ?? 0 : 0);
    return [{ available, value: display(available, wallet.currency ?? "CNY") }];
  });
  const funded = entries.some(({ available }) => available > 0);
  const [value, ...otherValues] = [...new Set(entries.filter(({ available }) => !funded || available !== 0)
    .map((entry) => entry.value))].slice(0, 6);
  return value ? { kind: "wallet", value, ...(otherValues.length > 0 && { otherValues }) } : null;
}

export function parseBalanceResponse({ format, unit }: Probe, payload: unknown): Reading | null {
  const result = record(payload);
  const data = record(result.data);
  if (result.error || result.success === false || result.isValid === false || result.code === false) return null;

  switch (format) {
    case "usage": {
      if (result.is_active === false) return null;
      const quota = record(result.quota);
      const subscription = result.type === "subscription" || result.mode === "subscription";
      const kind = subscription ? "subscription" : (amount(quota.limit) ?? 0) > 0 ? "key" : "wallet";
      const currency = result.unit ?? quota.unit ?? data.unit ?? "USD";
      const remaining = result.remaining ?? quota.remaining ?? data.remaining;
      if (subscription) return (amount(remaining) ?? -1) >= 0 ? reading(remaining, currency, kind) : null;
      return reading(remaining ?? data.balance ?? result.balance, currency, kind);
    }
    case "wallet":
      return result.is_active === false ? null : reading(result.balance ?? data.balance,
        result.currency ?? result.unit ?? data.currency ?? data.unit ?? "USD", "wallet");
    case "token": {
      const quotaUnit = unit ?? "USD";
      const wallet = reading(record(data.user_quota).total_available, quotaUnit, "wallet", 500000);
      if (wallet) return wallet;
      if (data.unlimited_quota === true) return unit === "CNY" ? null : { kind: "key", value: "不限额" };
      return reading(data.total_available, quotaUnit, "key", 500000);
    }
    case "grants":
      return reading(result.total_available, "USD", "wallet");
    case "deepseek":
    case "mimo":
      return wallets(result.balance_infos, format);
    case "stepfun":
      return reading(result.balance, "CNY", "wallet");
    case "siliconflow":
      return reading(data.totalBalance, unit, "wallet");
    case "novita":
      return reading(result.availableBalance, "USD", "wallet", 10000);
    case "minimax":
      return reading(result.available_amount, result.currency ?? unit, "wallet");
    case "router-credits": {
      const credits = amount(data.total_credits ?? result.total_credits);
      const used = amount(data.total_usage ?? result.total_usage);
      return credits === null || used === null ? null : reading(credits - used, "USD", "wallet");
    }
    case "router-key": {
      const key = result.data == null ? result : data;
      if (key.limit != null) return reading(key.limit_remaining, "USD", "key");
      return key.limit_remaining == null ? reading(key.usage, "USD", "usage") : null;
    }
  }
}

export function is88Api(host: string) {
  return /(?:^|\.)88api\.(?:ai|net)$/.test(host);
}

export function balanceProbes(base: URL): Probe[] {
  const at = (format: Format, path: string, unit?: string): Probe => {
    const url = new URL(base.origin);
    url.pathname = path;
    return { format, url, unit };
  };
  const host = base.hostname;
  switch (host) {
    case "api.deepseek.com": return [at("deepseek", "/user/balance")];
    case "api.stepfun.com":
    case "api.stepfun.ai": return [at("stepfun", "/v1/accounts")];
    case "api.siliconflow.cn": return [at("siliconflow", "/v1/user/info", "CNY")];
    case "api.siliconflow.com": return [at("siliconflow", "/v1/user/info", "USD")];
    case "openrouter.ai": return [at("router-credits", "/api/v1/credits"), at("router-key", "/api/v1/key")];
    case "api.novita.ai": return [at("novita", "/v3/user/balance")];
    case "api.xiaomimimo.com": return [at("mimo", "/v1/platform/balance")];
    case "api.minimax.cn": return [at("minimax", "/v1/admin/balance", "CNY")];
    case "api.minimax.io": return [at("minimax", "/v1/admin/balance", "USD")];
  }
  if (is88Api(host)) return [at("token", "/api/usage/token/", "CNY"), at("token", "/api/usage/token", "CNY")];

  const path = base.pathname.replace(/\/+$/, "").replace(/\/(?:chat\/completions|responses|messages)$/i, "");
  const prefix = path.replace(/\/v\d+[a-z]*$/i, "");
  const usage = prefix === path ? path + "/v1" : path;
  const probes = [
    at("usage", usage + "/usage"),
    at("wallet", prefix + "/user/balance"),
    at("token", prefix + "/api/usage/token"),
    at("token", prefix + "/api/usage/token/"),
    at("grants", prefix + "/dashboard/billing/credit_grants"),
    at("wallet", usage + "/user/balance"),
    at("usage", "/v1/usage"),
    at("wallet", "/user/balance"),
    at("token", "/api/usage/token"),
    at("token", "/api/usage/token/"),
    at("grants", "/dashboard/billing/credit_grants"),
  ];
  return [...new Map(probes.map((probe) => [probe.url.href, probe])).values()];
}
