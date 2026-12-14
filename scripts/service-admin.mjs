import { platformLayout } from "../service/platform-layout.mjs";
import { parseServiceConfig } from "../service/service-config.mjs";

const commands = ["preflight", "install", "verify", "status", "start", "stop", "restart", "upgrade", "uninstall"];
const usage = "service-admin " + commands.join("|") + " [--dry-run (install or upgrade only)]";

function requireValid(condition) {
  if (!condition) throw new Error("Administration refused.");
}

function parse(args) {
  const [command, option] = args;
  requireValid(commands.includes(command) && (args.length === 1 ||
    (args.length === 2 && ["install", "upgrade"].includes(command) && option === "--dry-run")));
  return { command, dryRun: option === "--dry-run" };
}

function binding(config, reservation) {
  for (const field of ["installationId", "port", "serviceUid", "serviceGid"]) {
    requireValid(config[field] === reservation[field]);
  }
}

function inspect(platform, layout, reservation, command) {
  // Only an explicit stop can confirm containment without opening private
  // state. Other commands still inspect it after an internal stop.
  const stopping = command === "stop";
  const { account, state, supervisor } = stopping
    ? platform.inspectStop() : platform.inspect(layout, reservation, command);
  if (stopping) requireValid(account && supervisor !== "absent");
  else requireValid(["absent", "ready", "upgrade-required"].includes(state));
  requireValid(["absent", "stopped", "running", "auto-restart", "failed", "disabled-running", "enabled-unloaded"].includes(supervisor) ||
    (stopping && layout.target === "macos" && supervisor === "loaded"));
  // Only provisioning can complete a free or verified pending reservation.
  if (account !== null) {
    requireValid(account?.name === layout.account && account.uid === reservation.serviceUid &&
      account.gid === reservation.serviceGid && account.nonLogin === true &&
      account.dedicated === true && account.installationId === reservation.installationId);
  } else {
    requireValid(state === "absent" && supervisor === "absent");
  }
  return { account, state, supervisor };
}

// Platform inputs are resolved by a protected caller, never a CLI path,
// environment variable, service response or downloaded package.
function matches(config, release) {
  return config && release && config.generation === release.generation &&
    config.manifestSha256 === release.manifestSha256;
}

async function execute(command, dryRun, { target, arch, reservation, store, platform, release, bootstrap,
  priorRelease, upgradeIntent, beginning }) {
  const layout = platformLayout(target, arch);
  requireValid(bootstrap && typeof bootstrap.verify === "function");
  const verifyBootstrap = config => {
    requireValid(bootstrap.verify(config) === true);
  };
  const deploy = ["install", "upgrade", "preflight"].includes(command);
  const current = store.current(layout);
  if (current) binding(current, reservation);
  const check = () => inspect(platform, layout, reservation, command);
  let observed = check();
  const result = status => Object.freeze({ command, status, dryRun });
  const transition = async (operation, expected) => {
    if (operation === "start" || operation === "register") verifyBootstrap(store.current(layout));
    await platform[operation](layout, reservation);
    observed = check();
    requireValid(observed.supervisor === expected);
  };
  const confirmRunning = async selected => {
    requireValid(await platform.ready(selected) === true);
    requireValid(JSON.stringify(store.current(layout)) === JSON.stringify(selected));
    observed = check();
    requireValid(observed.supervisor === "running");
  };
  const pending = store.pending(layout);
  const removing = store.removing(layout);
  // Installed requests always carry a verifier decision, including null
  // when no upgrade is pending. A local marker cannot create authority.
  requireValid(!pending || upgradeIntent !== null);
  // Only the independent verifier supplies priorRelease and upgradeIntent.
  // Recheck the selection, local marker and registration under the admin lock.
  if (priorRelease || upgradeIntent) {
    requireValid(priorRelease && !removing && observed.account && observed.supervisor !== "absent" &&
      (matches(current, priorRelease) || matches(current, release)));
    if (upgradeIntent) {
      requireValid(["stop", "upgrade"].includes(command) &&
        upgradeIntent.installationId === reservation.installationId &&
        ["running", "stopped"].includes(upgradeIntent.desiredState));
      if (beginning) requireValid(!pending && matches(current, priorRelease) &&
        observed.supervisor === upgradeIntent.desiredState);
      if (pending) {
        requireValid(matches(pending.previous, priorRelease) && matches(pending.next, release) &&
          pending.resume === (upgradeIntent.desiredState === "running"));
      } else if (matches(current, release)) {
        // The operator already finished, but final trust publication failed.
        requireValid(store.retired(layout, priorRelease));
      }
    } else {
      requireValid(!pending && matches(current, priorRelease) && (dryRun || command === "preflight"));
    }
  }
  if (removing) {
    binding(removing, reservation);
    requireValid(!pending && !current && observed.account && observed.supervisor === "absent");
    if (command === "status") return result("removal-incomplete");
    requireValid(command === "uninstall");
    store.remove(layout, removing, () => bootstrap.remove(removing));
    return result("removed-state-retained");
  }
  if (pending) {
    binding(pending.previous, reservation);
    binding(pending.next, reservation);
    requireValid([pending.previous, pending.next].some(record => JSON.stringify(record) === JSON.stringify(current)));
    if (command === "status") return result("upgrade-incomplete");
    requireValid(command === "upgrade" || command === "stop");
  }
  if (!current) {
    requireValid(observed.supervisor === "absent");
    if (["status", "uninstall"].includes(command)) return result("absent");
    requireValid(command === "install" || command === "preflight" ||
      (command === "upgrade" && observed.account && observed.state !== "absent"));
  }
  if (["auto-restart", "failed", "disabled-running", "enabled-unloaded"].includes(observed.supervisor)) {
    if (command === "status") return result("recovery-required");
    // A failed stop or start inside an upgrade leaves the verifier pinned
    // to that upgrade. Reconcile only the exact interrupted transaction.
    const retry = command === "upgrade" && !dryRun && (upgradeIntent || matches(pending?.next, release));
    requireValid(current && observed.account && (command === "stop" || retry));
    if (retry && pending) binding(pending.next, reservation);
    verifyBootstrap(current);
    await transition("stop", "stopped");
  }
  if (command === "stop") {
    if (pending && observed.supervisor === "stopped") bootstrap.preflight(pending.previous, pending.next);
    else verifyBootstrap(current);
    if (["running", "loaded"].includes(observed.supervisor)) await transition("stop", "stopped");
    requireValid(observed.supervisor === "stopped");
    return result("stopped");
  }
  if (current) {
    store.verify(layout, current);
    if (!pending) verifyBootstrap(current);
    requireValid(observed.account && observed.state !== "absent");
  }
  if (command === "uninstall") {
    if (observed.supervisor === "running") await transition("stop", "stopped");
    if (observed.supervisor === "stopped") await transition("unregister", "absent");
    store.remove(layout, current, () => bootstrap.remove(current));
    return result("removed-state-retained");
  }
  if (!deploy) {
    requireValid(observed.state === "ready" && observed.supervisor !== "absent");
    if (command === "restart" && observed.supervisor === "running") await transition("stop", "stopped");
    if (["start", "restart"].includes(command) && observed.supervisor === "stopped") {
      requireValid(observed.state === "ready");
      store.verify(layout, current);
      await transition("start", "running");
    }
    if (observed.supervisor === "running" && command !== "status") await confirmRunning(current);
    return result(command === "verify" ? "verified" : observed.supervisor);
  }

  const next = parseServiceConfig(Buffer.from(JSON.stringify({
    version: 1, installationId: reservation.installationId, generation: release.generation,
    manifestSha256: release.manifestSha256, port: reservation.port,
    serviceUid: reservation.serviceUid, serviceGid: reservation.serviceGid,
  })));
  if (pending) requireValid(JSON.stringify(pending.next) === JSON.stringify(next));
  const same = current?.generation === next.generation;
  if (same) requireValid(current.manifestSha256 === next.manifestSha256);
  if (current && command === "install") requireValid(same);
  if (observed.state === "upgrade-required") requireValid(command === "upgrade" && !same);
  store.preflight(layout, next);
  const previous = pending?.previous ?? current;
  bootstrap.preflight(previous, next);
  if (dryRun && command === "upgrade" && priorRelease && !upgradeIntent) {
    requireValid(["running", "stopped"].includes(observed.supervisor));
    return { ...result("ready"), desiredState: observed.supervisor };
  }
  if (command === "preflight" || dryRun) return result("ready");

  // Publish configuration last. A verified but unselected generation can be
  // reused after interruption. Never restart an old binary after migration.
  store.stage(layout, next);
  if (!observed.account) {
    await platform.provision(layout, reservation);
    observed = check();
    requireValid(observed.account && observed.state === "absent");
  }
  if (observed.state === "absent") {
    requireValid(!current && observed.supervisor === "absent");
    await platform.initialize(layout, reservation);
    observed = check();
  }
  const resume = upgradeIntent ? upgradeIntent.desiredState === "running" :
    pending?.resume ?? (observed.supervisor === "running" && !same);
  if (current && !same && !pending) store.begin(layout, current, next, resume);
  if ((!same || upgradeIntent?.desiredState === "stopped") && observed.supervisor === "running") {
    await transition("stop", "stopped");
  }
  if (observed.state === "upgrade-required") {
    requireValid(command === "upgrade" && (observed.supervisor === "stopped" ||
      (!current && observed.supervisor === "absent")));
    await platform.migrate(layout, reservation);
    observed = check();
  }
  requireValid(observed.state === "ready");
  store.verify(layout, next);
  if (!same) {
    requireValid(observed.supervisor !== "running");
    bootstrap.install(previous, next);
  }
  verifyBootstrap(next);
  if (!same) store.select(layout, current, next);
  if (observed.supervisor === "absent") await transition("register", "stopped");
  if (resume && observed.supervisor === "stopped") {
    requireValid(observed.state === "ready");
    store.verify(layout, next);
    await transition("start", "running");
  }
  if (observed.supervisor === "running") await confirmRunning(next);
  if (upgradeIntent) requireValid(observed.supervisor === upgradeIntent.desiredState);
  if (pending || (current && !same)) store.finish(layout, next);
  return result(observed.supervisor);
}

export async function administer(args, context) {
  try {
    const { command, dryRun } = parse(args);
    const run = () => execute(command, dryRun, context);
    if (dryRun || ["status", "verify", "preflight"].includes(command)) return await run();
    return await context.store.exclusive(run);
  } catch {
    throw new Error("Service administration refused.");
  }
}

export async function runAdmin(args, context, write = console.log) {
  if (args.length === 1 && args[0] === "--help") {
    write(usage);
    return 0;
  }
  try {
    write(JSON.stringify(await administer(args, context)));
    return 0;
  } catch {
    write("Service administration refused.");
    return 1;
  }
}

if (import.meta.main) process.exitCode = await runAdmin(process.argv.slice(2));
