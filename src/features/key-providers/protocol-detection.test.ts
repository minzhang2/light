import assert from "node:assert/strict";
import { test } from "node:test";
import { probeProtocols, protocolTargets } from "./protocol-detection";
import type { ModelTest } from "./types";

function setup() {
  const controller = new AbortController();
  const options: Parameters<typeof probeProtocols>[0] = {
    targets: protocolTargets("https://gateway.example.com/proxy/v1/chat/completions/"),
    catalog: { entries: [] }, selected: [], detectedModels: [], trial: "", signal: controller.signal,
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

test("selected models take priority and unsuccessful replies stay visible", async () => {
  const { options } = setup();
  options.selected = ["selected"];
  options.detectedModels = ["gpt-4o-mini"];
  let lookups = 0;
  options.discover = async () => { lookups++; throw new Error(); };
  options.test = async (_, model) => ({ model, ok: false, latency: 65, message: "不支持", at: new Date().toISOString() });
  const rows = await probeProtocols(options);
  assert.equal(lookups, 0);
  assert.ok(rows.every((item) => item.model === "selected" && item.error === "不支持" && !item.result?.ok));
});

test("blank trial uses the cheapest matching models, not the first gpt listed", async () => {
  const { options } = setup();
  options.detectedModels = ["codex-auto-review", "gpt-5.6", "gpt-5.6-luna", "claude-opus-4", "vendor/claude-haiku-4-5", "relay:free"];
  options.discover = async () => assert.fail("catalogue is already available");
  const rows = await probeProtocols(options);
  assert.deepEqual(rows.map((row) => row.model), ["relay:free", "gpt-5.6-luna", "vendor/claude-haiku-4-5"]);
});

test("probe concurrently, keep display order and use only the requested trial", async () => {
  const { options } = setup();
  options.trial = "custom";
  let started = 0;
  options.test = async ({ protocol }, model) => {
    started++;
    await Promise.resolve();
    assert.equal(started, 3);
    return { model, ok: true, message: protocol, at: new Date().toISOString(), latency: 4 };
  };
  const rows = await probeProtocols(options);
  assert.deepEqual(rows.map((row) => row.result?.message), ["openai", "responses", "anthropic"]);
  assert.ok(rows.every((row) => row.model === "custom"));
});

test("merge live model lists when nothing is picked and use explicit prices before estimates", async () => {
  const { options } = setup();
  options.discover = async ({ protocol }) => {
    const id = protocol === "anthropic" ? "claude-demo" : "gpt-5.6";
    return { models: [id, "codex-mini-latest"], catalog: { entries: [
      { id, kind: "chat", probeCost: 0 }, { id: "codex-mini-latest", kind: "chat" },
    ] } };
  };
  const rows = await probeProtocols(options);
  assert.deepEqual(rows.map((row) => row.model), ["gpt-5.6", "gpt-5.6", "claude-demo"]);
});

test("no candidate leaves three failures without sending a generated prompt", async () => {
  const { options } = setup();
  let sent = 0;
  options.discover = async () => { throw new Error(); };
  options.test = async () => { sent++; throw new Error(); };
  const rows = await probeProtocols(options);
  assert.equal(sent, 0);
  assert.ok(rows.every((row) => row.error && row.state === "done"));
});

test("derive protocol bases from host, endpoint and prefixed relay", () => {
  for (const suffix of ["", "/v1", "/v1/messages", "/v1/models/", "/v1/responses", "/v1/chat/completions"]) {
    const host = "https://proxy.example.org";
    assert.deepEqual(protocolTargets(host + suffix).map((item) => item.baseUrl), [host + "/v1", host + "/v1", host]);
  }
  assert.equal(protocolTargets("https://proxy.example.org/custom")[0].baseUrl, "https://proxy.example.org/custom");
});
