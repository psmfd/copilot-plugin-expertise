import {
  chmodSync, constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { exactKeys, parseMetadata } from "../service/installation-manifest.mjs";
import { readProtectedMetadata, verifyProtectedDirectory } from "../service/protected-paths.mjs";
import { runtimeMetadata, runtimePaths, verifyRuntime } from "../service/runtime-verification.mjs";
import { parseServiceConfig } from "../service/service-config.mjs";

function requireValid(condition) {
  if (!condition) throw new Error("Invalid administration storage.");
}

function exists(path) {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

// Unprivileged qualification backend. No elevated path-based writes.
// A privileged backend must anchor writes to native directory handles.
export function localAdminFiles({ anchor, inspectAcl, publicKey, source, sourcePolicy }) {
  const policy = { anchor, installerUid: process.getuid(), inspectAcl };
  function checkRoot() {
    requireValid(policy.installerUid !== 0 && (lstatSync(anchor).mode & 0o7777) === 0o700);
    verifyProtectedDirectory(anchor, policy);
  }

  function directory(path, create = false) {
    checkRoot();
    const suffix = relative(anchor, path);
    requireValid(suffix && !suffix.startsWith("..") && join(anchor, suffix) === path);
    let parent = anchor;
    for (const component of suffix.split(sep)) {
      const child = join(parent, component);
      if (!exists(child)) {
        if (!create) return false;
        verifyProtectedDirectory(parent, policy);
        mkdirSync(child, { mode: 0o700 });
      }
      verifyProtectedDirectory(child, policy);
      parent = child;
    }
    return true;
  }

  function locations(layout) {
    return { config: join(anchor, layout.configuration), generations: join(anchor, layout.generations) };
  }

  function current(layout) {
    const { config, generations } = locations(layout);
    directory(generations);
    if (!directory(dirname(config)) || !exists(config)) return null;
    return parseServiceConfig(readProtectedMetadata(config, policy, 16384));
  }

  function verify(layout, config) {
    const path = join(locations(layout).generations, config.generation);
    verifyRuntime(path, layout, { ...config, publicKey }, policy);
    return path;
  }

  function preflight(layout, next) {
    const { generations, config } = locations(layout);
    directory(dirname(config));
    const present = directory(generations);
    verifyRuntime(source, layout, { ...next, publicKey }, sourcePolicy);
    const destination = join(generations, next.generation);
    if (present && exists(destination)) verify(layout, next);
  }

  function stage(layout, next) {
    preflight(layout, next);
    const { generations } = locations(layout);
    directory(generations, true);
    const destination = join(generations, next.generation);
    if (exists(destination)) return verify(layout, next);
    const temp = mkdtempSync(join(generations, ".stage-"));
    try {
      for (const path of [...runtimePaths, ...runtimeMetadata]) {
        const dest = join(temp, path);
        directory(dirname(dest), true);
        copyFileSync(join(source, path), dest, constants.COPYFILE_EXCL);
        chmodSync(dest, path === "bin/node" ? 0o555 : 0o444);
      }
      verifyRuntime(temp, layout, { ...next, publicKey }, policy);
      verifyProtectedDirectory(generations, policy);
      requireValid(!exists(destination));
      renameSync(temp, destination);
    } finally {
      if (exists(temp)) rmSync(temp, { recursive: true });
    }
    return verify(layout, next);
  }

  function sameSelection(layout, expected) {
    requireValid(JSON.stringify(current(layout)) === JSON.stringify(expected));
  }

  function discard(layout, record) {
    const root = verify(layout, record);
    // Delete only the checked allowlist. Never recursively delete installed trees.
    const dirs = new Set();
    for (const name of [...runtimePaths, ...runtimeMetadata]) {
      const path = join(root, name);
      unlinkSync(path);
      for (let parent = dirname(path); parent !== root; parent = dirname(parent)) dirs.add(parent);
    }
    for (const path of [...dirs].sort((a, b) => b.length - a.length)) rmdirSync(path);
    rmdirSync(root);
  }

  function select(layout, previous, next) {
    const { config } = locations(layout);
    directory(dirname(config), true);
    const temp = config + "." + randomUUID();
    try {
      writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: "wx", flush: true });
      const staged = parseServiceConfig(readProtectedMetadata(temp, policy, 16384));
      requireValid(JSON.stringify(staged) === JSON.stringify(next));
      verify(layout, staged);
      sameSelection(layout, previous);
      renameSync(temp, config);
    } finally {
      if (exists(temp)) unlinkSync(temp);
    }
    sameSelection(layout, next);
  }

  function pending(layout) {
    const path = locations(layout).config + ".upgrade";
    if (!directory(dirname(path)) || !exists(path)) return null;
    const record = parseMetadata(readProtectedMetadata(path, policy, 16384), 16384);
    requireValid(exactKeys(record, ["previous", "next", "resume"]) && typeof record.resume === "boolean");
    for (const config of [record.previous, record.next]) parseServiceConfig(Buffer.from(JSON.stringify(config)));
    requireValid(record.previous.generation !== record.next.generation);
    return record;
  }

  function begin(layout, previous, next, resume) {
    sameSelection(layout, previous);
    const path = locations(layout).config + ".upgrade";
    const bytes = JSON.stringify({ previous, next, resume });
    writeFileSync(path, bytes, { mode: 0o600, flag: "wx", flush: true });
    requireValid(JSON.stringify(pending(layout)) === bytes);
  }

  function finish(layout, next) {
    const record = pending(layout);
    requireValid(record && JSON.stringify(record.next) === JSON.stringify(next));
    sameSelection(layout, next);
    verify(layout, next);
    const old = join(locations(layout).generations, record.previous.generation);
    if (exists(old)) discard(layout, record.previous);
    unlinkSync(locations(layout).config + ".upgrade");
  }

  function removing(layout) {
    const path = locations(layout).config + ".removing";
    if (!directory(dirname(path)) || !exists(path)) return null;
    return parseServiceConfig(readProtectedMetadata(path, policy, 16384));
  }

  function remove(layout, record, removeBootstrap) {
    const { config, generations } = locations(layout);
    const marker = config + ".removing";
    if (!exists(marker)) {
      sameSelection(layout, record);
      verify(layout, record);
      renameSync(config, marker);
    }
    requireValid(!exists(config) && JSON.stringify(removing(layout)) === JSON.stringify(record));
    removeBootstrap();
    if (exists(join(generations, record.generation))) discard(layout, record);
    unlinkSync(marker);
  }

  async function exclusive(action) {
    checkRoot();
    const lock = join(anchor, ".admin-lock");
    mkdirSync(lock, { mode: 0o700 });
    try {
      return await action();
    } finally {
      rmdirSync(lock);
    }
  }

  function retired(layout, record) {
    const { generations } = locations(layout);
    return directory(generations) && !exists(join(generations, record.generation)) &&
      !exists(join(generations, ".retiring-" + record.generation));
  }
  return Object.freeze({ retired, exclusive, current, verify, preflight, stage, select, remove, removing, pending, begin, finish });
}
