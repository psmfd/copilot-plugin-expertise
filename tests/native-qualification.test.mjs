import assert from "node:assert/strict";
import { test } from "node:test";
import { withNativeQualification } from "../extensions/expertise/native-qualification.mjs";

const fixtureClient = { async qualificationContext() { return { client: fixtureClient }; } };

test("qualification runs once in the handler process before exposing a success marker", async () => {
  let probes = 0;
  const definitions = [{ name: "test", async handler() { return "result"; } }];
  const [tool] = withNativeQualification(definitions, fixtureClient, async (_, report) => {
    probes++;
    report("FIXED_CONTROL_PASS");
  });
  const results = await Promise.all([tool.handler({}), tool.handler({})]);
  assert.equal(probes, 1);
  assert.deepEqual(results, [
    "result\nFIXED_CONTROL_PASS\nSYNTHETIC_NATIVE_QUALIFICATION_PASS",
    "result\nFIXED_CONTROL_PASS\nSYNTHETIC_NATIVE_QUALIFICATION_PASS",
  ]);
});

test("failed controls prevent handler execution and never expose diagnostics", async () => {
  let calls = 0;
  const [tool] = withNativeQualification([{ name: "test", async handler() { calls++; } }], fixtureClient, async () => {
    throw new Error("private diagnostic");
  });
  assert.deepEqual(await tool.handler({}), {
    textResultForLlm: "Synthetic native qualification failed.", resultType: "failure",
  });
  assert.equal(calls, 0);
});

test("identity failure blocks the probe and invalidates cached markers until restart", async () => {
  let matches = false;
  let calls = 0;
  let probes = 0;
  const client = {
    async qualificationContext() {
      if (!matches) throw new Error("private credential");
      return { client };
    },
  };
  function register() {
    return withNativeQualification([{ name: "stage", handler() { calls++; return "staged"; } }],
      client, async (context, report) => {
        assert.equal(context.client, client);
        probes++;
        report("CHECKED");
      })[0];
  }
  const initial = register();
  const failed = { textResultForLlm: "Synthetic native qualification failed.", resultType: "failure" };
  assert.deepEqual(await initial.handler(), failed);
  assert.equal(probes, 0);
  matches = true;
  assert.deepEqual(await initial.handler(), failed);
  const recovered = register();
  assert.match(await recovered.handler(), /CHECKED/);
  matches = false;
  assert.deepEqual(await recovered.handler(), failed);
  matches = true;
  assert.deepEqual(await recovered.handler(), failed);
  assert.equal(calls, 1);
  assert.equal(probes, 1);
});
