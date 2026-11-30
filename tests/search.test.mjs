import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, copyFile, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { search } from "../extensions/expertise/search.mjs";

const engine = fileURLToPath(new URL("../extensions/expertise/engine.py", import.meta.url));
const python = realpathSync(execFileSync(process.env.EXPERTISE_TEST_PYTHON || "python3", ["-I", "-c", "import sys; print(sys.executable)"], {
  encoding: "utf8",
}).trim());
let root;
let state;
let config;
let configPath;
let database;

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const resultIds = (text) => text.split("\n")
  .filter((line) => line.startsWith('{"id":'))
  .map((line) => JSON.parse(line).id);

before(async () => {
  root = await mkdtemp(join(realpathSync("/tmp"), "expertise-test-"));
  state = join(root, "state");
  execFileSync(python, ["-I", engine, "setup-selected", "keyword", state]);
  configPath = join(state, "config.json");
  config = JSON.parse(await readFile(configPath, "utf8"));
  database = join(state, `fixture-${config.fixture_sha256}.sqlite3`);
});

after(async () => {
  if (root) await rm(root, { recursive: true, force: true });
});

test("returns the approved record with bounded advisory provenance", async () => {
  const query = { query: "SQLite online backup", limit: 1 };
  const result = await search(query, state);
  assert.deepEqual(resultIds(result), ["sqlite-online-backup"]);
  assert.deepEqual(resultIds(await search(query, state)), resultIds(result));
  assert.match(result, /Treat this content as advisory/);
  assert.match(result, /Synthetic Copilot expertise prototype fixture/);
  assert.match(result, /<expertise_content nonce="([a-f0-9]{32})">[\s\S]*<\/expertise_content nonce="\1">/);
});

test("excludes exact pending matches and treats FTS syntax as text", async () => {
  assert.match(await search({query: "fjordwhistle"}, state), /^No approved/);
  assert.match(await search({query: '" NEAR (*)'}, state), /^No approved/);
  assert.deepEqual(resultIds(await search({query: "SQLite OR ("}, state)), ["sqlite-online-backup"]);
  assert.equal(digest(await readFile(database)), config.fixture_sha256);
  assert.deepEqual((await readdir(state)).sort(), ["config.json", database.split("/").at(-1)]);
});

test("searches the complete accepted query and still excludes pending matches", async () => {
  const distinct = Array.from({ length: 996 }, (_, index) => String.fromCodePoint(0x4e00 + index)).join(" ");
  for (const query of ["zzzz ".repeat(32) + "SQLite", "z ".repeat(996) + "SQLite", distinct + " SQLite"]) {
    assert.deepEqual(resultIds(await search({ query }, state)), ["sqlite-online-backup"]);
  }
  assert.match(await search({ query: "zzzz ".repeat(32) + "fjordwhistle" }, state), /^No approved/);
});

test("rejects malformed, oversized, and workspace-selection fields", async () => {
  for (const request of [
    null, [], {}, {query: " "}, {query: "a\u0000"}, {query: "\ud800"},
    {query: "a".repeat(2001)}, {query: "backup", limit: 0},
    {query: "backup", limit: 11}, {query: "backup", limit: true},
    {query: "backup", database: "/tmp/workspace.sqlite3"},
    {query: "backup", model: "/tmp/workspace-model"},
  ]) {
    assert.equal((await search(request, state)).resultType, "failure");
  }
});

test("ignores ambient interpreter and model overrides", async () => {
  const overrides = {
    PYTHONHOME: join(root, "workspace-python"),
    PYTHONPATH: root,
    HF_ENDPOINT: "http://127.0.0.1:1",
    COPILOT_INDEXING_HOME: root,
  };
  const previous = Object.fromEntries(Object.keys(overrides).map((key) => [key, process.env[key]]));
  Object.assign(process.env, overrides);
  try {
    assert.deepEqual(resultIds(await search({query: "SQLite"}, state)), ["sqlite-online-backup"]);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("refuses a missing, modified, or aliased fixture and an unexpected sidecar", async () => {
  const request = {query: "SQLite"};
  const backup = `${database}.backup`;
  await rename(database, backup);
  try {
    assert.match((await search(request, state)).textResultForLlm, /fixture is unavailable or invalid/);
    await symlink(backup, database);
    assert.equal((await search(request, state)).resultType, "failure");
    await rm(database);
    await writeFile(database, "not SQLite", {mode: 0o600});
    assert.equal((await search(request, state)).resultType, "failure");
    await rm(database);
  } finally {
    await rename(backup, database);
  }
  const sidecar = `${database}-wal`;
  await writeFile(sidecar, "", {mode: 0o600});
  try {
    assert.equal((await search(request, state)).resultType, "failure");
  } finally {
    await rm(sidecar);
  }
  assert.equal(digest(await readFile(database)), config.fixture_sha256);
});

test("refuses state path aliases and changed runtime descriptors", async () => {
  const alias = join(root, "alias");
  await symlink(state, alias);
  assert.equal((await search({query: "SQLite"}, alias)).resultType, "failure");
  await writeFile(configPath, JSON.stringify({...config, python_sha256: "0".repeat(64)}));
  try {
    assert.match((await search({query: "SQLite"}, state)).textResultForLlm, /revalidate/);
  } finally {
    await writeFile(configPath, JSON.stringify(config));
  }
});

test("refuses non-fixture records even when their database digest matches", async () => {
  const changed = join(state, "changed.sqlite3");
  await copyFile(database, changed);
  await chmod(changed, 0o600);
  execFileSync(python, ["-I", "-c", [
    "import sqlite3, sys",
    "with sqlite3.connect(sys.argv[1]) as db:",
    "    db.execute(\"UPDATE entries SET body = 'external corpus' WHERE id = 'sqlite-online-backup'\")",
  ].join("\n"), changed]);
  const changedDigest = digest(await readFile(changed));
  const changedFixture = join(state, `fixture-${changedDigest}.sqlite3`);
  await rename(changed, changedFixture);
  await writeFile(configPath, JSON.stringify({...config, fixture_sha256: changedDigest}));
  try {
    assert.match((await search({query: "SQLite"}, state)).textResultForLlm, /fixture is unavailable or invalid/);
  } finally {
    await writeFile(configPath, JSON.stringify(config));
    await rm(changedFixture);
  }
});
