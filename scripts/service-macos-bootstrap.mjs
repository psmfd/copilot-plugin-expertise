import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { basename, join } from "node:path";
import { validDigest } from "../service/installation-manifest.mjs";
import { platformLayout, validAccountId } from "../service/platform-layout.mjs";
import { digestProtectedFile, verifyProtectedDirectory } from "../service/protected-paths.mjs";

const limit = 4 * 1024 * 1024;
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function check(ok) {
  if (!ok) throw new Error("Unverified service bootstrap.");
}

// A protected caller supplies authenticated pins indexed by BOTH generation
// and manifest digest. Source bytes are untrusted. Never derive release trust
// from an installed executable, its directory or an accompanying checksum.
function inventory(layout, config, releaseFor) {
  const { generation, manifestSha256, serviceUid, serviceGid } = config;
  const { pins, files } = releaseFor(generation, manifestSha256);
  check(validAccountId(serviceUid) && validAccountId(serviceGid) && validDigest(pins.launcher));
  const binding = Buffer.alloc(72);
  binding.writeUInt32BE(serviceUid);
  binding.writeUInt32BE(serviceGid, 4);
  binding.write(pins.launcher, 8, "ascii");
  const members = [
    ["launcher", join(layout.runtime, "launcher"), 0o555, pins.launcher],
    ["binding", join(layout.runtime, "identity.binding"), 0o444, hash(binding)],
    ["identity", join(layout.runtime, "identity"), 0o555, pins.identity],
    ["definition", layout.supervisor, 0o444, pins.definition],
  ];
  return members.filter(([key]) => layout.target === "macos" || key === "launcher" || key === "definition")
    .map(([key, path, mode, pin]) => {
      check(validDigest(pin));
      return { path, mode, pin, source: () => {
        const data = key === "binding" ? binding : files[key];
        check(Buffer.isBuffer(data) && data.length > 0 && data.length <= limit && hash(data) === pin);
        return data;
      } };
    });
}

// Only tests may redirect the root, and never in a privileged process.
export function macBootstrap(options) {
  return platformBootstrap("macos", "arm64", options);
}

export function platformBootstrap(target, arch, { releaseFor, inspectAcl, writer, writerPin, fixture }) {
  const layout = platformLayout(target, arch);
  const uid = process.getuid();
  check(uid === process.geteuid() && (fixture ? uid !== 0 :
    uid === 0 && process.platform === (target === "macos" ? "darwin" : "linux") && process.arch === arch));
  const anchor = fixture ? fixture.anchor : "/";
  const policy = { anchor, installerUid: uid, inspectAcl };
  function verifyWriter() {
    if (!fixture) check(validDigest(writerPin) &&
      digestProtectedFile(writer, policy, limit, 0o555).sha256 === writerPin);
  }
  function observed(entry) {
    let path = anchor;
    for (const part of entry.path.slice(1).split("/")) {
      const child = join(path, part);
      const info = lstatSync(child, { throwIfNoEntry: false });
      if (!info) {
        verifyProtectedDirectory(path, policy);
        return null;
      }
      check(!info.isSymbolicLink());
      path = child;
    }
    return digestProtectedFile(path, policy, limit, entry.mode).sha256;
  }
  function change(entry, old, remove) {
    const data = remove ? null : entry.source();
    const expected = remove ? null : entry.pin;
    check(observed(entry) === old);
    if (fixture) {
      fixture.change(join(anchor, entry.path), entry.mode, data);
    } else {
      verifyWriter();
      const result = spawnSync(writer, [basename(entry.path), old ?? "-", expected ?? "-"], {
        cwd: "/", env: { LC_ALL: "C" }, input: data ?? Buffer.alloc(0),
        stdio: ["pipe", "ignore", "ignore"], timeout: 15000, killSignal: "SIGKILL",
      });
      check(!result.error && result.status === 0);
    }
    check(observed(entry) === expected);
  }
  const entries = config => inventory(layout, config, releaseFor);
  function verify(config) {
    for (const entry of entries(config)) check(observed(entry) === entry.pin);
    return true;
  }
  function plan(previous, next) {
    verifyWriter();
    const prior = previous && entries(previous);
    return entries(next).map((entry, index) => {
      entry.source();
      const old = observed(entry);
      check(old === entry.pin || old === (prior ? prior[index].pin : null));
      return { entry, old };
    });
  }
  function install(previous, next) {
    for (const { entry, old } of plan(previous, next)) {
      if (old !== entry.pin) change(entry, old, false);
    }
    verify(next);
  }
  function remove(config) {
    const members = entries(config).reverse();
    for (const entry of members) {
      const old = observed(entry);
      check(old === null || old === entry.pin);
    }
    for (const entry of members) {
      if (observed(entry) !== null) change(entry, entry.pin, true);
    }
  }
  return Object.freeze({ verify, preflight: plan, install, remove });
}
