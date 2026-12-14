// The independent verifier supplies the expected inventory, never the archive.
import { lstatSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { algorithms, signatureSizes } from "../service/hybrid-signatures.mjs";
import { digestProtectedFile, readProtectedMetadata, verifyProtectedDirectory } from "../service/protected-paths.mjs";
import { runtimeMetadata, runtimePaths } from "../service/runtime-verification.mjs";
import { requireRelease as check } from "./service-release-policy.mjs";

const modules = ["account", "admin", "admin-state", "directory", "installed-store", "installer",
  "macos-bootstrap", "operator-entry", "state-worker", "supervisor"];

export const operatorFiles = Object.freeze([
  ...runtimePaths.map(path => path.replace(/^application\//, "")),
  ...modules.map(name => "scripts/service-" + name + ".mjs"),
  "platform", "install-bootstrap", "stage-generation", "LICENSE",
].sort());

export function documentFiles(name) {
  return [name + ".json", ...algorithms(name).map(algorithm => name + "." + algorithm + ".sig")];
}

export function inventory(layout) {
  return [
    ...operatorFiles.map(path => "operator/" + path),
    ...[...runtimePaths, ...runtimeMetadata].map(path => "runtime/" + path),
    ...documentFiles("operator"), "bootstrap/definition", "bootstrap/launcher",
    ...(layout.target === "macos" ? ["bootstrap/identity"] : []),
  ].sort();
}

export function modeFor(path) {
  return path.endsWith("/bin/node") || ["operator/platform", "operator/install-bootstrap",
    "operator/stage-generation", "bootstrap/launcher", "bootstrap/identity"].includes(path) ? 0o555 : 0o444;
}

export function inventoryEntry(directory, path, policy) {
  const mode = modeFor(path);
  const limit = path.endsWith("/bin/node") ? 160 * 1024 * 1024 : 4194304;
  const digest = digestProtectedFile(join(directory, path), policy, limit, mode, "sha384");
  return { path, mode, ...digest };
}

export function verifyNames(directory, layout, policy) {
  const expected = [...inventory(layout), ...documentFiles("catalog")];
  const dirs = new Set(["."]);
  for (const path of expected) {
    for (let p = dirname(path); p !== "."; p = dirname(p)) dirs.add(p);
  }
  for (const dir of dirs) {
    const path = join(directory, dir);
    verifyProtectedDirectory(path, policy);
    check((lstatSync(path).mode & 0o7777) === 0o755);
    const children = [...expected, ...dirs].filter(file => file !== "." && dirname(file) === dir);
    const names = readdirSync(path);
    check(names.length === children.length && names.every(name => children.includes(join(dir, name))));
  }
}

export function readDocument(directory, purpose, policy) {
  const read = (name, limit) => readProtectedMetadata(join(directory, name), policy, limit);
  const bytes = read(purpose + ".json", 262144);
  const signatures = Object.fromEntries(algorithms(purpose).map(name =>
    [name, read(purpose + "." + name + ".sig", signatureSizes[name])]));
  return { bytes, signatures };
}
