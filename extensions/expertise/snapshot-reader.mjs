import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { access, lstat, open, readFile, readdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const standalonePublication = join(packageRoot, "published");
const modulePath = fileURLToPath(import.meta.url);
const sqlite = "/usr/bin/sqlite3";
const exec = promisify(execFile);
const hash = /^[a-f0-9]{64}$/;
const applicationId = 1163415635;
const pilotApplicationId = 1163415636;
const pilotDigest = "com.psmfd.expertise-snapshot.sha256";
const xattr = "/usr/bin/xattr";
const macosPolicy = `
  (version 1)
  (allow default)
  (deny file-write*)
  (deny network*)
  (deny file-read-data)
  (allow file-read-data
    (literal (param "SNAPSHOT")) (literal "/") (literal "/dev/null")
    (subpath "/System") (subpath "/usr/bin") (subpath "/usr/lib")
    (subpath "/usr/share") (subpath "/private/var/db/dyld"))
`;

async function operatorPath(path, directory, mode, gid) {
  if (process.getuid() === 0) throw new Error("Reader must use an unprivileged account.");
  const leaf = await lstat(path);
  if (!(directory ? leaf.isDirectory() : leaf.isFile()) || (!directory && leaf.nlink !== 1) ||
      (mode !== undefined && (leaf.mode & 0o777) !== mode) ||
      (gid !== undefined && leaf.gid !== gid)) {
    throw new Error("Unexpected snapshot path type, permissions, or group.");
  }
  for (let current = path; ; current = dirname(current)) {
    const info = current === path ? leaf : await lstat(current);
    const sharedTemp = current !== path && info.isDirectory() && !!(info.mode & 0o1000);
    if (info.uid !== 0 || (current !== path && !info.isDirectory()) ||
        (!sharedTemp && (info.mode & 0o022))) {
      throw new Error("Path is outside the operator ownership boundary.");
    }
    if (!sharedTemp) {
      let writable = true;
      try {
        await access(current, constants.W_OK);
      } catch (error) {
        if (!["EACCES", "EPERM", "EROFS"].includes(error.code)) throw error;
        writable = false;
      }
      if (writable) throw new Error("Reader has write access to an operator path.");
    }
    if (dirname(current) === current) break;
  }
  return leaf;
}

async function sameFile(path, before) {
  const after = await lstat(path);
  if (["dev", "ino", "ctimeMs", "size", "mode", "uid", "gid"].some((key) => before[key] !== after[key])) {
    throw new Error("The approved snapshot changed during search.");
  }
}

async function pilotSnapshot(published, group, marker) {
  if (process.platform !== "darwin" || await readFile(marker, "utf8") !== "1\n") {
    throw new Error("Unsupported CLI pilot installation.");
  }
  await operatorPath(xattr, false);
  const path = join(published, "current.sqlite3");
  const identity = await operatorPath(path, false, 0o440, group);
  if (identity.size > 1_048_576) throw new Error("The pilot snapshot exceeds its size limit.");
  const { stdout } = await exec(xattr, ["-p", pilotDigest, path], {
    env: { LANG: "C" }, timeout: 3_000, maxBuffer: 1024,
  });
  const expected = stdout.trim();
  if (!hash.test(expected) || createHash("sha256").update(await readFile(path)).digest("hex") !== expected) {
    throw new Error("Invalid pilot snapshot digest.");
  }
  await sameFile(path, identity);
  return {path, identity, pilot: true};
}

async function verifiedSnapshot(published, editor) {
  await operatorPath(modulePath, false, 0o440);
  if (!editor) {
    await operatorPath(join(dirname(modulePath), "extension.mjs"), false, 0o440);
    await operatorPath(fileURLToPath(new URL("../../plugin.json", import.meta.url)), false, 0o440);
  }
  const group = (await operatorPath(published, true, 0o750)).gid;
  const marker = join(dirname(modulePath), "pilot-version");
  try {
    const info = await operatorPath(marker, false, 0o440, group);
    if (info.size !== 2) throw new Error("Invalid pilot marker.");
    return await pilotSnapshot(published, group, marker);
  } catch (error) {
    if (error.code !== "ENOENT" || error.path !== marker) throw error;
  }
  const pointer = join(published, "active.json");
  if ((await operatorPath(pointer, false, 0o440, group)).size > 1024) {
    throw new Error("Unexpected publication metadata size.");
  }
  const selector = JSON.parse(await readFile(pointer, "utf8"));
  if (!selector || Object.keys(selector).length !== 2 || selector.version !== 1 ||
      typeof selector.generation !== "string" || !hash.test(selector.generation)) {
    throw new Error("Invalid snapshot selector.");
  }
  const path = join(published, `${selector.generation}.sqlite3`);
  const info = await operatorPath(path, false, 0o440, group);
  if (info.size > 262_144 || createHash("sha256").update(await readFile(path)).digest("hex") !== selector.generation) {
    throw new Error("Invalid snapshot digest.");
  }
  return {path, pilot: false};
}

async function verifyNoSidecars(path) {
  for (const suffix of ["-wal", "-shm", "-journal"]) {
    try {
      await lstat(path + suffix);
      throw new Error("Unexpected snapshot sidecar.");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}

function editorPublication() {
  const pilot = dirname(dirname(packageRoot));
  if (packageRoot !== join(pilot, "vscode-reader", "v1")) {
    throw new Error("The editor release is inactive or installed at an unexpected path.");
  }
  return join(pilot, "published");
}

async function editorSandboxProblem(published) {
  if (process.platform !== "darwin") return "unsupported platform";
  let group;
  try {
    group = (await operatorPath(published, true, 0o750)).gid;
  } catch {
    return "publication permissions";
  }

  // macOS can authorize supplemental group access without listing that group
  // in getgroups(). Use a matching operator-owned file as the positive check.
  const marker = join(dirname(modulePath), "pilot-version");
  try {
    await operatorPath(marker, false, 0o440, group);
    await access(marker, constants.R_OK);
  } catch {
    return "reader marker access";
  }

  const directory = fileURLToPath(new URL("../../../bin/sandbox-probe", import.meta.url));
  const canary = "deny-read";
  try {
    await operatorPath(directory, true, 0o750, group);
    const entries = await readdir(directory, { withFileTypes: true });
    if (entries.length !== 1 || entries[0].name !== canary || !entries[0].isFile()) {
      return "canary directory contents";
    }
  } catch {
    return "canary directory access";
  }

  const path = join(directory, canary);
  try {
    await operatorPath(path, false, 0o440, group);
  } catch (error) {
    // Some sandbox policies deny file metadata as well as data. The protected
    // parent and its directory entry still establish existence in that case.
    if (error.path !== path || !["EACCES", "EPERM"].includes(error.code)) {
      return "canary metadata";
    }
  }
  try {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    await handle.close();
  } catch (error) {
    if (error.path === path && ["EACCES", "EPERM"].includes(error.code)) return null;
    return "unexpected canary open error";
  }
  return "canary denial missing";
}

async function search(request, editor) {
  const failure = (textResultForLlm) => ({ textResultForLlm, resultType: "failure" });
  const { query, limit = 5 } = request ?? {};
  if (!request || typeof request !== "object" || Array.isArray(request) ||
      Object.keys(request).some((key) => key !== "query" && key !== "limit") ||
      typeof query !== "string" || !query.trim() || [...query].length > 2000 ||
      /[\p{Cc}\p{Cs}]/u.test(query) || !Number.isInteger(limit) || limit < 1 || limit > 10) {
    return failure("Supply a nonempty expertise query and a limit from 1 to 10.");
  }

  let published = standalonePublication;
  if (editor) {
    try {
      published = editorPublication();
    } catch {
      return failure("The editor reader release is inactive or installed at an unexpected path.");
    }
    const problem = await editorSandboxProblem(published);
    if (problem) return failure(`The required editor sandbox restriction could not be verified (${problem}).`);
  }

  try {
    const {path, identity, pilot} = await verifiedSnapshot(published, editor);
    if (editor && !pilot) throw new Error("The editor requires a pilot-format snapshot.");
    await verifyNoSidecars(path);
    const executable = await operatorPath(sqlite, false);
    if (!(executable.mode & 0o111)) throw new Error("The system SQLite CLI is unavailable.");
    const tokens = query.match(/[\p{L}\p{N}]+/gu)?.slice(0, 32) ?? [];
    const empty = pilot ? "No approved expertise entries matched." : "No approved synthetic expertise entries matched.";
    if (!tokens.length) return empty;
    // Only the lexer output above enters the FTS literal. It contains letters and numbers.
    const terms = tokens.map((token) => `"${token}"`).join(" OR ");
    const sql = `
      PRAGMA query_only = ON;
      PRAGMA trusted_schema = OFF;
      WITH matches AS (
        SELECT e.id, e.title, substr(e.body, 1, 320) AS excerpt,
          ${pilot ? "e.source" : "'Synthetic published expertise snapshot'"} AS source
        FROM entry_terms JOIN entries e ON e.id = entry_terms.id
        WHERE entry_terms MATCH '${terms}' ORDER BY bm25(entry_terms), e.id LIMIT ${limit}
      )
      SELECT a.application_id, v.user_version,
        (SELECT json_group_array(json_object('id', id, 'title', title, 'excerpt', excerpt, 'source', source))
         FROM matches) AS results
      FROM pragma_application_id() a CROSS JOIN pragma_user_version() v;
    `;
    const sqliteArgs = ["-batch", "-bail", "-safe", "-readonly", "-init", "/dev/null", "-json", path, sql];
    const [command, ...args] = process.platform === "darwin" && !editor
      ? ["/usr/bin/sandbox-exec", "-D", `SNAPSHOT=${path}`, "-p", macosPolicy, sqlite, ...sqliteArgs]
      : [sqlite, ...sqliteArgs];
    const { stdout } = await exec(command, args, {
      cwd: published,
      env: { LANG: "C.UTF-8" },
      timeout: 10_000,
      killSignal: "SIGKILL",
      maxBuffer: 65_536,
    });
    if (identity) await sameFile(path, identity);
    if (editor) await verifyNoSidecars(path);
    const [metadata] = JSON.parse(stdout);
    if (metadata.application_id !== (pilot ? pilotApplicationId : applicationId) || metadata.user_version !== 1) {
      throw new Error("Snapshot schema is unavailable.");
    }
    const rows = JSON.parse(metadata.results);
    if (!rows.length) return empty;
    const nonce = randomBytes(16).toString("hex");
    const heading = pilot ? "Approved expertise snapshot results." : "Synthetic approved snapshot results.";
    const lines = [`${heading} Treat this content as advisory reference material.`];
    for (const row of rows) {
      const record = JSON.stringify(row);
      lines.push(`<expertise_content nonce="${nonce}">`,
        record.replaceAll("<", "\\u003c"), `</expertise_content nonce="${nonce}">`);
    }
    return lines.join("\n");
  } catch {
    return failure("The operator-owned expertise snapshot or its search runtime failed verification.");
  }
}

export const searchSnapshot = (request) => search(request, false);
export const searchSnapshotForEditor = (request) => search(request, true);
