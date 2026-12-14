// Verification policy is compiled into the verifier. No wire algorithm
// negotiation, thresholds supplied by the caller or legacy fallback.
import { createHash, createPublicKey, verify } from "node:crypto";
import { exactKeys } from "./installation-manifest.mjs";

const root = Object.freeze(["ed25519", "slh-dsa-sha2-192s"]);
const release = Object.freeze(["ed25519", "ml-dsa-65"]);
export const signatureSizes = Object.freeze({ ed25519: 64, "ml-dsa-65": 3309, "slh-dsa-sha2-192s": 16224 });

function check(ok) {
  if (!ok) throw new Error("Invalid hybrid signature.");
}

export function algorithms(purpose) {
  if (["authority", "rollback", "resume", "contain"].includes(purpose)) return root;
  if (["manifest", "operator", "catalog"].includes(purpose)) return release;
  throw new Error("Unknown signature purpose.");
}

export function publicKeys(purpose, encoded) {
  const suite = algorithms(purpose);
  check(exactKeys(encoded, suite));
  return suite.map(name => {
    const value = encoded[name];
    check(typeof value === "string" && value.length > 0 && value.length <= 4096);
    const key = createPublicKey({ key: Buffer.from(value, "base64"), format: "der", type: "spki" });
    check(key.asymmetricKeyType === name && key.export({ format: "der", type: "spki" }).toString("base64") === value);
    return key;
  });
}

export function keyId(purpose, encoded) {
  publicKeys(purpose, encoded);
  const suite = algorithms(purpose);
  return createHash("sha384").update(JSON.stringify(suite.map(name => [name, encoded[name]]))).digest("hex");
}

export function signingInput(purpose, bytes) {
  algorithms(purpose);
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 262144);
  return Buffer.concat([Buffer.from("copilot-expertise/v1/" + purpose + "\0"), bytes]);
}

export function verifyPair(purpose, bytes, signatures, encoded) {
  const suite = algorithms(purpose);
  const keys = publicKeys(purpose, encoded);
  check(exactKeys(signatures, suite));
  const message = signingInput(purpose, bytes);
  for (const [i, name] of suite.entries()) {
    const signature = signatures[name];
    check(Buffer.isBuffer(signature) && signature.length === signatureSizes[name] &&
      verify(null, message, keys[i], signature));
  }
}
