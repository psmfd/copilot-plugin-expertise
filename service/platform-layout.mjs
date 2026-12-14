import { join } from "node:path/posix";

const macRoot = "/Library/Application Support/Copilot Expertise";

// Targets are deployment metadata, not a substitute for identifying the host.
export function platformLayout(target, arch) {
  if (!["macos", "debian13"].includes(target) ||
      (arch !== "arm64" && !(target === "debian13" && arch === "x64"))) {
    throw new Error("Unsupported installation target.");
  }
  const mac = target === "macos";
  const config = mac ? join(macRoot, "config") : "/etc/copilot-expertise";
  const runtime = mac ? join(macRoot, "runtime") : "/usr/local/lib/copilot-expertise";
  const state = mac ? join(macRoot, "state") : "/var/lib/copilot-expertise";
  return Object.freeze({
    target, arch, account: mac ? "_copilotexpertise" : "copilot-expertise",
    runtime, generations: join(runtime, "generations"),
    configuration: join(config, "service-config.json"),
    descriptor: join(mac ? macRoot : config, "service.json"),
    state, database: join(state, "database/expertise.sqlite"),
    key: join(state, "identity/service.key"), certificate: join(state, "identity/service.crt"),
    temporary: join(state, "temporary"),
    supervisor: mac ? "/Library/LaunchDaemons/io.github.psmfd.copilot-expertise.plist"
      : "/etc/systemd/system/copilot-expertise.service",
  });
}

export function validAccountId(id) {
  return Number.isInteger(id) && id > 0 && id < 0xffffffff;
}

// The trusted supervisor/launcher must resolve the named account independently.
// Never infer the account from the current process, HOME or a client request.
export function assertServiceIdentity(layout, configured, account, current) {
  if (!account || !current || account.name !== layout.account || account.nonLogin !== true ||
      !validAccountId(account.uid) || !validAccountId(account.gid) ||
      configured.serviceUid !== account.uid || configured.serviceGid !== account.gid ||
      current.uid !== account.uid || current.euid !== account.uid ||
      current.gid !== account.gid || current.egid !== account.gid ||
      !Array.isArray(current.groups) || Array.from(current.groups).some((gid) => gid !== account.gid)) {
    throw new Error("Invalid service identity.");
  }
}
