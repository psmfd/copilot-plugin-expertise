# Candidate contract

The offline candidate library extracts bounded Pi Form B payloads and
validates schema version 1. It preserves exact Markdown, rejects secret
canaries and authority fields, and returns redacted rejection codes.
Candidate-supplied attribution is a claim. The integration must establish
the observed specialist identity separately.

Run `node --test tests/candidate-contract.test.mjs`. Use
`node --experimental-strip-types tests/candidate-pi-parity.mjs /path/to/pi-config`
for a differential run against the pinned Pi commit. The fixtures are synthetic.
