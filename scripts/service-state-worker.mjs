// Installed operator bundle only. The native platform bridge drops all
// privileges before entering this module. No administrative routes.
import { spawnSync } from "node:child_process";
import { validGeneration } from "../service/installation-manifest.mjs";
import { basename, dirname, join } from "node:path";
import { mkdirSync, readdirSync, writeFileSync, unlinkSync } from "node:fs";
import { assertServiceIdentity, platformLayout } from "../service/platform-layout.mjs";
import { validInstallationId } from "../service/service-config.mjs";
import { verifyProtectedDirectory } from "../service/protected-paths.mjs";
import { offlineState } from "./service-admin-state.mjs";

export function descriptorAcl(program) {
  return (fd, { ancestor }) => {
    const result = spawnSync(program, [ancestor ? "--ancestor" : "--acl"], {
      cwd: "/", env: { LC_ALL: "C" }, timeout: 3000, killSignal: "SIGKILL",
      stdio: ["ignore", "ignore", "ignore", fd],
    });
    return !result.error && result.status === 0;
  };
}

export function initializePrivateTree(layout, policy) {
  if (!process.getuid() || process.getuid() !== process.geteuid() || process.getuid() !== policy.serviceUid) {
    throw new Error("Invalid state owner.");
  }
  verifyProtectedDirectory(layout.state, policy);
  if (readdirSync(layout.state).length) throw new Error("Occupied service state.");
  for (const path of [dirname(layout.database), dirname(layout.key), layout.temporary]) {
    mkdirSync(path, { mode: 0o700 });
    verifyProtectedDirectory(path, policy);
  }
  const config = join(layout.temporary, "certificate.cnf");
  writeFileSync(config, "[req]\ndistinguished_name=dn\nx509_extensions=server\n[dn]\n[server]\n" +
    "basicConstraints=critical,CA:FALSE\nsubjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n",
  { flag: "wx", mode: 0o600 });
  const result = spawnSync("/usr/bin/openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-days", "365", "-subj", "/CN=localhost", "-config", config, "-keyout", layout.key,
    "-out", layout.certificate], { cwd: "/", env: { LC_ALL: "C" }, stdio: "ignore", timeout: 30000 });
  unlinkSync(config);
  if (result.status !== 0 || result.error) throw new Error("Identity initialization failed.");
}

if (import.meta.main) {
  try {
    const [operation, uid, gid, installationId] = process.argv.slice(2);
    if (process.argv.length !== 6 || !validInstallationId(installationId)) throw new Error();
    const layout = platformLayout(process.platform === "darwin" ? "macos" : "debian13", process.arch);
    const serviceUid = Number(uid);
    const serviceGid = Number(gid);
    assertServiceIdentity(layout, { serviceUid, serviceGid }, {
      name: layout.account, uid: serviceUid, gid: serviceGid, nonLogin: true,
    }, { uid: process.getuid(), euid: process.geteuid(), gid: process.getgid(), egid: process.getegid(),
      groups: process.getgroups() });
    const generation = basename(dirname(dirname(dirname(process.execPath))));
    const operator = join(layout.runtime, "releases", generation, "operator");
    if (!validGeneration(generation) || process.execPath !== join(operator, "bin/node") ||
      process.argv[1] !== join(operator, "scripts/service-state-worker.mjs")) throw new Error();
    process.umask(0o077);
    const policy = { privateRoot: layout.state, serviceUid,
      inspectAcl: descriptorAcl(join(operator, "platform")) };
    if (operation === "initialize") initializePrivateTree(layout, policy);
    console.log(offlineState(layout, policy, installationId, operation));
  } catch {
    console.error("Service state operation refused.");
    process.exitCode = 1;
  }
}
