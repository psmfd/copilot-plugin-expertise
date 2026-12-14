import { createHash } from "node:crypto";
import { TextDecoder } from "node:util";
import { platformLayout } from "./platform-layout.mjs";

export const manifestLimit = 256 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function validDigest(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

export function validGeneration(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(value);
}

function reject() {
  throw new Error("Invalid installation manifest.");
}

// Machine-generated metadata uses compact JSON with no BOM or final newline.
// Round-tripping also rejects duplicate keys and alternate numeric encodings.
export function parseMetadata(bytes, limit) {
  try {
    if (!Buffer.isBuffer(bytes) || bytes.length > limit) reject();
    const text = decoder.decode(bytes);
    const data = JSON.parse(text);
    if (JSON.stringify(data) !== text) reject();
    return data;
  } catch {
    throw new Error("Invalid installation metadata.");
  }
}

export function exactKeys(value, keys) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

// The expected digest and target come from independent, protected inputs.
// No path or executable is selected before the original bytes are authenticated.
export function verifyInstallationManifest(bytes, layout, expected) {
  platformLayout(layout.target, layout.arch);
  if (!Buffer.isBuffer(bytes) || bytes.length > manifestLimit ||
      !validDigest(expected.manifestSha256) || sha256(bytes) !== expected.manifestSha256) reject();
  const data = parseMetadata(bytes, manifestLimit);
  if (!exactKeys(data, ["version", "target", "arch", "generation", "files"]) ||
      data.version !== 1 || data.target !== layout.target || data.arch !== layout.arch ||
      !validGeneration(data.generation) || data.generation !== expected.generation ||
      !Array.isArray(data.files)) reject();

  const files = new Map();
  for (const file of data.files) {
    if (!exactKeys(file, ["path", "size", "sha256"]) || !validDigest(file.sha256) ||
        !Number.isSafeInteger(file.size) || file.size < 1 ||
        typeof file.path !== "string" || file.path.length > 240 ||
        (file.path !== "bin/node" &&
          !/^application\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.mjs$/.test(file.path)) ||
        files.has(file.path)) reject();
    files.set(file.path, file);
  }
  if (!files.has("bin/node") || !files.has("application/service/main.mjs")) reject();

  function verifyFileDigest(path, size, digest) {
    const file = files.get(path);
    if (!file || size !== file.size || digest !== file.sha256) reject();
  }

  // Only the caller's already-opened bytes are verified. Never reopen by name
  // on the strength of a previous successful check.
  return Object.freeze({
    generation: data.generation,
    paths: Object.freeze([...files.keys()]),
    verifyFileDigest,
    verifyFile(path, content) {
      if (!Buffer.isBuffer(content)) reject();
      verifyFileDigest(path, content.length, sha256(content));
    },
  });
}
