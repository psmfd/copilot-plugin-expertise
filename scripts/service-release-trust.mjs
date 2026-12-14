// Lives in the independent verifier distribution, never in the candidate.
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { controlSupervisor, observeRegisteredForStop } from "./service-supervisor.mjs";
import { keyId } from "../service/hybrid-signatures.mjs";
import { exactKeys, parseMetadata, validGeneration } from "../service/installation-manifest.mjs";
import { parseServiceConfig } from "../service/service-config.mjs";
import { platformLayout } from "../service/platform-layout.mjs";
import { digestProtectedFile, readProtectedMetadata, verifyProtectedDirectory } from "../service/protected-paths.mjs";
import { checkCheckpoint, digest256, encode, requireRelease as check, verifyAuthority, verifyRecovery } from "./service-release-policy.mjs";
import { verifyRelease, verifyRetained } from "./service-release-verifier.mjs";

export function initialTrust(roots, delegation, now) {
  const authority = verifyAuthority(delegation, roots, null, now).state;
  return { version: 2, root: keyId("authority", roots), authority, active: null, retained: null,
    pending: null, upgradeIntent: null };
}

// Called under the same verifier lock as commit. Lock acquisition syncs
// the runtime directory, including any visible prior checkpoint rename.
export function initializeTrust(io, { firstProvisioning, roots, delegation }, now) {
  check(firstProvisioning === true);
  const initial = encode(initialTrust(roots, delegation, now));
  if (!io.exists()) return io.commit(null, initial);
  const existing = io.read();
  if (existing.equals(initial)) return;
  // A visible first publication by v1 is also idempotent. Leave it
  // byte-for-byte intact until an authorized checkpoint mutation.
  const { upgradeIntent, ...legacy } = JSON.parse(initial);
  check(existing.equals(encode({ ...legacy, version: 1 })));
}

function readTrust(bytes, roots) {
  const state = parseMetadata(bytes, 65536);
  check(state?.root === keyId("authority", roots));
  checkCheckpoint(state);
  return state;
}

export function updateDelegation(io, roots, delegation, now) {
  const prior = io.read();
  const state = readTrust(prior, roots);
  const authority = verifyAuthority(delegation, roots, state.authority, now).state;
  // An authority change must never infer the intent of a legacy upgrade.
  const next = state.pending === null ? { ...state, version: 2, upgradeIntent: null } : state;
  io.commit(prior, encode({ ...next, authority }));
}

// A v1 upgrade can only be migrated while its protected local marker
// still proves the original intent for this installation and release pair.
function legacyIntent(bytes, previous, reservation) {
  const marker = parseMetadata(bytes, 16384);
  check(exactKeys(marker, ["previous", "next", "resume"]) && typeof marker.resume === "boolean");
  for (const [config, release] of [[marker.previous, previous.retained], [marker.next, previous.active]]) {
    parseServiceConfig(encode(config));
    check(["installationId", "port", "serviceUid", "serviceGid"].every(k => config[k] === reservation[k]) &&
      config.generation === release.generation && config.manifestSha256 === release.manifestSha256);
  }
  return { installationId: reservation.installationId, desiredState: marker.resume ? "running" : "stopped" };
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
  const retry = previous.pending === "restore" ? "upgrade" : previous.pending;
  if (previous.pending) {
    check(generation === previous.active.generation);
    if (previous.upgradeIntent) check(previous.upgradeIntent.installationId === reservation.installationId);
    if (action === "status") {
      return { command: action, status: retry + "-incomplete", dryRun: false };
    }
    check(action === retry || (action === "stop" && previous.pending === "upgrade"));
  }
  if (inputs.resume) check(previous.pending && action === retry);
  const directory = name => join(layout.runtime, "releases", name);
  const { verified, authority } = verifyRelease({ ...inputs, directory: directory(generation), previous });
  const next = verified.selection;
  check(next.generation === generation);
  // A delegation change must be durably accepted before it can be used.
  check(authority.digest === previous.authority.digest);
  const changed = previous.active?.digest !== next.digest;
  if (changed) check(inputs.approvedCatalog === next.digest);
  if (previous.pending) check(!changed);
  // The high-water mark survives uninstall. The verified operator's dry run
  // independently checks the receipt, retained state and supervisor.
  const installed = changed && previous.active && io.hasSelection();
  if (changed) check(action === "preflight" || action === "upgrade" || (!installed && action === "install"));
  if (changed && action === "upgrade") check(previous.active);
  const retained = changed ? (installed ? previous.active : null) : previous.retained;
  const prior = retained && verifyRetained({ ...inputs, previous: { ...previous, retained },
    directory: directory(retained.generation) });
  const request = { target: layout.target, arch: layout.arch, reservation, selected: evidence(verified),
    retained: prior && evidence(prior) };
  const operator = join(directory(generation), "operator");
  let upgradeIntent = previous.upgradeIntent ?? null;
  if (previous.version === 1 && previous.pending === "upgrade") {
    const marker = io.readUpgrade();
    if (marker === null) {
      // A legacy operator cannot prove the lost intent. Contain the verified
      // replacement directly under the verifier lock without migrating state.
      check(action === "stop");
      return stopLegacyReplacement(inputs, previous, verified.pins.definition, io);
    }
    upgradeIntent = legacyIntent(marker, previous, reservation);
  }
  if (changed && !preview) {
    const preflight = io.run(operator, { ...request, args: [action, "--dry-run"] });
    check(preflight.command === action && preflight.dryRun === true && preflight.status === "ready");
    if (installed && action === "upgrade") {
      upgradeIntent = { installationId: reservation.installationId, desiredState: preflight.desiredState };
    }
  }
  const operation = action === "upgrade" && !installed ? "restore" : action;
  const pending = { ...previous, version: 2, authority, active: next, retained,
    pending: changed ? operation : previous.pending, upgradeIntent };
  let checkpoint = bytes;
  if (!preview && deploy) {
    checkCheckpoint(pending);
    checkpoint = encode(pending);
    if (!checkpoint.equals(bytes)) io.commit(bytes, checkpoint);
  }
  const result = io.run(operator, { ...request, args, upgradeIntent, beginning: Boolean(changed && upgradeIntent) });
  check(result.command === action && result.dryRun === (option === "--dry-run"));
  if (action === "stop") check(result.status === "stopped");
  if (!preview && deploy && pending.pending) {
    check(upgradeIntent ? result.status === upgradeIntent.desiredState : ["running", "stopped"].includes(result.status));
    io.commit(checkpoint, encode({ ...pending, retained: null, pending: null, upgradeIntent: null }));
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
export function stageLocation(layout, name) {
  check(validGeneration(name));
  const source = join(layout.runtime, "incoming", name);
  const destination = join(layout.runtime, "releases", name);
  const exists = path => Boolean(lstatSync(path, { throwIfNoEntry: false }));
  const moved = !exists(source);
  check(moved === exists(destination));
  return { directory: moved ? destination : source, operation: moved ? "restage" : "stage" };
}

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
    exists: () => Boolean(lstatSync(record, { throwIfNoEntry: false })),
    hasSelection() {
      return [layout.configuration, layout.configuration + ".upgrade", layout.configuration + ".removing"]
        .some(path => Boolean(lstatSync(path, { throwIfNoEntry: false })));
    },
    readUpgrade() {
      const path = layout.configuration + ".upgrade";
      if (!lstatSync(path, { throwIfNoEntry: false })) return null;
      const bytes = readProtectedMetadata(path, policy, 16384);
      check(digestProtectedFile(path, policy, 16384, 0o600).sha256 === digest256(bytes));
      return bytes;
    },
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
    if (args.length === 1 && args[0] === "emergency-stop") {
      return containInstallation({ ...trusted, layout, policy, now }, io.read());
    }
    if (args.length === 1 && args[0] === "initialize-trust") {
      return initializeTrust(io, trusted, now);
    }
    if (args.length === 1 && args[0] === "update-authority") return updateDelegation(io, roots, delegation, now);
    if (args.length === 1 && args[0] === "stage-release") {
      const previous = readTrust(io.read(), roots);
      const name = trusted.generation;
      check(validGeneration(name) && !previous.pending);
      const { directory, operation } = stageLocation(layout, name);
      const result = verifyRelease({ ...trusted, layout, policy, previous, directory, now });
      check(result.authority.digest === previous.authority.digest &&
        result.verified.selection.generation === name && result.verified.selection.digest === trusted.approvedCatalog);
      execute(writer, [operation, name]);
      return;
    }
    return dispatchVerified(args, { ...trusted, layout, policy, now }, io);
  } finally {
    if (!preview) execute(writer, ["unlock"]);
  }
}

// Runs entirely in the independently provisioned verifier. Never load an
// operator from a revoked or expired release to contain an installation.
function stopLegacyReplacement({ layout, policy, reservation }, state, definition, io) {
  const { configuration, generations } = layout;
  const prior = state.retained.generation;
  function verifyReplacement() {
    const bytes = readProtectedMetadata(configuration, policy, 16384);
    check(digestProtectedFile(configuration, policy, 16384, 0o444).sha256 === digest256(bytes));
    const current = parseServiceConfig(bytes);
    check(["installationId", "port", "serviceUid", "serviceGid"].every(k => current[k] === reservation[k]) &&
      current.generation === state.active.generation && current.manifestSha256 === state.active.manifestSha256);
    verifyProtectedDirectory(generations, policy);
    for (const path of [configuration + ".upgrade", configuration + ".removing",
      join(generations, prior), join(generations, ".retiring-" + prior)]) {
      check(!lstatSync(path, { throwIfNoEntry: false }));
    }
  }
  stopRegistered(layout, policy, reservation.installationId, definition, verifyReplacement, io.query, io.control);
  return { command: "stop", status: "stopped", dryRun: false };
}

export function containInstallation({ layout, policy, roots, reservation, containment, now }, bytes, query, control) {
  const state = readTrust(bytes, roots);
  check(state.active);
  const { installationId } = reservation;
  const grant = verifyRecovery("contain", containment, roots, bytes, installationId, now);
  stopRegistered(layout, policy, installationId, grant.definition, () => {}, query, control);
  return { command: "emergency-stop", status: "stopped", dryRun: false };
}

function stopRegistered(layout, policy, installationId, definition, verifySelection,
  query = (program, args) => spawnSync(program, args, {
    encoding: "utf8", cwd: "/", env: { LC_ALL: "C" }, timeout: 20000, killSignal: "SIGKILL",
  }), control = controlSupervisor) {
  const receipt = join(dirname(layout.configuration), "registered.json");
  const expected = digest256(encode({ installationId, unit: layout.supervisor }));
  function verify() {
    verifySelection();
    check(digestProtectedFile(receipt, policy, 16384, 0o600).sha256 === expected);
    check(digestProtectedFile(layout.supervisor, policy, 4194304, 0o444).sha256 === definition);
    return true;
  }
  function observe() {
    verify();
    return observeRegisteredForStop(layout, query);
  }
  const before = observe();
  if (before !== "stopped") {
    const operation = before === "failed" ? "reset-failed" :
      before === "enabled-unloaded" && layout.target === "macos" ? "disable-only" : "stop";
    control(layout.target, layout.arch, operation, verify);
    for (let i = 0; i < 20; i++) {
      if (observe() === "stopped") break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
  check(observe() === "stopped");
}
