// Installed operator bundle only. The native platform bridge drops all
// privileges before entering this module. No administrative routes.
import { X509Certificate } from "node:crypto";
import { connect } from "node:tls";
import { setTimeout as delay } from "node:timers/promises";
import { spawnSync } from "node:child_process";
import { exactKeys, parseMetadata, validDigest, validGeneration } from "../service/installation-manifest.mjs";
import { basename, dirname, join } from "node:path";
import { mkdirSync, readdirSync, writeFileSync, unlinkSync } from "node:fs";
import { assertServiceIdentity, platformLayout } from "../service/platform-layout.mjs";
import { parseServiceConfig, validInstallationId } from "../service/service-config.mjs";
import { readProtectedMetadata, verifyProtectedDirectory } from "../service/protected-paths.mjs";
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

// Only the verified worker uses this probe. No SQLite access, credential,
// HTTP request or application data is needed while the service is running.
function handshake(port, cert, instance, timeout) {
  const protocol = "expertise-" + instance;
  const pin = new X509Certificate(cert).raw;
  return new Promise((resolve, reject) => {
    const socket = connect({ host: "127.0.0.1", port, servername: "localhost",
      ca: cert, rejectUnauthorized: true, minVersion: "TLSv1.2", ALPNProtocols: [protocol] });
    const timer = setTimeout(() => socket.destroy(), timeout);
    socket.once("secureConnect", () => {
      if (socket.alpnProtocol === protocol && socket.getPeerCertificate().raw?.equals(pin)) resolve();
      else reject(new Error("Wrong readiness identity."));
      socket.destroy();
    });
    socket.once("error", reject);
    socket.once("close", () => {
      clearTimeout(timer);
      reject(new Error("Readiness connection closed."));
    });
  });
}

export async function probeReadiness(layout, policy, config, timeout = 30000) {
  const deadline = performance.now() + timeout;
  const cert = readProtectedMetadata(layout.certificate, policy, 65536);
  const read = () => readProtectedMetadata(join(layout.temporary, "ready.json"), policy, 4096);
  while (performance.now() < deadline) {
    try {
      const bytes = read();
      const record = parseMetadata(bytes, 4096);
      const fields = ["installationId", "generation", "manifestSha256", "port"];
      if (exactKeys(record, [...fields, "pid", "instance"]) &&
          fields.every(key => record[key] === config[key]) && validDigest(record.instance) &&
          Number.isSafeInteger(record.pid) && record.pid > 0) {
        await handshake(config.port, cert, record.instance, Math.min(2000, deadline - performance.now()));
        if (bytes.equals(read()) && performance.now() < deadline) return record.pid;
      }
    } catch { /* A stale record can remain until the next listener binds. */ }
    await delay(100);
  }
  throw new Error("Service readiness unconfirmed.");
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
    if (operation === "ready") {
      const config = parseServiceConfig(readProtectedMetadata(layout.configuration, { inspectAcl: policy.inspectAcl }, 16384));
      if (config.installationId !== installationId || config.serviceUid !== serviceUid ||
          config.serviceGid !== serviceGid) throw new Error();
      console.log(await probeReadiness(layout, policy, config));
    } else {
      console.log(offlineState(layout, policy, installationId, operation));
    }
  } catch {
    console.error("Service state operation refused.");
    process.exitCode = 1;
  }
}
