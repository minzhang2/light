import assert from "node:assert/strict";
import { test } from "node:test";
import { probeProtocols, protocolTargets } from "./protocol-detection";
import type { ModelTest } from "./types";

function setup() {
  const controller = new AbortController();
  const options: Parameters<typeof probeProtocols>[0] = {
    targets: protocolTargets("https://gateway.example.com/proxy/v1/chat/completions/"),
    catalog: { entries: [] }, fallback: [], trial: "", signal: controller.signal,
    onChange: () => {}, messageFor: () => "请求失败",
    discover: async () => ({
      models: ["paint", "claude-demo", "gpt-demo"],
      catalog: { entries: [{ id: "paint", kind: "image" }, { id: "claude-demo", kind: "chat" }, { id: "gpt-demo", kind: "chat" }] },
    }),
    test: async ({ protocol }, model): Promise<ModelTest> => {
      if (protocol === "responses") throw new Error();
      return { model, ok: true, message: "通过", latency: 125, at: new Date().toISOString() };
    },
  };
  return { options, controller };
}

test("probe every protocol independently and leave the original targets unchanged", async () => {
  const { options } = setup();
  const rows = await probeProtocols(options);
  assert.deepEqual(rows.map((row) => row.protocol), ["openai", "responses", "anthropic"]);
  assert.deepEqual(rows.map((row) => row.model), ["gpt-demo", "gpt-demo", "claude-demo"]);
  assert.deepEqual(rows.map((row) => row.result?.latency), [125, undefined, 125]);
  assert.equal(rows[1].error, "请求失败");
  assert.equal(rows[0].baseUrl, "https://gateway.example.com/proxy/v1");
  assert.equal(rows[2].baseUrl, "https://gateway.example.com/proxy");
  assert.ok(options.targets.every((row) => row.state === "waiting"));
  assert.throws(() => protocolTargets("https://example.com?token=invalid"));
});

test("manual trial skips discovery, cancellation ends the sequence immediately", async () => {
  const { controller, options } = setup();
  let requests = 0;
  options.trial = " custom ";
  options.discover = async () => assert.fail("should not discover");
  options.test = async (_, model) => {
    requests++;
    assert.equal(model, "custom");
    controller.abort();
    throw controller.signal.reason;
  };
  await assert.rejects(probeProtocols(options), { name: "AbortError" });
  assert.equal(requests, 1);
});

test("when listing is unavailable, try known chat models and still report unsuccessful replies", async () => {
  const { options } = setup();
  options.fallback = ["selected"];
  let lookups = 0;
  options.discover = async () => { lookups++; throw new Error(); };
  options.test = async (_, model) => ({ model, ok: false, latency: 65, message: "不支持", at: new Date().toISOString() });
  const rows = await probeProtocols(options);
  assert.equal(lookups, 2);
  assert.ok(rows.every((item) => item.model === "selected" && item.error === "不支持" && !item.result?.ok));
});
