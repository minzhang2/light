import assert from "node:assert/strict";
import { test } from "node:test";
import { composerModels } from "../key-providers/models";
import { automaticImageTarget } from "./image-routing";
import { imageErrorMessage, imagePrefix, imageSizeForPrompt, imageSource, validateImageInput } from "./image-message";
import { readImageToolCall, parseTextImageToolCall } from "./service/image-tool";
import { normalizeChatMessages } from "./service/utils";
import { parseProviderInput } from "../key-providers/input";

test("only selected image models are exposed, including image-only providers", () => {
  const catalog = { defaultOnly: true, entries: [{ id: "patch", kind: "edit" as const }, { id: "hidden", kind: "image" as const }] };
  const ids = ["chat", "next", "patch", "gpt-image-1", "embedding"];
  assert.deepEqual(composerModels(ids, catalog, "responses"), {
    models: ["chat", "patch", "gpt-image-1"], visionModels: [], imageModels: ["patch", "gpt-image-1"], editModels: ["patch"],
  });
  assert.deepEqual(composerModels(ids, catalog, "anthropic").models, ["chat"]);
  assert.deepEqual(composerModels(["patch"], catalog, "openai").models, ["patch"]);
});

test("vision labels respect catalog overrides and the visible chat selection", () => {
  const entries = [{ id: "custom", kind: "vision" as const }, { id: "old-vl", kind: "chat" as const }];
  const ids = ["custom", "old-vl", "qwen-vl"];
  assert.deepEqual(composerModels(ids, { entries }, "openai").visionModels, ["custom", "qwen-vl"]);
  assert.deepEqual(composerModels(ids, { entries, defaultOnly: true }, "openai").visionModels, ["custom"]);
});

test("automatic routing prefers the current provider and uses only compatible image models", () => {
  const basic = { id: "basic", name: "Demo", models: ["talk"], defaultModel: "talk", visionModels: [], imageModels: [], editModels: [] };
  const editing = { ...basic, id: "edit", imageModels: ["patch"], editModels: ["patch"] };
  const art = { ...basic, id: "art", imageModels: ["draw"] };
  const keys = [basic, editing, art];
  assert.equal(automaticImageTarget(keys, basic, "talk", 0)?.key.id, "art");
  assert.equal(automaticImageTarget(keys, editing, "talk", 1)?.model, "patch");
  assert.equal(automaticImageTarget(keys, art, "talk", 1)?.model, "draw");
  assert.equal(automaticImageTarget([editing], editing, "talk", 0), null);
});

test("image routing skips incompatible dedicated models and supports Responses tools", () => {
  const current = {
    id: "responses", name: "Demo", models: ["talk", "vision"], defaultModel: "talk",
    visionModels: ["vision"], imageModels: [], editModels: [], supportsImageTool: true,
  };
  const dedicated = { ...current, id: "images", imageModels: ["dall-e-3", "gpt-image-1"] };
  assert.equal(automaticImageTarget([current, dedicated], current, "vision", 2)?.model, "gpt-image-1");
  assert.deepEqual(automaticImageTarget([current], current, "vision", 0),
    { key: current, model: "vision", imageTool: true });
});

test("native image calls require the known tool and valid arguments", () => {
  const input = { prompt: "Make the background transparent", source: "previous_image" };
  const fn = { name: "create_image", arguments: JSON.stringify(input) };
  const responses = { status: "completed", output: [{ type: "function_call", ...fn }] };
  const anthropic = { content: [{ type: "tool_use", name: fn.name, input }] };
  const openai = { choices: [{ message: { tool_calls: [{ type: "function", function: fn }] } }] };
  assert.deepEqual(readImageToolCall(responses, "responses"), input);
  assert.deepEqual(readImageToolCall(anthropic, "anthropic"), input);
  assert.deepEqual(readImageToolCall(openai, "chat_completions"), input);
  assert.equal(readImageToolCall({ ...responses, status: "incomplete" }, "responses"), null);
  assert.equal(readImageToolCall({ output: [{ type: "function_call", ...fn, name: "unrelated_tool" }] }, "responses"), null);
  assert.equal(readImageToolCall({ output: [{ type: "function_call", ...fn, arguments: '{"prompt":"x","source":"remote_url"}' }] }, "responses"), null);
  assert.equal(readImageToolCall({ output_text: 'Examples: {"tool":"create_image"}' }, "responses"), null);

  const eventStream = (events: unknown[]) => events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  assert.deepEqual(readImageToolCall(null, "responses", eventStream([{
    type: "response.completed", response: responses,
  }])), input);
  assert.deepEqual(readImageToolCall(null, "anthropic", eventStream([
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", name: fn.name, input: {} } },
    { type: "content_block_delta", index: 0, delta: { partial_json: fn.arguments } },
    { type: "content_block_stop", index: 0 },
  ])), input);
  assert.deepEqual(readImageToolCall(null, "chat_completions", eventStream([
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: fn.name, arguments: fn.arguments.slice(0, 7) } }] } }] },
    { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: fn.arguments.slice(7) } }] } }] },
    { choices: [{ finish_reason: "tool_calls" }] },
  ])), input);

  assert.deepEqual(parseTextImageToolCall(JSON.stringify({ tool: fn.name, ...input })), input);
  assert.equal(parseTextImageToolCall("Write JSON for create_image"), null);
});

test("image attachments, output sources, and text history are isolated", () => {
  assert.ok(validateImageInput("edit", [], true));
  assert.ok(validateImageInput("edit", ["image/svg+xml"], false));
  assert.equal(validateImageInput("edit", ["image/png", "image/jpeg"], false), null);
  assert.ok(validateImageInput("edit", Array<string>(17).fill("image/png"), false));
  assert.equal(validateImageInput("edit", ["image/png"], true), null);
  const image = { role: "assistant" as const, content: imagePrefix + "data:image/png;base64,AAAA" };
  const message = { role: "user" as const, content: "hello" };
  assert.equal(imageSource({ ...image, content: imagePrefix + "javascript:alert(1)" }), null);
  assert.equal(imageSource({ ...image, content: imagePrefix + "/api/chat/images/123e4567-e89b-12d3-a456-426614174000" }), "/api/chat/images/123e4567-e89b-12d3-a456-426614174000");
  assert.equal(imageSource({ ...image, content: imagePrefix + "/api/chat/images/not-a-uuid" }), null);
  assert.equal(imageSource({ ...image, role: "user" }), null);
  assert.deepEqual(normalizeChatMessages([image, message]), [message]);
});

test("image policy errors are actionable without echoing upstream text", () => {
  assert.match(imageErrorMessage(400, '{"error":{"message":"生成的图片可能违反了我们的内容政策"}}'), /内容审核/);
  assert.match(imageErrorMessage(400, "content_policy_violation"), /内容审核/);
  assert.doesNotMatch(imageErrorMessage(400, "internal details"), /internal/);
});

test("image size follows common delivery formats", () => {
  assert.equal(imageSizeForPrompt("抖音直播卖西瓜，手机竖版海报"), "1024x1536");
  assert.equal(imageSizeForPrompt("16:9 横版直播封面"), "1536x1024");
  assert.equal(imageSizeForPrompt("正方形头像"), "1024x1024");
  assert.equal(imageSizeForPrompt("一张普通插画"), undefined);
});

test("account metadata is validated and the primary key must be enabled", () => {
  const parse = (settings: object) => parseProviderInput({ name: "Demo", baseUrl: "https://example.org",
    protocol: "responses", enabled: true, models: [], keys: [{ id: "demo", ...settings }] });
  assert.equal(parse({ note: " QA ", concurrency: 3, manualBalance: 0 }).keys[0].note, "QA");
  for (const settings of [{ enabled: false }, { concurrency: 2.1 }, { manualBalance: -1 }, { spendLimit: 3, spendPeriod: "wrong" }]) {
    assert.throws(() => parse(settings));
  }
});
