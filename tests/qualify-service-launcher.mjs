// Compile native tools against an offline, verified Node release and the
// actual service entry point. No VM, installation or system registration.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { disposableSigner } from "../tests/service-signing-fixture.mjs";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildRuntime } from "../scripts/build-service-runtime.mjs";
import { buildServiceNative } from "../scripts/build-service-native.mjs";
import { launcherHeader } from "../scripts/service-launcher.mjs";

const [upstream, gpgv, python] = process.argv.slice(2);
assert.ok([upstream, gpgv, python].every(isAbsolute));
assert.notEqual(process.getuid(), 0);
const helper = fileURLToPath(new URL("./service-test-acl.py", import.meta.url));
const base = mkdtempSync(join(realpathSync(tmpdir()), "expertise-launcher-"));
try {
  const runtime = buildRuntime({
    target: process.platform === "darwin" ? "macos" : "debian13", arch: process.arch,
    generation: "local-launch-test", output: join(base, "package"),
    upstream, gpgv, python, ...disposableSigner(),
    inspectAcl(fd, { ancestor }) {
      execFileSync(python, ["-I", helper, String(ancestor)],
        { env: { LC_ALL: "C" }, stdio: ["ignore", "ignore", "ignore", fd] });
      return true;
    },
  });
  const header = launcherHeader(runtime);
  writeFileSync(join(base, "release.h"), header, { flag: "wx", mode: 0o600 });
  const program = JSON.parse(header.split("\n").find(line => line.startsWith("#define BOOTSTRAP "))
    .slice("#define BOOTSTRAP ".length));
  execFileSync(join(runtime.root, "bin/node"), ["--input-type=module", "--check"],
    { input: program, env: { LC_ALL: "C" }, cwd: base });
  const pins = buildServiceNative(base);
  for (const name of Object.keys(pins).filter(key => key !== "definition")) {
    const executable = join(base, name);
    const result = spawnSync(executable, [], { cwd: base, env: { LC_ALL: "C" }, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), "Protected service operation refused.");
    assert.equal(result.stdout, "");
  }
  console.log("NATIVE_BUILD_AND_DESKTOP_REFUSAL_PASS");
} finally {
  rmSync(base, { recursive: true, force: true });
}
