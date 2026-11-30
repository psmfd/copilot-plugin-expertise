// Installed only in the operator-owned review tree.
import { execFileSync } from "node:child_process";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, writeSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { isatty } from "node:tty";
import { fileURLToPath } from "node:url";

import { openOperatorReview } from "../extensions/expertise/operator-review.mjs";
import { runOperatorReview } from "./operator-review-terminal.mjs";

const entry = fileURLToPath(import.meta.url);
const installation = dirname(dirname(entry));
const validUid = (uid) => Number.isSafeInteger(uid) && uid > 0 && uid < 2 ** 32 - 1;

function trustedInstallation() {
  if (realpathSync(entry) !== entry) throw new Error("Review installation is unavailable.");
  for (let path = entry; ; path = dirname(path)) {
    const info = lstatSync(path);
    const isSharedTemp = path !== entry && info.isDirectory() && Boolean(info.mode & 0o1000);
    if (info.uid !== 0 || (!isSharedTemp && (info.mode & 0o022)) ||
        !(path === entry ? info.isFile() && info.nlink === 1 : info.isDirectory())) {
      throw new Error("Review installation is unavailable.");
    }
    if (path === dirname(path)) return;
  }
}

function loadPolicy() {
  const directory = join(installation, "review-config");
  const checker = join(installation, "extensions/expertise/pending-store-macos-acl.py");
  execFileSync("/usr/bin/python3", ["-I", "-B", checker, directory, "--review-policy"], {
    env: { LC_ALL: "C" }, stdio: "ignore", timeout: 5000, killSignal: "SIGKILL",
  });
  const fd = openSync(join(directory, "review-policy.json"), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.uid !== 0 || (info.mode & 0o7777) !== 0o600 ||
        info.size === 0 || info.size > 4096) {
      throw new Error("Invalid review policy.");
    }
    const buffer = Buffer.alloc(info.size);
    if (readSync(fd, buffer) !== buffer.length) throw new Error("Invalid review policy.");
    return JSON.parse(buffer.toString("utf8"));
  } finally {
    closeSync(fd);
  }
}

function controllingTerminal(fd) {
  function write(text) {
    const bytes = Buffer.from(text, "utf8");
    for (let offset = 0; offset < bytes.length;) {
      offset += writeSync(fd, bytes, offset, bytes.length - offset);
    }
  }
  return {
    columns: process.stdout.columns || 80,
    rows: process.stdout.rows || 24,
    write,
    read(prompt) {
      write(prompt);
      const buffer = Buffer.alloc(256);
      const count = readSync(fd, buffer);
      if (count === 0 || buffer[count - 1] !== 0x0a) return null;
      return buffer.subarray(0, count - 1).toString("utf8");
    },
  };
}

function main() {
  const reviewerText = process.env.SUDO_UID ?? "";
  const reviewer = Number(reviewerText);
  if (process.platform !== "darwin" || process.getuid() !== 0 || process.geteuid() !== 0 ||
      process.argv.length !== 2 || !/^\d+$/.test(reviewerText) || !validUid(reviewer) ||
      process.env.SUDO_COMMAND !== `${process.execPath} ${entry}` ||
      !process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Review requires an authorized operator terminal.");
  }

  trustedInstallation();
  const { queueDirectory, workerUid, workerGid, reviewerUids } = loadPolicy();
  if (!Array.isArray(reviewerUids) || !reviewerUids.every(validUid) || !reviewerUids.includes(reviewer) ||
      !validUid(workerUid) || !validUid(workerGid) || reviewerUids.includes(workerUid) ||
      typeof queueDirectory !== "string" || !isAbsolute(queueDirectory)) {
    throw new Error("Review requires an authorized operator terminal.");
  }

  const fd = openSync("/dev/tty", constants.O_RDWR | constants.O_NOCTTY);
  try {
    if (!isatty(fd)) throw new Error("A controlling terminal is required.");
    const terminal = controllingTerminal(fd);
    process.setgid(workerGid);
    process.setgroups([workerGid]);
    process.setegid(workerGid);
    process.setuid(workerUid);
    if (process.getuid() !== workerUid || process.geteuid() !== workerUid ||
        process.getgid() !== workerGid || process.getegid() !== workerGid ||
        process.getgroups().some((group) => group !== workerGid)) {
      throw new Error("Review executor identity is unavailable.");
    }
    const store = openOperatorReview(queueDirectory, reviewer);
    try {
      const result = runOperatorReview(store, terminal);
      terminal.write({
        approved: "Approved. The decision is recorded.\n",
        rejected: "Rejected. The decision is recorded.\n",
        cancelled: "Review cancelled.\n",
        "fresh-review-required": "The record could not be decided. Start a fresh review.\n",
      }[result]);
      return result === "fresh-review-required" ? 1 : 0;
    } finally {
      store.close();
    }
  } finally {
    closeSync(fd);
  }
}

try {
  process.exitCode = main();
} catch {
  process.stderr.write("Operator review is unavailable or unauthorized.\n");
  process.exitCode = 2;
}
