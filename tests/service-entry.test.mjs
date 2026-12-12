import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

// Stub only the SDK handshake. Keep the real entry point and search validator.
const sdk = "data:text/javascript," + encodeURIComponent(
  "export let registration; export function joinSession(config) { registration = config; }",
);

test("the default entry exposes only legacy search and invalid opt-in never falls back", async (t) => {
  const key = "COPILOT_EXPERTISE_SYNTHETIC_CONFIG";
  const original = process.env[key];
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "@github/copilot-sdk/extension") return { url: sdk, shortCircuit: true };
      return next(specifier, context);
    },
  });
  t.after(() => {
    hooks.deregister();
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  });

  const host = await import(sdk);
  process.env[key] = "";
  await assert.rejects(import("../extensions/expertise/extension.mjs?invalid"),
    /Synthetic service configuration unavailable/);
  assert.equal(host.registration, undefined);

  delete process.env[key];
  await import("../extensions/expertise/extension.mjs?default");
  const { tools } = host.registration;
  assert.deepEqual(tools.map(({ name }) => name), ["expertise_search"]);
  assert.deepEqual(Object.keys(tools[0].parameters.properties), ["query", "limit"]);
  assert.deepEqual(await tools[0].handler({ query: "fixture", mode: "keyword" }), {
    resultType: "failure", textResultForLlm: "Supply a nonempty expertise query and a limit from 1 to 10.",
  });
});
