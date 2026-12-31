import assert from "node:assert/strict";
import { test } from "node:test";
import { discoverModels } from "./model-discovery";
import { chatModels, importedModels, latestModels, splitModels, modelKind, modelLabel, refreshSelection } from "./models";
import { groupModels } from "./model-order";
import { parseCatalog, parseClearProviders, parseProviderCreation } from "./input";
import { moveProvider, parseOrderChange, readOrder } from "./provider-order";
import { batchMessage, testMessage } from "./test-messages";

test("clear-all accepts an empty visible list so previously soft-deleted rows can be purged", () => {
  assert.equal(parseClearProviders({ confirm: "clear-all", providers: [] }).size, 0);
});

test("GPT imports prefer Sol, remove the retired ID and preserve non-GPT defaults", () => {
  assert.deepEqual(importedModels("responses", ["gpt-5.5", "gpt-6.1-sol"]), ["gpt-6.2-sol", "gpt-6.1-sol"]);
  assert.deepEqual(importedModels("responses", ["gpt-6.2-sol"]), ["gpt-6.2-sol"]);
  assert.deepEqual(importedModels("responses", ["gpt-image-1"]), ["gpt-image-1"]);
  assert.deepEqual(importedModels("anthropic", ["claude-opus"]), ["claude-opus"]);
});

test("latest groups respect model families and numeric versions", () => {
  const ids = ["gpt-6.2-sol", "gpt-6.10-sol", "gpt-6.2-astra", "gpt-image-1"];
  assert.deepEqual(latestModels(ids), ids.slice(1));
});

test("model metadata supplies context and excludes image-only endpoints from text chat", () => {
  const { models, catalog } = discoverModels({ data: [
    { id: "paint", supported_endpoints: ["/v1/images/edits"] },
    { id: "gpt-image-1", input_modalities: ["text", "image"] },
    { id: "look", input_modalities: ["text", "image"], context_length: 1100000 },
    { id: "chat" },
  ] }, "unused");
  assert.deepEqual(catalog.entries.map((entry) => entry.kind), ["edit", "image", "vision", "chat"]);
  assert.equal(catalog.entries[2].context, 1100000);
  assert.equal(catalog.entries[3].context, undefined);
  assert.deepEqual(chatModels(models, catalog), ["look", "chat"]);
  assert.deepEqual(chatModels(models, { ...catalog, defaultOnly: true }), ["look"]);
  assert.equal(modelKind("image-edit"), "edit");
  const details = new Map(catalog.entries.map((entry) => [entry.id, entry]));
  assert.deepEqual(splitModels([...models, "paint", "gpt-image-2.6-flare"], details), {
    main: ["look", "chat"], images: ["paint", "gpt-image-1", "gpt-image-2.6-flare"],
  });
  assert.equal(modelLabel("gpt-image-2.6-flare"), "GPT Image 2.6 Flare");
  assert.equal(modelLabel("openai/gpt-image-1.5"), "GPT Image 1.5");
});

test("editor groups by maker, then release and numeric version, preserving the underlying order", () => {
  const ids = ["model-10", "gpt-6.2-sol", "gemini-4", "gpt-6.10-sol-preview", "model-9", "claude-opus-5-5",
    "gpt-6.10-sol", "gpt-6.10-sol-2026-10-17", "alias", "deepseek-v4.1-flash"];
  const { catalog } = discoverModels({ data: [{ id: "alias", owned_by: "openai", release_date: "2026-12-01" }] }, "unused");
  const entries = parseCatalog(catalog).entries;
  const groups = groupModels(ids, new Map(entries.map((item) => [item.id, item])));
  assert.deepEqual(groups.map((group) => group.name), ["Anthropic", "OpenAI", "Google", "DeepSeek", "其他"]);
  assert.deepEqual(groups[1].ids, ["alias", "gpt-6.10-sol", "gpt-6.10-sol-2026-10-17", "gpt-6.10-sol-preview", "gpt-6.2-sol"]);
  assert.deepEqual(groups[4].ids, ["model-9", "model-10"]);
  assert.equal(ids[0], "model-10");
  assert.equal(modelLabel("claude-opus-5-5"), "Claude Opus 5.5");
  assert.equal(modelLabel("gpt-6.2-sol"), "GPT-6.2 Sol");
  assert.deepEqual(groupModels(["custom-2", "custom-1"], new Map())[0].ids, ["custom-2", "custom-1"]);
});

test("model refresh drops missing vendor picks but keeps manual models and capped results", () => {
  const prior = ["old", "manual", "stay"];
  const selected = ["stay", "old", "manual", "custom"];
  const next = refreshSelection(prior, ["stay", "new"], selected, ["manual"]);
  assert.deepEqual(next.retained, ["stay", "manual", "custom"]);
  assert.deepEqual(next.added, ["new"]);
  assert.deepEqual(next.removed, ["old", "manual"]);
  assert.deepEqual(refreshSelection(prior, Array.from({ length: 500 }, (_, i) => String(i)), selected).retained, selected);
});

test("test feedback includes the failed model or the response latency", () => {
  const test = { model: "demo", at: "2026-10-01", latency: 92, ok: true, message: "测试通过" };
  assert.equal(testMessage(test, "responses"), "demo 通过 OpenAI Responses 协议在 92 ms 内响应");
  assert.equal(batchMessage([test]).message, "1 个模型全部可用");
  assert.match(batchMessage([test, { ...test, ok: false, message: "HTTP 404" }]).message, /1 个没有响应.*demo.*404/);
});

test("a saved import order returns each of 101 providers exactly once", () => {
  const ids = Array.from({ length: 101 }, (_, index) => `provider-${index}`);
  const normal = [...ids].reverse();
  const saved = JSON.stringify({ pinned: [], normal });
  assert.deepEqual(readOrder(ids, saved), { pinned: [], normal });
});

test("provider order ignores stale and repeated IDs, prioritizes pins and prepends new rows", () => {
  const saved = JSON.stringify({ pinned: ["a", "a", "gone"], normal: ["b", "a", "gone", "b", "c"] });
  assert.deepEqual(readOrder(["a", "b", "c", "new"], saved), {
    pinned: ["a"], normal: ["new", "b", "c"],
  });
});

test("provider positions preserve separate pinned and regular groups and reject invalid moves", () => {
  const order = readOrder(["a", "b", "c", "d"]);
  const pinned = moveProvider(order, { id: "b", pinned: true });
  const moved = moveProvider(pinned, { id: "d", target: "a", after: false });
  assert.deepEqual(moved, { pinned: ["b"], normal: ["d", "a", "c"] });
  assert.deepEqual(readOrder(["new", "a", "b", "d"], JSON.stringify(moved)), { pinned: ["b"], normal: ["new", "d", "a"] });
  assert.deepEqual(moveProvider(moved, { id: "b", pinned: false }).normal, ["b", "d", "a", "c"]);
  assert.throws(() => moveProvider(moved, { id: "a", target: "b", after: true }));
  assert.throws(() => moveProvider(moved, { id: "unknown", pinned: true }));
  assert.throws(() => parseOrderChange({ id: "a", target: "a", after: false }));
});

test("copy requests keep only the source reference and key IDs, and require a valid version", () => {
  const input = {
    name: "Demo 副本", baseUrl: "https://example.org/v1", protocol: "responses", enabled: true,
    models: ["example"], keys: [{ id: "key-a", masked: "••••" }],
  };
  const copyOf = { id: "source", updatedAt: "2026-12-01T00:00:00.000Z" };
  const parsed = parseProviderCreation({ ...input, copyOf: { ...copyOf, ownerId: "ignored" } });
  assert.deepEqual(parsed.copyOf, copyOf);
  assert.deepEqual(parsed.provider.keys, [{ id: "key-a", secret: undefined }]);
  assert.equal(parseProviderCreation(input).copyOf, undefined);
  assert.throws(() => parseProviderCreation({ ...input, copyOf: { id: "source" } }));
  assert.throws(() => parseProviderCreation({ ...input, copyOf: { ...copyOf, id: "" } }));
});
