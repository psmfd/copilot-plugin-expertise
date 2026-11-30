import assert from "node:assert/strict";
import { test } from "node:test";

import { acceptCandidates, extractFormB, FORM_B_BEGIN, FORM_B_END, MAX_FORM_B_BYTES, MAX_TRANSCRIPT_BYTES } from "../extensions/expertise/candidate-contract.mjs";
import { appendix, body, candidate, envelope, escapedMarkerJson, markerCandidate, secretCanaries, transportCases, validationCases } from "./fixtures/expertise-candidates.mjs";

for (const { name, raw, accepted, rejected } of validationCases) {
  test(name, () => {
    const result = acceptCandidates(raw);
    assert.deepEqual(result.accepted.map((item) => ({ ...item })), accepted);
    assert.deepEqual(result.rejected, rejected);
    for (const item of result.accepted) {
      assert.equal(Object.getPrototypeOf(item), null);
      assert.ok(Object.isFrozen(item));
      if (item.tags) assert.ok(Object.isFrozen(item.tags));
    }
  });
}

for (const { name, input, payloads } of transportCases) {
  test(`extracts Form B from ${name}`, () => {
    assert.deepEqual(extractFormB(input), { payloads, rejected: [] });
  });
}

test("preserves body bytes from inside a specialist transcript", () => {
  const { payloads } = extractFormB(appendix(envelope(candidate)));
  const { accepted } = acceptCandidates(payloads[0]);
  assert.deepEqual(Buffer.from(accepted[0].body, "utf8"), Buffer.from(body, "utf8"));
  assert.equal(accepted[0].proposedBy, "claimed-specialist");
});

test("preserves literal markers, quotes, and backslashes inside a JSON string", () => {
  const raw = envelope(markerCandidate);
  const next = envelope(candidate);
  const transcript = `${FORM_B_BEGIN}${raw}${FORM_B_END}\n${appendix(next)}`;
  const { payloads, rejected } = extractFormB(transcript);
  assert.deepEqual(payloads, [raw, next]);
  assert.deepEqual(rejected, []);
  assert.deepEqual(Buffer.from(acceptCandidates(payloads[0]).accepted[0].body), Buffer.from(markerCandidate.body));
});

test("preserves Pi-compatible escaped markers in candidate bodies", () => {
  const { payloads } = extractFormB(appendix(escapedMarkerJson));
  assert.deepEqual(payloads, [escapedMarkerJson]);
  assert.equal(acceptCandidates(payloads[0]).accepted[0].body, markerCandidate.body);
});

test("recovers a valid block after malformed JSON", () => {
  const raw = envelope(candidate);
  const broken = '{"schemaVersion":1,"candidates":[{"body":"unterminated\\';
  for (const newline of ["\n", "\r\n"]) {
    const unclosed = `${FORM_B_BEGIN}${newline}${broken}${newline}${appendix(raw)}`;
    assert.deepEqual(extractFormB(unclosed), { payloads: [raw], rejected: [] });
  }

  const { payloads } = extractFormB(`${appendix(broken)}\n${appendix(raw)}`);
  assert.deepEqual(payloads, [broken, raw]);
  assert.deepEqual(acceptCandidates(payloads[0]).rejected, [{ index: -1, reason: "invalid-json" }]);
  assert.equal(acceptCandidates(payloads[1]).accepted[0].body, candidate.body);
});

test("recovers an opener on the same line as an unterminated JSON string", () => {
  const raw = envelope(markerCandidate);
  const broken = FORM_B_BEGIN + '{"body":"unterminated';
  for (const newline of ["\n", "\r\n"]) {
    const validBlock = appendix(raw).replaceAll("\n", newline);
    const result = extractFormB(broken + validBlock);
    assert.deepEqual(result, { payloads: [raw], rejected: [] });
    assert.equal(acceptCandidates(result.payloads[0]).accepted[0].body, markerCandidate.body);
  }
});

test("enforces the UTF-8 byte cap at extraction and direct validation", () => {
  const baseBytes = Buffer.byteLength(envelope({ ...candidate, body: "" }));
  const remaining = MAX_FORM_B_BYTES - baseBytes;
  const maxBody = "é".repeat(Math.floor(remaining / 2)) + "a".repeat(remaining % 2);
  const withinLimit = envelope({ ...candidate, body: maxBody });
  const overLimit = envelope({ ...candidate, body: maxBody + "é" });
  assert.equal(Buffer.byteLength(withinLimit), MAX_FORM_B_BYTES);
  assert.equal(acceptCandidates(withinLimit).accepted[0].body, maxBody);
  assert.deepEqual(extractFormB(appendix(withinLimit)), { payloads: [withinLimit], rejected: [] });

  assert.deepEqual(acceptCandidates(overLimit), {
    accepted: [], rejected: [{ index: -1, reason: "payload-too-large" }],
  });
  assert.deepEqual(extractFormB(appendix(overLimit) + "\n" + appendix(envelope())), {
    payloads: [envelope()], rejected: [{ index: 0, reason: "payload-too-large" }],
  });
});

test("rejects an oversized transcript before extracting any candidate", () => {
  assert.deepEqual(extractFormB("é".repeat(MAX_TRANSCRIPT_BYTES / 2) + appendix(envelope())), {
    payloads: [], rejected: [{ index: -1, reason: "transcript-too-large" }],
  });
});

test("rejects excessively nested input without throwing", () => {
  const depth = 5000;
  const raw = '{"schemaVersion":1,"candidates":[{"unknown":' + "[".repeat(depth) + "0" + "]".repeat(depth) + "}]}";
  assert.deepEqual(acceptCandidates(raw), {
    accepted: [], rejected: [{ index: 0, reason: "prototype-poisoning" }],
  });
});

test("keeps diagnostics free of secret text and arbitrary field names", () => {
  const canary = secretCanaries[1];
  const raw = envelope(candidate, { ...candidate, unexpectedField: { note: canary } });
  const { accepted, rejected } = acceptCandidates(raw);
  assert.equal(accepted.length, 1);
  assert.deepEqual(rejected, [{ index: 1, reason: "secret-detected" }]);
  assert.deepEqual(acceptCandidates('{"' + canary).rejected, [{ index: -1, reason: "invalid-json" }]);
});

test("rejects an alternate marker header while preserving exact marker handling", () => {
  const alternateHeader = "<!-- BEGIN EXPERTISE_CANDIDATES extra -->";
  const transcript = appendix(envelope(candidate)).replace("<!-- BEGIN EXPERTISE_CANDIDATES -->", alternateHeader);
  assert.deepEqual(extractFormB(transcript), { payloads: [], rejected: [] });
});

test("rejects Markdown that cannot be encoded as the original UTF-8 text", () => {
  assert.deepEqual(acceptCandidates(envelope({ ...candidate, body: "\ud800" })), {
    accepted: [], rejected: [{ index: 0, reason: "invalid-body-unicode" }],
  });
});
