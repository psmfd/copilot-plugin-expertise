# Candidate contract

The offline candidate library extracts bounded Pi Form B payloads and
validates schema version 1. It preserves exact Markdown, rejects secret
canaries and authority fields, and returns redacted rejection codes.
Candidate-supplied attribution is a claim. The integration must establish
the observed specialist identity separately.

Form B markers inside a JSON string are part of that string. The Copilot
extractor preserves them and resumes at a new opening marker after an
incomplete block. The pinned Pi collector treats a literal closing marker
inside a string as the end of the block. For a payload shared with that
collector, encode the opening angle bracket of an in-string marker as
`\u003c` in the wire JSON. Both collectors then preserve the decoded
Markdown. Leave the actual Form B boundary markers literal.

Run `node --test tests/candidate-contract.test.mjs`. Use
`node --experimental-strip-types tests/candidate-pi-parity.mjs /path/to/pi-config`
for a differential run against the pinned Pi commit. The fixtures are synthetic.
