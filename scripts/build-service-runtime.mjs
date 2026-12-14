import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { algorithms } from "../service/hybrid-signatures.mjs";
import { validGeneration } from "../service/installation-manifest.mjs";
import { platformLayout } from "../service/platform-layout.mjs";
import { readProtectedMetadata, verifyProtectedDirectory } from "../service/protected-paths.mjs";
import { runtimeFile, runtimePaths, verifyRuntime } from "../service/runtime-verification.mjs";
import { unpackNode } from "./verify-node-release.mjs";

const source = fileURLToPath(new URL("../", import.meta.url)).slice(0, -1);
const entry = "application/service/main.mjs";

function write(path, bytes) {
  writeFileSync(path, bytes, { flag: "wx", mode: 0o444 });
  chmodSync(path, 0o444);
}

// Unprivileged offline build. The destination is a new child of a trusted
// build directory. Signing is supplied separately from package construction.
export function buildRuntime(options) {
  const { target, arch, generation, signManifest, publicKey, output, inspectAcl, synthetic = false } = options;
  const layout = platformLayout(target, arch);
  if (process.getuid() === 0 || !isAbsolute(output) || resolve(output) !== output ||
      !validGeneration(generation) ||
      generation.startsWith("synthetic-") !== synthetic || typeof signManifest !== "function") throw new Error("Invalid build inputs.");
  const policy = { anchor: dirname(output), installerUid: process.getuid(), inspectAcl };
  const readSource = path => readProtectedMetadata(join(source, path), { ...policy, anchor: source }, 262144);
  const main = readSource(synthetic ? "tests/fixtures/runtime-smoke.mjs" : "service/main.mjs");
  // Inspect the parent itself before creating anything in it.
  verifyProtectedDirectory(policy.anchor, policy);
  mkdirSync(output, { mode: 0o700 });
  try {
    verifyProtectedDirectory(output, policy);
    const root = join(output, generation);
    mkdirSync(join(root, "bin"), { recursive: true, mode: 0o700 });
    const release = unpackNode(options, root);
    renameSync(join(root, "LICENSE"), join(output, "LICENSE"));
    chmodSync(join(output, "LICENSE"), 0o444);
    chmodSync(join(root, "bin/node"), 0o555);
    for (const path of runtimePaths) {
      if (path === "bin/node") continue;
      const dest = join(root, path);
      mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
      write(dest, path === entry ? main : readSource(path.slice("application/".length)));
    }
    const files = runtimePaths.map(path => runtimeFile(root, path, policy));
    const bytes = Buffer.from(JSON.stringify({ version: 1, target, arch, generation, files }));
    const manifestSha256 = createHash("sha256").update(bytes).digest("hex");
    write(join(root, "manifest.json"), bytes);
    const signatures = signManifest(Buffer.from(bytes));
    for (const name of algorithms("manifest")) write(join(root, "manifest." + name + ".sig"), signatures[name]);
    const expected = Object.freeze({ generation, publicKey, manifestSha256 });
    verifyRuntime(root, layout, expected, policy, { synthetic });
    return { root, layout, expected, policy, release };
  } catch (error) {
    rmSync(output, { recursive: true, force: true });
    throw error;
  }
}
