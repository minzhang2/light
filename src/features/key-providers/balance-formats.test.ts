import assert from "node:assert/strict";
import { test } from "node:test";
import { balanceProbes, parseBalanceResponse } from "./balance-formats";
import { parseBalance, parseProviderInput } from "./input";

const probesFor = (base: string) => balanceProbes(new URL(base));

test("balance probes keep the gateway prefix and retain same-origin fallbacks", () => {
  const base = "https://gateway.example.org:9443//team/v2/responses";
  const probes = probesFor(base);
  assert.equal(probes[0].url.pathname, "//team/v2/usage");
  assert.ok(probes.some(({ url }) => url.pathname === "//team/api/usage/token/"));
  assert.ok(probes.some(({ url }) => url.pathname === "/v1/usage"));
  assert.ok(probes.every(({ url }) => url.origin === new URL(base).origin));
  assert.equal(new Set(probes.map(({ url }) => url.href)).size, probes.length);
});

test("usage distinguishes subscription allowance from wallet balance and preserves zero and unit", () => {
  const [probe] = probesFor("https://gateway.example.org/v1");
  assert.deepEqual(parseBalanceResponse(probe, { type: "subscription", remaining: 0, unit: "CNY" }),
    { kind: "subscription", value: "¥0" });
  assert.equal(parseBalanceResponse(probe, { mode: "subscription", balance: 55 }), null);
  assert.equal(parseBalanceResponse(probe, { mode: "subscription", remaining: -1 }), null);
  assert.deepEqual(parseBalanceResponse(probe, { quota: { remaining: "2.5", unit: "credits", limit: 10 } }),
    { kind: "key", value: "2.5 credits" });
  assert.equal(parseBalanceResponse(probe, { isValid: false, remaining: 10 }), null);
  assert.equal(parseBalanceResponse(probe, { remaining: "0x20" }), null);
});

test("OpenRouter distinguishes account credits, a key limit and a key's accumulated spend", () => {
  const [wallet, key] = probesFor("https://openrouter.ai/api/v1");
  assert.deepEqual(parseBalanceResponse(wallet, { data: { total_credits: "50", total_usage: "51.5" } }),
    { kind: "wallet", value: "$-1.5" });
  assert.deepEqual(parseBalanceResponse(key, { data: { limit: 10, limit_remaining: 0 } }),
    { kind: "key", value: "$0" });
  assert.deepEqual(parseBalanceResponse(key, { data: { limit: null, usage: 3 } }),
    { kind: "usage", value: "$3" });
});

test("88API uses the account wallet before the key allowance and converts to CNY", () => {
  const [token] = probesFor("https://relay.88api.net/v1");
  assert.equal(token.url.pathname, "/api/usage/token/");
  assert.deepEqual(parseBalanceResponse(token, { code: true, data: {
    unlimited_quota: true, user_quota: { total_available: 1250000 },
  } }), { kind: "wallet", value: "¥2.5" });
  assert.equal(parseBalanceResponse(token, { code: true, data: { unlimited_quota: true } }), null);
  assert.deepEqual(parseBalanceResponse(token, { code: true, data: { unlimited_quota: false, total_available: 0 } }),
    { kind: "key", value: "¥0" });
});

test("DeepSeek wallet snapshots keep funded currencies and round-trip alongside legacy balances", () => {
  const [probe] = probesFor("https://api.deepseek.com/v1");
  const reading = parseBalanceResponse(probe, { is_available: false, balance_infos: [
    { currency: "USD", total_balance: "3.125" }, { currency: "CNY", total_balance: "2.5" },
  ] });
  assert.deepEqual(reading, { kind: "wallet", value: "$3.125", otherValues: ["¥2.5"] });
  const at = "2026-12-31T00:00:00.000Z";
  const current = { ...reading, at, source: "API" };
  const legacy = { value: "不限额", at, source: "Magpie" };
  const parsed = parseProviderInput({
    name: "Demo", baseUrl: "https://gateway.example.org/v1", protocol: "openai", enabled: true,
    models: [], balance: legacy, keys: [{ secret: "demo-a", balance: current }, { secret: "demo-b", balance: null }],
  });
  assert.deepEqual(parsed.balance, legacy);
  assert.deepEqual(parsed.keys.map(({ balance }) => balance), [current, null]);
  assert.throws(() => parseBalance({ ...current, otherValues: ["invalid"] }));
});
