// Disposable guests only. A successful probe requires real OS permission
// checks. Never print private paths, contents, certificate data or credentials.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  accessSync, closeSync, constants, mkdtempSync, openSync, readFileSync, rmdirSync,
} from "node:fs";
import { join } from "node:path";
import { createAdapterCredential } from "../service/adapter-auth.mjs";
import { createPinnedAdapterClient } from "../service/adapter-client.mjs";
import { platformLayout } from "../service/platform-layout.mjs";
import { parseServiceConfig } from "../service/service-config.mjs";
import { runtimeMetadata, runtimePaths } from "../service/runtime-verification.mjs";

function denied(action) {
  assert.throws(action, error => ["EACCES", "EPERM"].includes(error.code));
}

function tryOpen(path, flags) {
  closeSync(openSync(path, flags | constants.O_NOFOLLOW | constants.O_NONBLOCK));
}

async function probe(role) {
  assert.ok(["desktop", "service", "transport"].includes(role));
  assert.ok(process.getuid() !== 0 && process.getuid() === process.geteuid());
  const layout = platformLayout(process.platform === "darwin" ? "macos" : "debian13", process.arch);
  const config = parseServiceConfig(readFileSync(layout.configuration));
  assert.equal(process.getuid() === config.serviceUid, role === "service");
  const launcher = join(layout.runtime, "launcher");
  if (role === "transport") {
    // Public test certificate supplied over stdin by the test operator.
    const client = createPinnedAdapterClient({
      port: config.port, certificate: readFileSync(0, "utf8"),
      credential: createAdapterCredential(["expertise:search"]).credential,
    });
    assert.deepEqual(await client.invoke("search", { query: "cedarvalve" }), { status: "unauthorized" });
    return;
  }
  if (layout.target === "macos") {
    const identity = join(layout.runtime, "identity");
    denied(() => tryOpen(identity, constants.O_WRONLY));
    denied(() => tryOpen(identity + ".binding", constants.O_WRONLY));
    const result = spawnSync(identity, [], { cwd: "/", env: { LC_ALL: "C" }, timeout: 5000, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), "Protected service operation refused.");
  }
  const generation = join(layout.generations, config.generation);
  for (const path of [launcher, layout.configuration, layout.supervisor,
    ...[...runtimePaths, ...runtimeMetadata].map(name => join(generation, name))]) {
    tryOpen(path, constants.O_RDONLY);
    denied(() => tryOpen(path, constants.O_WRONLY));
  }
  for (const directory of [layout.runtime, layout.generations, generation]) {
    denied(() => accessSync(directory, constants.W_OK));
  }
  if (role === "desktop") {
    for (const path of [layout.key, layout.database, layout.certificate]) {
      denied(() => tryOpen(path, constants.O_RDONLY));
      denied(() => tryOpen(path, constants.O_WRONLY));
    }
    const result = spawnSync(launcher, [], { cwd: "/", env: { LC_ALL: "C" }, timeout: 5000, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.equal(result.stderr.trim(), "Protected service operation refused.");
  } else {
    assert.equal(process.getgid(), config.serviceGid);
    tryOpen(layout.database, constants.O_RDWR);
    tryOpen(layout.key, constants.O_RDONLY);
    const dir = mkdtempSync(join(layout.temporary, "service-check-"));
    rmdirSync(dir);
  }
}

try {
  await probe(process.argv[2]);
  console.log("PLATFORM_PROBE_PASS");
} catch {
  console.error("PLATFORM_PROBE_FAILED");
  process.exitCode = 1;
}
