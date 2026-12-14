// Offline opt-in qualification with a real release archive, synthetic state
// and disposable signing authority. Never install into system locations.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { disposableSigner } from "../tests/service-signing-fixture.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildRuntime } from "../scripts/build-service-runtime.mjs";
import { buildServiceNative } from "../scripts/build-service-native.mjs";
import { launcherHeader } from "../scripts/service-launcher.mjs";
import { runAdmin } from "../scripts/service-admin.mjs";
import { localAdminFiles } from "../scripts/service-admin-files.mjs";
import { fixture } from "./service-admin-fixture.mjs";

const [upstream, gpgv, python] = process.argv.slice(2);
assert.ok([upstream, gpgv, python].every(isAbsolute));
assert.notEqual(process.getuid(), 0);
const helper = fileURLToPath(new URL("./service-test-acl.py", import.meta.url));
function inspectAcl(fd, { ancestor }) {
  execFileSync(python, ["-I", helper, String(ancestor)],
    { env: { LC_ALL: "C" }, stdio: ["ignore", "ignore", "ignore", fd] });
  return true;
}

let cleanup;
try {
  const target = process.platform === "darwin" ? "macos" : "debian13";
  const { first, anchor, paths, addRelease } = fixture({ after(fn) { cleanup = fn; } }, 34219, target, process.arch);
  const runtime = buildRuntime({
    target, arch: process.arch, generation: "local-admin-test", output: join(dirname(anchor), "package"),
    upstream, gpgv, python, inspectAcl, ...disposableSigner(),
  });
  const { root, policy, expected } = runtime;
  const store = localAdminFiles({ anchor, inspectAcl, source: root, sourcePolicy: policy, publicKey: expected.publicKey });
  {
    const directory = dirname(anchor);
    writeFileSync(join(directory, "release.h"), launcherHeader(runtime), { flag: "wx", mode: 0o600 });
    const pins = buildServiceNative(directory);
    addRelease(expected, { pins, launcher: readFileSync(join(directory, "launcher")),
      identity: target === "macos" ? readFileSync(join(directory, "identity")) : undefined });
  }
  const context = { ...first, store, release: expected };
  for (const args of [["preflight"], ["install", "--dry-run"], ["install"], ["verify"], ["uninstall"]]) {
    assert.equal(await runAdmin(args, context), 0);
  }
  assert.ok(!existsSync(paths.configuration) && existsSync(paths.database) && existsSync(paths.key));
} finally {
  await cleanup?.();
}
