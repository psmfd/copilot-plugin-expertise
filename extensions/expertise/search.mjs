import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, mkdtemp, readFile, rm } from "node:fs/promises";
import { userInfo } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const { homedir: home, uid } = userInfo();
const state = join(home, ".config", "copilot-expertise-prototype");
const engine = fileURLToPath(new URL("./engine.py", import.meta.url));
const SHA256 = /^[a-f0-9]{64}$/;
const macosHelperPolicy = "(version 1) (allow default) (deny file-write*) (deny network*)";
const errors = {
  request: "Supply a nonempty expertise query and a limit from 1 to 10.",
  setup: "Run expertise prototype setup or revalidate the installed runtime.",
  fixture: "The synthetic expertise fixture is unavailable or invalid. Rerun prototype setup.",
  runtime: "The configured expertise runtime or model failed verification. Rerun prototype setup.",
  search: "Expertise search failed or exceeded its execution limits.",
};

async function checkedPath(path, directory, privateLeaf = false) {
  if (typeof path !== "string" || !isAbsolute(path) || normalize(path) !== path) {
    throw new Error("invalid path");
  }
  const leaf = await lstat(path);
  if (!(directory ? leaf.isDirectory() : leaf.isFile()) ||
      (privateLeaf && (leaf.uid !== uid || leaf.mode & 0o077)) ||
      (!directory && leaf.nlink !== 1)) {
    throw new Error("invalid file type or access");
  }
  for (let current = path; ; current = dirname(current)) {
    const info = current === path ? leaf : await lstat(current);
    const stickyRoot = current !== path && info.isDirectory() && info.uid === 0 && info.mode & 0o1000;
    if ((current !== path && !info.isDirectory()) ||
        (info.uid !== uid && info.uid !== 0) ||
        (!stickyRoot && info.mode & 0o022)) {
      throw new Error("untrusted path");
    }
    if (dirname(current) === current) break;
  }
  return leaf;
}

async function verifyFile(path, expected, maxBytes) {
  const info = await checkedPath(path, false);
  if (typeof expected !== "string" || !SHA256.test(expected) || info.size > maxBytes) {
    throw new Error("invalid runtime descriptor");
  }
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest("hex") !== expected) throw new Error("runtime changed");
}

export async function search(request, stateDir = state) {
  const failure = (code) => ({ textResultForLlm: errors[code], resultType: "failure" });
  if (!request || typeof request !== "object" || Array.isArray(request) ||
      Object.keys(request).some((key) => key !== "query" && key !== "limit") ||
      typeof request.query !== "string" || !request.query.trim() ||
      [...request.query].length > 2000 || /[\p{Cc}\p{Cs}]/u.test(request.query) ||
      (Object.hasOwn(request, "limit") &&
       (!Number.isInteger(request.limit) || request.limit < 1 || request.limit > 10))) {
    return failure("request");
  }

  let config;
  try {
    await checkedPath(stateDir, true, true);
    const configPath = join(stateDir, "config.json");
    const info = await checkedPath(configPath, false, true);
    if (info.size > 16_384) return failure("setup");
    config = JSON.parse(await readFile(configPath, "utf8"));
    if (config.version !== 1 || !["keyword", "hybrid"].includes(config.mode)) return failure("setup");
    const python = await checkedPath(config.python, false);
    if (!(python.mode & 0o111)) return failure("setup");
    await verifyFile(config.python, config.python_sha256, 64 * 1024 * 1024);
    const venvConfig = join(dirname(dirname(config.python)), "pyvenv.cfg");
    if (config.venv_sha256 === null) {
      try {
        await lstat(venvConfig);
        return failure("setup");
      } catch (error) {
        if (error.code !== "ENOENT") return failure("setup");
      }
    } else {
      await verifyFile(venvConfig, config.venv_sha256, 16_384);
    }
  } catch {
    return failure("setup");
  }

  const env = {
    HOME: home,
    LANG: "C.UTF-8",
    HF_HUB_OFFLINE: "1",
    HF_HUB_DISABLE_TELEMETRY: "1",
    TRANSFORMERS_OFFLINE: "1",
    OMP_NUM_THREADS: "1",
  };
  const pythonArguments = ["-I", "-B", engine, "search", stateDir];
  let scratch;
  let sandboxArguments = [];
  try {
    if (process.platform === "darwin") {
      let policy = macosHelperPolicy;
      if (config.mode === "hybrid") {
        scratch = await mkdtemp("/private/tmp/copilot-expertise-");
        env.TMPDIR = scratch;
        policy += ' (allow file-write* (subpath (param "SCRATCH")))';
        sandboxArguments = ["-D", `SCRATCH=${scratch}`];
      }
      sandboxArguments = ["/usr/bin/sandbox-exec", ...sandboxArguments, "-p", policy];
    }
    const [executable, ...args] = [...sandboxArguments, config.python, ...pythonArguments];
    return await new Promise((resolve) => {
      const child = execFile(executable, args, {
        cwd: stateDir,
        env,
        timeout: 35_000,
        killSignal: "SIGKILL",
        maxBuffer: 32_768,
      }, (error, stdout) => {
        if (error) return resolve(failure("search"));
        try {
          const result = JSON.parse(stdout);
          if (result.ok === true && typeof result.text === "string" && result.text.length <= 18_000) {
            return resolve(result.text);
          }
          return resolve(failure(["request", "fixture", "runtime"].includes(result.error) ? result.error : "search"));
        } catch {
          return resolve(failure("search"));
        }
      });
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify({ request, config }));
    });
  } catch {
    return failure("search");
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}
