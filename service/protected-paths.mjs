import { createHash } from "node:crypto";
import {
  closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync,
} from "node:fs";
import { dirname, isAbsolute, normalize } from "node:path/posix";
import { validAccountId } from "./platform-layout.mjs";

function reject() {
  throw new Error("Protected filesystem object unavailable.");
}

function canonical(path) {
  return typeof path === "string" && isAbsolute(path) && normalize(path) === path &&
    (path === "/" || !path.endsWith("/")) && !path.includes("\0");
}

function sameObject(a, b) {
  return a.dev === b.dev && a.ino === b.ino && a.mode === b.mode &&
    a.uid === b.uid && a.gid === b.gid && a.nlink === b.nlink &&
    a.ctimeNs === b.ctimeNs && a.size === b.size;
}

export function assertProtectedMetadata(info, { directory, uid, privateObject }) {
  if ((uid !== 0 && !validAccountId(uid)) || typeof directory !== "boolean" ||
      typeof privateObject !== "boolean" || info.uid !== BigInt(uid) ||
      (directory ? !info.isDirectory() : !info.isFile() || info.nlink !== 1n)) {
    reject();
  }
  const mode = Number(info.mode & 0o7777n);
  if (privateObject) {
    if (mode !== (directory ? 0o700 : 0o600)) reject();
  } else if ((mode & 0o7022) !== 0 || (directory && !(mode & 0o100))) {
    reject();
  }
}

function checkChain(opened) {
  for (const { name, fd, before } of opened) {
    if (!sameObject(before, fstatSync(fd, { bigint: true })) ||
        !sameObject(before, lstatSync(name, { bigint: true }))) reject();
  }
}

function readBounded(fd, size, limit) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 256 * 1024 || size > BigInt(limit)) reject();
  const bytes = Buffer.alloc(Number(size) + 1);
  let offset = 0;
  while (offset < bytes.length) {
    const count = readSync(fd, bytes, offset, bytes.length - offset, offset);
    if (!count) break;
    offset += count;
  }
  if (BigInt(offset) !== size) reject();
  return bytes.subarray(0, offset);
}

function digestFile(fd, info, limit, mode, algorithm) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 160 * 1024 * 1024 ||
      info.size < 1n || info.size > BigInt(limit) || Number(info.mode & 0o7777n) !== mode) reject();
  if (!["sha256", "sha384"].includes(algorithm)) reject();
  const hash = createHash(algorithm);
  const chunk = Buffer.alloc(65536);
  let size = 0;
  while (true) {
    const count = readSync(fd, chunk, 0, chunk.length, size);
    if (!count) break;
    size += count;
    if (size > limit) reject();
    hash.update(chunk.subarray(0, count));
  }
  if (BigInt(size) !== info.size) reject();
  return { size, [algorithm]: hash.digest("hex") };
}

export function digestProtectedFile(path, policy, limit, mode, algorithm = "sha256") {
  if (limit === null || !Number.isInteger(mode)) reject();
  return inspect(path, policy, limit, mode, algorithm);
}

const databaseHeader = Symbol("databaseHeader");

// Inspect only the SQLite header before handing the protected name to SQLite.
// Never open/close a second descriptor while SQLite holds process-wide locks.
export function inspectDatabaseFile(path, policy) {
  return inspect(path, policy, databaseHeader);
}

// Low-level read-only primitive. The caller owns the trust boundary at anchor.
// Installed callers start at / with UID 0. No client input selects these options.
// A native ACL inspector must explicitly accept each *open descriptor*.
function inspect(path, { anchor = "/", installerUid = 0, privateRoot, serviceUid, inspectAcl }, limit, mode, algorithm) {
  const opened = [];
  try {
    if (!canonical(path) || !canonical(anchor) ||
        (path === anchor ? limit !== null : !path.startsWith(anchor === "/" ? "/" : anchor + "/")) ||
        (installerUid !== 0 && !validAccountId(installerUid)) ||
        typeof inspectAcl !== "function" || !constants.O_NOFOLLOW || !constants.O_DIRECTORY ||
        !constants.O_NONBLOCK) reject();
    if (privateRoot !== undefined && (!canonical(privateRoot) || !validAccountId(serviceUid) ||
        serviceUid === installerUid || !privateRoot.startsWith(anchor === "/" ? "/" : anchor + "/") ||
        privateRoot === anchor || (path !== privateRoot && !path.startsWith(privateRoot + "/")))) reject();

    const names = [path];
    while (names[0] !== anchor) {
      if (names.length >= 64) reject();
      names.unshift(dirname(names[0]));
    }
    let privateObject = false;
    for (const name of names) {
      if (name === privateRoot) privateObject = true;
      const directory = name !== path || limit === null;
      const before = lstatSync(name, { bigint: true });
      if (name === privateRoot && !directory) reject();
      assertProtectedMetadata(before, { directory, privateObject, uid: privateObject ? serviceUid : installerUid });
      if (realpathSync.native(name) !== name) reject();
      const fd = openSync(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK |
        (directory ? constants.O_DIRECTORY : 0));
      opened.push({ name, fd, before });
      if (!sameObject(before, fstatSync(fd, { bigint: true })) ||
          inspectAcl(fd, { ancestor: directory && !privateObject && name !== path }) !== true) reject();
    }

    // Recheck the entire chain after ACL inspection and before reading bytes.
    checkChain(opened);
    const leaf = opened.at(-1);
    if (limit === databaseHeader) {
      const header = Buffer.alloc(100);
      if ((leaf.before.mode & 0o7777n) !== 0o600n ||
          readSync(leaf.fd, header, 0, header.length, 0) !== header.length ||
          !header.subarray(0, 16).equals(Buffer.from("SQLite format 3\0")) ||
          header[18] !== 1 || header[19] !== 1) reject();
      checkChain(opened);
      return leaf.before;
    }
    const bytes = limit === null ? undefined : mode === undefined
      ? readBounded(leaf.fd, leaf.before.size, limit) : digestFile(leaf.fd, leaf.before, limit, mode, algorithm);
    checkChain(opened);
    return bytes;
  } catch {
    reject();
  } finally {
    for (const { fd } of opened) closeSync(fd);
  }
}

export function readProtectedMetadata(path, policy, limit) {
  if (limit === null) reject();
  return inspect(path, policy, limit);
}

export function verifyProtectedDirectory(path, policy) {
  inspect(path, policy, null);
}
