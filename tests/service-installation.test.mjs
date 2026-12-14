import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { assertServiceIdentity, platformLayout } from "../service/platform-layout.mjs";
import { manifestLimit, verifyInstallationManifest } from "../service/installation-manifest.mjs";
import { readProtectedMetadata } from "../service/protected-paths.mjs";
import { loadServiceConfig, parseServiceConfig } from "../service/service-config.mjs";

const encode = (data) => Buffer.from(JSON.stringify(data));
const digest = (data) => createHash("sha256").update(data).digest("hex");
const layout = platformLayout("macos", "arm64");
const content = Buffer.from("synthetic bytes");
const file = (path) => ({ path, size: content.length, sha256: digest(content) });
const manifest = {
  version: 1, target: "macos", arch: "arm64", generation: "release-1",
  files: [file("bin/node"), file("application/service/main.mjs")],
};
const configuration = {
  version: 1, installationId: "00000000-0000-4000-8000-000000000001",
  generation: manifest.generation, manifestSha256: digest(encode(manifest)),
  serviceUid: 801, serviceGid: 802, port: 43123,
};

test("ADR-004 layouts are fixed, immutable and platform specific", () => {
  assert.equal(layout.runtime, "/Library/Application Support/Copilot Expertise/runtime");
  assert.equal(layout.descriptor, "/Library/Application Support/Copilot Expertise/service.json");
  assert.equal(layout.key, "/Library/Application Support/Copilot Expertise/state/identity/service.key");
  assert.equal(layout.supervisor, "/Library/LaunchDaemons/io.github.psmfd.copilot-expertise.plist");
  assert.equal(layout.account, "_copilotexpertise");
  const debian = platformLayout("debian13", "x64");
  assert.equal(debian.runtime, "/usr/local/lib/copilot-expertise");
  assert.equal(debian.descriptor, "/etc/copilot-expertise/service.json");
  assert.equal(debian.database, "/var/lib/copilot-expertise/database/expertise.sqlite");
  assert.equal(debian.supervisor, "/etc/systemd/system/copilot-expertise.service");
  assert.equal(debian.account, "copilot-expertise");
  assert.throws(() => { debian.runtime = "/tmp"; });
  for (const target of ["linux", "debian12", "win32", "../macos"]) {
    assert.throws(() => platformLayout(target, "arm64"));
  }
  assert.throws(() => platformLayout("macos", "unknown"));
  assert.throws(() => platformLayout("macos", "x64"));
  assert.equal(platformLayout("debian13", "arm64").arch, "arm64");
});

test("service identity must match the named non-login account and protected IDs", () => {
  const account = { name: layout.account, uid: 801, gid: 802, nonLogin: true };
  const current = { uid: 801, euid: 801, gid: 802, egid: 802, groups: [802] };
  assertServiceIdentity(layout, configuration, account, current);
  for (const change of [{ uid: 0 }, { euid: 0 }, { uid: 501 }, { gid: 0 }, { egid: 20 },
    { groups: [802, 0] }, { groups: Array(1) }, { groups: undefined }]) {
    assert.throws(() => assertServiceIdentity(layout, configuration, account, { ...current, ...change }));
  }
  for (const change of [{ name: "desktop" }, { nonLogin: false }, { uid: 0 }, { gid: 20 }]) {
    assert.throws(() => assertServiceIdentity(layout, configuration, { ...account, ...change }, current));
  }
  assert.throws(() => assertServiceIdentity(layout, { ...configuration, serviceUid: 501 }, account, current));
});

test("macOS launchd supplementary groups cannot satisfy the dedicated identity", () => {
  const account = { name: layout.account, uid: 812, gid: 812, nonLogin: true };
  const config = { ...configuration, serviceUid: 812, serviceGid: 812 };
  const current = { uid: 812, euid: 812, gid: 812, egid: 812 };
  assertServiceIdentity(layout, config, account, { ...current, groups: [812] });
  for (const groups of [[812, 12, 61, 701, 100], [812, 12], [812, 61], [812, 701], [812, 100]]) {
    assert.throws(() => assertServiceIdentity(layout, config, account, { ...current, groups }), /Invalid service identity/);
  }
});

test("configuration has no host, path, credential, environment or synthetic overrides", () => {
  const parsed = parseServiceConfig(encode(configuration));
  assert.deepEqual(parsed, configuration);
  assert.ok(Object.isFrozen(parsed));
  for (const change of [
    { version: 2 }, { installationId: "fake" }, { generation: "../escape" },
    { generation: "release/other" }, { generation: "a".repeat(65) }, { generation: "" },
    { serviceUid: 0 }, { serviceUid: 1.5 }, { serviceGid: 0xffffffff },
    { manifestSha256: undefined }, { manifestSha256: "z".repeat(64) },
    { port: 0 }, { port: 443 }, { port: 65536 }, { port: "43123" },
    { synthetic: true }, { credential: "canary" }, { runtime: "/tmp" },
    { host: "0.0.0.0" }, { NODE_OPTIONS: "canary" }, { extra: null },
  ]) {
    assert.throws(() => parseServiceConfig(encode({ ...configuration, ...change })), /Invalid/);
  }
});

test("metadata rejects duplicate keys, invalid UTF-8, BOM, trailing data and oversized input", () => {
  const data = encode(configuration);
  for (const invalid of [
    Buffer.from('{"port":1,' + data.toString().slice(1)), Buffer.from([0xff]),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), data]), Buffer.concat([data, Buffer.from("\n")]),
    Buffer.alloc(16385), Buffer.from("null"), Buffer.from("[]"), data.toString(),
  ]) assert.throws(() => parseServiceConfig(invalid), /Invalid/);
});

test("the installed loader rejects foreign platforms before any filesystem access", () => {
  const target = process.platform === "darwin" ? "debian13" : "macos";
  assert.throws(() => loadServiceConfig({ target, account: {}, inspectAcl: () => true }), /target mismatch/);
});

test("the protected digest binds the exact manifest and each opened file", () => {
  const bytes = encode(manifest);
  const result = verifyInstallationManifest(bytes, layout, configuration);
  assert.deepEqual(result.paths, manifest.files.map((entry) => entry.path));
  assert.ok(Object.isFrozen(result.paths));
  for (const path of result.paths) result.verifyFile(path, content);
  bytes.fill(0);
  assert.throws(() => verifyInstallationManifest(bytes, layout, configuration));
  const tampered = Buffer.from(content);
  tampered[0] ^= 1;
  assert.throws(() => result.verifyFile("bin/node", tampered));
  assert.throws(() => result.verifyFile("bin/node", content.subarray(1)));
  assert.throws(() => result.verifyFile("bin/other", content));
  const replacement = encode({ ...manifest, files: [...manifest.files, file("application/other.mjs")] });
  assert.throws(() => verifyInstallationManifest(replacement, layout, configuration));
});

test("a matching digest cannot override target, generation, required files or path restrictions", () => {
  const invalid = (value) => {
    const bytes = Buffer.isBuffer(value) ? value : encode(value);
    const expected = { ...configuration, manifestSha256: digest(bytes) };
    assert.throws(() => verifyInstallationManifest(bytes, layout, expected), /Invalid/);
  };
  for (const change of [{ version: 0 }, { target: "debian13" }, { arch: "x64" }, { generation: "release-2" },
    { files: [] }, { files: manifest.files.slice(1) }, { files: manifest.files.slice(0, 1) },
    { files: null }, { extra: 1 }]) invalid({ ...manifest, ...change });
  for (const extra of [file("bin/node"), file("/tmp/app.mjs"), file("application/../main.mjs"),
    file("application/A.mjs"), file("application//a.mjs"), file("application/a\\b.mjs"),
    file("application/a.mjs\0"), file("application/.env"), null, ...[
      { size: 0 }, { size: -1 }, { size: 1.5 }, { sha256: "short" }, { executable: true },
    ].map((change) => ({ ...file("application/a.mjs"), ...change }))]) {
    invalid({ ...manifest, files: [...manifest.files, extra] });
  }
  invalid(Buffer.alloc(manifestLimit + 1));
});

test("synthetic protected config binds the generation and rejects replacement metadata", (t) => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "installation-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const policy = { anchor: root, installerUid: process.getuid(), inspectAcl: () => true };
  const path = join(root, "service-config.json");
  writeFileSync(path, encode(configuration), { mode: 0o600 });
  const config = parseServiceConfig(readProtectedMetadata(path, policy, 16384));
  const generation = join(root, config.generation);
  mkdirSync(generation, { mode: 0o700 });
  const manifestPath = join(generation, "manifest.json");
  writeFileSync(manifestPath, encode(manifest), { mode: 0o600 });
  const load = () => verifyInstallationManifest(readProtectedMetadata(manifestPath, policy, manifestLimit),
    layout, config);
  const trusted = load();
  trusted.verifyFile("bin/node", content);
  const modified = Buffer.from("synthetic other bytes");
  writeFileSync(manifestPath, encode({
    ...manifest, files: [{ path: "bin/node", size: modified.length, sha256: digest(modified) }, manifest.files[1]],
  }));
  assert.throws(load, /Invalid installation manifest/);
  assert.throws(() => trusted.verifyFile("bin/node", modified));
});

test("the installed loader refuses path and identity overrides before opening files", () => {
  const inputs = {
    target: process.platform === "darwin" ? "macos" : "debian13",
    account: {}, inspectAcl: () => { throw new Error("unexpected open"); },
  };
  for (const change of [{ anchor: "/tmp" }, { installerUid: 501 }, { configuration: "workspace/config" },
    { current: { uid: 801 } }, { inspectAcl: undefined }]) {
    assert.throws(() => loadServiceConfig({ ...inputs, ...change }), /Invalid service bootstrap inputs/);
  }
});

test("synthetic generations cannot be selected by installed configuration", () => {
  assert.throws(() => parseServiceConfig(encode({ ...configuration, generation: "synthetic-runtime" })));
});
