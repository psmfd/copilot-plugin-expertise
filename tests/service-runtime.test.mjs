import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { disposableSigner } from "./service-signing-fixture.mjs";
import {
  chmodSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { buildRuntime } from "../scripts/build-service-runtime.mjs";
import { checkReleaseEvidence, nodeRelease } from "../scripts/verify-node-release.mjs";
import { platformLayout } from "../service/platform-layout.mjs";
import { runtimePaths, verifyRuntime } from "../service/runtime-verification.mjs";

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const layout = platformLayout("macos", "arm64");
const generation = "synthetic-test";
const synthetic = { synthetic: true };

function fixture(t, target = layout) {
  const anchor = mkdtempSync(join(realpathSync(tmpdir()), "runtime-test-"));
  t.after(() => rmSync(anchor, { recursive: true, force: true }));
  const root = join(anchor, generation);
  const policy = { anchor, installerUid: process.getuid(), inspectAcl: () => true };
  const { signManifest, publicKey } = disposableSigner();
  const files = runtimePaths.map(path => {
    const bytes = Buffer.alloc(path === "bin/node" ? 131073 : 8, 1);
    mkdirSync(dirname(join(root, path)), { recursive: true, mode: 0o700 });
    writeFileSync(join(root, path), bytes);
    chmodSync(join(root, path), path === "bin/node" ? 0o555 : 0o444);
    return { path, size: bytes.length, sha256: digest(bytes) };
  });
  function seal(inventory) {
    const bytes = Buffer.from(JSON.stringify({
      version: 1, target: target.target, arch: target.arch, generation, files: inventory,
    }));
    writeFileSync(join(root, "manifest.json"), bytes, { mode: 0o600 });
    for (const [algorithm, signature] of Object.entries(signManifest(bytes))) {
      writeFileSync(join(root, "manifest." + algorithm + ".sig"), signature, { mode: 0o600 });
    }
    return { generation, publicKey, manifestSha256: digest(bytes) };
  }
  const expected = seal(files);
  const check = (overrides = {}) => verifyRuntime(root, target, { ...expected, ...overrides }, policy, synthetic);
  return { root, policy, expected, files, seal, check };
}

test("Node policy has exactly three supported archive targets", () => {
  const releases = [nodeRelease("macos", "arm64"), ...["x64", "arm64"].map(arch => nodeRelease("debian13", arch))];
  assert.deepEqual(releases.map(r => r.filename), ["darwin-arm64", "linux-x64", "linux-arm64"]
    .map(name => "node-v24.24.0-" + name + ".tar.gz"));
  assert.equal(new Set(releases.map(r => r.sha256)).size, 3);
  assert.throws(() => nodeRelease("macos", "x64"));
  assert.throws(() => nodeRelease("debian12", "x64"));
});

test("signature status requires one approved signer and one exact checksum", () => {
  const release = nodeRelease("macos", "arm64");
  const signer = "5BE8A3F6C8A5C01D106C0AD820B1A390B168D356";
  const status = "[GNUPG:] VALIDSIG " + signer + " 2026-12-09 1796804246 0 4 0 22 8 01 " + signer;
  const line = release.sha256 + "  " + release.filename + "\n";
  checkReleaseEvidence(release, status, line);
  for (const failure of ["", status.replace(signer, "unknown"), status + "\n" + status,
    status + "\n[GNUPG:] REVKEYSIG", status.slice(0, -1)]) {
    assert.throws(() => checkReleaseEvidence(release, failure, line));
  }
  for (const bad of ["", line + line, line.replace("arm64", "x64"), line.slice(1)]) {
    assert.throws(() => checkReleaseEvidence(release, status, bad));
  }
});

test("authenticated synthetic inventory works for each policy target", t => {
  for (const target of [layout, platformLayout("debian13", "arm64"), platformLayout("debian13", "x64")]) {
    const { check, root, expected, policy } = fixture(t, target);
    assert.deepEqual(check().paths, runtimePaths);
    assert.throws(() => verifyRuntime(root, target, expected, policy));
    assert.throws(() => check({ generation: "synthetic-other" }));
    assert.throws(() => check({ manifestSha256: "0".repeat(64) }));
  }
});

test("independent trust rejects key substitutions and damaged signatures", t => {
  const { check, root } = fixture(t);
  for (const type of ["ed25519", "ed448"]) {
    assert.throws(() => check({ publicKey: generateKeyPairSync(type).publicKey }));
  }
  for (const size of [0, 63, 64, 65]) {
    writeFileSync(join(root, "manifest.ed25519.sig"), Buffer.alloc(size));
    assert.throws(() => check());
  }
});

test("a valid signature cannot expand, reorder or shrink the inventory", t => {
  const { check, seal, files } = fixture(t);
  for (const changed of [files.slice(1), files.toReversed(),
    [...files, { ...files[0], path: "application/service/adapter-client.mjs" }]]) {
    assert.throws(() => check(seal(changed)));
  }
});

test("reject hidden files, dependency directories and excluded code", t => {
  const { root, check } = fixture(t);
  for (const path of [".env", "application/service/.hidden", "application/package.json", "bin/npm"]) {
    writeFileSync(join(root, path), "extra");
    assert.throws(() => check());
    rmSync(join(root, path));
  }
  mkdirSync(join(root, "application/node_modules"));
  assert.throws(() => check());
});

test("reject wrong mode, replacement bytes and missing files", t => {
  for (const path of ["bin/node", "application/service/main.mjs"]) {
    const { root, check, files } = fixture(t);
    const name = join(root, path);
    const mode = path === "bin/node" ? 0o555 : 0o444;
    chmodSync(name, 0o644);
    assert.throws(() => check());
    writeFileSync(name, Buffer.alloc(files.find(f => f.path === path).size, 2));
    chmodSync(name, mode);
    assert.throws(() => check(), /manifest/);
    rmSync(name);
    assert.throws(() => check());
  }
});

test("deny ACL failures and aliases even with identical content", t => {
  const { check, policy, root } = fixture(t);
  const path = join(root, "application/service/main.mjs");
  const outside = join(policy.anchor, "alias");
  linkSync(path, outside);
  assert.throws(() => check());
  rmSync(path);
  symlinkSync(outside, path);
  assert.throws(() => check());
  rmSync(path);
  linkSync(outside, path);
  rmSync(outside);
  check();
  policy.inspectAcl = () => false;
  assert.throws(() => check());
});

test("build refuses existing output and inconsistent synthetic selection", t => {
  const { policy, root, check } = fixture(t);
  const inputs = { ...layout, ...synthetic, generation, ...disposableSigner(),
    output: root, inspectAcl: policy.inspectAcl };
  assert.throws(() => buildRuntime(inputs), /EEXIST|Invalid build inputs/);
  assert.throws(() => buildRuntime({ ...inputs, synthetic: false }), /Invalid build inputs/);
  assert.throws(() => buildRuntime({ ...inputs, generation: "release-1" }), /Invalid build inputs/);
  check();
});

test("archive validation and selective copy", () => {
  execFileSync(process.env.EXPERTISE_TEST_PYTHON || "python3",
    ["-I", fileURLToPath(new URL("./service-runtime-archive.py", import.meta.url))]);
});

test("an untrusted upstream cannot leave a partial generation", { skip: process.getuid() === 0 }, t => {
  const { policy, root, check } = fixture(t);
  const output = join(policy.anchor, "build");
  writeFileSync(join(policy.anchor, "pubring.kbx"), "substitute", { mode: 0o600 });
  const inputs = { ...layout, ...synthetic, generation, ...disposableSigner(),
    upstream: policy.anchor, gpgv: "/never-run", python: "/never-run", output, inspectAcl: policy.inspectAcl };
  assert.throws(() => buildRuntime(inputs), /Unknown keyring/);
  mkdirSync(output);
  assert.throws(() => buildRuntime({ ...inputs, output: root + "/../build" }), /Invalid build inputs/);
  check();
});
