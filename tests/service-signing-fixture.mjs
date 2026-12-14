import { generateKeyPairSync, sign } from "node:crypto";
import { algorithms } from "../service/hybrid-signatures.mjs";
import { detachedSigner } from "../scripts/service-signing.mjs";

export function disposableSigner(role = "release") {
  const root = role === "root";
  const signers = {};
  const encoded = {};
  for (const algorithm of algorithms(root ? "authority" : "manifest")) {
    const { privateKey, publicKey } = generateKeyPairSync(algorithm);
    encoded[algorithm] = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    signers[algorithm] = bytes => sign(null, bytes, privateKey);
  }
  const publicKey = Object.freeze(encoded);
  const signer = purpose => detachedSigner(purpose, publicKey, signers);
  return { publicKey, signer, ...(root ? {} : { signManifest: signer("manifest") }) };
}
