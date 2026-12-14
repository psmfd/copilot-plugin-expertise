import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { exactKeys } from "./installation-manifest.mjs";
import { startLifecycle, superviseShutdown } from "./lifecycle.mjs";
import { verifyRuntime } from "./runtime-verification.mjs";
import { loadServiceConfig } from "./service-config.mjs";

// The protected platform launcher supplies independently resolved inputs.
// Never discover trust providers, keys or configuration from argv or env.
export async function main(inputs) {
  try {
    if (!exactKeys(inputs, ["target", "account", "inspectAcl", "publicKey"])) throw new Error();
    const { target, account, inspectAcl, publicKey } = inputs;
    const { layout, config } = loadServiceConfig({ target, account, inspectAcl });
    const root = join(layout.generations, config.generation);
    if (process.execPath !== join(root, "bin/node") ||
        fileURLToPath(import.meta.url) !== join(root, "application/service/main.mjs")) throw new Error();
    verifyRuntime(root, layout, { ...config, publicKey }, { inspectAcl });
    process.umask(0o077);
    const service = await startLifecycle(layout, config, {
      inspectAcl, privateRoot: layout.state, serviceUid: config.serviceUid,
    });
    return superviseShutdown(service);
  } catch {
    throw new Error("Service startup refused.");
  }
}

if (import.meta.main) {
  console.error("Protected service launcher required.");
  process.exitCode = 1;
}
