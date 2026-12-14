import { join } from "node:path/posix";
import { assertServiceIdentity, platformLayout, validAccountId } from "./platform-layout.mjs";
import {
  exactKeys, manifestLimit, parseMetadata, validDigest, validGeneration, verifyInstallationManifest,
} from "./installation-manifest.mjs";
import { readProtectedMetadata, verifyProtectedDirectory } from "./protected-paths.mjs";

const configLimit = 16 * 1024;

export function validInstallationId(value) {
  return typeof value === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);
}

export function parseServiceConfig(bytes) {
  const data = parseMetadata(bytes, configLimit);
  if (!exactKeys(data, ["version", "installationId", "generation", "manifestSha256", "port",
    "serviceUid", "serviceGid"]) || data.version !== 1 ||
    !validInstallationId(data.installationId) ||
    !validGeneration(data.generation) || data.generation.startsWith("synthetic-") || !validDigest(data.manifestSha256) ||
    !Number.isInteger(data.port) || data.port < 1024 || data.port > 65535 ||
    !validAccountId(data.serviceUid) || !validAccountId(data.serviceGid)) {
    throw new Error("Invalid protected service configuration.");
  }
  return Object.freeze(data);
}

// Installer-controlled inputs only. The platform must obtain account and
// inspectAcl independently. No workspace, environment or synthetic overrides.
export function loadServiceConfig(inputs) {
  if (!exactKeys(inputs, ["target", "account", "inspectAcl"]) || typeof inputs.inspectAcl !== "function") {
    throw new Error("Invalid service bootstrap inputs.");
  }
  const { target, account, inspectAcl } = inputs;
  if (process.platform !== (target === "macos" ? "darwin" : "linux")) {
    throw new Error("Installation target mismatch.");
  }
  const layout = platformLayout(target, process.arch);
  const policy = { inspectAcl };
  const config = parseServiceConfig(readProtectedMetadata(layout.configuration, policy, configLimit));
  assertServiceIdentity(layout, config, account, {
    uid: process.getuid(), euid: process.geteuid(), gid: process.getgid(), egid: process.getegid(),
    groups: process.getgroups(),
  });
  const manifestPath = join(layout.generations, config.generation, "manifest.json");
  const manifest = verifyInstallationManifest(readProtectedMetadata(manifestPath, policy, manifestLimit),
    layout, config);
  verifyProtectedDirectory(layout.state, {
    ...policy, privateRoot: layout.state, serviceUid: config.serviceUid,
  });
  return Object.freeze({ layout, config, manifest });
}
