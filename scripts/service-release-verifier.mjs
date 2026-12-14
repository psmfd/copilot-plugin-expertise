// Installed separately with a trusted interpreter and inspector. Candidate
// paths are data only. No import, extraction hook or execution during checks.
import { join } from "node:path";
import { verifyPair } from "../service/hybrid-signatures.mjs";
import { digestProtectedFile } from "../service/protected-paths.mjs";
import { verifyRuntime } from "../service/runtime-verification.mjs";
import { documentFiles, inventory, inventoryEntry, readDocument, verifyNames } from "./service-release-files.mjs";
import { authorizeSelection, digest384, encode, matchSelection, requireRelease as check, verifyAuthority, verifyCatalog, verifyRecovery } from "./service-release-policy.mjs";

function inspectRelease(directory, layout, policy, authenticated) {
  const { data, publicKey, selection } = authenticated;
  verifyNames(directory, layout, policy);
  const names = inventory(layout);
  check(data.files.length === names.length);
  const files = names.map(path => inventoryEntry(directory, path, policy));
  check(encode(files).equals(encode(data.files)));
  for (const path of documentFiles("catalog")) inventoryEntry(directory, path, policy);
  const operator = readDocument(directory, "operator", policy);
  check(digest384(operator.bytes) === data.operatorSha384);
  verifyPair("operator", operator.bytes, operator.signatures, publicKey);
  const { target, arch, generation, signer, manifestSha256 } = data;
  check(operator.bytes.equals(encode({ format: 1, target, arch, generation, signer,
    files: files.filter(entry => entry.path.startsWith("operator/")) })));
  // Both copies of Node and the shared service graph must match exactly.
  const byName = new Map(files.map(entry => [entry.path, entry.sha384]));
  for (const path of ["bin/node", ...files.filter(file => file.path.startsWith("runtime/application/"))
    .map(file => file.path.slice("runtime/application/".length))]) {
    check(byName.get("operator/" + path) === byName.get(path === "bin/node" ? "runtime/bin/node" : "runtime/application/" + path));
  }
  const source = join(directory, "runtime");
  verifyRuntime(source, layout, { generation, manifestSha256, publicKey }, policy);
  const pins = {};
  for (const path of names) {
    const [group, name] = path.split("/");
    if (group !== "bootstrap" && !["platform", "install-bootstrap", "stage-generation"].includes(name)) continue;
    const file = join(directory, path);
    pins[name] = digestProtectedFile(file, policy, 4194304, name === "definition" ? 0o444 : 0o555).sha256;
  }
  return { selection, source, publicKey, pins };
}

// The protected caller supplies a trusted clock, pinned roots, and the
// previous protected checkpoint. Null means explicit first provisioning.
export function verifyRelease({ directory, layout, policy, roots, delegation, previous, rollback, now, resume, reservation }) {
  const authority = verifyAuthority(delegation, roots, previous === null ? null : previous.authority, now);
  let accepted = null;
  if (resume) {
    check(previous?.pending && previous.authority.digest === authority.state.digest);
    verifyRecovery("resume", resume, roots, encode(previous), reservation.installationId, now);
    accepted = previous.active.digest;
  }
  const catalog = verifyCatalog(readDocument(directory, "catalog", policy), authority, layout, now, accepted);
  authorizeSelection(catalog.selection, previous === null ? null : previous.active, rollback, roots, now);
  const verified = inspectRelease(directory, layout, policy, catalog);
  return { verified, authority: authority.state };
}

// A prior release is only used to check and retire the installed generation.
// No previous release may be dispatched as the active operator this way.
export function verifyRetained({ directory, layout, policy, roots, delegation, previous, now }) {
  const authority = verifyAuthority(delegation, roots, previous.authority, now);
  const catalog = verifyCatalog(readDocument(directory, "catalog", policy), authority, layout, now, previous.retained.digest);
  matchSelection(catalog.selection, previous.retained);
  return inspectRelease(directory, layout, policy, catalog);
}
