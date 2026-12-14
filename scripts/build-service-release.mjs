import { chmodSync, copyFileSync, constants, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { algorithms, keyId, verifyPair } from "../service/hybrid-signatures.mjs";
import { schemaVersion } from "../service/migrations.mjs";
import { verifyRuntime } from "../service/runtime-verification.mjs";
import { verifyProtectedDirectory } from "../service/protected-paths.mjs";
import { catalogRecord, validateCatalog, digest256, digest384, encode, requireRelease as check } from "./service-release-policy.mjs";
import { inventory, inventoryEntry, modeFor } from "./service-release-files.mjs";

const source = fileURLToPath(new URL("../", import.meta.url));
function write(directory, name, bytes) {
  const path = join(directory, name);
  writeFileSync(path, bytes, { flag: "wx", mode: 0o444 });
  chmodSync(path, 0o444);
}

export function writeSignedDocument(directory, purpose, data, signer, publicKey) {
  const bytes = encode(data);
  const signatures = signer(Buffer.from(bytes));
  verifyPair(purpose, bytes, signatures, publicKey);
  write(directory, purpose + ".json", bytes);
  for (const algorithm of algorithms(purpose)) write(directory, purpose + "." + algorithm + ".sig", signatures[algorithm]);
  return bytes;
}

// Native pins come from the reviewed build, before assembling the candidate.
// The signing callbacks never receive an executable path or private key.
export function buildRelease({ runtime, native, pins, output, metadata, signOperator, signCatalog }) {
  const { root, layout, expected, policy } = runtime;
  const { publicKey, generation, manifestSha256 } = expected;
  const { target, arch } = layout;
  check(process.getuid() !== 0 && process.geteuid() === process.getuid() &&
    isAbsolute(output) && resolve(output) === output && arch === process.arch &&
    process.platform === (target === "macos" ? "darwin" : "linux"));
  verifyRuntime(root, layout, expected, policy);
  const destination = { ...policy, anchor: dirname(output) };
  verifyProtectedDirectory(destination.anchor, destination);
  mkdirSync(output, { mode: 0o700 });
  try {
    const files = [];
    const directories = new Set();
    for (const path of inventory(layout)) {
      if (path.startsWith("operator.")) continue;
      const [, name] = path.split("/");
      let origin;
      let pin;
      if (path.startsWith("runtime/")) origin = join(root, path.slice(8));
      else if (path === "operator/LICENSE") origin = join(dirname(root), "LICENSE");
      else if (path === "operator/bin/node") origin = join(root, "bin/node");
      else if (path.startsWith("operator/scripts/")) origin = join(source, path.slice(9));
      else if (path.endsWith(".mjs")) origin = join(root, "application", path.slice(9));
      else {
        pin = pins[name];
        check(typeof pin === "string" && /^[a-f0-9]{64}$/.test(pin));
        origin = name === "definition" ? join(source, target === "macos" ?
          "integrations/launchd/io.github.psmfd.copilot-expertise.plist" :
          "integrations/systemd/copilot-expertise.service") : join(native, name);
      }
      const dest = join(output, path);
      mkdirSync(dirname(dest), { recursive: true, mode: 0o755 });
      for (let dir = dirname(dest); dir !== output; dir = dirname(dir)) directories.add(dir);
      copyFileSync(origin, dest, constants.COPYFILE_EXCL);
      chmodSync(dest, modeFor(path));
      const entry = inventoryEntry(output, path, destination);
      if (pin || path.endsWith(".mjs") || path.endsWith("LICENSE")) {
        const content = readFileSync(dest);
        if (pin !== undefined) check(digest256(content) === pin);
        check(!/-----BEGIN [^-\n]*PRIVATE KEY-----/.test(content.toString("latin1")));
      }
      files.push(entry);
    }
    const signer = keyId("catalog", publicKey);
    const operator = { format: 1, target, arch, generation, signer,
      files: files.filter(entry => entry.path.startsWith("operator/")) };
    const operatorSha384 = digest384(encode(operator));
    const fields = { ...metadata, target, arch, generation, signer, manifestSha256, operatorSha384, schema: schemaVersion };
    validateCatalog(catalogRecord({ ...fields, files }), layout);
    writeSignedDocument(output, "operator", operator, signOperator, publicKey);
    const sorted = inventory(layout).map(path => files.find(file => file.path === path) ?? inventoryEntry(output, path, destination));
    const catalog = catalogRecord({ ...fields, files: sorted });
    writeSignedDocument(output, "catalog", catalog, signCatalog, publicKey);
    for (const dir of directories) chmodSync(dir, 0o755);
    chmodSync(output, 0o755);
    return catalog;
  } catch (error) {
    rmSync(output, { recursive: true, force: true });
    throw error;
  }
}
