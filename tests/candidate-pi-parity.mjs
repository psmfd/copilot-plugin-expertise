import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { acceptCandidates, extractFormB } from "../extensions/expertise/candidate-contract.mjs";
import { piCreateHash } from "../extensions/expertise/operator-review.mjs";
import { appendix, candidate, envelope, escapedMarkerJson, fullCandidate, groupingCases, markerCandidate, PI_REVISION, transportCases, validationCases } from "./fixtures/expertise-candidates.mjs";

const source = resolve(process.argv[2] ?? "../../pi_config");
const reference = mkdtempSync(join(tmpdir(), "copilot-expertise-pi-"));
const indexer = "agent/extensions/expertise-indexer";
const sources = [
  `${indexer}/candidate-gate.ts`,
  `${indexer}/canonicalize.ts`,
  `${indexer}/collector.ts`,
  `${indexer}/approval.ts`,
  "agent/extensions/shared/secret-scan.ts",
];

try {
  // Read the committed source without relying on the active Pi worktree or branch.
  for (const relativePath of sources) {
    const destination = join(reference, relativePath);
    const bytes = execFileSync("git", ["-C", source, "show", `${PI_REVISION}:${relativePath}`]);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes);
  }

  const gate = await import(pathToFileURL(join(reference, indexer, "candidate-gate.ts")));
  const collector = await import(pathToFileURL(join(reference, indexer, "collector.ts")));
  const codes = (rejected) => rejected.map(({ index, reason }) => ({ index, reason }));

  for (const { name, raw } of validationCases) {
    const pi = gate.acceptCandidates(raw);
    const copilot = acceptCandidates(raw);
    assert.deepEqual(copilot.accepted, pi.accepted, name);
    assert.equal(JSON.stringify(copilot.accepted), JSON.stringify(pi.accepted), name);
    assert.deepEqual(copilot.rejected, codes(pi.rejected), name);
  }

  for (const { name, input } of transportCases) {
    const pi = collector.extractCandidatePayloads(input)
      .filter(({ form }) => form === "B")
      .map(({ rawJson }) => rawJson);
    assert.deepEqual(extractFormB(input), { payloads: pi, rejected: [] }, name);
  }

  // Preserve ordinary parity and make the literal in-string marker difference explicit.
  const markerTranscript = appendix(envelope(markerCandidate));
  const [copilotMarker] = extractFormB(markerTranscript).payloads;
  const [piMarker] = collector.extractCandidatePayloads(markerTranscript);
  assert.equal(acceptCandidates(copilotMarker).accepted[0].body, markerCandidate.body);
  assert.deepEqual(codes(gate.acceptCandidates(piMarker.rawJson).rejected), [
    { index: -1, reason: "invalid-json" },
  ]);
  const escapedTranscript = appendix(escapedMarkerJson);
  const [piEscaped] = collector.extractCandidatePayloads(escapedTranscript);
  assert.deepEqual(extractFormB(escapedTranscript), { payloads: [piEscaped.rawJson], rejected: [] });
  assert.equal(gate.acceptCandidates(piEscaped.rawJson).accepted[0].body, markerCandidate.body);

  const approval = await import(pathToFileURL(join(reference, indexer, "approval.ts")));
  const createCases = [
    candidate, fullCandidate, markerCandidate, { ...fullCandidate, tags: [] },
    { ...fullCandidate, tags: [...fullCandidate.tags].reverse() },
    { ...fullCandidate, justification: "Review-only text changed." },
  ];
  for (const value of createCases) {
    assert.equal(piCreateHash(value), approval.computeApprovalHash(approval.approvalFieldsFromCandidate(value)));
  }
  assert.notEqual(piCreateHash(createCases[1]), piCreateHash(createCases[4]));
  assert.equal(piCreateHash(createCases[1]), piCreateHash(createCases[5]));

  // C5 will implement grouping. C1 records the pinned Pi outcomes for those fixtures.
  for (const fixture of groupingCases) {
    const { groups, rejected } = collector.coalesceCandidates(fixture.proposals);
    assert.deepEqual(rejected, [], fixture.name);
    assert.equal(groups.length, 1, fixture.name);
    const [group] = groups;
    assert.equal(group.proposalCount, fixture.proposalCount, fixture.name);
    assert.equal(group.variantCount, fixture.variantCount, fixture.name);
    assert.equal(group.candidate.body, fixture.representativeBody, fixture.name);
    assert.deepEqual(group.proposedByList, fixture.proposedByList, fixture.name);
    if (fixture.bodiesByProposer) {
      const hashes = Object.entries(fixture.bodiesByProposer)
        .map(([proposer, body]) => [proposer, createHash("sha256").update(body, "utf8").digest("hex")]);
      assert.deepEqual({ ...group.bodyHashesByProposer }, Object.fromEntries(hashes), fixture.name);
    } else {
      assert.equal(group.bodyHashesByProposer, undefined, fixture.name);
    }
  }
  console.log(`Pinned Pi ${PI_REVISION}: ${validationCases.length} validation, ${transportCases.length} transport, 2 marker compatibility checks, ${groupingCases.length} grouping cases, and ${createCases.length} create-wire hash cases passed.`);
} finally {
  rmSync(reference, { recursive: true, force: true });
}
