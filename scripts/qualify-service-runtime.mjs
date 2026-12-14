import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { disposableSigner } from "../tests/service-signing-fixture.mjs";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runtimePaths, verifyRuntime } from "../service/runtime-verification.mjs";
import { buildRuntime } from "./build-service-runtime.mjs";
import { nodeVersion } from "./verify-node-release.mjs";

function probe() {
  return [
    'import { isBuiltin, registerHooks } from "node:module";',
    'import { pathToFileURL } from "node:url";',
    'const paths = ' + JSON.stringify(runtimePaths.filter(p => p.endsWith(".mjs"))) + ';',
    'const allowed = new Set(paths.map(path => pathToFileURL(path).href));',
    'registerHooks({ resolve(specifier, context, next) {',
    '  if (specifier.startsWith("node:") && isBuiltin(specifier)) return next(specifier, context);',
    '  if (!allowed.has(specifier) && !/^\\.{1,2}\\//.test(specifier)) throw Error("External import");',
    '  const result = next(specifier, context);',
    '  if (!allowed.has(result.url)) throw Error("Unexpected module");',
    '  return result;',
    '} });',
    'for (const url of allowed) await import(url);',
  ].join("\n");
}

export function qualify(upstream, gpgv, python) {
  const base = mkdtempSync(join(realpathSync(tmpdir()), "expertise-package-"));
  try {
    const helper = fileURLToPath(new URL("../tests/service-test-acl.py", import.meta.url));
    const options = {
      target: process.platform === "darwin" ? "macos" : "debian13", arch: process.arch,
      generation: "synthetic-runtime", synthetic: true, upstream, gpgv, python,
      ...disposableSigner(),
      inspectAcl(fd, { ancestor }) {
        execFileSync(python, ["-I", helper, String(ancestor)],
          { env: { LC_ALL: "C" }, stdio: ["ignore", "ignore", "ignore", fd] });
        return true;
      },
    };
    const first = buildRuntime({ ...options, output: join(base, "first") });
    const second = buildRuntime({ ...options, output: join(base, "second") });
    const { root, layout, expected, policy, release } = first;
    for (const name of ["manifest.json", "manifest.ed25519.sig"]) {
      assert.deepEqual(readFileSync(join(root, name)), readFileSync(join(second.root, name)));
    }
    verifyRuntime(second.root, layout, second.expected, second.policy, { synthetic: true });
    verifyRuntime(root, layout, expected, policy, { synthetic: true });
    const result = JSON.parse(execFileSync(join(root, "bin/node"), ["--input-type=module", "-e", probe()],
      { cwd: root, env: { LC_ALL: "C" }, timeout: 15000, encoding: "utf8", maxBuffer: 16384 }));
    assert.equal(result.node, nodeVersion);
    assert.equal(result.platform, process.platform);
    assert.equal(result.arch, process.arch);
    assert.equal(result.fts5, true);
    return { ...result, release, manifestSha256: expected.manifestSha256 };
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

if (import.meta.main) console.log(JSON.stringify(qualify(...process.argv.slice(2))));
