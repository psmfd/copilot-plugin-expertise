// Trusted, unprivileged build directory containing release.h. Authenticate
// the resulting inventory independently before supplying it to the installer.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const native = fileURLToPath(new URL("../integrations/native/", import.meta.url));
const plist = new URL("../integrations/launchd/io.github.psmfd.copilot-expertise.plist", import.meta.url);
const sha = path => createHash("sha256").update(readFileSync(path)).digest("hex");

export function checkGroupSymbols(output) {
  const imports = output.trim().split(/\s+/).filter(s => s.startsWith("_getgroups"));
  if (imports.length !== 1 || imports[0] !== "_getgroups") throw new Error("Invalid group interface.");
}

export function buildServiceNative(directory) {
  if (process.getuid() === 0 || process.geteuid() === 0) throw new Error("Unprivileged build required.");
  const mac = process.platform === "darwin";
  if (mac && process.arch !== "arm64") throw new Error("Unsupported macOS architecture.");
  const programs = ["launcher", "stage-generation", "platform", "install-bootstrap"];
  if (mac) programs.push("identity");
  const generation = /^#define GENERATION_NAME ("[a-z0-9][a-z0-9_-]{0,63}")$/m.exec(
    readFileSync(join(directory, "release.h"), "utf8"))?.[1];
  if (!generation) throw new Error("Missing native generation.");
  const pins = {};
  for (const name of programs) {
    const output = join(directory, name);
    execFileSync("/usr/bin/cc", [mac ? "-std=gnu11" : "-D_GNU_SOURCE", "-Wall", "-Wextra",
      "-Werror", "-O2", "-DOPERATOR_GENERATION=" + generation, "-I", directory, join(native, name + ".c"), "-o", output]);
    if (mac && ["launcher", "identity", "platform"].includes(name)) {
      checkGroupSymbols(execFileSync("/usr/bin/nm", ["-u", output], { encoding: "utf8" }));
    }
    pins[name] = sha(output);
  }
  pins.definition = sha(mac ? plist : new URL("../integrations/systemd/copilot-expertise.service", import.meta.url));
  return Object.freeze(pins);
}
