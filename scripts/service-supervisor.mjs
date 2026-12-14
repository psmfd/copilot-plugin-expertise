import { spawnSync } from "node:child_process";
import { platformLayout } from "../service/platform-layout.mjs";

const label = "io.github.psmfd.copilot-expertise";
const unit = "copilot-expertise.service";

// The platform installer writes and verifies the definition first. A stopped
// installation stays disabled until the explicit start operation.
export function supervisorPlan(target, arch, operation) {
  const layout = platformLayout(target, arch);
  const mac = target === "macos";
  const domain = "system/" + label;
  const actions = mac ? {
    register: [["disable", domain]],
    start: [["enable", domain], ["bootstrap", "system", layout.supervisor]],
    "disable-only": [["disable", domain]],
    stop: [["disable", domain], ["bootout", domain]],
    unregister: [["disable", domain]],
  } : {
    register: [["daemon-reload"], ["disable", unit]],
    start: [["daemon-reload"], ["enable", "--now", unit]],
    stop: [["disable", "--now", unit]],
    "reset-failed": [["disable", unit], ["reset-failed", unit], ["stop", unit]],
    unregister: [["disable", unit], ["daemon-reload"]],
  };
  if (!Object.hasOwn(actions, operation)) throw new Error("Unsupported supervisor operation.");
  return actions[operation].map(args => mac ? ["/bin/launchctl", ...args]
    : ["/usr/bin/systemctl", "--system", "--no-ask-password", ...args]);
}

// The trusted installer supplies the definition verifier and checks the
// observed service state after the command. No shell, inherited environment,
// PID files, adapter endpoints or captured platform diagnostics.
export function controlSupervisor(target, arch, operation, verifyDefinition, bootstrap, selection) {
  const layout = platformLayout(target, arch);
  if (process.getuid() !== 0 || arch !== process.arch ||
      process.platform !== (target === "macos" ? "darwin" : "linux")) {
    throw new Error("System supervisor unavailable.");
  }
  for (const [executable, ...args] of supervisorPlan(target, arch, operation)) {
    if (["register", "start"].includes(operation) &&
        bootstrap?.verify(selection) !== true) throw new Error("Unverified launch bootstrap.");
    if (verifyDefinition(layout) !== true) throw new Error("Unverified supervisor definition.");
    const result = spawnSync(executable, args, {
      cwd: "/", env: { LC_ALL: "C" }, stdio: "ignore", timeout: 20000, killSignal: "SIGKILL",
    });
    if (result.error || result.status !== 0) throw new Error("System supervisor operation failed.");
  }
}

// Recognize specific incomplete transitions only for a registered job. Never
// interpret an unavailable system domain as evidence that a unit is absent.
export function observeSupervisor(layout, registered, query, onRunning = () => {}) {
  return inspectSupervisor(layout, registered, query, onRunning, false);
}

// Only the independent verifier calls this after checking the protected
// registration receipt and definition. KeepAlive can leave a job loaded
// between processes. Loaded is sufficient for bootout, never for readiness.
export function observeRegisteredForStop(layout, query) {
  return inspectSupervisor(layout, true, query, () => {}, true);
}

function inspectSupervisor(layout, registered, query, onRunning, forStop) {
  const unclear = () => { throw new Error("Unknown service state."); };
  if (layout.target === "macos") {
    const report = query("/bin/launchctl", ["print", "system/" + label]);
    if (report.status === 0) {
      const paths = report.stdout.split("\n").map(line => line.trim()).filter(line => line.startsWith("path = "));
      if (!registered || !paths.includes("path = " + layout.supervisor)) unclear();
      if (forStop) {
        if (paths.length !== 1) unclear();
        return "loaded";
      }
      const pid = /^\s*pid = ([1-9]\d*)\s*$/m.exec(report.stdout);
      if (!pid || !/^\s*state = running\s*$/m.test(report.stdout)) unclear();
      onRunning(Number(pid[1]));
      return "running";
    }
    if (report.status !== 113 || !report.stderr.includes('Could not find service "' + label + '"')) unclear();
    const overrides = query("/bin/launchctl", ["print-disabled", "system"]);
    if (overrides.status !== 0 || !overrides.stdout.includes("disabled services")) unclear();
    const entry = overrides.stdout.split("\n").find(line => line.includes('"' + label + '"'));
    if (registered && entry && /=>\s*enabled\s*$/.test(entry)) return "enabled-unloaded";
    if (entry ? !/=>\s*disabled\s*$/.test(entry) : registered) unclear();
  } else {
    const report = query("/usr/bin/systemctl", ["--system", "--no-ask-password", "show", unit,
      "--property=LoadState,ActiveState,SubState,MainPID,FragmentPath,UnitFileState"]);
    if (report.status !== 0) unclear();
    const fields = Object.fromEntries(report.stdout.trim().split("\n").map(line => line.split("=")));
    if (fields.LoadState === "loaded") {
      if (fields.FragmentPath !== layout.supervisor) unclear();
      if (fields.ActiveState === "active" && fields.SubState === "running" && registered &&
        fields.UnitFileState === "enabled" && /^[1-9]\d*$/.test(fields.MainPID)) {
        onRunning(Number(fields.MainPID));
        return "running";
      }
      if (registered && ["enabled", "disabled"].includes(fields.UnitFileState)) {
        if (fields.ActiveState === "activating" && fields.SubState === "auto-restart" &&
            fields.MainPID === "0") return "auto-restart";
        if (fields.ActiveState === "failed" && fields.MainPID === "0") return "failed";
        if (fields.ActiveState === "active" && fields.SubState === "running" &&
            fields.UnitFileState === "disabled" && /^[1-9]\d*$/.test(fields.MainPID)) return "disabled-running";
        if (fields.ActiveState === "inactive" && fields.MainPID === "0" &&
            fields.UnitFileState === "enabled") return "enabled-unloaded";
      }
      if (fields.UnitFileState !== "disabled") unclear();
    } else if (fields.LoadState !== "not-found" || registered) unclear();
    if (fields.ActiveState !== "inactive" || fields.MainPID !== "0") unclear();
  }
  return registered ? "stopped" : "absent";
}
