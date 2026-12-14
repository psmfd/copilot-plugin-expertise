// Offline full-package exercise. Trust is ephemeral, never sourced from the
// candidate. Execute only after an independent copy has passed all checks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildVerifier } from "../scripts/build-service-verifier.mjs";
import { buildRuntime } from "../scripts/build-service-runtime.mjs";
import { buildServiceNative } from "../scripts/build-service-native.mjs";
import { buildRelease } from "../scripts/build-service-release.mjs";
import { launcherHeader } from "../scripts/service-launcher.mjs";
import { authorityRecord, encode } from "../scripts/service-release-policy.mjs";
import { descriptorAcl } from "../scripts/service-state-worker.mjs";
import { disposableSigner } from "./service-signing-fixture.mjs";

const [upstream, gpgv, python] = process.argv.slice(2);
assert.notEqual(process.getuid(), 0);
const base = mkdtempSync(join(realpathSync(tmpdir()), "release-qualification-"));
try {
  const root = disposableSigner("root");
  const release = disposableSigner();
  const now = Date.now();
  const metadata = { version: "1.0.0", sequence: 1, validFrom: now - 1000, expires: now + 3600000 };
  const bytes = encode(authorityRecord({ ...metadata, authorized: [release.publicKey] }));
  const delegation = { bytes, signatures: root.signer("authority")(bytes) };
  // Compile the descriptor checker separately, outside the distribution.
  const inspector = join(base, "inspector");
  execFileSync("/usr/bin/cc", ["-std=gnu11", "-D_GNU_SOURCE", '-DOPERATOR_GENERATION="probe"',
    "-Wall", "-Wextra", "-Werror", "integrations/native/platform.c", "-o", inspector]);
  const runtime = buildRuntime({ target: process.platform === "darwin" ? "macos" : "debian13",
    arch: process.arch, generation: "qualification-1", output: join(base, "package"),
    upstream, gpgv, python, ...release, inspectAcl: descriptorAcl(inspector) });
  writeFileSync(join(base, "release.h"), launcherHeader(runtime), { flag: "wx", mode: 0o600 });
  const pins = buildServiceNative(base);
  const directory = join(base, "candidate");
  buildRelease({ runtime, native: base, pins, output: directory, metadata,
    signOperator: release.signer("operator"), signCatalog: release.signer("catalog") });
  const { layout } = runtime;
  const verifier = join(base, "independent");
  const { fingerprint } = buildVerifier({ ...layout, output: verifier, upstream, gpgv, python,
    inspectAcl: descriptorAcl(inspector) });
  assert.match(fingerprint, /^[a-f0-9]{96}$/);
  const verify = [
    'import { spawnSync } from "node:child_process";',
    'import { readFileSync } from "node:fs";',
    'import { verifyRelease } from "./scripts/service-release-verifier.mjs";',
    'await import("./scripts/service-release-trust.mjs");',
    'const inputs = JSON.parse(readFileSync(0, "utf8"), (_, v) => v?.type === "Buffer" ? Buffer.from(v.data) : v);',
    'inputs.policy.inspectAcl = (fd, { ancestor }) => spawnSync("./release-trust",',
    '  [ancestor ? "--ancestor" : "--acl"], { stdio: ["ignore","ignore","ignore",fd] }).status === 0;',
    'console.log(JSON.stringify(verifyRelease(inputs).verified.pins));',
  ].join("\n");
  const verified = { pins: JSON.parse(execFileSync(join(verifier, "bin/node"), ["--input-type=module", "-e", verify],
    { cwd: verifier, env: { LC_ALL: "C" }, timeout: 90000, input: JSON.stringify({ directory, layout,
      policy: { anchor: base, installerUid: process.getuid() }, roots: root.publicKey, delegation,
      previous: null, now: Date.now() }) })) };
  for (const [name, pin] of Object.entries(pins)) assert.equal(verified.pins[name], pin);
  const operator = join(directory, "operator");
  const probe = [
    'import { verifyPair } from "./service/hybrid-signatures.mjs";',
    'import { readFileSync } from "node:fs";',
    'const input = JSON.parse(readFileSync(0, "utf8"));',
    'for (const [purpose, publicKey, data, signatures] of input) {',
    '  verifyPair(purpose, Buffer.from(data), Object.fromEntries(Object.entries(signatures)',
    '    .map(([name, sig]) => [name, Buffer.from(sig)])), publicKey);',
    '}',
    'await import("./scripts/service-operator-entry.mjs");',
    'await import("./scripts/service-state-worker.mjs");',
    'console.log(process.versions.node);',
  ].join("\n");
  const input = JSON.stringify([["authority", root.publicKey, [...bytes], delegation.signatures],
    ["catalog", release.publicKey, [...bytes], release.signer("catalog")(bytes)]],
  (_, value) => value?.type === "Buffer" ? value.data : value);
  const version = execFileSync(join(operator, "bin/node"), ["--input-type=module", "--eval", probe],
    { cwd: operator, input, env: { LC_ALL: "C" }, timeout: 15000, encoding: "utf8" });
  assert.equal(version.trim(), "24.24.0");
  console.log("HYBRID_RELEASE_PASS", layout.target, layout.arch, version.trim());
} finally {
  rmSync(base, { recursive: true, force: true });
}
