import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCatalog, parseCheckRequest } from "./input";
import { discoverModels } from "./model-discovery";
import { runProtocolProbe } from "./probe-request";
import type { ProviderProtocol } from "./types";

const host = "https://relay.example.org";
const fixture = "unit-test-credential";
const signal = new AbortController().signal;
const probe = (protocol: ProviderProtocol, baseUrl = protocol === "anthropic" ? host : host + "/v1") =>
  ({ protocol, baseUrl, model: "gpt-5.6", action: "probe", key: { id: "one" } } as const);

test("probe action uses normal key and model validation; prices survive catalog parsing", () => {
  const body = { ...probe("openai"), key: { secret: fixture } };
  assert.equal(parseCheckRequest(body).action, "probe");
  assert.throws(() => parseCheckRequest({ ...body, model: "" }));
  assert.throws(() => parseCheckRequest({ ...body, key: {} }));
  const data = discoverModels({ data: [{ id: "gpt-demo", pricing: { prompt: "0.000002", completion: "0.00001" } }] }, fixture);
  assert.equal(Math.round(parseCatalog(data.catalog).entries[0].probeCost!), 360);
});

test("small streamed requests, structured responses input, and early reasoning events", async () => {
  for (const protocol of ["openai", "responses", "anthropic"] as const) {
    const result = await runProtocolProbe(probe(protocol), fixture, signal, async (url, options) => {
      const body = JSON.parse(String(options.body));
      assert.equal(body.stream, true);
      assert.equal(body.model, "gpt-5.6");
      assert.equal(body.max_output_tokens ?? body.max_tokens, 16);
      assert.equal(body.reasoning_effort, undefined);
      assert.equal(options.headers.authorization, "Bearer " + fixture);
      if (protocol === "responses") {
        assert.equal(url.pathname, "/v1/responses");
        assert.equal(body.input[0].content[0].text, "hi");
      } else {
        assert.equal(url.pathname, protocol === "openai" ? "/v1/chat/completions" : "/v1/messages");
        assert.equal(body.messages[0].content, "hi");
      }
      if (protocol === "anthropic") assert.equal(options.headers["x-api-key"], fixture);
      const frame = "data: " + JSON.stringify(protocol === "openai"
        ? { choices: [{ delta: { reasoning_content: "thinking" } }] }
        : { type: protocol === "responses" ? "response.output_item.added" : "content_block_start" });
      assert.equal(options.stopAfterLine?.("data: {}"), false);
      assert.equal(options.stopAfterLine?.(frame), true);
      return new Response(frame + "\n\n");
    });
    assert.ok(result.ok);
  }
});

test("model refusal and protocol refusal remain distinct and do not trigger further requests", async () => {
  for (const protocol of ["openai", "responses", "anthropic"] as const) {
    const status = protocol === "anthropic" ? 403 : 404;
    let requests = 0;
    const result = await runProtocolProbe(probe(protocol), fixture, signal, async () => {
      requests++;
      const reason = status === 403 ? "This group does not allow /v1/messages dispatch"
        : 'Model "gpt-5.6" is not supported by any configured account in this group';
      return Response.json({ error: { message: reason + " " + fixture } }, { status });
    });
    assert.equal(requests, 1);
    assert.equal(result.ok, false);
    assert.ok(result.message.includes(String(status)));
    assert.equal(result.message.includes("协议尚未确认"), status === 404);
    assert.ok(!result.message.includes(fixture));
  }
});

test("retry a versionless base and honor an explicit request for max_completion_tokens", async () => {
  const calls: string[] = [];
  const result = await runProtocolProbe(probe("openai", host + "/relay"), fixture, signal, async (url, options) => {
    calls.push(url.pathname);
    if (calls.length === 1) return new Response("<html></html>");
    if (calls.length === 2) return Response.json({ message: "use max_completion_tokens" }, { status: 400 });
    assert.equal(JSON.parse(String(options.body)).max_completion_tokens, 16);
    return Response.json({ choices: [{ finish_reason: "length" }] });
  });
  assert.equal(result.resolvedBase, host + "/relay/v1");
  assert.equal(calls.length, 3);
});

test("web pages, empty payloads and failed streams are not successful replies", async () => {
  for (const raw of ["<html>", "", 'data: {"type":"response.failed"}', '{"error":{"message":"denied"}}']) {
    const result = await runProtocolProbe(probe("responses"), fixture, signal, async () => new Response(raw));
    assert.equal(result.ok, false);
  }
});
