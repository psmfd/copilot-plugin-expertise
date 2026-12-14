import { signatureSizes } from "../service/hybrid-signatures.mjs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { platformLayout } from "../service/platform-layout.mjs";
import { manifestLimit, parseMetadata, verifyInstallationManifest } from "../service/installation-manifest.mjs";
import { readProtectedMetadata } from "../service/protected-paths.mjs";
import { runtimeMetadata, verifyRuntime } from "../service/runtime-verification.mjs";

// Embedded by the trusted builder. The executable resolves the account,
// checks its shell, primary group and process IDs before handing off to Node.
async function bootstrap({ launcher, entry, target, name, key }) {
  try {
    const { spawnSync } = await import("node:child_process");
    const { main } = await import(entry);
    const publicKey = key;
    const account = { name, nonLogin: true, uid: process.getuid(), gid: process.getgid() };
    function inspectAcl(fd, { ancestor }) {
      const probe = spawnSync(launcher, [ancestor ? "--ancestor" : "--acl"], {
        env: { LC_ALL: "C" }, timeout: 2000, stdio: ["ignore", "ignore", "ignore", fd],
      });
      return !probe.error && probe.status === 0;
    }
    await main({ target, account, publicKey, inspectAcl });
  } catch {
    console.error("Protected service startup refused.");
    process.exitCode = 1;
  }
}

// Compile the header into a separate installer-controlled executable. Sign
// and distribute that executable independently of the generation it checks.
export function launcherHeader({ layout, root, expected, policy }) {
  const fixed = platformLayout(layout.target, layout.arch);
  verifyRuntime(root, fixed, expected, policy);
  const bytes = readProtectedMetadata(join(root, "manifest.json"), policy, manifestLimit);
  verifyInstallationManifest(bytes, fixed, expected);
  const { files } = parseMetadata(bytes, manifestLimit);
  for (const path of runtimeMetadata) {
    const content = path === "manifest.json" ? bytes : readProtectedMetadata(join(root, path), policy, signatureSizes[path.split(".")[1]]);
    files.push({ path, size: content.length, sha256: createHash("sha256").update(content).digest("hex") });
  }
  const generation = join(fixed.generations, expected.generation);
  const launcher = join(fixed.runtime, "launcher");
  const inputs = {
    launcher, entry: pathToFileURL(join(generation, "application/service/main.mjs")).href,
    target: fixed.target, name: fixed.account,
    key: expected.publicKey,
  };
  const quote = JSON.stringify;
  const program = "await (" + bootstrap.toString() + ")(" + quote(inputs) + ");";
  return [
    "#define SERVICE_PLATFORM " + quote(fixed.target + "-" + fixed.arch),
    "#define SERVICE_ACCOUNT " + quote(fixed.account),
    "#define GENERATION_NAME " + quote(expected.generation),
    "#define GENERATIONS_PATH " + quote(fixed.generations),
    "#define GENERATION_PATH " + quote(generation),
    "#define LAUNCHER_PATH " + quote(launcher),
    "#define NODE_PATHNAME " + quote(join(generation, "bin/node")),
    "#define BOOTSTRAP " + quote(program),
    "static const struct { const char *path; const char *sha256; off_t size; mode_t mode; } pins[] = {",
    ...files.map(({ path, sha256, size }) => "    {" + quote(join(generation, path)) + ", " +
      quote(sha256) + ", " + size + ", " + (path === "bin/node" ? "0555" : "0444") + "},"),
    "};", "",
  ].join("\n");
}
