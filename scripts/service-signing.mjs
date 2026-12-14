// Each signer may live in a different custody environment. Only the
// callbacks see signing requests. No private keys enter the package builder.
import { algorithms, publicKeys, signingInput, verifyPair } from "../service/hybrid-signatures.mjs";

export function detachedSigner(purpose, publicKey, signers) {
  const suite = algorithms(purpose);
  publicKeys(purpose, publicKey);
  return bytes => {
    const message = signingInput(purpose, bytes);
    const signatures = Object.fromEntries(suite.map(name => [name, signers[name](Buffer.from(message))]));
    verifyPair(purpose, bytes, signatures, publicKey);
    return signatures;
  };
}
