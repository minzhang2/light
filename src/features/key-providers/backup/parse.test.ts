import assert from "node:assert/strict";
import { createCipheriv, createHash, pbkdf2Sync, randomBytes } from "node:crypto";
import { test } from "node:test";
import Database from "better-sqlite3";
import { prependImport, reversedImportOrder } from "./order";
import { parseBackup } from "./parse";
import { keysForImport } from "./shared";

const sampleKey = randomBytes(18).toString("hex");

test("imports keep preview order after pins and before existing normal rows", () => {
  const order = { pinned: ["p"], normal: ["x", "y"] };
  const rows = ["c", "a", "b"].map((id) => ({ id }));
  assert.deepEqual(prependImport(order, rows), { pinned: ["p"], normal: ["c", "a", "b", "x", "y"] });
});

test("Light order recovery requires an exact reverse match and leaves pins untouched", () => {
  const rows = ["a", "b", "c", "p"].map((id) => ({
    id, name: "Demo", baseUrl: "https://example.org", protocol: "responses" as const,
    keys: [{ secret: sampleKey + id }], enabled: true, models: [],
  }));
  const backup = { source: "Light" as const, entries: rows.map((input) => ({ input })) };
  const reversed = { pinned: ["p"], normal: ["c", "b", "a"] };
  const restored = { pinned: ["p"], normal: ["a", "b", "c"] };
  assert.deepEqual(reversedImportOrder(backup, rows, reversed), restored);
  assert.equal(reversedImportOrder(backup, rows, restored), null);
  assert.equal(reversedImportOrder(backup, rows, { pinned: ["p"], normal: ["b", "c", "a"] }), null);
  assert.equal(reversedImportOrder(backup, rows.slice(1), reversed), null);
  assert.equal(reversedImportOrder(backup, [{ ...rows[0], keys: [] }, ...rows.slice(1)], reversed), null);
});

const settings = JSON.stringify({
  auth: { OPENAI_API_KEY: sampleKey },
  config: [
    'model_provider = "chosen"',
    'model = "example"',
    '[model_providers.other]',
    'base_url = "https://other.example.org/v1"',
    '[model_providers.chosen]',
    'base_url = "https://chosen.example.org/v1"',
    'wire_api = "responses"',
  ].join("\n"),
});

test("CC Switch SQL handles multiple rows and escaped quotes without executing expressions", async () => {
  const sql = 'INSERT INTO "providers" ("app_type", "name", "settings_config") VALUES ' +
    "('codex', 'O''Brien', '" + settings + "'),('gemini', 'other', '{}');";
  const { entries } = await parseBackup(Buffer.from(sql), "");
  assert.equal(entries.length, 2);
  const first = entries[0];
  assert.ok("input" in first);
  assert.equal(first.input.name, "O'Brien");
  assert.equal(first.input.baseUrl, "https://chosen.example.org/v1");
  assert.equal(first.input.protocol, "responses");
  assert.deepEqual(first.input.models, ["example"]);
  assert.ok("reason" in entries[1]);
  await assert.rejects(parseBackup(Buffer.from("INSERT INTO providers (name) VALUES (randomblob(50));"), ""));
});

test("CC Switch snapshots read provider settings only", async () => {
  const db = new Database(":memory:");
  try {
    db.exec("CREATE TABLE providers(name TEXT, app_type TEXT, settings_config TEXT)");
    db.prepare("INSERT INTO providers VALUES (?, ?, ?)").run("Fixture", "codex", settings);
    const { entries } = await parseBackup(db.serialize(), "");
    const first = entries[0];
    assert.ok("input" in first);
    assert.equal(first.input.keys[0].secret, sampleKey);
  } finally {
    db.close();
  }
});

test("CC Switch SQL, SQLite and JSON respect source ranks while unranked exports keep file order", async () => {
  const orderedNames = async (data: Buffer) => (await parseBackup(data, "")).entries.map((entry) =>
    "input" in entry ? entry.input.name : entry.reason);
  const sql = "INSERT INTO providers (name,app_type,sort_index,settings_config) VALUES " +
    "('B','codex',1,'" + settings + "'),('A','codex',0,'" + settings + "'),('C','codex',NULL,'" + settings + "');";
  assert.deepEqual(await orderedNames(Buffer.from(sql)), ["A", "B", "C"]);
  const db = new Database(":memory:");
  try {
    db.exec("CREATE TABLE providers(name TEXT, app_type TEXT, sort_index INTEGER, settings_config TEXT)");
    db.exec(sql);
    assert.deepEqual(await orderedNames(db.serialize()), ["A", "B", "C"]);
  } finally {
    db.close();
  }
  const rows = ["Z", "A"].map((name) => ({ name, appType: "codex", settingsConfig: settings }));
  assert.deepEqual(await orderedNames(Buffer.from(JSON.stringify(rows))), ["Z", "A"]);
  assert.deepEqual(await orderedNames(Buffer.from(JSON.stringify([{ ...rows[0], sortIndex: 1 }, { ...rows[1], sortIndex: 0 }]))), ["A", "Z"]);
});

const provider = {
  name: "Fixture", responses: "https://example.org/v1", chat: "https://example.org/chat/v1",
  models: ["example"], key: sampleKey, keys: [{ key: sampleKey }, { key: "secondary" }, { key: "disabled", off: true }],
};

test("Magpie auto backups respect omitted credentials and reject an invalid checksum", async () => {
  const bundle = { keys: false, providers: [provider] };
  const sum = createHash("sha256").update(JSON.stringify(bundle)).digest("hex");
  const auto = { format: "magpie-auto-backup", sum, bundle };
  const { entries } = await parseBackup(Buffer.from(JSON.stringify(auto)), "");
  const first = entries[0];
  assert.ok("input" in first);
  assert.equal(first.input.enabled, false);
  assert.deepEqual(first.input.keys, []);
  await assert.rejects(parseBackup(Buffer.from(JSON.stringify({ ...auto, sum: "invalid" })), ""));
});

test("Magpie encrypted backups authenticate the password and preserve usable keys", async () => {
  const salt = randomBytes(16);
  const nonce = randomBytes(12);
  const password = randomBytes(16).toString("hex");
  const iterations = 100000;
  const cipher = createCipheriv("aes-256-gcm", pbkdf2Sync(password, salt, iterations, 32, "sha256"), nonce);
  cipher.setAAD(Buffer.from("magpie-backup/2/pbkdf2-sha256/100000/" + salt.toString("hex")));
  const payload = JSON.stringify({ keys: true, providers: [provider] });
  const data = Buffer.concat([cipher.update(payload), cipher.final(), cipher.getAuthTag()]);
  const file = Buffer.from(JSON.stringify({
    format: "magpie-backup", version: 2, kdf: "pbkdf2-sha256", iterations,
    salt: salt.toString("base64"), nonce: nonce.toString("base64"), data: data.toString("base64"),
  }));
  await assert.rejects(parseBackup(file, "wrong"));
  const { entries } = await parseBackup(file, password);
  const first = entries[0];
  assert.ok("input" in first);
  assert.equal(first.input.protocol, "responses");
  assert.deepEqual(first.input.keys.map(({ secret }) => secret), [sampleKey, "secondary"]);
});

test("Light backup exports restore protocol, credentials, order, and model settings", async () => {
  const backup = {
    format: "light-backup",
    version: 1,
    exportedAt: new Date().toISOString(),
    providers: [
      {
        name: "First",
        baseUrl: "https://first.example/v1",
        protocol: "responses",
        enabled: true,
        models: ["gpt-image-2.6-sunburst"],
        detectedModels: ["gpt-image-2.6-sunburst"],
        modelCatalog: { defaultOnly: false, entries: [{ id: "gpt-image-2.6-sunburst", kind: "image" }] },
        balance: null,
        modelTests: [],
        keys: [{ id: "first-key", secret: sampleKey, note: "team", concurrency: 2 }],
      },
      {
        name: "Second",
        baseUrl: "https://second.example/v1",
        protocol: "openai",
        enabled: false,
        models: ["chat-model"],
        detectedModels: [],
        modelCatalog: { entries: [] },
        balance: null,
        modelTests: [],
        keys: [],
      },
    ],
  };
  const parsed = await parseBackup(Buffer.from(JSON.stringify(backup)), "");
  assert.equal(parsed.source, "Light");
  assert.deepEqual(parsed.entries.map((entry) => "input" in entry ? entry.input.name : entry.reason), ["First", "Second"]);
  const first = parsed.entries[0];
  assert.ok("input" in first);
  assert.equal(first.input.keys[0].secret, sampleKey);
  assert.equal(first.input.keys[0].note, "team");
  assert.equal(first.input.models[0], "gpt-image-2.6-sunburst");
  const restoredKeys = keysForImport(first.input.keys);
  assert.equal(restoredKeys[0].id, undefined);
  assert.equal(restoredKeys[0].secret, sampleKey);
  assert.equal(restoredKeys[0].note, "team");
  const second = parsed.entries[1];
  assert.ok("input" in second);
  assert.equal(second.input.enabled, false);
  await assert.rejects(parseBackup(Buffer.from(JSON.stringify({ ...backup, version: 9 })), ""));
});
