# Protected pending store

A worker can create a pending proposal and its opaque receipt in one SQLite
transaction. Reusing an idempotency key with different bytes or runtime
provenance returns a conflict. Intake validates one candidate using the
candidate contract and keeps runtime provenance separate from request JSON.

The worker owns a private directory. The native caller must establish the
peer identity and invocation attribution before granting access to intake.
Copilot tool registration and operator review are separate work.

On macOS, store opening uses the fixed system `/usr/bin/python3` to inspect
extended ACLs through native file descriptors. The private directory, database,
and rollback journal must have no extended ACL entries. Ancestors may have
deny entries and read or traverse grants. The store refuses ancestor grants
that can modify the path or its permissions, and refuses unreadable ACLs.
Provision the store under an operator-controlled path with this policy.

Run `node --test tests/pending-store.test.mjs` for the portable tests.
Run the two-identity, ACL, and rollback-journal boundary test as root in a
disposable macOS guest with the system Python installed:

```sh
sudo /absolute/path/to/node tests/pending-store-macos-boundary.mjs
```

See [operator review](operator-review.md) for the separate C6 command and the
v2 decision ledger.
