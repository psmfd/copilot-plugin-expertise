# Companion service implementation plan and progress

Last updated: 2026-12-12.

**Approval status** — M1 is complete. M2 passed initial qualification and
is in [PR #12 remediation](#pr-12-remediation-plan). The user authorized the
M2 commit, push and review PR against `dev`. M3–M7, live-data migration
and production activation remain unapproved. Temporary synthetic host
grants have been removed.

Review change: [M1 PR #11](https://github.com/psmfd/copilot-plugin-expertise/pull/11),
targeting `dev` from `docs/service-production-contract`.

This is the repository's progress record for the proposed implementation.
Keep milestone status, evidence and outstanding work here rather than relying
on conversation history or session-local todos. The
[service design](companion-service.md) describes the current components and
qualification evidence; this document records how to finish the service.

## Outcome and fixed boundaries

Finish one local Node 24/SQLite service shared by Copilot CLI and VS Code through
native SDK tools, never MCP. One guided setup enrolls the host; ordinary search,
read and draft capture require no pasted credentials, ephemeral-port
configuration, hand-built JSON or recurring manual sandbox exceptions.

Preserve these boundaries throughout:

- MCP remains prohibited, sandboxing remains enabled and there is no
  unsandboxed fallback.
- Adapter authority is approved-only search/read and validated draft staging.
  No model-callable review, approval, publication, administrative SQL or
  arbitrary paths/endpoints.
- Reuse the canonical Form B contract without shortening Markdown, dropping
  metadata or silently normalizing fields. Staging is not approval.
- Protect the database, private keys, runtime and trust configuration
  independently of the desktop account. Local administrators are outside the
  local-isolation protection claim.
- Require a separate authorized human review of each complete record, bound
  to its digest and rechecked transactionally. Publication remains explicit.
- Preserve the current default plugin behavior and live approved-only pilot
  until separately approved activation.

Ratified delivery order: macOS end-to-end first, Debian
13 next; Windows/WSL is tracked in
[issue #9](https://github.com/psmfd/copilot-plugin-expertise/issues/9). Neither macOS transport
results nor Ubuntu CI qualify Debian or Windows.

## Current baseline

The M2 delivery includes the synthetic service components, native adapter
and qualification harness. Separate local work on review, publication and
inference is outside this change.

| Work | Status | Evidence and limitation |
| --- | --- | --- |
| Service foundation | In progress | Scoped auth, approved-only search/read, Form B staging/isolation and indexing exist under `service/`; protected installation, discovery and the independent review broker do not |
| Pinned CONNECT client | Done for synthetic transport | Local development tests in `tests/service-adapter-client.test.mjs`; end-to-end TLS, exact leaf pinning, bounded requests and no proxy-to-direct fallback |
| Qualification controls | Done for synthetic transport | Local development tests in `tests/service-proxy-qualification.test.mjs` and [ADR-003](../adrs/003-verified-host-qualification.md) retain denied-host, denied-file and direct-network controls |
| Actual macOS CLI and VS Code transport | Done in tested configurations | [Qualification record](companion-service.md#sandboxed-transport-qualification); full probes and independent policy evidence passed, temporary grants removed and fixtures stopped |
| Native service tool registration | Done for synthetic data | [Native qualification](companion-service.md#native-synthetic-qualification) passed in both macOS hosts. See the regression scope below. |
| Production installation and activation | Not delivered; activation disabled | Separate identity, protected runtime, authenticated discovery, review authority, recovery and platform gates remain |

The CLI qualification retained denied-destination built-in MCP startup
warnings. No MCP tools were exposed or invoked in that baseline; the result
does not attest that all internal MCP startup work was skipped. Native-host
qualification must inspect the actual tool inventory and preserve the no-MCP
requirement.

## Milestone tracker

Statuses are Pending approval, Ready, In progress, Blocked and Done. A proposed
milestone does not become Ready merely because its technical prerequisite has
passed: implementation approval is still required.

| ID | Milestone | Status | Prerequisites | Completion evidence |
| --- | --- | --- | --- | --- |
| M1 | Track scope and ratify production boundaries | Done | M1 execution and contract ratification approved | [#9 filed](https://github.com/psmfd/copilot-plugin-expertise/issues/9); [ADR-004 Accepted](../adrs/004-production-service-boundaries.md); user ratified 2026-12-11; [review PR #11](https://github.com/psmfd/copilot-plugin-expertise/pull/11) |
| M2 | Wire opt-in native tools against synthetic data | In progress | M1; completed synthetic transport baseline; M2 execution approval | Initial synthetic checks passed. [Review fixes and requalification](#pr-12-remediation-plan) are pending |
| M3 | Implement protected runtime and installation | Pending approval | M1 | Not delivered |
| M4 | Implement enrollment, discovery and rotation | Pending approval | M3 | Not delivered |
| M5 | Implement independent review/publication authority | Pending approval | M3 | Not delivered |
| M6 | Harden offline inference and operations | Pending approval | M3, M4 | Not delivered |
| M7 | Qualify complete installations and prepare cutover | Pending approval | M2, M4, M5, M6 | Not delivered |

M2 is the first native integration deliverable, not permission to access live
data. M3-M6 can progress independently where their stated prerequisites allow;
their numbering does not add unstated dependencies.

For each milestone, record changed files, a commit/PR or issue reference when
available, the validation command/result, platform and remaining limitations.
Record blockers and their resolution in the progress log. Mark Done only when
the milestone's exit gate and applicable documentation/review checks pass.
Do not defer status updates until PR merge or treat plan approval as completion.

## M1: Track scope and ratify production boundaries

M1 execution and its resulting contract are approved; M1 is complete.
This does not approve execution of the full service plan.
Its first execution step was completed before repository edits:
[Windows/WSL issue #9](https://github.com/psmfd/copilot-plugin-expertise/issues/9)
was filed with the approved scope and no labels. Existing Pi issue #8 and
upstream export issue #528 were verified open and were not duplicated or changed.

- [x] Record M1-only execution approval.
- [x] File and back-link the Windows/WSL follow-up before repository edits.
- [x] Draft [ADR-004](../adrs/004-production-service-boundaries.md) using the existing template.
- [x] Synchronize the service design, scope references and milestone tracker.
- [x] Ratify the resulting production contract.
- [x] Record the 2026-12-11 user ratification and completion evidence; mark M1 Done.

ADR-004 specifies protected layout, bootstrap/discovery, credential lifecycle
and review-authorization contracts. ADR-001/002/003 remain unchanged.
The OS-authorization candidates are not complete review mechanisms: trusted
presentation and fresh per-entry authorization remain explicit M5/M7 production
gates. Do not substitute credential possession or record-integrity checks for
those protections.

**Exit gate:** concrete ownership, trust roots, bootstrap and human-authorization
contracts are documented. Platform authorization questions are identified as
gates, not papered over by a prompt, nonce or shared desktop credential.
This gate is met by the 2026-12-11 user ratification and accepted ADR-004.
M2 was subsequently approved separately.

**Document evidence:** on macOS, `git diff --check` passed; a read-only Node
checks verified required ADR sections, Accepted status, the M1-only approval
boundary and local Markdown link targets. This is documentation
evidence, not runtime, installation or host qualification.

## M2: Wire opt-in native tools against synthetic data

Execution approved on 2026-12-11. Use an isolated worktree based on merged
`dev`, preserving the existing local service-development checkout. Include
only the reviewed service components and tests needed for the synthetic
native integration. Existing service code was not delivered by M1.

1. Establish host SDK and proxy compatibility without bypassing host policy.
2. Implement opt-in synthetic configuration and native search, read and
   staging tools, preserving the default and snapshot pilot.
3. Validate Form B, idempotency, bounded advisory output and isolation.
4. Qualify actual native callbacks and denial controls in both macOS hosts;
   record effective policy and clean up temporary fixtures and permissions.

If native host support is unavailable or policy-blocked, stop and discuss
rather than substitute MCP or weaken sandboxing. Additional grants require
separate approval. M2 does not authorize live data or production activation.

Update `extensions/expertise/extension.mjs`, reuse/extend
`extensions/expertise/service-tools.mjs`, add a trusted service-mode
configuration loader and align `plugin.json`. Preserve the existing default
entry behavior and `snapshot-extension.mjs`.

Proposed public tools are `expertise_search`, `expertise_read` and
`expertise_stage_draft`. Reuse `extensions/expertise/candidate-contract.mjs`
for staging rather than forking its schema. Return bounded advisory envelopes,
explicit unavailable/fallback states and unverified draft acknowledgements.

Qualify actual native SDK process placement, current host-proxy discovery and
tool inventory separately in CLI and VS Code. A shell transport pass does not
qualify an extension callback. Onboarding must explain and obtain approval for
required host grants at their supported scope, including the impact of
application-scoped VS Code settings on other sessions. Do not silently widen
access or assume domain rules isolate a port.

**Exit gate:** both hosts can search/read and stage valid synthetic Form B
drafts using native tools. Invalid/unauthorized operations fail, TLS pinning
and sandbox denial controls remain effective, MCP is not required, and the
default plugin/live pilot are unchanged.

### PR 12 remediation plan

**Approved 2026-12-11. Hold merge** of [PR #12](https://github.com/psmfd/copilot-plugin-expertise/pull/12)
pending remediation and requalification. The [CodeRabbit review](https://github.com/psmfd/copilot-plugin-expertise/pull/12#pullrequestreview-6309559837)
of `d785bf5` raised ten inline findings and four [architecture concerns](https://github.com/psmfd/copilot-plugin-expertise/pull/12#issuecomment-7641620555).
Nine inline fixes and three distinct architecture fixes are accepted. A4
duplicates finding 2. Finding 4 retains the existing contract. A1 and A2
have the highest priority because they affect what a passing probe proves.

#### 1. Validation and persistence

**Verified on 2026-12-11** in the [Phase 1 change on PR #12](https://github.com/psmfd/copilot-plugin-expertise/pull/12/commits)
(`fix(service): harden descriptor, credential and index validation`).
Node 24 passed all 132 tests. The [FIFO test](../tests/service-config.test.mjs)
timed out in a bounded child before the fix. The [scope tests](../tests/service-adapter-auth.test.mjs)
and [index regressions](../tests/service-search-index.test.mjs) reproduced the
invalid inputs. The [gateway test](../tests/service-expertise-search.test.mjs)
now reports the model mismatch and preserves keyword results. In an isolated
copy, forcing disk-backed staging to return unavailable passed the old
[reopen test](../tests/service-draft-store.test.mjs) and failed the new one.
The [port policy test](../tests/service-adapter-client.test.mjs) passed without
changing proxy behavior. Phases 2–4 remained open at that point.

| Thread | Status | Change and acceptance test |
| --- | --- | --- |
| [1. Descriptor FIFO](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896148395) | Verified | Add nonblocking open alongside no-follow and opened-file checks. A private FIFO without a writer must fail promptly. |
| [3. Sparse scopes](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896148411) | Verified | Validate the dense list used for issuance. Reject holes and verify valid credentials survive serialization and reload. |
| [4. Default HTTP port](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896148415) | Disagreed, resolved | Retain explicit non-default ports. Permanent IPv4 and IPv6 tests passed for omitted ports, 80, 0 and a valid non-default port. |
| [6. Record IDs](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896148422) | Verified | Share validation across generation replacement and read. Reject control characters before replacement and prove every returned ID is readable. |
| [7. Sparse chunks](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896148427) | Verified | Validate each vector slot before replacing a generation. Preserve the prior generation on rejection and best-chunk scoring for valid arrays. |
| [8. Model mismatch](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896148435) | Verified | Check model, tokenizer and pipeline before indexed dimension compatibility. Verify hybrid mismatch notices, semantic refusal and strict same-model vector validation. |
| [10. Persisted receipts](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896148446) | Verified | Require a successful staged receipt before closing the database, then compare the reopened receipt and ID. |

[Disposition for finding 4](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896721301).
The [proxy contract at the reviewed revision](https://github.com/psmfd/copilot-plugin-expertise/blob/d785bf5dd8d94506b8bad60ac6b689004928a17f/docs/companion-service.md#L131-L135)
requires an explicit non-default port. [Node URL.port](https://nodejs.org/api/url.html#urlport)
normalizes explicit HTTP port 80 to the same empty value as an omitted
port. Eight synthetic Node 24 constructor checks passed for both loopback
address families, rejecting omitted ports, 80 and 0 and accepting 8080.

#### 2. Bounded search and provider recovery

| Thread | Status | Change and acceptance test |
| --- | --- | --- |
| [2. Escaped output](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896148409) and A4 | Verified | Budget escaped UTF-8 JSON within the native 24,000-byte limit and retain the service limit. Keep escaping, return ranked hits that fit and report truncation. Cover code-heavy and multibyte records. |
| [5. Embedding deadline](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896148416) | Verified | Cancel timed-out work at the provider boundary. Release the slot only after termination or cancellation acknowledgement. Verify bounded fallback, semantic refusal, later recovery and no overlap. |
| [9. Search memory](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896148440) | Verified | Rank IDs and scores before fetching winning text in the same SQLite read transaction. Compare keyword, semantic, best-chunk and fused rankings, tie ordering and memory on a broad synthetic query. |

**Embedding recovery, 2026-12-11.** Node 24 passed 144 tests.
[Controller tests](../tests/service-embedding-execution.test.mjs) cover
deadline bounds, cancellation, late settlement and exclusive slot ownership.
[Gateway tests](../tests/service-expertise-search.test.mjs) verify hybrid
fallback, semantic refusal, recovery and ongoing keyword availability.
A real 40 ms deadline cancelled a cooperative synthetic query and a second
query succeeded. The [provider contract](companion-service.md#embedding-execution)
requires asynchronous work and settlement after cleanup. M6 retains worker
termination and isolation.

**Advisory budgets, 2026-12-11 ([1f9323a](https://github.com/psmfd/copilot-plugin-expertise/commit/1f9323a82e67bbb7d44fbdb36471f1d054a9b727)).** Finding 2 and A4 share one encoder.
The six-hit code-heavy regression returned four complete ranked hits and
a truncation notice through the pinned proxy. Tests cover the exact native
boundary, notice overhead, fallback metadata, multibyte content and
independent native refusal. Node 24 passed 138 tests.

**Search memory, 2026-12-11 ([926f10d](https://github.com/psmfd/copilot-plugin-expertise/commit/926f10d50e8b8c294e8e473d5c0dc46480036c81)).** Node 24 passed 135 tests including
[body-read counting, hybrid ordering, WAL replacement and corruption checks](../tests/service-search-index.test.mjs).
A local macOS comparison against `baa71d0` used fresh processes and one
disk-backed synthetic index of 1,024 matching records with 128 KiB bodies
and two vectors per record. At limits 1 and 10, the serialized result hashes
matched for all six searches. Peak process RSS in MiB was 212 → 51 and
212 → 53 for keyword, 215 → 53 and 215 → 55 for semantic, and 365 → 55 and
365 → 56 for hybrid. These measurements are observations, not CI thresholds.
Exact fusion still retains candidate IDs and scores proportional to the
candidate count. Text retrieval is limited to winners.

#### 3. Qualification integrity and draft admission

Track architecture work against the review summary. Record commit and
test evidence here for findings without a separate inline thread.

| Finding | Status | Change and acceptance test |
| --- | --- | --- |
| A1. Client identity | Verified | Bind the probe and its cache to the operational endpoint, exact TLS pin, adapter credential and proxy. Reject mismatches before writes. Retain independent policy and process evidence. |
| A2. Probe writes | Verified | Isolate disposable probe drafts from the operational queue while preserving A1. Inject failures after staging and verify the operational queue is unchanged. Require explicit requalification after recovery. Expose no cleanup tool. |
| A3. Shared capacity | Verified | Add configurable per-adapter admission limits alongside the global bound in the same transaction. Verify another adapter can still stage and existing retries succeed at capacity. Leave administrative recovery to the protected operator milestones. |

**A1, 2026-12-12 ([2800dbf](https://github.com/psmfd/copilot-plugin-expertise/commit/2800dbfa21fc5c93de035f0afe62359f83e126e2)).** [Binding tests](../tests/service-config.test.mjs)
exercise different ports, certificates, credentials and proxy settings.
[Callback tests](../tests/native-qualification.test.mjs) verify that initial
mismatches prevent the probe and cached passes are invalidated until restart.
Node 24 passed 148 tests. Independent host checks remain in Phase 4.

**A2, 2026-12-12.** The [proxy integration](../tests/service-native-integration.test.mjs)
reproduced a leftover draft after an interrupted probe. With the
[disposable store](../tests/qualification-drafts.mjs), failures after staging
and after pin verification leave every operational row unchanged. The
[store tests](../tests/service-draft-store.test.mjs) verify rejection by
ordinary services and independent capacity and receipts. See the
[qualification procedure](companion-service.md) for the separate native
pending checks. Node 24 passed 149 tests.

**A3, 2026-12-12 ([16169a2](https://github.com/psmfd/copilot-plugin-expertise/commit/16169a2cf7d3287cd1e3d004d5154247c19e4875)).** [Draft store tests](../tests/service-draft-store.test.mjs)
and the [pinned proxy integration](../tests/service-native-integration.test.mjs)
verify independent admission for two writers, global refusal, conflict handling
and replay at capacity. Node 24 passed 146 tests. The [admission policy](companion-service.md#draft-admission)
limits credential IDs and leaves administrative recovery outside M2.

#### 4. Requalification and review closure

- [x] For each accepted defect, reproduce it with a synthetic test, record
  the fix commit and passing evidence, and reply on its original thread.
  Resolve each thread only after its fix is on the PR and verified.
- [x] Update the service documentation, run the 126-test Node 24 baseline
  plus new regressions, and check lint, ranking parity, memory and recovery.
- [x] Obtain renewed approval before temporary grants. Repeat native CLI
  and VS Code synthetic checks with sandboxing on, bypass off and no MCP
  invocation. Verify inventory, provider placement, authorization, exact
  pinning, denials, retry, isolation and default and snapshot regressions.
  Restore settings, remove grants and stop disposable services.
- [x] Record results here, check working-tree and commit-range secret scans,
  verify GitHub checks and obtain CodeRabbit re-review. Reconcile remaining
  threads before merge. M3–M7 and production activation remain separate.

**Phase 4 audit, 2026-12-12.** At [a76e7be](https://github.com/psmfd/copilot-plugin-expertise/commit/a76e7be50e43cce1538adaa938b943f1443314bf),
all ten original threads were resolved. Nine have fix references. The
[disputed port finding](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4896148415)
retains the [proxy contract](companion-service.md) and
[Node port normalization reference](https://nodejs.org/api/url.html#urlport).
The Phase 3 probe isolation fix is in a76e7be. Node 24 passed 149 tests,
including ranking, provider recovery, client binding and interrupted probes.
Syntax, link, workflow and both secret checks passed. The default search
and snapshot sources match M1. Rechecked all six Phase 2 benchmark pairs
against the recorded results. The search index is unchanged since 926f10d.
The [post-remediation run](companion-service.md#post-remediation-evidence-on-macos)
covered the approved disposable CLI and VS Code profiles. CLI passed eight
sandboxed calls with all eleven markers on the first search. The M1 and M2
default refusals matched, the snapshot ownership check failed closed and
all 26 VS Code default package files matched. The service-mode VS Code
session expired before any native calls. All grants were restored and
the new service fixtures removed.

**[Full re-review](https://github.com/psmfd/copilot-plugin-expertise/pull/12#issuecomment-7651930659) of 816c80d.**
Six additional inline findings were accepted. The first CLI result above
predates the new marker and write check. Both service runs were repeated with fresh approval as recorded below.

| Review thread | Remediation and verification |
| --- | --- |
| [Rollback](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4898602079) | Preserve the SQLite error after an automatic rollback. A trigger verifies the original failure and prior generation. |
| [Tokenizer](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4898602082) | Preserve private-use query characters. Match a title containing only U+E000. |
| [Pending isolation](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4898602086) | Report disposable staging alone. Verify a real pending row before and after native search and read in the same service database. |
| [Descriptor binding](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4898602088) | Restore runtime before changing only the operator descriptor. Check recovery for each pair. |
| [Write denial](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4898602089) | Use a non-truncating write-only open. A write-only canary must fail qualification and retain its contents. |
| [Listener teardown](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4898602091) | Close sockets and listener on early failure and before testing refusal. |

**[Incremental review](https://github.com/psmfd/copilot-plugin-expertise/pull/12#pullrequestreview-6313033619)
of 75a07cf.** The six fixes above passed 152 tests and all six threads
were resolved. Accepted the [underscore finding](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4898651332).
The new test compares space and underscore separators against a record
matching just one term. Also corrected the standalone procedure to
require separate pending-row evidence. The disposable stage alone
provides partial qualification.

**Phase 4 host verification, 2026-12-12.** [4e32f5b](https://github.com/psmfd/copilot-plugin-expertise/commit/4e32f5b50846367be5661decdc157a6ab0739209)
fixed the underscore and standalone evidence findings. All 153 tests,
nine GitHub checks and both secret scans passed. The full and incremental
reviews accounted for 17 resolved inline threads. The
[revised probe](companion-service.md#revised-probe-on-december-12-2026)
passed on macOS CLI and VS Code. Each journal recorded eight sandboxed
expertise calls with matching retry receipts and independent pending
exclusion. Both profiles were restored and both services stopped.
Verify checks and review status on the documentation commit before merge.
Merge and production activation require separate approval.

**[Final review of dc8a496](https://github.com/psmfd/copilot-plugin-expertise/pull/12#discussion_r4898754279).**
The remaining search issue reproduced with a spacing mark between terms.
Query extraction now splits at separator marks while retaining the combining
diacritics handled by the default FTS5 tokenizer. The
[search regression](../tests/service-search-index.test.mjs) covers spacing,
enclosing and nonspacing marks. The [pinned proxy test](../tests/service-native-integration.test.mjs)
exercises the corrected query through the registered handler. This service
change followed the host runs and leaves the adapter and probe unchanged.

## M3: Implement protected runtime and installation

Add a real service entry point (`service/main.mjs`), protected configuration
and layout verification, versioned migrations, a service administration command
under `scripts/`, and launchd/systemd templates.

Installer-owned code/runtime/trust anchors must be immutable to the desktop
user; a restricted service identity owns the database and private state. Do
not run the application daemon as root. Preserve `setup.sh`'s current default
path and provide preflight/dry-run and explicit opt-in installation.

Reject unsafe ownership, aliases, writable ancestors, incompatible schemas
and unverified runtime bytes. Installation and process lifecycle are not
established by the existing data-lifecycle tests.

**Exit gate:** installation, startup, shutdown and restart work in disposable
multi-identity environments. The desktop identity cannot modify protected
state, executable bytes, keys or client trust anchors.

## M4: Implement enrollment, authenticated discovery and rotation

Add `service/discovery.mjs` and client configuration loading. Provision a
protected, versioned descriptor identifying the local endpoint, protocol and
TLS pin. Never obtain a trust anchor from the untrusted endpoint it is supposed
to authenticate.

Enroll scoped read/stage credentials with protected digest records. Keep client
secrets outside the workspace and out of prompts, command arguments, logs and
tool responses. Same-account processes can reuse client credentials; do not
claim that a credential establishes a particular session or human identity.

Implement effective revocation and coordinated credential/TLS rotation without
direct fallback or weakened pinning. A failed reload must not acknowledge
revocation while still accepting the revoked credential.

**Exit gate:** tampered discovery, wrong pins, revoked credentials and
unauthorized scopes are rejected. Enrollment and rotation require no manual
credential copying during ordinary use.

## M5: Implement independent review/publication authority

Add `service/review-broker.mjs` and an operator command around the existing
`review-store.mjs`, `review-terminal.mjs` and `publish-approved.mjs`. These
primitives already exist but trust their caller; they are not an authorization
broker.

Establish platform-authorized reviewer identity and a protected review
interaction before calling those functions. A TTY, nonce, model response or
cached elevation alone is not proof of fresh human approval. Show the complete
Form B record and provenance, bind each decision to its exact digest, recheck
under the transaction, and reject replay and stale records.

Publication remains separately explicit. Neither review nor publication is
available through adapter HTTP routes or model tools. Export and sync are
separate operations, not side effects.

**Exit gate:** real multi-identity tests demonstrate the authorization boundary.
Adapter/desktop authority cannot approve or publish; stale and replayed
decisions fail. The proposed service workflow is not represented as Pi TUI
approval.

## M6: Harden offline inference and operations

Extend offline-provider and protected-runtime verification to attest the
interpreter, dependencies, native libraries and complete model bytes. Reuse
compatible verified assets without modifying the indexing installation; a
desktop-writable environment is not a protected runtime.

Implement bounded offline workers and qualify a Debian confinement mechanism
before claiming Linux semantic support. Do not silently adopt new confinement
dependencies. Preserve exact Markdown, model-bound index generations, explicit
hybrid fallback and semantic-only unavailability.

Add readiness/doctor, redacted logging, graceful supervision, versioned
migrations, consistent SQLite backup/restore and rollback. Use platform
supervisor logging rather than a new logging service. Start with rollback
journaling; adopting WAL requires measured need and a verified fixed SQLite
runtime.

**Exit gate:** offline inference, bounded failures, migration/version refusal,
crash recovery, backup restoration and rollback work under the protected
identity. Debian semantic support remains a gate until qualified, not an
undocumented permanent keyword-only downgrade.

## M7: Qualify complete installations and prepare cutover

Test macOS and Debian independently under separate service, desktop and
reviewer identities. Include tampered discovery/runtime/model, credential
revocation, wrong pins, proxy refusal, unauthorized review/publication, stale
decisions, concurrent clients, crash recovery, schema migration and restoration.
Repeat actual CLI/VS Code native-tool tests and sandbox/MCP inventory checks.

Prepare an operator-reviewed, idempotent import of the current approved pilot
with counts, content and provenance checks and a tested rollback. Do not
automatically approve or import pending/rejected content.

**Exit gate:** retain reproducible platform and native-host evidence and a
validated cutover/rollback procedure. Live import, privileged installation,
new host grants and the default switch each still require explicit approval;
none follows automatically from completion of the synthetic tests.

## Contract and user-experience checks

- Candidate capture follows the existing full Form B schema/template,
  including Markdown, provenance, justification, dedupe and canonical-source
  fields. No silent background capture or lossy conversion.
- A draft receipt is unverified: it is not a protected pending receipt,
  approval, publication or export.
- Search is approved-only and hybrid by default, with explicit keyword
  fallback. Bounded full-record pages remain content-hash-bound.
- User-facing failures distinguish unavailable service, stale credentials,
  policy refusal and unavailable semantic inference without exposing secrets
  or privileged diagnostics.
- Form B compatibility does not establish Pi runtime/TUI interoperability.

## Scope tracking

| Item | Disposition | Reference |
| --- | --- | --- |
| macOS then Debian 13 service delivery | In-scope proposal | M1-M7 |
| Windows/WSL protected service and adapter | Out-of-scope but tracked | [Plugin issue #9](https://github.com/psmfd/copilot-plugin-expertise/issues/9); filed as M1's first execution step |
| Pi approval/provenance/search/import/sync reconciliation | Out-of-scope but tracked | [Plugin issue #8](https://github.com/psmfd/copilot-plugin-expertise/issues/8); open at planning |
| Full API export/bootstrap and synchronization | Out-of-scope but tracked | [API issue #528](https://github.com/psmfd/agent-expertise-api/issues/528); open at planning |
| Standard repository PR template | Out-of-scope but tracked | [Plugin issue #10](https://github.com/psmfd/copilot-plugin-expertise/issues/10); separately approved follow-up, not part of M1 |
| Legacy pilot cleanup or a new transport/mTLS stack | Not-a-thing for this change | Preserve pilot behavior and the qualified transport; no unapproved new stack |

A Windows-hosted protected service with an unprivileged WSL client is a
candidate, not a delivered implementation. WSL root must be contained by that
Windows-side boundary; only true host administrators are outside the protection
claim. Do not widen a listener to NAT/LAN or assume mirrored networking works.

## Documentation impact

| Surface | Classification | Reason |
| --- | --- | --- |
| `README.md` and `plugin.json` description | In-scope | Experimental service mode, tool capabilities and honest platform status |
| `docs/companion-service.md` | In-scope | Architecture, trust boundaries, qualification matrix and activation gates |
| `docs/service-implementation-plan.md` | In-scope | Milestones, dependencies, evidence and outstanding scope |
| New `docs/service-operations.md` | In-scope | Setup, enrollment, doctor, review, rotation, backup/restore, upgrades and rollback |
| `docs/candidate-contract.md` | In-scope | Service cross-reference, preservation guarantees and explicit Pi limitations; no schema fork |
| `docs/pending-store.md` and `docs/operator-review.md` | In-scope | Distinguish the legacy pipeline from the service broker and link the current workflow |
| Next sequential ADR(s) | In-scope | Concrete deployment/bootstrap/review conventions; further provider/transport changes need their own decision |
| `.github/workflows/checks.yml` and focused tests | In-scope | Cover new modules and configured script checks; Ubuntu CI is not Debian qualification |
| `AGENTS.md`, `CONTRIBUTING.md` and README directory tree | Not-a-thing | These local catalog/instruction surfaces and tree are absent; do not create framework scaffolding |
| Windows/WSL implementation and qualification docs | Out-of-scope but tracked | Issue #9, not implied support |
| `.github/PULL_REQUEST_TEMPLATE.md` | Out-of-scope but tracked | Issue #10; M1's PR uses the required sections without expanding this change |
| Legacy rollout assets and standalone VS Code LM-tool integration | Not-a-thing for this change | Preserve pilot assets and do not revive the policy-blocked path |

There is no local CONTRIBUTING documentation-sync map to update. Carry these
classifications into eventual PR bodies. ADR-004 records the ratified M1
decisions; subsequent architecture or convention changes still require their
own appropriate ADR.

## Delivery checks

Deliver small, independently reviewable milestones. For substantive changes,
run affected tests, the required report-only linter on final applicable files,
and self-review. Run configured repository checks before a PR. Service
identity/permission tests need disposable multi-identity environments, not
synthetic booleans. Actual native-host and protected-installation evidence are
separate gates.

Keep runtime files, credentials, private corpus data and session-local paths
out of this document. Link repository evidence and issue/PR references; do not
make private workstation artifacts the only evidence for a Done milestone.

## Progress log

| Date | Update | Evidence / next action |
| --- | --- | --- |
| 2026-12-11 | Recorded the existing component and both-host synthetic transport baseline; native tools and production remain incomplete | [Service design and qualification record](companion-service.md) |
| 2026-12-11 | Persisted the proposed implementation plan and milestone tracker in repository documentation | Implementation approval remains pending; first execution step after approval is M1 scope tracking |
| 2026-12-11 | M1-only execution approved; Windows/WSL follow-up filed before repository edits | [Issue #9](https://github.com/psmfd/copilot-plugin-expertise/issues/9); no installation or native-tool work authorized |
| 2026-12-11 | Drafted ADR-004 and synchronized the production-contract summary and tracker | Contract ratification pending; M1 remains In progress and M2-M7 remain unapproved |
| 2026-12-11 | User ratified M1; ADR-004 accepted and M1 marked Done | M2-M7 remain unapproved; review and platform qualification remain production gates |
| 2026-12-11 | M1 documentation publication authorized; missing repository PR template tracked separately before publication edits | Issue #10; isolated docs branch excludes unfinished service code and workflow changes |
| 2026-12-11 | Prepared the isolated M1 review change with supporting ADRs and README navigation | Eight Markdown-only files; 16 local links/anchors, ADR structure/status and milestone approval boundaries verified |
| 2026-12-11 | Committed and pushed M1 documentation; published the non-draft review PR against `dev` | [PR #11](https://github.com/psmfd/copilot-plugin-expertise/pull/11); unfinished service code and workflow changes remain outside the PR; not merged |
| 2026-12-11 | Confirmed M1 merged and user approved M2 implementation | PR #11 merged as `73945e8d56c5e97b694e7066969c3bfe0b15212d`; isolated M2 worktree based on merged `origin/dev`; no host grants or production activation |
| 2026-12-11 | Started synthetic-only native integration in the isolated M2 worktree | Three service handlers, retry handling and a private fixture descriptor are under development; neither native host nor sandbox process placement is qualified |
| 2026-12-11 | Exercised synthetic handlers and fixed in-provider control wrapper locally | Node 24 repository suite: 114 passing; this is not native host or sandbox qualification. Temporary host grants have not been approved or applied |
| 2026-12-11 | User approved temporary synthetic CLI and VS Code qualification grants | A disposable service and isolated CLI profile are in use; VS Code User allowlist changes and host results remain pending. Sandbox bypass and production activation remain prohibited |
| 2026-12-11 | Ran native synthetic provider in isolated macOS CLI 1.0.124 | The raw sandboxed tool records show successful search, read and draft staging and all fixed qualification markers, including direct loopback `EPERM`; observed inventory has no MCP-origin tools. Session policy files include a local proxy and both canary denials. VS Code remains unqualified; CLI exited and its temporary settings were restored |
| 2026-12-11 | Exercised native CLI draft retry and validation | Raw sandboxed tool records show the same receipt for an identical retry, a conflict for a changed candidate using the same key, and rejection of an Info candidate without justification |
| 2026-12-11 | Paused VS Code qualification | Two user-operated isolated VS Code launches created their user-data directory but displayed no window or error. The user was unavailable for a diagnostic launch. The synthetic service was stopped; temporary CLI and isolated VS Code profile settings were removed, with sandboxing left enabled. The private synthetic fixture remains in the session workspace after the cleanup command was denied by a guard |
| 2026-12-11 | Completed changed-file lint review | Linter reported PASS after individual JavaScript syntax checks and JSON validation; no configured Markdown linter. This does not resolve the VS Code qualification blocker |
| 2026-12-11 | Resolved VS Code 1.150.0 startup and hook failures | A 109-byte IPC path exceeded the 103-byte limit. A short private profile fixed startup. The approved read-only grants for three global preToolUse guards and their three helpers resolved exit 126. Sandboxing stayed on and bypass stayed off. |
| 2026-12-11 | Verified native VS Code synthetic callbacks | The VS Code 1.150.0 journal recorded all eight expertise calls as sandboxed. Search, read, stage, identical retry and pending exclusion succeeded. Pending read, changed content with the same key and Info without justification were rejected. The first callback recorded all qualification markers including direct loopback EPERM, authorization, TLS pin and denial controls. Later calls reuse the probe result. |
| 2026-12-11 | Checked provider placement and tool inventory | Process ancestry and the extension bootstrap log confirmed that the Copilot extension host under the VS Code agent host imported the cached expertise entry. All ten cached files matched. The 84-tool baseline included the three deferred expertise tools and a deferred computer-use MCP route. No MCP invocation occurred. |
| 2026-12-11 | Restored isolated settings and stopped the service | Verified both network toggles off, bypass off, sandbox on and temporary paths and allowlist cleared. Removed both newly generated fixtures. Earlier retained fixture untouched. Node 24 suite passed 114/114 with the verified indexing interpreter. |
| 2026-12-11 | Completed M2 regression checks | Sandboxed CLI 1.0.125 registered only `expertise_search` for M1, M2 default mode and a disposable snapshot package. M1 and M2 returned the same setup refusal with the existing prototype denied. The snapshot reader rejected the non-operator-owned package. The publisher and snapshot sources match M1. VS Code cached all 23 default package files unchanged. Temporary grants restored. |
| 2026-12-11 | Verified M2 for review against `dev` | Node 24 `node --test tests/*.test.mjs` passed 126 tests with a trusted Python interpreter. Includes [entry selection](../tests/service-entry.test.mjs), [transport](../tests/service-adapter-client.test.mjs), [native handlers](../tests/service-native-integration.test.mjs) and [synthetic search](../tests/search.test.mjs). |
| 2026-12-11 | Approved the [PR #12 remediation plan](#pr-12-remediation-plan) | Hold merge. Resolved finding 4 with the documented proxy contract and eight constructor checks. Nine inline threads and three distinct architecture fixes remain open. |
| 2026-12-11 | Verified [Phase 1](#1-validation-and-persistence) on Node 24 | Six accepted findings fixed and the disputed proxy policy covered. All 132 tests passed. Phases 2–4 remained open at that point. |
| 2026-12-11 | Verified [Phase 2](#2-bounded-search-and-provider-recovery) | Ranked retrieval, escaped output including A4 and provider cancellation passed. See [PR #12 commits](https://github.com/psmfd/copilot-plugin-expertise/pull/12/commits) and the linked threads for evidence. Phases 3 and 4 remained open at that point. |
| 2026-12-12 | Verified [Phase 3](#3-qualification-integrity-and-draft-admission) | A1–A3 passed synthetic tests on [PR #12](https://github.com/psmfd/copilot-plugin-expertise/pull/12/commits). Phase 4 host checks require renewed approval. |

The CLI regression checks compared registration and refusal behavior.
Positive fixture retrieval was tested by the synthetic search suite. The
VS Code default-mode check covered packaging only. The native VS Code
callback evidence above covers opt-in service mode. No live snapshot was
opened or replaced. These checks do not qualify a new operator installation.
Further temporary grants and M3 execution require separate approval.

### M1 authorization advisory

| Agent | Claim / finding | Verdict | Basis |
| --- | --- | --- | --- |
| security-review-expert | OS credential checks and digest binding do not alone establish protected human review; trusted presentation remains an unqualified production gate | COMPLETE | OS authorization documentation and existing review primitives; platform injection posture and trusted presentation remain unverified |

#### Agent Efficacy Report

| Agent | Type | Duration | Key contributions | Value |
| --- | --- | --- | --- | --- |
| m1-review-authorization | Custom security-review-expert, advisory | 946s | Distinguished OS credential checks, record integrity and protected presentation; identified unqualified same-account automation risks on both platforms | Medium |

Disagreements/scope corrections: do not inherit the legacy sudo/terminal
pattern as qualified service authorization, assume OS input-injection defaults,
or adopt hardware/display-attestation claims. Do not make proof of a person's
comprehension a service guarantee. The contract instead requires
protected complete-record presentation and a fresh authorized decision.
Credential lifecycle was outside the advisory response; its
revocation-based contract is explicitly distinguished from the current strict
in-memory authorizer.

Synergies: the advisory constrains the protected operator path; existing
auth/client/composition code establishes what lifecycle and trust controls
still need implementation. First-party Apple/polkit documentation supports
separating OS authorization from application transaction/presentation checks.

Custom agent feedback: keep legacy-workflow conclusions scoped to legacy
evidence; do not describe credential checks or proposed hardware as trusted
display attestation. Unverified platform details remain qualification gates,
not adopted facts. No agent-framework change is proposed by M1.
