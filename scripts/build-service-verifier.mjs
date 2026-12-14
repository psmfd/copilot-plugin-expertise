// Build separately on an authenticated host. The digest returned here must
// travel over an independent provisioning channel, never with the candidate.
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { digestProtectedFile, readProtectedMetadata, verifyProtectedDirectory } from "../service/protected-paths.mjs";
import { unpackNode } from "./verify-node-release.mjs";
import { digest256, digest384, encode, requireRelease as check } from "./service-release-policy.mjs";

const source = fileURLToPath(new URL("../", import.meta.url)).slice(0, -1);
const modules = [
  "scripts/service-supervisor.mjs",
  ...["service-config", "hybrid-signatures", "installation-manifest", "platform-layout", "protected-paths", "runtime-verification"]
    .map(name => "service/" + name + ".mjs"),
  ...["files", "policy", "trust", "verifier"].map(name => "scripts/service-release-" + name + ".mjs"),
];

export function buildVerifier(options) {
  const { target, arch, output, inspectAcl } = options;
  check(process.getuid() !== 0 && process.geteuid() === process.getuid() &&
    isAbsolute(output) && resolve(output) === output && process.arch === arch &&
    process.platform === (target === "macos" ? "darwin" : "linux"));
  const policy = { anchor: dirname(output), installerUid: process.getuid(), inspectAcl };
  verifyProtectedDirectory(policy.anchor, policy);
  mkdirSync(output, { mode: 0o700 });
  try {
    for (const name of ["bin", "service", "scripts"]) mkdirSync(join(output, name), { mode: 0o700 });
    unpackNode(options, output);
    for (const name of modules) {
      const data = readProtectedMetadata(join(source, name), { ...policy, anchor: source }, 262144);
      writeFileSync(join(output, name), data, { flag: "wx", mode: 0o444 });
    }
    execFileSync("/usr/bin/cc", ["-std=gnu11", "-D_GNU_SOURCE", "-Wall", "-Wextra", "-Werror", "-O2",
      join(source, "integrations/native/release-trust.c"), "-o", join(output, "release-trust")]);
    const files = [...modules, "bin/node", "LICENSE", "release-trust"].sort().map(path => {
      const mode = ["bin/node", "release-trust"].includes(path) ? 0o555 : 0o444;
      chmodSync(join(output, path), mode);
      return { path, mode, ...digestProtectedFile(join(output, path), policy, 160 * 1024 * 1024, mode, "sha384") };
    });
    const inventory = encode({ format: 1, target, arch, files });
    writeFileSync(join(output, "verifier.json"), inventory, { flag: "wx", mode: 0o444 });
    return { fingerprint: digest384(inventory), writerPin: digest256(readFileSync(join(output, "release-trust"))) };
  } catch (error) {
    rmSync(output, { recursive: true, force: true });
    throw error;
  }
}
