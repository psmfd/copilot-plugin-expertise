import assert from "node:assert/strict";
import { test } from "node:test";

import { createEmbeddingExecution } from "../service/embedding-execution.mjs";

const timing = { timeoutMs: 100, cancellationGraceMs: 20 };

test("execution policy cannot consume the full client deadline", () => {
  const provider = { embedQuery() {} };
  for (const options of [
    { timeoutMs: 0 }, { timeoutMs: 1.5 }, { timeoutMs: Infinity },
    { cancellationGraceMs: -1 }, { cancellationGraceMs: NaN },
    { timeoutMs: 10_000, cancellationGraceMs: 1_001 },
  ]) assert.throws(() => createEmbeddingExecution(provider, options), /Invalid embedding/);
});

test("completion and failure clear deadlines and allow the next operation", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const signals = [];
  const run = createEmbeddingExecution({
    embedQuery(query, { signal }) {
      signals.push(signal);
      if (query === "fail") throw new Error("failed");
      return [1, 0];
    },
  }, timing);
  await assert.rejects(run("fail"), /failed/);
  assert.deepEqual(await run("success"), [1, 0]);
  t.mock.timers.tick(500);
  assert.equal(signals.length, 2);
  assert.ok(signals.every((signal) => !signal.aborted));
});

test("a late success during cancellation is discarded before slot reuse", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = Promise.withResolvers();
  let signal;
  const run = createEmbeddingExecution({
    embedQuery(query, options) {
      if (query === "next") return [1, 0];
      signal = options.signal;
      return first.promise;
    },
  }, timing);
  const pending = run("first");
  t.mock.timers.tick(99);
  assert.equal(signal.aborted, false);
  t.mock.timers.tick(1);
  assert.equal(signal.aborted, true);
  await assert.rejects(run("next"), /busy/);
  first.resolve([0, 1]);
  await assert.rejects(pending, { name: "AbortError" });
  assert.deepEqual(await run("next"), [1, 0]);
});

test("grace expiry releases the caller but cannot start overlapping work", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const first = Promise.withResolvers();
  const run = createEmbeddingExecution({
    embedQuery() { return ++calls === 1 ? first.promise : [1, 0]; },
  }, timing);
  const pending = run("stalled");
  t.mock.timers.tick(100);
  t.mock.timers.tick(20);
  await assert.rejects(pending, /timeout/);
  await assert.rejects(run("busy"), /busy/);
  assert.equal(calls, 1);
  first.reject(new Error("late cleanup"));
  await Promise.resolve();
  assert.deepEqual(await run("next"), [1, 0]);
  assert.equal(calls, 2);
});
