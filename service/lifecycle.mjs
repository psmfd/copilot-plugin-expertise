import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomBytes, createPrivateKey, X509Certificate } from "node:crypto";
import { createSecureContext } from "node:tls";
import { createCompanionService } from "./companion.mjs";
import { openDatabase } from "./database.mjs";
import { readProtectedMetadata, verifyProtectedDirectory } from "./protected-paths.mjs";

function reject() {
  throw new Error("Service startup refused.");
}

export function readServiceIdentity(layout, policy, installationId, offlineRemoval = false) {
  const cert = readProtectedMetadata(layout.certificate, policy, 65536);
  const key = readProtectedMetadata(layout.key, policy, 16384);
  try {
    const leaf = new X509Certificate(cert);
    const now = Date.now();
    if (leaf.ca || leaf.checkHost("localhost", { wildcards: false }) !== "localhost" ||
        !(leaf.validFromDate.getTime() <= now && (offlineRemoval || now < leaf.validToDate.getTime())) ||
        !leaf.checkPrivateKey(createPrivateKey(key))) reject();
    createSecureContext({ cert, key, minVersion: "TLSv1.2" });
    return {
      tls: { cert, key },
      identity: { installationId, certificateSha256: createHash("sha256").update(leaf.raw).digest("hex") },
    };
  } catch {
    key.fill(0);
    reject();
  }
}

// Internal composition for a verified installation. No credential input or
// host selection. Synthetic M2 enrollment remains in its own harness.
export async function startLifecycle(layout, config, policy) {
  let db;
  let listening;
  let key;
  try {
    if (Object.hasOwn(config, "host") || !Number.isInteger(config.port) ||
        config.port < 1024 || config.port > 65535) reject();
    verifyProtectedDirectory(layout.temporary, policy);
    const { tls, identity } = readServiceIdentity(layout, policy, config.installationId);
    key = tls.key;
    db = openDatabase(layout.database, policy, identity);
    // An ephemeral ALPN value binds the private record to this listener,
    // including after a crash, a PID reuse or a restart on the same port.
    const instance = randomBytes(32).toString("hex");
    const server = createCompanionService({ db, credentialRecords: [], tls: { ...tls, instance } });
    await server.listen(config.port);
    listening = server;
    const { installationId, generation, manifestSha256, port } = config;
    const record = { installationId, generation, manifestSha256, port, pid: process.pid, instance };
    const temporary = join(layout.temporary, ".ready-" + randomBytes(16).toString("hex"));
    writeFileSync(temporary, JSON.stringify(record), { flag: "wx", mode: 0o600 });
    renameSync(temporary, join(layout.temporary, "ready.json"));
    let stopping;
    return Object.freeze({
      port: config.port,
      close() {
        stopping ??= server.close().finally(() => db.close());
        return stopping;
      },
    });
  } catch {
    try { await listening?.close(); } finally { db?.close(); }
    reject();
  } finally {
    key?.fill(0);
  }
}

export function superviseShutdown(service, signals = process) {
  let stopping;
  function stop() {
    stopping ??= service.close().finally(() => {
      signals.off("SIGINT", stop);
      signals.off("SIGTERM", stop);
    });
    return stopping;
  }
  signals.on("SIGINT", stop);
  signals.on("SIGTERM", stop);
  return stop;
}
