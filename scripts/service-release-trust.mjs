// Lives in the independent verifier distribution, never in the candidate.
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { keyId } from "../service/hybrid-signatures.mjs";
import { exactKeys, parseMetadata, validGeneration } from "../service/installation-manifest.mjs";
import { platformLayout } from "../service/platform-layout.mjs";
import { digestProtectedFile, readProtectedMetadata } from "../service/protected-paths.mjs";
import { checkCheckpoint, digest256, encode, requireRelease as check, verifyAuthority } from "./service-release-policy.mjs";
import { verifyRelease, verifyRetained } from "./service-release-verifier.mjs";

export function initialTrust(roots, delegation, now) {
  const authority = verifyAuthority(delegation, roots, null, now).state;
  return { version: 1, root: keyId("authority", roots), authority, active: null, retained: null, pending: null };
}

function readTrust(bytes, roots) {
  const state = parseMetadata(bytes, 65536);
  check(exactKeys(state, ["version", "root", "authority", "active", "retained", "pending"]) &&
    state.version === 1 && state.root === keyId("authority", roots));
  checkCheckpoint(state);
  return state;
}

export function updateDelegation(io, roots, delegation, now) {
  const prior = io.read();
  const state = readTrust(prior, roots);
  const authority = verifyAuthority(delegation, roots, state.authority, now).state;
  io.commit(prior, encode({ ...state, authority }));
}

function evidence({ selection, pins, publicKey }) {
  return { selection, pins, publicKey };
}

// The caller holds the verifier lock across verification, checkpoint
// publication, operator completion and finalization. A failed operator
// cannot silently lower the release high-water mark on the next request.
export function dispatchVerified(args, inputs, io) {
  const { layout, roots, generation, reservation } = inputs;
  const [action, option] = args;
  const deploy = ["install", "upgrade"].includes(action);
  const preview = option === "--dry-run" || action === "preflight";
  check(validGeneration(generation) && (args.length === 1 ||
    (deploy && args.length === 2 && option === "--dry-run")));
  const bytes = io.read();
  const previous = readTrust(bytes, roots);
  const directory = name => join(layout.runtime, "releases", name);
  const { verified, authority } = verifyRelease({ ...inputs, directory: directory(generation), previous });
  const next = verified.selection;
  check(next.generation === generation);
  // A delegation change must be durably accepted before it can be used.
  check(authority.digest === previous.authority.digest);
  const changed = previous.active?.digest !== next.digest;
  if (changed) check(inputs.approvedCatalog === next.digest);
  if (previous.pending) check(!changed && previous.pending === action);
  if (changed) check(action === "preflight" || action === (previous.active ? "upgrade" : "install"));
  const retained = changed ? previous.active : previous.retained;
  const prior = retained && verifyRetained({ ...inputs, previous: { ...previous, retained },
    directory: directory(retained.generation) });
  const request = { target: layout.target, arch: layout.arch, reservation, selected: evidence(verified),
    retained: prior && evidence(prior) };
  const operator = join(directory(generation), "operator");
  if (changed && !preview) {
    const preflight = io.run(operator, { ...request, args: [action, "--dry-run"] });
    check(preflight.command === action && preflight.dryRun === true && preflight.status === "ready");
  }
  const pending = { ...previous, authority, active: next, retained, pending: changed ? action : previous.pending };
  const checkpoint = encode(pending);
  if (!preview && deploy && !checkpoint.equals(bytes)) io.commit(bytes, checkpoint);
  const result = io.run(operator, { ...request, args });
  check(result.command === action && result.dryRun === (option === "--dry-run"));
  if (!preview && deploy && pending.pending) {
    check(["running", "stopped"].includes(result.status));
    io.commit(checkpoint, encode({ ...pending, retained: null, pending: null }));
  }
  return result;
}

function execute(program, args, input) {
  const result = spawnSync(program, args, { input, cwd: "/", env: { LC_ALL: "C" },
    timeout: 600000, maxBuffer: 65536, killSignal: "SIGKILL" });
  check(!result.error && result.status === 0);
  return result.stdout;
}

// Initial verifier, interpreter, root pins, ACL probe and writer are
// provisioned independently. No options from the application or desktop.
export function trustedOperation(args, trusted) {
  const { target, arch, writerPin, delegation, roots } = trusted;
  const verifier = dirname(dirname(fileURLToPath(import.meta.url)));
  const writer = join(verifier, "release-trust");
  const layout = platformLayout(target, arch);
  check(process.getuid() === 0 && process.geteuid() === 0 && process.arch === arch &&
    process.platform === (target === "macos" ? "darwin" : "linux"));
  // The verifier tree itself is authenticated out of band. Check the
  // pinned inspector bytes before using it, including for its own ACL.
  check(process.execPath === join(verifier, "bin/node"));
  const stat = lstatSync(writer);
  check(stat.isFile() && stat.uid === 0 && stat.nlink === 1 && (stat.mode & 0o7777) === 0o555 &&
    stat.size <= 4194304 && digest256(readFileSync(writer)) === writerPin);
  const policy = { inspectAcl(fd, { ancestor }) {
    const result = spawnSync(writer, [ancestor ? "--ancestor" : "--acl"], { cwd: "/", env: { LC_ALL: "C" },
      timeout: 3000, stdio: ["ignore", "ignore", "ignore", fd] });
    return !result.error && result.status === 0;
  } };
  check(digestProtectedFile(writer, policy, 4194304, 0o555).sha256 === writerPin);
  const record = join(layout.runtime, "release-trust.json");
  const io = {
    read() {
      const bytes = readProtectedMetadata(record, policy, 65536);
      check(digestProtectedFile(record, policy, 65536, 0o600).sha256 === digest256(bytes));
      return bytes;
    },
    commit(old, replacement) {
      execute(writer, ["commit", old === null ? "-" : digest256(old), digest256(replacement)], replacement);
      check(this.read().equals(replacement));
    },
    run(operator, request) {
      const output = execute(join(operator, "bin/node"), [join(operator, "scripts/service-operator-entry.mjs")],
        encode(request));
      return parseMetadata(Buffer.from(output.toString().trim()), 4096);
    },
  };
  const now = Date.now();
  const preview = ["preflight", "verify", "status"].includes(args[0]) || args[1] === "--dry-run";
  if (!preview) execute(writer, ["lock"]);
  try {
    if (args.length === 1 && args[0] === "initialize-trust") {
      check(trusted.firstProvisioning === true);
      return io.commit(null, encode(initialTrust(roots, delegation, now)));
    }
    if (args.length === 1 && args[0] === "update-authority") return updateDelegation(io, roots, delegation, now);
    if (args.length === 1 && args[0] === "stage-release") {
      const previous = readTrust(io.read(), roots);
      const name = trusted.generation;
      check(validGeneration(name) && !previous.pending);
      const directory = join(layout.runtime, "incoming", name);
      const result = verifyRelease({ ...trusted, layout, policy, previous, directory, now });
      check(result.authority.digest === previous.authority.digest &&
        result.verified.selection.generation === name && result.verified.selection.digest === trusted.approvedCatalog);
      execute(writer, ["stage", name]);
      return;
    }
    return dispatchVerified(args, { ...trusted, layout, policy, now }, io);
  } finally {
    if (!preview) execute(writer, ["unlock"]);
  }
}
