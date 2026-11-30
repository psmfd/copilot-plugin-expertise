# Protected pending store

A worker can create a pending proposal and its opaque receipt in one SQLite
transaction. Reusing an idempotency key with different bytes or runtime
provenance returns a conflict. Intake validates one candidate using the
candidate contract and keeps runtime provenance separate from request JSON.

The worker owns a private directory. The native caller must establish the
peer identity and invocation attribution before granting access to intake.
Copilot tool registration and operator review are separate work.

After the candidate contract is present, run
`node --test tests/pending-store.test.mjs`. In a disposable macOS guest, the
operator can run `node tests/pending-store-macos-boundary.mjs` to exercise
independent OS identities and rollback-journal recovery.
