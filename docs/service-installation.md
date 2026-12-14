# Protected service installation contract

M3 Phases 1–4 cover verification, packaging, persistence and synthetic
administration. See [integrated guest results](service-implementation-plan.md#phase-5d-integrated-guest-qualification). No installer,
service entry point, account or supervisor definition is deployed. Existing
`setup.sh` behavior and the approved-only pilot are unchanged. Follow
[ADR-004](../adrs/004-production-service-boundaries.md) and the
[phase gates](service-implementation-plan.md#m3-implement-protected-runtime-and-installation).

## Trust before execution

The first trusted input must come from outside the downloaded payload,
desktop account and workspace. Use this sequence for a new installation
and again for each upgrade.

1. An authorized operator uses a pre-existing protected verifier and an
   independently authenticated record binding the release, target, CPU
   architecture, generation and SHA-256 of the exact manifest bytes. The
   record must authorize the intended generation, including any deliberate
   rollback. Never elevate a checkout script, an installer from the archive,
   a package hook or the candidate Node executable to verify itself.
2. The verifier stages data in a fresh installer-only directory under a
   verified parent. Reject unsafe archive paths and aliases before extraction.
   Check the original manifest digest before interpreting its paths. Require
   the approved application inventory, reject missing and additional files,
   and check each staged file's type, size and digest without executing it.
3. Verify final ownership, permissions, ACLs and runtime dependencies before
   selecting a generation. Protect the configuration that binds it to the
   manifest digest. Switch generations only through installer authorization.
   An adjacent checksum, a desktop-provided path or a self-reported version
   cannot establish provenance.
4. Before spawning the daemon, the trusted launch path must re-establish
   integrity of the executable and application, use absolute protected paths
   and constrain the working directory, environment and inherited handles.
   Remove loader and interpreter overrides before launching Node. Checks
   inside an already running application cannot authenticate its own startup.
5. The daemon independently checks its named identity and settings before
   using private state. Missing or contradictory evidence aborts startup.
   Never fall back to a development descriptor, an alternate port or user
   credentials.

## Offline runtime qualification

The [build module](../scripts/build-service-runtime.mjs) runs unprivileged
from reviewed sources on a trusted build host. The [release policy](../scripts/verify-node-release.mjs)
pins [Node 24.24.0](https://nodejs.org/en/blog/release/v24.24.0), the archive
SHA-256 for each target and the exact signer and public keyring. The operator
must authenticate this policy separately from downloaded files. For an
update, review all pins together and requalify the new runtime.

Prepare a private directory with these three inputs before the offline run.

- Save the [signed checksums](https://nodejs.org/dist/v24.24.0/SHASUMS256.txt.asc)
  as `release.asc`. Verify the [release key](https://github.com/nodejs/node/blob/v24.24.0/README.md#release-keys)
  fingerprint `5BE8A3F6C8A5C01D106C0AD820B1A390B168D356` independently.
- Obtain [pubring.kbx](https://raw.githubusercontent.com/nodejs/release-keys/55afc97b126f104b8d265b4501f0b945230a33f0/gpg/pubring.kbx)
  from the pinned Node release-keys revision. The build checks its digest,
  invokes a trusted local `gpgv` with an isolated home and uses only its
  verified plaintext. Exactly one matching checksum must agree with policy.
- Retain the original filename of the [official tar.gz archive](https://nodejs.org/dist/v24.24.0/)
  for the chosen platform. The [archive reader](../scripts/runtime-archive.py)
  hashes a private copy before bounded decompression and validates the
  complete inventory before copying regular files. Only `bin/node` enters
  the generation. Keep the upstream `LICENSE` alongside it for redistribution.
  The three known npm, npx and Corepack aliases are ignored. No package
  manager, header, third-party tree or link is installed.

Use a trusted local Node 24 build interpreter and absolute tool paths.
Set `UPSTREAM`, `GPGV` and `PYTHON` to the canonical input directory,
existing gpgv executable and Python 3 interpreter. Run from the M3 checkout.

```sh
node scripts/qualify-service-runtime.mjs "$UPSTREAM" "$GPGV" "$PYTHON"
```

The [qualifier](../scripts/qualify-service-runtime.mjs) builds twice in
new private directories with disposable Ed25519 and ML-DSA-65 keys.
It compares compact manifests and deterministic Ed25519 signatures.
Both builds must verify independently because ML-DSA signatures can vary.
The [runtime verifier](../service/runtime-verification.mjs) requires an
external public key pair, manifest digest, generation and platform. It checks
the sorted inventory, directory contents, file modes and streaming hashes.
The executable is 0555 and application modules are 0444. Only reviewed
service modules and the shared candidate contract are copied. The probe
loads all modules under an import restriction with a fresh environment
and tests SQLite in memory. Both directories are removed on exit.

The `synthetic-` prefix is reserved. Installed configuration rejects it.
Only an explicitly synthetic build substitutes the [smoke entry](../tests/fixtures/runtime-smoke.mjs).
A normal build includes the [service entry point](../service/main.mjs). The synthetic signer
proves the verification flow only. Never run this checkout as root.

## Hybrid release verification

The [signature policy](../service/hybrid-signatures.mjs) requires both
signatures over the same purpose-prefixed bytes. There is no single-key
fallback. The offline root uses Ed25519 and SLH-DSA-SHA2-192s for delegation,
rollback, resumption and containment. A delegated release signer uses Ed25519 and ML-DSA-65 for
the runtime manifest, operator inventory and target-specific catalog.
See [FIPS 204](https://csrc.nist.gov/pubs/fips/204/final),
[FIPS 205](https://csrc.nist.gov/pubs/fips/205/final) and
[Node 24 crypto](https://nodejs.org/docs/latest-v24.x/api/crypto.html).

1. Independently provision the [verifier](../scripts/build-service-verifier.mjs),
   its pinned Node, root public keys and native writer. Authenticate the
   complete verifier inventory fingerprint (SHA-384) and writer pin
   (SHA-256) through a separate trusted channel before first use. Protect
   its directory, interpreter environment, clock and installation inputs.
   Root replacement requires independent reprovisioning.
2. Use the [signer callbacks](../scripts/service-signing.mjs) with separate
   private key custody. Sign the authorized release key pairs, revoked
   pair IDs, increasing sequence and validity window in Unix milliseconds.
   The [trust controller](../scripts/service-release-trust.mjs) accepts
   explicit first provisioning via `initialize-trust`. A retry takes the
   verifier lock, which syncs the checkpoint directory. It accepts only
   byte-identical protected initial state under a valid delegation. It
   never overwrites an existing record. Use `update-authority`
   for subsequent changes. A signed empty authorization list freezes new
   approvals. Revocation persists and does not stop a running service.
3. Assemble the [release directory](../scripts/build-service-release.mjs)
   without privileges on its target architecture. Independently approve
   the catalog SHA-384 digest. Supply the installer-owned tree under
   `<runtime>/incoming/<generation>`. The `stage-release` operation
   checks the exact inventory, modes, both signatures per document,
   SHA-384 catalog file hashes and SHA-256 runtime pins before a
   no-replace rename into `<runtime>/releases/<generation>`.
4. The [release verifier](../scripts/service-release-verifier.mjs)
   repeats verification before starting the operator. After a successful
   dry run the controller records the pending selection and sequence in
   `release-trust.json` before installation or upgrade. Resume the
   same action and selection after interruption. See
   [ordinary stop during an upgrade](#upgrade-recovery-and-ordinary-stop). Preserve stale locks or
   damaged checkpoints for independent recovery. The verifier checks
   delegation sequence, digest and revocations, both release records,
   and whether the pending action agrees with the retained generation.
   A matching catalog digest also requires matching version, generation,
   schema, sequence, signer and manifest hash. A malformed record blocks
   authority changes as well as dispatch. Preserve the original bytes
   and obtain independent recovery instructions. Never reset the sequence
   or use first provisioning to work around a refusal.
5. Overlap old and new signing authority through retirement. The exact
   retained catalog may expire during retirement if its key pair remains
   authorized. A pending selection requires separate consent after expiry.
   A compromised or revoked prior signer may require independent recovery. A lower or equal software version needs
   a fresh generation, higher sequence, unchanged database schema and
   unexpired root authorization binding both exact catalog digests.

Run the offline synthetic check with the same inputs as runtime qualification.

```sh
node tests/qualify-service-release.mjs "$UPSTREAM" "$GPGV" "$PYTHON"
```

This checks a separate verifier and the packaged module graph. See the
[guest evidence](service-implementation-plan.md#phase-5d-integrated-guest-qualification)
for privileged installation with disposable keys. Production key custody,
independent verifier distribution and abrupt power-loss recovery remain
open. Debian x64 evidence covers CPU emulation only.

## Layout and identities

[Platform layout](../service/platform-layout.mjs) fixes paths for `macos`
(ARM64 only) and `debian13` (ARM64 and x64).
These are packaging targets. Qualification evidence is specific to a tested
machine and OS. The launcher must independently identify the OS release,
including Debian 13. The loader checks the kernel family and Node architecture.

| Object | macOS | Debian 13 |
| --- | --- | --- |
| Installer configuration | `/Library/Application Support/Copilot Expertise/config/service-config.json` | `/etc/copilot-expertise/service-config.json` |
| Runtime generations | `/Library/Application Support/Copilot Expertise/runtime/generations/` | `/usr/local/lib/copilot-expertise/generations/` |
| Private state | `/Library/Application Support/Copilot Expertise/state/` | `/var/lib/copilot-expertise/` |
| Dedicated account | `_copilotexpertise` | `copilot-expertise` |

The public `service.json` remains reserved for M4. The installer owns
configuration, runtime, supervisor files and public trust metadata.
The non-login service identity owns `database/expertise.sqlite`,
`identity/service.key`, `identity/service.crt` and `temporary/` under private state.

The trusted platform integration must resolve the dedicated account and
verify its non-login status and separation from desktop identities.
`assertServiceIdentity` compares that record, the configured numeric IDs
and the process's real and effective IDs. Version 1 rejects root, mismatched
IDs and groups other than the dedicated GID. The macOS 15.7.7 guest supplied
extra groups even with `InitGroups=false`. The [guest experiment](service-implementation-plan.md#macos-identity-helper-experiment)
demonstrated a privilege drop. The [integrated guest run](service-implementation-plan.md#integrated-macos-guest-results)
confirmed the account binding and launchd lifecycle on macOS ARM64.

## Platform supervision

The [launchd daemon](../integrations/launchd/io.github.psmfd.copilot-expertise.plist)
defaults to disabled and starts only the fixed macOS identity helper as
root. The [systemd unit](../integrations/systemd/copilot-expertise.service)
runs the launcher directly as the dedicated user. Both specify a fixed
working directory, restrictive umask and supervisor-managed restart. The [control module](../scripts/service-supervisor.mjs)
limits operations to the system domain. The installer must check definition
bytes against an independent release record before each operation, observe
the resulting state and inhibit restart while switching versions. Test the
effective Linux address restrictions on the target kernel.

The [account module](../scripts/service-account.mjs) generates non-login
user and group operations. The trusted directory provider must reserve and
check names and numeric IDs across local and effective directories under
an installation lock. Return absence only for a completely free reservation.
A collision, unresolved lookup or partially created pair needs review.
Revalidate dedicated ownership before use. Never adopt or delete existing
accounts on the strength of their name.

### macOS bootstrap

The [identity helper](../integrations/native/identity.c) has no CLI options.
It closes inherited descriptors above stderr, suppresses core dumps and
checks the non-login account and reverse user and group lookups. The
installer generates `runtime/identity.binding` from its reserved UID and GID
(two unsigned 32-bit big-endian integers) and the independently trusted
launcher SHA-256 (64 lowercase ASCII hex bytes). Never accept this record
from the desktop or an application package.

The helper sets the group list to the dedicated GID, drops GID then UID,
requires attempts to regain either root ID to return EPERM and checks all
IDs and the exact process group list. Only after that does it verify the
launcher digest and execute the fixed launcher with just `LC_ALL=C`.
The launcher and Node keep independent identity checks.

The trusted installer supplies [macBootstrap](../scripts/service-macos-bootstrap.mjs)
as the administration context's `bootstrap`. Its synchronous `releaseFor`
must resolve authenticated pins for the exact generation and manifest
digest, including the previous release during recovery. Supply separate
candidate buffers for launcher, identity and definition. Supply a protected
absolute writer path, independently authenticated writer digest and native
descriptor ACL inspector. The fixture interface refuses privileged use.

The [native installer writer](../integrations/native/install-bootstrap.c)
requires pre-existing protected parent directories. It checks the old file
before replacement or removal, writes a fresh exclusive temporary file,
verifies its digest and publishes by descriptor-relative rename. Keep the
installation lock held. The root-owned launcher and identity helper require
0555 and the binding and definition require 0444. Never set setuid or setgid.
Verify the complete set before registration and each start. Pass the
bootstrap verifier and selected configuration to `controlSupervisor`.

Stop and disable the job before changing releases. During a pending upgrade
only the authenticated old and next member digests are accepted. Retry the
same upgrade. Preserve abandoned temporary files for operator review.
Unregister before removing the definition, helper, binding and launcher.
The store must call the supplied removal callback while its removal marker
is durable. Retain the account, private database and TLS identity.

### Native build and trust

The [header generator](../scripts/service-launcher.mjs) rechecks the signed
inventory and emits the target, fixed paths, public key, bootstrap code
and file digests into a build-only `release.h`. Use the unprivileged
[native builder](../scripts/build-service-native.mjs) in a fresh trusted
directory. It uses GNU C11 on macOS ARM64 and checks the launcher and helper
imports for standard `_getgroups`. Neither Darwin extended group macro
is permitted. Debian builds use `-D_GNU_SOURCE`. Authenticate the builder's
digest inventory through the independent release channel. Keep the generated
header, executables and package outside the checkout. The installer must
authenticate the launcher, staging executable and supervisor definition
independently before installation. The launcher belongs at
`runtime/launcher` on macOS and `/usr/local/lib/copilot-expertise/launcher`
on Debian. Its release must match the selected generation.

- The [generation staging helper](../integrations/native/stage-generation.c)
  requires a protected generations parent and receives file bytes on stdin
  in manifest order followed by the exact manifest and both signatures. It holds
  directory descriptors, creates exclusive files in a fresh private
  directory, checks each digest, then publishes with a no-replace rename.
  A failed run can leave an unselected staging directory. Preserve it for
  inspection. The helper does not switch configuration or replace a launcher.
- The [launcher](../integrations/native/launcher.c) checks the OS and
  architecture, account, group, shell and process identity. It traverses
  protected paths and checks modes, sizes and digests before executing
  the pinned Node binary with a fresh environment. The native
  [ACL checks](../integrations/native/protected.h) inspect inherited open
  descriptors. The [digest implementation](../integrations/native/digest.h)
  uses CommonCrypto on macOS and the system `/usr/bin/sha256sum` on Debian.

Run unprivileged checks with the absolute paths described in
[offline runtime qualification](#offline-runtime-qualification).

```sh
node --test tests/service-supervisor.test.mjs
node tests/qualify-service-launcher.mjs "$UPSTREAM" "$GPGV" "$PYTHON"
```

The [native exercise](../tests/qualify-service-launcher.mjs) checks the
embedded bootstrap syntax with the packaged executable, compiles the
programs and expects desktop refusal. It cannot establish a successful
privileged installation.

### Disposable platform evidence

Obtain separate approval for each disposable target. Test macOS ARM64 first.
Keep installer, non-login service and unprivileged desktop identities distinct.
Use only synthetic fixtures and the fixed installation layout.

1. Confirm the guest OS, architecture, clean destinations, account reservations,
   network isolation, trusted tools and absence of shared personal directories.
2. Install stopped. Validate the definition with the guest's native tools.
   Check configuration, identity, generation, supervisor definition and
   trust metadata before starting. Record only sanitized results.
3. Run the [guest probe](../tests/service-platform-probe.mjs) as the desktop
   with `desktop` and as the service with `service`. Supply the public test
   certificate on stdin for the desktop `transport` probe. Verify actual
   socket bindings independently and confirm no credential is enrolled.
4. Check restart, unexpected termination, reboot, interrupted upgrade,
   data persistence, wrong identity, ACL and byte tampering, each followed
   by recovery. Check supervisor logs for synthetic secret canaries.
5. Verify state retention on uninstall, remove registration and dispose
   of the test clone. Record each result and cleanup independently.

## Persistent lifecycle

The protected launcher must verify the runtime before execution. It must
then invoke [main](../service/main.mjs) with the target, independently
resolved service account, native ACL inspector and trusted release public
key. Direct invocation exits with a fixed diagnostic. The installed path
checks the configuration, real and effective identities, executable and
entry paths, signatures and every runtime file before starting the
[lifecycle](../service/lifecycle.mjs). The native launcher has passed local refusal checks.
Positive startup under the dedicated identity passed on Debian 13.5
ARM64, emulated Debian 13.5 x64 and macOS 15.7.7 ARM64. See the
[integrated guest results](service-implementation-plan.md#phase-5d-integrated-guest-qualification) for installed operator coverage.

Provision the private directories and TLS identity before initializing
the database. The service checks certificate validity, the localhost name
and private key match. The installation UUID and leaf certificate SHA-256
are recorded in SQLite. Substituting a different matching pair fails the
database identity check. Certificate rotation will require an explicit
coordinated transition. This binding detects inconsistent state. Trust
still depends on protecting the entire private tree.

- During an explicit installation, call `initializeDatabase` under the
  service identity in an empty database directory with a verified identity.
  The [database module](../service/database.mjs) exclusively creates a 0600
  file. Failed initialization leaves evidence for inspection.
- During an explicit offline upgrade, use `migrateDatabase` after stopping
  the service. The [migration module](../service/migrations.mjs) checks
  the exact source catalog, applies changes under an exclusive transaction,
  and validates the result before commit. Version 1 holds installation
  identity, approved search data and draft receipts. Version 2 adds the
  staged-time index. Neither operation is exposed to adapters.
- Startup requires an existing SQLite file with rollback-journal header,
  matching application ID and current schema. It checks the catalog,
  database integrity and identity before composing the stores. SQLite
  opens in read/write mode with DELETE journaling, FULL synchronization,
  in-memory temporary storage and disabled extension loading. The opener
  checks filesystem identity around the SQLite path open. This requires a
  private directory with no concurrent untrusted writer. Keep the service
  stopped during administration.
- Unexpected files, including leftover journal, WAL or shared-memory files,
  block startup. Preserve the entire directory for recovery. Never delete a
  journal to force startup. Crash recovery qualification remains open.
- Listen only on the configured IPv4 loopback port. Occupied ports fail
  startup. The installed composition starts with zero credentials. M4 owns
  enrollment. The M2 harness retains ephemeral ports and fixture credentials.
  SIGINT or SIGTERM stops admission, allows one second for connections to
  drain, destroys remaining sockets including partial TLS handshakes, then
  closes SQLite. The platform supervisor will enforce process-level limits.

## Administration and recovery

The [administration command](../scripts/service-admin.mjs) accepts one
operation. Run `node scripts/service-admin.mjs --help` to see the grammar.
A trusted platform launcher must call `runAdmin(args, context)` with the
independently selected platform, account and installation reservation,
release, file store and supervisor provider. Direct execution without
these inputs refuses operational commands. Arguments cannot supply trust
keys, account IDs, arbitrary roots, alternate hosts or purge flags.
Only the operation, status and dry-run indicator are returned on success.
Errors use one fixed diagnostic. Adapters have no administrative route.

| Operation | Behavior |
| --- | --- |
| `preflight` | Check the reservation, current selection, destination ancestors and proposed signed package without writing. |
| `install` | Stage and reverify the approved generation. Reserve a free name, UID and GID or resume verified provisioning. Explicitly initialize absent state, select the configuration and register stopped. Repeating an identical install reuses intact state. |
| `verify`, `status` | Check the installed configuration, identity, inventory and provider state. Status also reports absence and interrupted operations. |
| `start`, `stop`, `restart` | Ask the system supervisor to change state and check the observed result. Starting and restarting require [application readiness](#application-readiness). |
| `upgrade` | Stage the authorized generation, record the prior selection and running state, stop if necessary, migrate offline when required, atomically select the new configuration and restore prior running state. Retire the prior verified generation after success. |
| `uninstall` | Stop and unregister, withdraw the configuration and remove the verified selected runtime. Preserve the private database, TLS identity and service account. |

Only `install` and `upgrade` accept `--dry-run`. Neither creates a lock,
stages files, provisions accounts, changes supervision or migrates data.
The [offline state inspector](../scripts/service-admin-state.mjs) opens
the database read-only to check its identity, integrity and schema. Run
it under the service identity when the daemon is stopped. For live service checks, use the supervised PID and the TLS probe below.

If status reports `upgrade-incomplete`, check the
[recovery evidence](#upgrade-recovery-and-ordinary-stop) before retrying
the same trusted release. A version 1 upgrade with no marker needs
[independent recovery](#containing-a-pending-version-1-upgrade).
The recorded target binds the digest and generation. Administration blocks
unrelated changes and refuses to start the old selection after migration.
If status reports `removal-incomplete`, retry uninstall. Preserve evidence
and stop for independent recovery if a lock remains after a crash, a record
is malformed or a generation is incomplete. Never force a switch, remove
arbitrary files or initialize over a damaged database. The platform must
inhibit automatic restart during maintenance. Power-loss recovery and
recovery from a stale lock need separate qualification.

### Upgrade recovery and ordinary stop

A successful `stop` confirms that the registered job is disabled and
inactive. The installed operator checks the installation binding,
dedicated account, registration, bootstrap and supervisor without
opening SQLite or reading private TLS files. Repeating `stop` uses the
same checks. If shutdown cannot be confirmed, treat the job as
potentially active and follow
[independent containment](#interrupted-operations-and-containment).

A stopped job may still have damaged private state. If a rollback
journal remains, preserve it with the database and TLS files, leave
the job disabled and obtain independent recovery instructions. Never
delete the journal to force startup. Offline verification, startup,
restart, upgrade and uninstall still require their private state checks,
including after an internal shutdown.

During an interrupted upgrade of an installed generation, target the
pending generation with `status`, `stop` or the same `upgrade`. Ordinary
`stop` requires current release authorization. The verifier checks both
release packages. For version 2 the operator verifies the local transaction
and registration under the administration lock. Stop disables the job and
confirms shutdown. It leaves the pending checkpoint, release references
and original desired state in place. An explicit upgrade retry can therefore
restart a service that was running before the interruption. Leave the
transaction pending if it must stay stopped. Direct start, restart,
uninstall and a different deployment remain blocked.

On macOS, a registered `KeepAlive` job can be loaded between restart
attempts without a PID. If an exact version 2 retry cannot inspect the
job in this state, request `stop` for the pending generation first.
Confirm `stopped` and `upgrade-incomplete`. Correct the startup failure
before explicitly retrying the same upgrade. The retry honors the saved
intent and requires [readiness](#application-readiness) for a running
target. If stop cannot verify the job or confirm shutdown, follow
[independent containment](#interrupted-operations-and-containment).

The pending stop exception applies only to an installed upgrade. It does not apply to
a pending first install or an offline restoration of retained data.
A signed resume grant authorizes only its matching retry. After revocation
or expiry, see [independent containment](#interrupted-operations-and-containment).

The [verifier checkpoint](../scripts/service-release-trust.mjs) uses
version 2. An installed upgrade stores `upgradeIntent` with the installation
UUID and `desiredState` of `running` or `stopped`. All other operations use
null. Preflight observes the registered job. The operator rechecks that
observation under lock before its first mutation. The local
`service-config.json.upgrade` marker records the configuration pair and
`resume` flag. Treat disagreement between the two records as a recovery
failure. Preserve the signed release packages through final publication,
even after retirement of the previous installed generation.

| Local evidence while the verifier shows a pending upgrade | Recovery on exact retry |
| --- | --- |
| Previous selection, no marker | Start local work using the saved intent, including after an explicit stop. |
| Matching marker and either recorded selection | Resume local work. Verify the selection and never roll back a migrated database. |
| Replacement selected, no marker | Require the previous generation and retirement directory to be gone. Verify the replacement and reconcile its supervisor. |
| Missing selection, missing registration or contradictory records | Refuse recovery and preserve evidence for investigation. |

The operator confirms [readiness](#application-readiness) for a running
target or a disabled, stopped job for a stopped target. The verifier checks
the exact result before clearing its pending state. If the final write
fails before publication, the saved intent survives local cleanup. If the
rename was visible but sync failed, the next mutating request syncs the
checkpoint directory under lock and validates the visible record.

Completed version 1 checkpoints remain readable. An authorized deployment
or authority update can convert them without resetting sequence or
revocations. Use a verifier and operator supporting the version 2 contract
for new upgrades.

#### Containing a pending version 1 upgrade

An exact retry requires the original protected upgrade marker bound to
this installation and release pair. If the marker is missing, confirm
`status` reports `upgrade-incomplete` for the pending generation. Compare
the protected selection with the checkpoint’s active and retained
generations and manifest digests. A missing marker alone cannot tell
you whether local work began.

- **Previous generation still selected.** The interruption may have
  occurred after checkpoint publication and before marker creation.
  The previous job may still serve or restart. Do not assume the
  replacement ran. Ordinary `stop` and exact retry are blocked. Obtain
  an independently signed `contain` grant bound to the installation UUID,
  unchanged checkpoint and verified installed supervisor definition.
  Request [`emergency-stop`](#interrupted-operations-and-containment)
  through the independent verifier. Confirm the job is disabled and
  inactive and the checkpoint remains pending.
- **Replacement selected and retirement complete.** Use the updated
  independent verifier with the original reservation, current authority
  and both signed packages. Request `stop` for the exact replacement.
  The verifier checks the protected selection, completed retirement,
  registration receipt, signed definition and absence of upgrade and
  removal markers. Confirm `stopped` and that `status` still reports
  `upgrade-incomplete`. Repeating the stop is safe.

If the evidence conflicts, the marker is damaged or ordinary stop fails,
follow [independent containment](#interrupted-operations-and-containment).
If containment cannot be verified, treat the job as potentially active
and escalate to the administrator. Never delete records to force a match.

After containment, leave the job disabled. Preserve the checkpoint,
both releases, configuration, registration and transaction evidence.
Request independent review of the installation identity, signed release
pair and original change authorization. Obtain an independently authorized
recovery procedure before restoring service. A PID or supervisor state
cannot establish historical intent. Do not fabricate a marker, reset
trust or retry automatically.

### Application readiness

Use `status` to inspect supervisor state and pending transactions. Use
`verify` to check a running service. A running PID can precede successful
database open and TLS bind. A successful readiness check is a point-in-time
observation and cannot guarantee future uptime.

After database initialization and loopback bind, the
[lifecycle](../service/lifecycle.mjs) atomically publishes a mode 0600
`temporary/ready.json` under the service identity. The record contains the
installation UUID, generation, manifest digest, port, PID and a fresh
random startup identifier. It is ephemeral. An old record may remain after
shutdown and cannot establish readiness on its own.

The [operator](../scripts/service-installer.mjs) verifies the bootstrap and
observes the registered supervisor PID. The [worker](../scripts/service-state-worker.mjs)
runs under the service identity, checks the record against the protected
selection, then connects to the configured port on 127.0.0.1. It verifies
the localhost certificate and exact leaf pin and requires the listener to
negotiate the startup identifier via TLS Application-Layer Protocol
Negotiation (ALPN). This identifier grants no access. The probe sends no
HTTP request, uses no client credential and opens no SQLite handle.
The worker rereads the record and returns only the PID. The operator
requires the same supervised PID before and after the check.

The worker polls against a 30-second monotonic deadline with a two-second
limit per handshake. On failure, inspect the supervisor and port, then
retry the same authorized operation. A running upgrade retains its prior
generation and pending records until this check succeeds, including on
retry. Never restart the old generation after a schema change. An upgrade
of a stopped installation stays stopped.

### Interrupted operations and containment

If a rename succeeded but directory sync failed, preserve both locations
and retry the same request. The controller rechecks protected state and
syncs the affected directories. For `stage-release`, exactly one of the
incoming and published directories must exist. A retry verifies the
entire release again. A fresh staging attempt uses a new private name.
Preserve abandoned staging directories for independent inspection.
Retirement first renames a verified generation to `.retiring-<generation>`.
Retry removes only surviving pinned files and known empty directories.

Account creation writes `account.intent` for the verified free reservation
and `account.group` after confirming the dedicated group. A retry can
finish user creation with both matching records or complete the receipt
for a matching fully verified identity. A partial directory entry, missing
group proof or conflicting owner requires independent investigation.
Do not delete an unfamiliar account, lock or receipt to force a retry.

After uninstall the trust sequence still applies. With no selection or
transaction markers, use `install` for a compatible newer release or
`upgrade` for retained data requiring offline migration. Verify the
original account and installation binding. Offline inspection for uninstall
accepts an expired TLS certificate. The key, host, protected paths and
database identity still have to match. [Ordinary stop](#upgrade-recovery-and-ordinary-stop)
does not inspect private state.

For `recovery-required`, request `stop` and confirm a disabled, inactive
job before proceeding. A matching pending upgrade can reconcile its own
interrupted start or stop. The controller reports `install-incomplete`
or `upgrade-incomplete` for that generation without executing its operator.
A registered Debian unit with the expected fragment, a zero main PID and
`activating/auto-restart` can also be stopped during its restart delay.
On macOS, ordinary stop and independent containment can disable and
unload a registered `KeepAlive` job between restart attempts. Both check
the registration, definition and loaded job path, then confirm the job
is unloaded and disabled. A loaded job alone cannot establish readiness. Emergency
containment requires a signed grant on both platforms.
Unknown states and unregistered running jobs remain blocked.

Use the independent [trust controller](../scripts/service-release-trust.mjs)
and [recovery record](../scripts/service-release-policy.mjs) with an
independently verified installation UUID, SHA-384 of the protected checkpoint
bytes and a bounded validity window in Unix milliseconds. Sign the encoded
record with both offline root algorithms and the matching purpose.

- For an expired pending catalog, supply the signed `resume` document
  with a null definition and repeat the exact pending operation. The
  delegation must be current and every required release signer authorized.
  Refresh delegation first if necessary, then sign the resulting checkpoint.
- To contain a service even after delegation expiry or revocation, supply
  a signed `contain` document as `containment` and request `emergency-stop`.
  Bind the independently approved SHA-256 of the installed supervisor
  definition. The verifier checks the protected registration receipt and
  definition, uses fixed supervisor commands and confirms a stopped job.
  This operation runs no release operator and grants no restart, migration,
  rollback or uninstall authority. Revocation alone does not stop a job.

### Installed operator boundary

The [installed entry point](../scripts/service-installer.mjs) is
`runInstalledAdmin(args, authority)`. Only a separately authenticated
operator distribution may call it. The entry checks the real and effective
installer UID, architecture, OS and fixed module and interpreter paths.
The operator's independent Node process runs with installer privileges.
The application Node process and offline state worker run only under
the dedicated account. No administrative entry point is added to the
application inventory or the plugin. Never elevate this checkout.

Before invoking the entry, the operator verifier must authenticate the
entire operator tree, including the verifier's initial ACL inspector,
module graph, loader environment and interpreter. The verifier must
supply the following protected inputs and prerequisites.

- Install each operator under `<runtime>/releases/<generation>/operator`
  on both platforms. Use installer-owned protected parents and read-only files.
  Provide `bin/node`, `scripts/` and `service/` with the operator imports,
  `platform`, `install-bootstrap` and `stage-generation`.
  Native executables use 0555. The service account must be able to
  traverse and read the worker's dependencies. Keep signing secrets out.
- Supply `target`, `arch`, the installation reservation, the authorized
  `release` with generation and manifest digest, and `operatorPins` for
  `platform` and `install-bootstrap`. The synchronous `releaseFor` must
  reject unknown generation and digest pairs and return the protected
  source directory, public key, native pins and bootstrap file buffers.
  Retain previous release evidence and the matching staging tool through
  recovery and retirement. The [native builder](../scripts/build-service-native.mjs)
  computes candidate hashes. Independent authentication remains mandatory.
- The [directory provider](../scripts/service-directory.mjs) checks local
  names, IDs and primary groups plus the native forward and reverse lookups.
  It records `account.json` only after successful provisioning. Missing,
  stale and conflicting ownership evidence blocks adoption. Keep the
  receipt and original account when retaining private data.
- The [native platform bridge](../integrations/native/platform.c) inspects
  open descriptors and serializes changes under `.admin-lock`. For a new
  private tree it creates the root exclusively, transfers ownership and
  drops groups, GID and UID before executing the [state worker](../scripts/service-state-worker.mjs).
  Initialization uses the system OpenSSL executable to issue a local
  RSA-2048, non-CA certificate for localhost with a 365-day lifetime.
  Rotation remains M4 work. Preserve partial initialization for review.
- The [installed store](../scripts/service-installed-store.mjs) uses a
  synced exclusive temporary file and same-directory rename followed by
  directory sync. The native writer checks the prior digest and refuses
  marker collisions. Selection is 0444 so the service can read it.
  The upgrade, registration and account records are 0600. Withdrawal
  renames the original selection to its removal marker without replacement.
  A generation-specific tool retires the verified allowlist only.
- Supervisor state combines the protected `registered.json` receipt with
  direct launchctl or systemctl observations. Treat a failed or ambiguous
  query as an error. An observed running process does not establish
  application readiness. Repeat the pinned transport and role probes in
  disposable guests. Keep the service stopped during offline inspection.

The [integrated guest results](service-implementation-plan.md#phase-5d-integrated-guest-qualification) cover
privileged execution with disposable trust. Production trust distribution
and power-loss behavior remain unqualified. Do not activate production.

### Disposable qualification

The [local file store](../scripts/service-admin-files.mjs) requires a
private unprivileged destination. It maps the platform layout beneath
that directory and refuses root. It verifies the signed source and staged
bytes, switches configuration by same-directory rename and deletes only
the verified inventory. The [fixture](../tests/service-admin-fixture.mjs)
models account ownership and registration and runs an in-process loopback
service for lifecycle checks. It never provisions OS accounts.

Use the absolute offline inputs described in
[offline runtime qualification](#offline-runtime-qualification) to exercise
the actual package with temporary trust and state.

```sh
node --test tests/service-admin.test.mjs
node tests/qualify-service-admin.mjs "$UPSTREAM" "$GPGV" "$PYTHON"
```

The [archive exercise](../tests/qualify-service-admin.mjs) builds with the
actual entry point, checks preflight and install dry run, installs stopped,
verifies and uninstalls under the disposable root, then removes the fixture.
These checks do not authorize an elevated checkout script or system install.

## Version 1 metadata

These are installer-generated compact UTF-8 JSON objects serialized by
`JSON.stringify`, without a BOM or trailing newline. Duplicate keys,
unsupported fields, noncanonical encodings and malformed UTF-8 fail closed.

- [Service configuration](../service/service-config.mjs) is limited to
  16 KiB. Required fields are `version` (1), `installationId` (lowercase
  UUIDv4), `generation`, `manifestSha256`, `serviceUid`, `serviceGid` and
  `port` (integer 1024–65535). No hostname, path, secret, workspace setting
  or environment override is accepted.
- [Generation manifest](../service/installation-manifest.mjs) is limited
  to 256 KiB at `generations/<generation>/manifest.json`. It contains
  `version` (1), `target`, `arch`, `generation` and `files`. Generation names
  are 1–64 lowercase ASCII letters, digits, underscores or hyphens with an
  alphanumeric first character. Every file record has a unique relative
  `path`, positive byte `size` and lowercase hex `sha256`. Version 1 allows
  `bin/node` and lowercase application modules under `application/`. It
  requires Node and `application/service/main.mjs`.
- `loadServiceConfig` verifies metadata and the state directory. It does
  not verify an entire installed tree. The caller must compare the full
  inventory and use `verifyFile` for every supplied file. A digest match
  covers only the bytes checked. Reopening a writable path loses that
  guarantee. No production caller is wired in Phase 1.

## Filesystem checks and limitations

[Protected reads](../service/protected-paths.mjs) start at the filesystem
root with installer UID 0 for installed configuration. Synthetic tests use
an explicit trusted test directory and owner. The installed loader accepts
neither override. Check each component, including parents. Reject
noncanonical names, symlinks, special files, multiply linked files,
unexpected owners, special permission bits and group or other write access.
Private directories require mode 0700 and private files 0600.

Every opened object needs affirmative, synchronous ACL inspection on its
descriptor. Deny unknown ACL evidence, additional grants on protected
files or private directories, and unsafe ancestor grants including inherited
write access. Inspect access and default ACLs on Linux. Recheck open object
and pathname identity before and after bounded reads. The read-only checks
rely on the verified parents being protected from replacement by lower-trust
identities. The native staging helper covers new runtime generations. Protected
configuration replacement uses the same native directory and descriptor checks.
Power-loss behavior still needs separate qualification.

The [test ACL helper](../tests/service-test-acl.py) uses the existing macOS
checker or Linux extended-attribute inspection. It is test-only. The guest runs used the native provider
and account resolver under real guest identities. No test helper or workspace Python is permitted in the
installed trust chain.

Reference material includes [Node 24 filesystem flags](https://nodejs.org/docs/latest-v24.x/api/fs.html#file-open-constants),
[Linux open semantics](https://man7.org/linux/man-pages/man2/open.2.html)
and [Linux access and default ACLs](https://man7.org/linux/man-pages/man5/acl.5.html).
