import { spawnSync } from "node:child_process";
import { platformLayout, validAccountId } from "../service/platform-layout.mjs";
import { validInstallationId } from "../service/service-config.mjs";

// Name, primary group and shell are fixed by policy. The trusted installer
// reserves both IDs independently and serializes provisioning. Never modify
// a pre-existing record or silently adopt a partial user/group pair.
export function accountPlan(target, arch, reservation) {
  const { account } = platformLayout(target, arch);
  const { serviceUid, serviceGid, installationId } = reservation;
  if (!validAccountId(serviceUid) || !validAccountId(serviceGid) || !validInstallationId(installationId)) {
    throw new Error("Invalid account reservation.");
  }
  const uid = String(serviceUid);
  const gid = String(serviceGid);
  if (target === "debian13") {
    return [
      ["/usr/sbin/groupadd", "--system", "--gid", gid, account],
      ["/usr/sbin/useradd", "--system", "--uid", uid, "--gid", gid, "--no-create-home",
        "--home-dir", "/nonexistent", "--shell", "/usr/sbin/nologin", "--no-user-group", account],
    ];
  }
  const group = "/Groups/" + account;
  const user = "/Users/" + account;
  return [
    [group], [group, "PrimaryGroupID", gid], [group, "Password", "*"],
    [user], [user, "UserShell", "/usr/bin/false"], [user, "Password", "*"],
    [user, "NFSHomeDirectory", "/var/empty"], [user, "IsHidden", "1"],
    [user, "PrimaryGroupID", gid], [user, "UniqueID", uid],
  ].map(args => ["/usr/bin/dscl", ".", "-create", ...args]);
}

// The OS directory provider must check both local and effective account
// databases, returning null only if both names and both numbers are free.
export function provisionAccount(target, arch, reservation, lookup, resumeGroup, recordGroup) {
  const layout = platformLayout(target, arch);
  const plan = accountPlan(target, arch, reservation);
  if (process.getuid() !== 0 || process.geteuid() !== 0 || process.arch !== arch ||
      process.platform !== (target === "macos" ? "darwin" : "linux") ||
      lookup(layout, reservation) !== (resumeGroup ? "group" : null)) throw new Error("Account provisioning refused.");
  const groupSteps = target === "macos" ? 3 : 1;
  for (let index = resumeGroup ? groupSteps : 0; index < plan.length; index++) {
    const [exe, ...args] = plan[index];
    const result = spawnSync(exe, args, {
      cwd: "/", env: { LC_ALL: "C", PATH: "/usr/sbin:/usr/bin:/sbin:/bin" },
      stdio: "ignore", timeout: 15000, killSignal: "SIGKILL",
    });
    if (result.status !== 0 || result.error) throw new Error("Account provisioning incomplete.");
    if (index + 1 === groupSteps) recordGroup();
  }
  const account = lookup(layout, reservation);
  if (account?.name !== layout.account || account.uid !== reservation.serviceUid ||
      account.gid !== reservation.serviceGid || account.dedicated !== true ||
      account.nonLogin !== true || account.installationId !== reservation.installationId) {
    throw new Error("Account verification failed.");
  }
  return account;
}
