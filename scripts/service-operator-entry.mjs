// Only the independent verifier starts the installed operator. The selected
// generation and prior release evidence travel over stdin, never CLI options.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { platformLayout } from "../service/platform-layout.mjs";
import { validGeneration } from "../service/installation-manifest.mjs";
import { runInstalledAdmin } from "./service-installer.mjs";

export function operatorAuthority({ target, arch, reservation, selected, retained, upgradeIntent, beginning }) {
  const layout = platformLayout(target, arch);
  const { generation, manifestSha256 } = selected.selection;
  function releaseFor(name, digest) {
    const record = [selected, retained].find(entry => entry && entry.selection.generation === name &&
      entry.selection.manifestSha256 === digest);
    if (!record || !validGeneration(name)) throw new Error("Unapproved generation.");
    const directory = join(layout.runtime, "releases", name);
    const files = {};
    for (const member of ["launcher", "definition", ...(target === "macos" ? ["identity"] : [])]) {
      files[member] = readFileSync(join(directory, "bootstrap", member));
    }
    return { pins: record.pins, publicKey: record.publicKey, source: join(directory, "runtime"), files };
  }
  return { target, arch, reservation, release: { generation, manifestSha256 }, releaseFor, operatorPins: selected.pins,
    priorRelease: retained?.selection, upgradeIntent: upgradeIntent ?? null, beginning };
}

if (import.meta.main) {
  try {
    if (process.getuid() !== 0 || process.geteuid() !== 0 || process.argv.length !== 2) throw new Error();
    const { args, ...inputs } = JSON.parse(readFileSync(0, "utf8"));
    process.exitCode = await runInstalledAdmin(args, operatorAuthority(inputs));
  } catch {
    console.error("Service administration refused.");
    process.exitCode = 1;
  }
}
