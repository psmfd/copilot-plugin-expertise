import { algorithms, signatureSizes, verifyPair } from "./hybrid-signatures.mjs";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { manifestLimit, verifyInstallationManifest } from "./installation-manifest.mjs";
import { digestProtectedFile, readProtectedMetadata, verifyProtectedDirectory } from "./protected-paths.mjs";

export const runtimePaths = Object.freeze([
  "bin/node", "application/extensions/expertise/candidate-contract.mjs",
  ...["adapter-auth", "adapter-gateway", "adapter-server", "advisory-output", "companion",
    "database", "draft-store", "embedding-execution", "expertise-search", "hybrid-signatures", "installation-manifest",
    "lifecycle", "main", "migrations", "platform-layout", "protected-paths", "runtime-verification",
    "search-index", "service-config"]
    .map(name => "application/service/" + name + ".mjs"),
].sort());

export const runtimeMetadata = Object.freeze(["manifest.json", ...algorithms("manifest").map(name => "manifest." + name + ".sig")]);

function reject() {
  throw new Error("Untrusted runtime package.");
}

export function runtimeFile(root, path, policy) {
  const executable = path === "bin/node";
  return { path, ...digestProtectedFile(join(root, path), policy,
    (executable ? 160 : 1) * 1024 * 1024, executable ? 0o555 : 0o444) };
}

function inspectTree(root, policy) {
  const paths = [...runtimePaths, ...runtimeMetadata];
  const directories = new Set(["."]);
  for (const path of paths) {
    for (let parent = dirname(path); parent !== "."; parent = dirname(parent)) directories.add(parent);
  }
  for (const directory of directories) {
    const name = join(root, directory);
    verifyProtectedDirectory(name, policy);
    const expected = [...paths, ...directories].filter(p => p !== "." && dirname(p) === directory);
    const actual = readdirSync(name);
    if (actual.length !== expected.length || actual.some(child => !expected.includes(join(directory, child)))) reject();
  }
}

// Trust comes from the caller, never a public key or digest in the package.
export function verifyRuntime(root, layout, expected, policy, { synthetic = false } = {}) {
  const { publicKey, generation } = expected;
  if (typeof generation !== "string" ||
      generation.startsWith("synthetic-") !== synthetic) reject();
  const bytes = readProtectedMetadata(join(root, "manifest.json"), policy, manifestLimit);
  const signatures = Object.fromEntries(algorithms("manifest").map(name =>
    [name, readProtectedMetadata(join(root, "manifest." + name + ".sig"), policy, signatureSizes[name])]));
  verifyPair("manifest", bytes, signatures, publicKey);
  const manifest = verifyInstallationManifest(bytes, layout, expected);
  if (manifest.paths.length !== runtimePaths.length ||
      runtimePaths.some((path, i) => path !== manifest.paths[i])) reject();
  inspectTree(root, policy);
  for (const path of runtimePaths) {
    const { size, sha256 } = runtimeFile(root, path, policy);
    manifest.verifyFileDigest(path, size, sha256);
  }
  return manifest;
}
