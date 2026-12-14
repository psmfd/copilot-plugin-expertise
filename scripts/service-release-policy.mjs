// This module belongs to the independently provisioned verifier. Never
// import policy or choose an algorithm from the release under inspection.
import { createHash } from "node:crypto";
import { keyId, verifyPair } from "../service/hybrid-signatures.mjs";
import { exactKeys, parseMetadata, validDigest, validGeneration } from "../service/installation-manifest.mjs";
import { validInstallationId } from "../service/service-config.mjs";
import { platformLayout } from "../service/platform-layout.mjs";

const product = "copilot-plugin-expertise";
const format = 1;
export const verifierVersion = 1;
export const digest384 = bytes => createHash("sha384").update(bytes).digest("hex");
export const digest256 = bytes => createHash("sha256").update(bytes).digest("hex");
export const encode = value => Buffer.from(JSON.stringify(value));
export function requireRelease(ok) {
  if (!ok) throw new Error("Untrusted service release.");
}

const check = requireRelease;
const positive = n => Number.isSafeInteger(n) && n > 0;
const hash = value => typeof value === "string" && /^[0-9a-f]{96}$/.test(value);
const unique = values => new Set(values).size === values.length;
const header = { format, product };
function fields(data, names) {
  check(exactKeys(data, ["format", "product", ...names]) && data.format === format && data.product === product);
}
function temporal(value, now) {
  check(positive(value.sequence) && positive(value.validFrom) && positive(value.expires) &&
    positive(now) && value.validFrom <= now && now < value.expires);
}

export function authorityRecord({ sequence, validFrom, expires, authorized, revoked = [] }) {
  return { ...header, sequence, validFrom, expires, authorized, revoked };
}

export function catalogRecord({ target, arch, version, generation, sequence, validFrom, expires, signer,
  manifestSha256, operatorSha384, files, minVerifier = verifierVersion, schema }) {
  return { ...header, target, arch, version, generation, sequence, validFrom, expires, signer,
    manifestSha256, operatorSha384, files, minVerifier, schema };
}

// Offline root authorization is scoped to one checkpoint and installation.
// Neither purpose authorizes another catalog, installation or operation.
export function recoveryRecord(checkpoint, installationId, validFrom, expires, definition = null) {
  return { ...header, checkpoint: digest384(checkpoint), installationId, validFrom, expires, definition };
}

export function verifyRecovery(purpose, document, roots, checkpoint, installationId, now) {
  check(["resume", "contain"].includes(purpose) && validInstallationId(installationId));
  verifyPair(purpose, document.bytes, document.signatures, roots);
  const grant = parseMetadata(document.bytes, 4096);
  fields(grant, ["checkpoint", "installationId", "validFrom", "expires", "definition"]);
  check(grant.checkpoint === digest384(checkpoint) && grant.installationId === installationId &&
    positive(now) && positive(grant.validFrom) && positive(grant.expires) && grant.validFrom <= now &&
    now < grant.expires && (purpose === "contain" ? validDigest(grant.definition) : grant.definition === null));
  return grant;
}

export function rollbackRecord(active, next, expires) {
  return { ...header, from: active.digest, to: digest384(next), expires };
}

// A root-signed update can revoke all release keys independently of any
// release. A removed signer cannot silently reappear under an older policy.
export function verifyAuthority(document, roots, previous, now) {
  const { bytes, signatures } = document;
  verifyPair("authority", bytes, signatures, roots);
  const data = parseMetadata(bytes, 65536);
  fields(data, ["sequence", "validFrom", "expires", "authorized", "revoked"]);
  temporal(data, now);
  check(Array.isArray(data.authorized) && data.authorized.length <= 8 &&
    Array.isArray(data.revoked) && data.revoked.length <= 256 && data.revoked.every(hash) && unique(data.revoked));
  const entries = data.authorized.map(keys => [keyId("catalog", keys), keys]);
  const keys = new Map(entries);
  check(keys.size === entries.length && data.revoked.every(id => !keys.has(id)));
  const digest = digest384(bytes);
  if (previous !== null) {
    check(data.sequence > previous.sequence || (data.sequence === previous.sequence && digest === previous.digest));
    check(previous.revoked.every(id => data.revoked.includes(id)));
  }
  return { keys, state: { sequence: data.sequence, digest, revoked: data.revoked } };
}

function versionParts(value) {
  check(typeof value === "string" && /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(value));
  return value.split(".").map(Number);
}

export function validateCatalog(data, layout) {
  // Static checks only. A release can be built before its validity window.
  temporal(data, data.validFrom);
  check(hash(data.signer));
  platformLayout(data.target, data.arch);
  versionParts(data.version);
  check(data.target === layout.target && data.arch === layout.arch && validGeneration(data.generation) &&
    !data.generation.startsWith("synthetic-") && validDigest(data.manifestSha256) &&
    hash(data.operatorSha384) && positive(data.minVerifier) && data.minVerifier <= verifierVersion &&
    positive(data.schema) && Array.isArray(data.files));
}

export function verifyCatalog(document, authority, layout, now, retainedDigest = null) {
  const { bytes, signatures } = document;
  const data = parseMetadata(bytes, 262144);
  fields(data, ["target", "arch", "version", "generation", "sequence", "validFrom", "expires", "signer",
    "manifestSha256", "operatorSha384", "files", "minVerifier", "schema"]);
  validateCatalog(data, layout);
  check(authority.keys.has(data.signer));
  const publicKey = authority.keys.get(data.signer);
  verifyPair("catalog", bytes, signatures, publicKey);
  // Only exact accepted bytes may outlive expiry for retirement or
  // root-authorized resumption. Always require current signer authority.
  if (retainedDigest !== null) check(digest384(bytes) === retainedDigest && now >= data.validFrom);
  temporal(data, retainedDigest === null ? now : data.validFrom);
  const { version, generation, sequence, schema, signer, manifestSha256 } = data;
  return { data, publicKey, selection: { version, generation, sequence, schema, signer, manifestSha256,
    digest: digest384(bytes) } };
}

const selectionFields = ["version", "generation", "sequence", "schema", "signer", "manifestSha256", "digest"];

export function checkCheckpoint(state) {
  const { version, authority, active, retained, pending, upgradeIntent } = state;
  const fields = ["version", "root", "authority", "active", "retained", "pending"];
  check(version === 1 || version === 2);
  if (version === 2) {
    fields.push("upgradeIntent");
    if (pending === "upgrade") {
      check(exactKeys(upgradeIntent, ["installationId", "desiredState"]) &&
        validInstallationId(upgradeIntent.installationId) &&
        ["running", "stopped"].includes(upgradeIntent.desiredState));
    } else check(upgradeIntent === null);
  }
  check(exactKeys(state, fields));
  check(exactKeys(authority, ["sequence", "digest", "revoked"]) && positive(authority.sequence) &&
    hash(authority.digest) && Array.isArray(authority.revoked) && authority.revoked.length <= 256 &&
    authority.revoked.every(hash) && unique(authority.revoked));
  check([null, "install", "upgrade", "restore"].includes(pending) && (pending === null || active !== null) &&
    (pending === "upgrade") === (retained !== null));
  for (const item of [active, retained]) {
    if (item === null) continue;
    check(exactKeys(item, selectionFields) && positive(item.sequence) && positive(item.schema) &&
      validGeneration(item.generation) && !item.generation.startsWith("synthetic-") &&
      hash(item.signer) && hash(item.digest) && validDigest(item.manifestSha256));
    versionParts(item.version);
  }
  if (retained !== null) {
    check(retained.sequence < active.sequence && retained.schema <= active.schema &&
      retained.generation !== active.generation && retained.digest !== active.digest);
  }
}

export function matchSelection(actual, saved) {
  check(selectionFields.every(field => actual[field] === saved[field]));
}

// Rollbacks are reissued at a NEW sequence. Root consent is specific to
// this installation's current catalog and the exact replacement catalog.
export function authorizeSelection(next, active, rollback, roots, now) {
  if (active === null) return;
  check(positive(active.sequence) && hash(active.digest));
  if (next.sequence === active.sequence) {
    matchSelection(next, active);
    return;
  }
  check(next.digest !== active.digest && next.sequence > active.sequence &&
    next.generation !== active.generation && next.schema >= active.schema);
  const oldVersion = versionParts(active.version);
  const change = versionParts(next.version).map((n, i) => n - oldVersion[i]).find(n => n !== 0);
  if (change > 0) return;
  check(rollback && next.schema === active.schema);
  verifyPair("rollback", rollback.bytes, rollback.signatures, roots);
  const permission = parseMetadata(rollback.bytes, 4096);
  fields(permission, ["from", "to", "expires"]);
  check(permission.from === active.digest && permission.to === next.digest &&
    positive(permission.expires) && now < permission.expires);
}
