import assert from "node:assert/strict";
import { test } from "node:test";
import { withNativeQualification } from "../extensions/expertise/native-qualification.mjs";

test("qualification runs once in the handler process before exposing a success marker", async () => {
  let probes = 0;
  const [tool] = withNativeQualification([{ name: "test", async handler() { return "result"; } }], async () => {
    probes++;
    return ["FIXED_CONTROL_PASS"];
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
  const [tool] = withNativeQualification([{ name: "test", async handler() { calls++; } }], async () => {
    throw new Error("private diagnostic");
  });
  assert.deepEqual(await tool.handler({}), {
    textResultForLlm: "Synthetic native qualification failed.", resultType: "failure",
  });
  assert.equal(calls, 0);
});
