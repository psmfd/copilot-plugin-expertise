import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { platformLayout } from "../service/platform-layout.mjs";
import { readProtectedMetadata } from "../service/protected-paths.mjs";

export const nodeVersion = "24.24.0";
const signer = "5BE8A3F6C8A5C01D106C0AD820B1A390B168D356";
const keyringHash = "b4536e67902b5dab7d4e284e0aa85c32506faee3bfa13b9b6bc4c9f4b2eeed91";
const archives = {
  "darwin-arm64": "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14",
  "linux-arm64": "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8",
  "linux-x64": "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
};

export function nodeRelease(target, arch) {
  platformLayout(target, arch);
  const platform = (target === "macos" ? "darwin-" : "linux-") + arch;
  return Object.freeze({
    filename: "node-v" + nodeVersion + "-" + platform + ".tar.gz", sha256: archives[platform],
  });
}

export function checkReleaseEvidence(release, status, plaintext) {
  const signatures = status.split("\n").filter(line => line.startsWith("[GNUPG:] VALIDSIG "));
  const fields = signatures[0]?.split(" ");
  const records = plaintext.split("\n").filter(line => line.trim().split(/\s+/).at(-1) === release.filename);
  if (signatures.length !== 1 || fields[2] !== signer || fields.at(-1) !== signer ||
      /\[GNUPG:\] (?:BAD|ERR|EXP|REV|NO_|FAIL)/.test(status) ||
      records.length !== 1 || records[0] !== release.sha256 + "  " + release.filename) {
    throw new Error("Untrusted Node release evidence.");
  }
}

// All tool paths come from the trusted build operator. The release directory
// supplies data only. No key discovery, shell, package manager or network.
export function unpackNode({ target, arch, upstream, gpgv, python, inspectAcl }, output) {
  if (![gpgv, python, upstream].every(isAbsolute)) throw new Error("Absolute build paths required.");
  const release = nodeRelease(target, arch);
  const policy = { anchor: upstream, installerUid: process.getuid(), inspectAcl };
  const read = name => readProtectedMetadata(join(upstream, name), policy, 256 * 1024);
  const ring = read("pubring.kbx");
  if (createHash("sha256").update(ring).digest("hex") !== keyringHash) throw new Error("Unknown keyring.");
  const work = mkdtempSync(join(output, ".verify-"));
  try {
    const options = { cwd: work, env: { LC_ALL: "C", TMPDIR: work }, timeout: 90000, maxBuffer: 262144 };
    const keyring = join(work, "pubring.kbx");
    writeFileSync(keyring, ring, { flag: "wx", mode: 0o600 });
    const result = spawnSync(gpgv, ["--homedir", work, "--keyring", keyring, "--status-fd", "2",
      "--output", "-", "-"], { ...options, input: read("release.asc") });
    if (result.error || result.status !== 0) throw new Error("Node signature verification failed.");
    checkReleaseEvidence(release, result.stderr.toString(), result.stdout.toString());
    const helper = fileURLToPath(new URL("./runtime-archive.py", import.meta.url));
    const archive = spawnSync(python, ["-I", helper, join(upstream, release.filename), release.sha256, output], options);
    if (archive.error || archive.status !== 0) throw new Error("Node archive verification failed.");
    return release;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
