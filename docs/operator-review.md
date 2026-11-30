# Exact-record operator review

C6 adds terminal review to the private C3 SQLite queue on macOS. The intake
worker continues to return the original receipt on an exact retry. For
compatibility, its pending acknowledgement describes the original submission.
The decision ledger supplies the current review state. The v2 migration adds
the ledger without rewriting existing submissions.

## Provision the operator command

Use a canonical, version-specific release directory outside the working
checkout and the queue. Provision as root before enabling the sudo rule. Verify
the release artifacts and use a standalone Node binary whose dynamic
dependencies are system libraries. Verify the installed system Python and its
system-managed runtime. The initial trust anchor is the root-installed
`scripts/verify-review-launch.py` and its protected ancestors, since system
Python opens that script to start verification.

Keep the installation tree and ancestors root-owned and immutable to
lower-privileged accounts, including through macOS ACLs. Install the root-owned
verifier, `node`, `scripts/review-pending.mjs`,
`scripts/operator-review-terminal.mjs`, and the following files under
`extensions/expertise`: `operator-review.mjs`, `candidate-contract.mjs`,
`pending-database.mjs`, and `pending-store-macos-acl.py`. Use regular,
single-link files, canonical directories, and owner-only write permissions.
The verifier checks these paths and ancestors before it executes Node. It
uses descriptor-relative metadata opens and fails closed on unsafe ownership,
mode, ACL, or path type. Use a fresh protected tree for each upgrade and
validate it before switching the rule. Disable the old grant before retiring
its installation.

Create `review-config` in the installation at mode `0700` and its
`review-policy.json` at mode `0600`, both owned by root. The JSON fields are
`queueDirectory`, `workerUid`, `workerGid`, and `reviewerUids`. Supply the
canonical queue path, the existing dedicated queue-owner UID and GID, and the
authorized reviewer UIDs. The launcher validates policy before dropping to the
queue owner and loading the review modules. Keep Copilot and unattended jobs
under the separate submitter identity.

Replace any direct Node sudo grant with the exact verifier command. The
invocation establishes the original reviewer identity. Adapt the pinned release
path and dedicated reviewer account in this example, then validate the rule
with `visudo`.

```sudoers
Cmnd_Alias EXPERTISE_REVIEW = /usr/bin/python3 -I -B /opt/copilot-expertise/c6/scripts/verify-review-launch.py
Defaults!EXPERTISE_REVIEW env_reset, !use_pty, timestamp_timeout=0
expertise-reviewer ALL = (root) PASSWD: NOSETENV: EXPERTISE_REVIEW
```

Disabling sudo's extra pseudoterminal preserves the original terminal so the
verifier can reject piped input and output. The rule takes zero extra
arguments. The verifier starts Node with a minimal environment holding the
original sudo attribution. The queue worker's SQLite writes and sidecars keep
the C3 owner and private permissions.

Run the exact command from the dedicated account:

```sh
sudo /usr/bin/python3 -I -B /opt/copilot-expertise/c6/scripts/verify-review-launch.py
```

Select one receipt, inspect every page, and enter its fresh approve or reject
phrase. Empty input or closing the terminal during review cancels the decision.
If the record changes or another reviewer decides it, start a fresh review.
The decision records the reviewer, time, action, full-record digest, Pi
create-wire hash, and one-use confirmation ID. The C7 publisher consumes
authoritative approval state separately.

## Qualification

Run `node --test tests/operator-review.test.mjs` for migration, display,
concurrency, rollback, and replay checks. Run the pinned Pi comparison with
`node --experimental-strip-types tests/candidate-pi-parity.mjs /path/to/pi-config`.

The following is a root-only test in a disposable macOS virtual machine. It
uses synthetic records and temporarily installs a specific sudo rule for a
test principal. It removes the rule at exit.

```sh
sudo /usr/bin/python3 -I tests/operator-review-macos.py --disposable-guest --node /absolute/path/to/node
```
