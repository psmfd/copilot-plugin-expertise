import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

const scopes = new Set(["expertise:search", "expertise:stage"]);
const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const secretPattern = /^[A-Za-z0-9_-]{43}$/;
const digestPattern = /^[0-9a-f]{64}$/;

function checkedScopes(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > scopes.size) {
    throw new Error("Invalid adapter scopes.");
  }
  const allowed = [...value];
  if (allowed.some((scope) => !scopes.has(scope)) || new Set(allowed).size !== allowed.length) {
    throw new Error("Invalid adapter scopes.");
  }
  return allowed;
}

function secretDigest(secret) {
  return createHash("sha256").update(secret, "ascii").digest();
}

// Persist the record in protected service configuration, never the credential.
export function createAdapterCredential(requestedScopes) {
  const allowed = checkedScopes(requestedScopes);
  const id = randomUUID();
  const secret = randomBytes(32).toString("base64url");
  return {
    credential: `${id}.${secret}`,
    record: { id, digest: secretDigest(secret).toString("hex"), scopes: allowed },
  };
}

// Callers must load records from a protected source, not from an adapter request.
export function createAdapterAuthorizer(records) {
  if (!Array.isArray(records)) throw new Error("Invalid adapter records.");
  const entries = new Map();
  for (const record of records) {
    if (!record || typeof record !== "object" || Array.isArray(record) ||
        Object.keys(record).sort().join(",") !== "digest,id,scopes" ||
        typeof record.id !== "string" || !idPattern.test(record.id) ||
        typeof record.digest !== "string" || !digestPattern.test(record.digest) ||
        entries.has(record.id)) {
      throw new Error("Invalid adapter record.");
    }
    entries.set(record.id, {
      digest: Buffer.from(record.digest, "hex"),
      scopes: new Set(checkedScopes(record.scopes)),
    });
  }

  return {
    authorize(credential, scope) {
      if (typeof credential !== "string" || !scopes.has(scope)) return null;
      const parts = credential.split(".");
      if (parts.length !== 2 || !idPattern.test(parts[0]) || !secretPattern.test(parts[1])) return null;
      const entry = entries.get(parts[0]);
      if (!entry || !timingSafeEqual(entry.digest, secretDigest(parts[1])) || !entry.scopes.has(scope)) {
        return null;
      }
      return { id: parts[0] };
    },
  };
}
