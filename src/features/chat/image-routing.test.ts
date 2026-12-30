import assert from "node:assert/strict";
import { test } from "node:test";
import { composerModels } from "../key-providers/models";
import { automaticImageTarget, imageIntent } from "./image-routing";
import { imageErrorMessage, imagePrefix, imageSizeForPrompt, imageSource, validateImageInput } from "./image-message";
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
  for (const prompt of ["画一只猫", "请给我生成一张赛博朋克风格的图片", "帮我画个头像", "生成一张海报", "Please draw a sunset", "Generate an image of a dog"]) {
    assert.equal(automaticImageTarget(keys, basic, prompt, false)?.key.id, "art", prompt);
  }
  for (const prompt of ["生成图片的接口怎么用", "生成一张数据表", "画家的代表作是什么", "帮我写个生图提示词", "这张图是什么", "How do I generate an image?"]) {
    assert.equal(imageIntent(prompt, true), false, prompt);
  }
  assert.equal(automaticImageTarget(keys, editing, "把这张照片改成水彩风", true)?.model, "patch");
  assert.equal(automaticImageTarget(keys, art, "把这张照片改成水彩风", true)?.model, "draw");
  assert.equal(automaticImageTarget([editing], editing, "画张图", false), null);
});

test("image attachments, output sources, and text history are isolated", () => {
  assert.ok(validateImageInput("edit", [], true));
  assert.ok(validateImageInput("edit", ["image/svg+xml"], false));
  assert.ok(validateImageInput("edit", ["image/png", "image/jpeg"], false));
  assert.equal(validateImageInput("edit", ["image/png"], true), null);
  const image = { role: "assistant" as const, content: imagePrefix + "data:image/png;base64,AAAA" };
  const message = { role: "user" as const, content: "hello" };
  assert.equal(imageSource({ ...image, content: imagePrefix + "javascript:alert(1)" }), null);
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
