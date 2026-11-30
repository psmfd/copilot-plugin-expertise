/* Adapted from the pinned pi_config candidate gate and secret scanner.

MIT License

Copyright (c) 2026 TheSemicolon

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

export const FORM_B_BEGIN = "<!-- BEGIN EXPERTISE_CANDIDATES -->";
export const FORM_B_END = "<!-- END EXPERTISE_CANDIDATES -->";
export const MAX_FORM_B_BYTES = 512 * 1024;
export const MAX_TRANSCRIPT_BYTES = 2 * 1024 * 1024;

const requiredStrings = ["domain", "title", "body", "proposedBy", "dedupeQuery", "canonical_blob_sha"];
const enums = {
  entryType: ["IssueFix", "Caveat", "Requirement", "Pattern"],
  severity: ["Info", "Warning", "Critical"],
};
const optionalStrings = ["source", "sourceVersion"];
const allowedFields = new Set([...requiredStrings, ...Object.keys(enums), "justification", ...optionalStrings, "tags"]);
const approvalFields = new Set(["approved", "approvedBy", "approvalTimestamp", "approvalToken"]);
const prototypeKeys = new Set(["__proto__", "constructor", "prototype"]);
const maxObjectDepth = 256;
const gitSha = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

// Keep these patterns in sync with the pinned Pi shared secret scanner.
const secretPatterns = [
  /-----BEGIN (RSA |EC |OPENSSH |DSA |PGP |ENCRYPTED |)PRIVATE KEY/,
  /(^|[^A-Z0-9])(AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}([^A-Z0-9]|$)/,
  /gh[oprsu]_[A-Za-z0-9]{36,}/,
  /github_pat_[A-Za-z0-9_]{82,}/,
  /eyJ[A-Za-z0-9_-]{10,4000}\.eyJ[A-Za-z0-9_-]{10,4000}\.[A-Za-z0-9_-]{10,4000}(?![A-Za-z0-9_-])/,
  /[Aa]uthorization: [Bb]earer [A-Za-z0-9._~+/=-]{20,}/,
];

function exceedsBytes(text, maxBytes) {
  return text.length > maxBytes || Buffer.byteLength(text, "utf8") > maxBytes;
}

function nextFormBMarker(transcript, start) {
  let quoted = false;
  let escaped = false;
  let skippedOpening = -1;
  for (let offset = start; offset < transcript.length; offset += 1) {
    const char = transcript[offset];
    if (char === "\r" || char === "\n") {
      // A physical line break proves the current string is malformed.
      if (skippedOpening !== -1) return skippedOpening;
      quoted = false;
      escaped = false;
    } else if (quoted && char === "<" && transcript.startsWith(FORM_B_BEGIN, offset)) {
      skippedOpening = offset;
      escaped = false;
    } else if (escaped) {
      escaped = false;
    } else if (quoted && char === "\\") {
      escaped = true;
    } else if (char === '"') {
      quoted = !quoted;
      skippedOpening = -1;
    } else if (!quoted && char === "<" &&
        (transcript.startsWith(FORM_B_END, offset) || transcript.startsWith(FORM_B_BEGIN, offset))) {
      return offset;
    }
  }
  return -1;
}

// Form A paths and ordinary specialist prose stay outside this contract.
export function extractFormB(transcript) {
  if (typeof transcript !== "string") {
    return { payloads: [], rejected: [{ index: -1, reason: "invalid-transcript" }] };
  }
  if (exceedsBytes(transcript, MAX_TRANSCRIPT_BYTES)) {
    return { payloads: [], rejected: [{ index: -1, reason: "transcript-too-large" }] };
  }

  const payloads = [];
  const rejected = [];
  let cursor = 0;
  let index = 0;
  while (cursor < transcript.length) {
    const begin = transcript.indexOf(FORM_B_BEGIN, cursor);
    if (begin === -1) break;
    const start = begin + FORM_B_BEGIN.length;
    const boundary = nextFormBMarker(transcript, start);
    if (boundary === -1) break;
    if (transcript.startsWith(FORM_B_BEGIN, boundary)) {
      // Skip an unclosed block and resume at the next opening marker.
      cursor = boundary;
      index += 1;
      continue;
    }

    const rawJson = transcript.slice(start, boundary).trim();
    if (exceedsBytes(rawJson, MAX_FORM_B_BYTES)) {
      rejected.push({ index, reason: "payload-too-large" });
    } else if (rawJson.length > 0) {
      payloads.push(rawJson);
    }
    cursor = boundary + FORM_B_END.length;
    index += 1;
  }
  return { payloads, rejected };
}

function isJsonObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Bound recursion even when a candidate fits within the byte limit.
function hasPoisonedStructure(value, depth = 0) {
  if (value === null || typeof value !== "object") return false;
  if (depth >= maxObjectDepth) return true;
  return Object.keys(value).some((key) =>
    prototypeKeys.has(key) || hasPoisonedStructure(value[key], depth + 1)
  );
}

function candidateRejection(candidate) {
  if (!isJsonObject(candidate)) return "candidate-not-object";

  // These diagnostics are fixed strings, including the structural rejection.
  // No untrusted field name, secret match, or parser text reaches the caller.
  let raw;
  try {
    raw = JSON.stringify(candidate);
  } catch {
    return "prototype-poisoning";
  }
  if (secretPatterns.some((pattern) => pattern.test(raw))) return "secret-detected";
  if (hasPoisonedStructure(candidate)) return "prototype-poisoning";

  const keys = Object.keys(candidate);
  if (keys.some((key) => approvalFields.has(key))) return "approval-state-field";
  if (keys.some((key) => !allowedFields.has(key))) return "unknown-field";

  for (const field of requiredStrings) {
    if (!Object.hasOwn(candidate, field)) return "missing-required-field";
    if (typeof candidate[field] !== "string") return "wrong-type";
  }
  for (const field of optionalStrings) {
    if (Object.hasOwn(candidate, field) && typeof candidate[field] !== "string") return "wrong-type";
  }
  for (const [field, values] of Object.entries(enums)) {
    if (!Object.hasOwn(candidate, field)) return "missing-required-field";
    if (!values.includes(candidate[field])) return "invalid-enum-value";
  }
  const { justification, severity, tags } = candidate;
  if (severity === "Info") {
    if (typeof justification !== "string" || justification.trim().length === 0) {
      return "info-severity-requires-justification";
    }
  } else if (Object.hasOwn(candidate, "justification") && typeof justification !== "string") {
    return "wrong-type";
  }
  if (!gitSha.test(candidate.canonical_blob_sha)) return "invalid-canonical-blob-sha";
  if (Object.hasOwn(candidate, "tags") &&
      (!Array.isArray(tags) || tags.some((tag) => typeof tag !== "string"))) {
    return "wrong-type";
  }
  // An unpaired surrogate would change if the accepted Markdown were written as UTF-8.
  if (!candidate.body.isWellFormed()) return "invalid-body-unicode";
  return null;
}

// This also guards callers that already have a raw envelope. proposedBy is a
// claim from the envelope. Authoritative attribution belongs to the caller.
export function acceptCandidates(rawJson) {
  const accepted = [];
  const rejected = [];
  const result = { accepted, rejected };

  let envelope;
  let reason;
  if (typeof rawJson !== "string") {
    reason = "invalid-json";
  } else if (exceedsBytes(rawJson, MAX_FORM_B_BYTES)) {
    reason = "payload-too-large";
  } else {
    try {
      envelope = JSON.parse(rawJson);
    } catch {
      reason = "invalid-json";
    }
  }

  if (!reason) {
    if (!isJsonObject(envelope)) reason = "payload-not-object";
    else if (Object.keys(envelope).some((key) => key !== "schemaVersion" && key !== "candidates")) {
      reason = "unknown-top-level-key";
    } else if (envelope.schemaVersion !== 1) reason = "invalid-schema-version";
    else if (!Array.isArray(envelope.candidates)) reason = "candidates-not-array";
  }
  if (reason) {
    rejected.push({ index: -1, reason });
    return result;
  }

  for (const [index, candidate] of envelope.candidates.entries()) {
    const rejection = candidateRejection(candidate);
    if (rejection) {
      rejected.push({ index, reason: rejection });
      continue;
    }
    const projected = Object.create(null);
    for (const field of allowedFields) {
      if (Object.hasOwn(candidate, field)) projected[field] = candidate[field];
    }
    if (Object.hasOwn(projected, "tags")) Object.freeze(projected.tags);
    accepted.push(Object.freeze(projected));
  }
  return result;
}
