// Entry for an independently verified, installer-owned operator distribution.
// No process arguments, environment or package metadata can create authority.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, fsyncSync, lstatSync, openSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { platformLayout } from "../service/platform-layout.mjs";
import { validDigest, validGeneration } from "../service/installation-manifest.mjs";
import { digestProtectedFile, readProtectedMetadata, verifyProtectedDirectory } from "../service/protected-paths.mjs";
import { runtimeMetadata, runtimePaths, verifyRuntime } from "../service/runtime-verification.mjs";
import { accountProvider } from "./service-directory.mjs";
import { installedStore } from "./service-installed-store.mjs";
import { platformBootstrap } from "./service-macos-bootstrap.mjs";
import { descriptorAcl } from "./service-state-worker.mjs";
import { controlSupervisor, observeRegisteredForStop, observeSupervisor } from "./service-supervisor.mjs";
import { runAdmin } from "./service-admin.mjs";

function check(ok) {
  if (!ok) throw new Error("Protected installer unavailable.");
}
const sha = value => value === null ? "-" : createHash("sha256").update(value).digest("hex");
const exists = path => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
function command(program, args, input) {
  const result = spawnSync(program, args, { input, cwd: "/", encoding: "utf8",
    env: { LC_ALL: "C", PATH: "/usr/sbin:/usr/bin:/sbin:/bin" },
    maxBuffer: 4 * 1024 * 1024, timeout: 120000, killSignal: "SIGKILL" });
  check(!result.error && Number.isInteger(result.status));
  return result;
}
function run(program, args, input) {
  const result = command(program, args, input);
  check(result.status === 0);
  return result.stdout;
}

function syncDirectory(path, policy) {
  if (!exists(path)) return;
  verifyProtectedDirectory(path, policy);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function recordProvider(layout, policy, native, write) {
  const parent = dirname(layout.configuration);
  function read(name) {
    const path = join(parent, name);
    if (!exists(parent)) {
      verifyProtectedDirectory(dirname(parent), policy);
      return null;
    }
    verifyProtectedDirectory(parent, policy);
    if (!exists(path)) return null;
    const mode = ["service-config.json", "service-config.json.removing"].includes(name) ? 0o444 : 0o600;
    const bytes = readProtectedMetadata(path, policy, 16384);
    check(digestProtectedFile(path, policy, 16384, mode).sha256 === sha(bytes));
    return bytes;
  }
  function change(name, before, after) {
    check(sha(read(name)) === sha(before));
    write([name, sha(before), sha(after)], after ?? Buffer.alloc(0));
    check(sha(read(name)) === sha(after));
  }
  return {
    read, change, reconcile() {
      // Reconfirm earlier renames under the admin lock before consuming
      // selection, withdrawal or bootstrap state on any mutating retry.
      for (const path of [parent, layout.runtime, layout.generations, dirname(layout.supervisor)]) {
        syncDirectory(path, policy);
      }
    }, lock: () => native("lock"), unlock: () => native("unlock"),
    withdraw: before => write(["service-config.json", sha(before), "withdraw"]),
  };
}

function generationProvider(layout, policy, native, releaseFor, executable) {
  const destination = record => join(layout.generations, record.generation);
  function release(record) {
    check(validGeneration(record.generation) && validDigest(record.manifestSha256));
    return releaseFor(record.generation, record.manifestSha256);
  }
  function tool(record) {
    const path = join(layout.runtime, "releases", record.generation, "operator/stage-generation");
    return executable(path, release(record).pins["stage-generation"]);
  }
  function verify(_, record) {
    verifyRuntime(destination(record), layout, { ...record, publicKey: release(record).publicKey }, policy);
  }
  function preflight(_, record) {
    const { source, publicKey } = release(record);
    verifyRuntime(source, layout, { ...record, publicKey }, policy);
    tool(record);
    verifyProtectedDirectory(exists(layout.generations) ? layout.generations : layout.runtime, policy);
    if (exists(destination(record))) verify(layout, record);
  }
  function stage(_, record) {
    preflight(layout, record);
    native("prepare");
    if (!exists(destination(record))) {
      const { source } = release(record);
      const files = [...runtimePaths, ...runtimeMetadata];
      // All source paths are rooted at / and protected from non-installer
      // writers. The native tool rechecks each length and digest before publish.
      const input = Buffer.concat(files.map(name => readFileSync(join(source, name))));
      run(tool(record), [], input);
    }
    verify(layout, record);
  }
  function retire(_, record) {
    if (exists(destination(record))) verify(layout, record);
    else if (!exists(join(layout.generations, ".retiring-" + record.generation))) {
      syncDirectory(layout.generations, policy);
      return;
    }
    run(tool(record), ["--retire", record.generation]);
    check(!exists(destination(record)));
  }
  function retired(_, record) {
    verifyProtectedDirectory(layout.generations, policy);
    return !exists(destination(record)) && !exists(join(layout.generations, ".retiring-" + record.generation));
  }
  return { verify, preflight, stage, retire, retired };
}

export function verifyRunningProcess(observe, probe) {
  function runningPid() {
    let pid;
    check(observe(value => { pid = value; }) === "running" && Number.isSafeInteger(pid) && pid > 0);
    return pid;
  }
  const pid = runningPid();
  check(probe() === String(pid) && runningPid() === pid);
  return true;
}

// Read the protected receipt again before control. A stop observation
// never supplies a PID to readiness, preflight or an upgrade retry.
export function installedObserver(layout, installationId, records, query) {
  const receipt = Buffer.from(JSON.stringify({ installationId, unit: layout.supervisor }));
  function registered() {
    const bytes = records.read("registered.json");
    check(!bytes || bytes.equals(receipt));
    return Boolean(bytes);
  }
  function observe(onRunning) {
    return observeSupervisor(layout, registered(), query, onRunning);
  }
  function observeForStop() {
    if (layout.target !== "macos") return observe();
    check(registered());
    return observeRegisteredForStop(layout, query);
  }
  return { receipt, observe, observeForStop };
}

function platformProvider(layout, reservation, records, native, store, bootstrap) {
  const { target, arch } = layout;
  const { serviceUid, serviceGid, installationId } = reservation;
  const account = accountProvider(layout, reservation, records, native, run);
  const { receipt, observe, observeForStop } = installedObserver(layout, installationId, records, command);
  function ready(selected) {
    check(account.lookup() && bootstrap.verify(selected));
    // Only the dedicated identity reads private state or connects to TLS.
    return verifyRunningProcess(observe, () => native("ready", String(serviceUid), String(serviceGid), installationId));
  }
  function state(operation) {
    check(account.lookup() && ["stopped", "absent"].includes(observe()));
    const result = native(operation, String(serviceUid), String(serviceGid), installationId);
    check(result === "ready" || (operation.startsWith("inspect") && result === "upgrade-required"));
    return result;
  }
  function inspectStop() {
    return { account: account.lookup(), supervisor: observeForStop() };
  }
  function inspect(_, __, command) {
    const owner = account.lookup();
    const supervisor = observe();
    if (!["stopped", "absent"].includes(supervisor)) return { account: owner, supervisor, state: "ready" };
    const inspection = command === "uninstall" ? "inspect-removal" : "inspect";
    const status = exists(layout.state) ? state(inspection) : "absent";
    return { account: owner, supervisor, state: status };
  }
  function transition(operation, expected) {
    const selected = store.current();
    check(selected && account.lookup());
    const before = operation === "stop" ? observeForStop() : observe();
    const recovery = operation === "stop" && before === "failed" ? "reset-failed" :
      operation === "stop" && target === "macos" && before === "enabled-unloaded" ? "disable-only" : operation;
    controlSupervisor(target, arch, recovery, () => bootstrap.verify(selected), bootstrap, selected);
    if (operation === "register") records.change("registered.json", null, receipt);
    if (operation === "unregister") records.change("registered.json", receipt, null);
    // Supervisors may acknowledge a request before publishing the new PID.
    for (let attempt = 0; attempt < 20; attempt++) {
      try { if (observe() === expected) return; } catch { /* reject after bounded retries */ }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
    check(false);
  }
  return {
    inspect, inspectStop, ready, provision: account.provision,
    initialize: () => state("initialize"), migrate: () => state("migrate"),
    register: () => transition("register", "stopped"), unregister: () => transition("unregister", "absent"),
    start: () => transition("start", "running"), stop: () => transition("stop", "stopped"),
  };
}

// The external verifier must authenticate the entire operator bundle,
// including the initial descriptor inspector, before this module is loaded.
export function installedContext({ target, arch, reservation, release, releaseFor, operatorPins,
  priorRelease, upgradeIntent, beginning }) {
  const layout = platformLayout(target, arch);
  check(process.getuid() === 0 && process.geteuid() === 0 && process.arch === arch &&
    process.platform === (target === "macos" ? "darwin" : "linux"));
  check(validGeneration(release.generation));
  const operator = join(layout.runtime, "releases", release.generation, "operator");
  check(process.execPath === join(operator, "bin/node") &&
    fileURLToPath(import.meta.url) === join(operator, "scripts/service-installer.mjs"));
  const bridge = join(operator, "platform");
  const writer = join(operator, "install-bootstrap");
  // Check the externally supplied bridge pin before using it to inspect
  // any descriptor, including its own. The verifier protects all parents.
  const info = lstatSync(bridge);
  check(info.isFile() && info.uid === 0 && info.nlink === 1 && (info.mode & 0o7777) === 0o555 &&
    info.size <= 4194304 && validDigest(operatorPins.platform) && sha(readFileSync(bridge)) === operatorPins.platform);
  const inspectAcl = descriptorAcl(bridge);
  const policy = { inspectAcl };
  function executable(path, pin) {
    check(validDigest(pin) && digestProtectedFile(path, policy, 4194304, 0o555).sha256 === pin);
    return path;
  }
  executable(bridge, operatorPins.platform);
  if (target === "debian13") {
    const os = readProtectedMetadata("/usr/lib/os-release", policy, 16384).toString();
    check(/^ID=(debian|"debian")$/m.test(os) && /^VERSION_ID=(13|"13")$/m.test(os));
  }
  const writerPin = operatorPins["install-bootstrap"];
  executable(writer, writerPin);
  const native = (...args) => run(bridge, args).trim();
  const write = (args, data) => run(executable(writer, writerPin), args, data);
  const records = recordProvider(layout, policy, native, write);
  const store = installedStore(records, generationProvider(layout, policy, native, releaseFor, executable));
  const bootstrap = platformBootstrap(target, arch, { releaseFor, inspectAcl, writer, writerPin });
  const platform = platformProvider(layout, reservation, records, native, store, bootstrap);
  return { target, arch, reservation, release, store, bootstrap, platform, priorRelease, upgradeIntent, beginning };
}

export function runInstalledAdmin(args, authority, write = console.log) {
  let context;
  try { context = installedContext(authority); }
  catch { write("Service administration refused."); return 1; }
  return runAdmin(args, context, write);
}
