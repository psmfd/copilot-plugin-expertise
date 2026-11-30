# Exact-record operator review

C6 adds terminal review to the private C3 SQLite queue on macOS. The intake
worker continues to return the original receipt on an exact retry. For
compatibility, its pending acknowledgement describes the original submission.
The decision ledger supplies the current review state. The v2 migration adds
the ledger without rewriting existing submissions.

## Provision the operator command

Use a protected, canonical installation tree with a verified Node runtime and
system Python. The root-owned runtime, scripts, modules, and ancestor directories
must be immutable to the worker and submitter, including through macOS ACLs.
The dedicated reviewer account is for human operators. Keep Copilot and
unattended jobs under the separate submitter identity.

Create `review-config` in the installation at mode `0700` and its
`review-policy.json` at mode `0600`, both owned by root. The JSON fields are
`queueDirectory`, `workerUid`, `workerGid`, and `reviewerUids`. Supply the
canonical queue path, the existing dedicated queue-owner UID and GID, and the
authorized reviewer UIDs. Keep these configuration files outside the source
checkout. The launcher validates the protected policy before dropping to the
queue owner and opening SQLite.

Grant the dedicated reviewer only the exact installed command through sudo.
The sudo invocation establishes the original reviewer identity. The command
requires a controlling terminal and checks the authenticated reviewer against
the root-owned policy. Adapt this example to the operator's pinned paths and
review account, and validate the rule with `visudo`.

```sudoers
Cmnd_Alias EXPERTISE_REVIEW = /opt/copilot-expertise/node /opt/copilot-expertise/scripts/review-pending.mjs
Defaults!EXPERTISE_REVIEW !use_pty, timestamp_timeout=0
expertise-reviewer ALL = (root) PASSWD: NOSETENV: EXPERTISE_REVIEW
```

Disabling sudo's extra pseudoterminal for this command preserves the original
terminal so the executable can reject piped input and output. The rule takes no
extra arguments. The queue worker's SQLite writes and sidecars retain the C3
owner and private permissions.

Run the exact fixed command from the dedicated account:

```sh
sudo /opt/copilot-expertise/node /opt/copilot-expertise/scripts/review-pending.mjs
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
