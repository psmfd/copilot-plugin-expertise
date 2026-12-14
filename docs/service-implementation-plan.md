# Companion service implementation plan and progress

Last updated: 2026-12-14.

**Approval status.** M1 and M2 merged into `dev` through
[PR #11](https://github.com/psmfd/copilot-plugin-expertise/pull/11) and
[PR #12](https://github.com/psmfd/copilot-plugin-expertise/pull/12).
M3 Phases 1–4 passed synthetic verification on macOS ARM64.
Phase 5 guest qualification passed. [Phase 5A](#phase-5a-macos-bootstrap) passed local
verification and [integrated macOS guest checks](#integrated-macos-guest-results).
[Phase 5B](#phase-5b-installed-operator-and-platform-providers) is implemented
locally and exercised in the integrated guest runs.
[Phase 5C](#phase-5c-hybrid-release-verification) passed local synthetic
release checks on macOS ARM64. See the
[Phase 5D results](#phase-5d-integrated-guest-qualification) for privileged coverage.
[Phase 6 local results](#phase-6-results-and-review-record) are ready for review.
[PR #13](https://github.com/psmfd/copilot-plugin-expertise/pull/13) is open against dev.
See the [third review verification](#third-review-verification) for the latest recovery tests.
M4–M7, live migration and production activation remain unapproved.
Temporary synthetic host grants have been removed.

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
| M2 | Wire opt-in native tools against synthetic data | Done | M1 and M2 execution approved | [PR #12](https://github.com/psmfd/copilot-plugin-expertise/pull/12) merged at `32f9141`. Both hosts qualified, 154 tests passed and 18 threads resolved. |
| M3 | Implement protected runtime and installation | In progress | M1 complete, six-phase plan approved | [Disposable guest results](#phase-5-disposable-results) are followed by [integrated qualification](#phase-5d-integrated-guest-qualification) and [PR review](#pr-13-review-remediation). |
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

**Approved 2026-12-11.** The merge of [PR #12](https://github.com/psmfd/copilot-plugin-expertise/pull/12)
was held until remediation and requalification passed. The [CodeRabbit review](https://github.com/psmfd/copilot-plugin-expertise/pull/12#pullrequestreview-6309559837)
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

**Plan approved December 12, 2026.** Work from merged M2 on
`feat/protected-service-runtime` in a separate linked worktree. Preserve
both earlier checkouts. Present each phase for approval before execution.
Phase 5 guest qualification passed. Phase 6A–6F approved December 14, 2026.
New privileged test scopes require separate approval.
Record validation commands, results, platform, limitations and review
references in the progress log as work proceeds.

### Phase 1 verification

Approved and tested on December 12, 2026, on macOS arm64 with Node 24.17.0.
The [bootstrap contract](service-installation.md) describes the external
trust input, fixed [platform layout](../service/platform-layout.mjs),
[metadata and file integrity](../service/installation-manifest.mjs),
[descriptor checks](../service/protected-paths.mjs) and
[installed configuration](../service/service-config.mjs).

- `node --test tests/service-installation.test.mjs tests/service-protected-paths.test.mjs`
  passed 17 tests. [Configuration tests](../tests/service-installation.test.mjs)
  cover malformed and replaced metadata, authority and executable bytes.
  [Filesystem tests](../tests/service-protected-paths.test.mjs) include
  real macOS file and ancestor ACLs on disposable objects, concurrent
  substitution simulated during inspection, special files and ownership.
- `node --test tests/*.test.mjs` passed all 171 cases including the 154-test
  M2 baseline. Syntax, documentation links, whitespace, workflow checks,
  `scan-secrets --working-tree` and a redacted Gitleaks directory scan
  including untracked files passed.
- Tests ran unprivileged under one user. No installation was performed.
  The [test ACL helper](../tests/service-test-acl.py) is excluded from
  the installed trust chain. Trusted release distribution, native ACL
  and account providers, protected launch and distinct OS identities
  still require implementation or qualification. No Debian claim.

### Phase 2 verification

Approved December 12, 2026. The [offline build and verification procedure](service-installation.md#offline-runtime-qualification)
covers macOS ARM64 only and Debian 13 ARM64 and x64. At Phase 2, Debian evidence was
limited to synthetic target tests. Phase 5D covers the subsequent guest builds.

- Verified the Node 24.24.0 release signature with gpgv and compared the
  keyring with the pinned upstream commit. A modified signed checksum
  failed before extraction. The macOS ARM64 archive matched SHA-256
  `a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14`.
  `otool -L` showed only system libraries and frameworks.
- Two synthetic builds produced identical signatures and manifest SHA-256
  `8d9332046ad33e2c0648fb49bbcba9f23d6df0dc2f6069ebbb901b15d018036c`.
  With poisoned PATH, HOME, Node and dynamic loader variables in the parent,
  the packaged executable loaded the allowed modules and passed SQLite
  3.54.1 FTS5, savepoint rollback, crypto and TLS checks. macOS may add
  `__CF_USER_TEXT_ENCODING` to the child environment.
- The verified Node binary passed all 32 cases in
  `node --test tests/service-{adapter-client,native-integration,search-index}.test.mjs`
  with synthetic loopback. The terminal sandbox initially denied loopback.
  No Copilot grants or sandbox settings changed.
- `node --test tests/service-{installation,protected-paths,runtime}.test.mjs`
  passed 29 cases. See [package tests](../tests/service-runtime.test.mjs)
  and [synthetic archives](../tests/service-runtime-archive.py).
- `node --test tests/*.test.mjs` passed all 183 tests on Node 24.17.0.
  Syntax, links, whitespace, actionlint, offline zizmor and tracked and
  untracked secret scans passed. The linked checkout reproduced the
  manifest digest above. No service installation, privileged testing
  or production signing.

### Phase 3 verification

Approved December 12, 2026. Tested the [persistent lifecycle](service-installation.md#persistent-lifecycle)
on macOS ARM64 using unprivileged synthetic state and IPv4 loopback.

- `node --test tests/service-{database,lifecycle}.test.mjs` passed ten
  cases. [Database tests](../tests/service-database.test.mjs) verified
  restart, receipt replay and conflict, draft isolation, interrupted
  migration rollback, explicit upgrade, damaged or missing state, identity,
  schema and sidecar refusal. [Lifecycle tests](../tests/service-lifecycle.test.mjs)
  covered empty enrollment, TLS replacement, port collision, direct launch
  refusal, host overrides and one-second forced closure of a partial handshake.
- The verified Node 24.24.0 executable passed 15 tests with
  `--test tests/service-{database,lifecycle,adapter-server,native-integration}.test.mjs`.
  Two synthetic packages matched with manifest SHA-256
  `dfc4037a0fa96acb33216dd018185f154484dc31342c05013d4d378de7094b8a`.
  A separate disposable build containing the actual entry point refused
  direct execution without the protected launcher.
- Node 24.17.0 passed all 193 cases with `node --test tests/*.test.mjs`.
  Syntax, whitespace, workflow and secret checks passed. No host grants,
  installation, actual supervisor signal tests, cross-identity qualification
  or Debian execution. Migration rollback used an injected SQLite denial.
  Power-loss recovery is unqualified.

### Phase 4 verification

Approved December 12, 2026. The [administration command](../scripts/service-admin.mjs)
and [recovery contract](service-installation.md#administration-and-recovery)
were exercised in isolated directories on macOS ARM64.

- The verified Node 24.24.0 executable passed all 13
  [administration tests](../tests/service-admin.test.mjs) with
  `node --test tests/service-admin.test.mjs`. Coverage includes both dry
  runs, collision refusal, release and destination tampering, retries
  around initialization, registration, migration, selection and supervisor
  restart, private data retention, bounded output and interrupted removal.
  The in-process supervisor exercised synthetic TLS on IPv4 loopback.
- The [offline exercise](../tests/qualify-service-admin.mjs) passed preflight,
  dry run, stopped install, verification and removal with the signed upstream
  archive, real application entry point and disposable package key. Verified
  that private state survived removal before fixture cleanup.
- Node 24.17.0 passed all 206 repository cases with
  `node --test tests/*.test.mjs`. Syntax, whitespace, workflow and both
  secret scans passed. Debian paths were simulated only.
- The local store refuses root. Native descriptor-relative writes, protected
  launcher and providers, real account provisioning, system supervision
  and cross-identity tests remain open. No privileged operations, grant
  renewals or production changes. Interrupted commands were simulated with
  injected failures. Stale locks require independent recovery.

### Phase 5 local checks

Phase 5 approved December 12, 2026. [Supervision and qualification](service-installation.md#platform-supervision)
covers the fixed launchd and systemd definitions, native generation staging,
pre-execution checks, account and supervisor operations and guest probes.

- macOS ARM64, Node 24.17.0. All 212 tests passed with
  `node --test tests/*.test.mjs`, including six
  [platform tests](../tests/service-supervisor.test.mjs). The plist passed
  `plutil -lint`. Native compilation with warnings as errors, desktop
  refusal, actual ACL rejection and signature substitution checks passed.
  Syntax, workflow, whitespace and secret checks passed.
- The offline Node 24.24.0 archive exercise compiled the launcher and staging
  tool with the actual application pins, checked bootstrap syntax and
  returned `NATIVE_BUILD_AND_DESKTOP_REFUSAL_PASS`.

### Phase 5 disposable results

December 12–13, 2026. The operator approved disposable guest elevation
and cleanup. Tested macOS first. After reproducing the launch refusal,
continued independent Debian checks. Both used verified Node 24.24.0
ARM64 packages, temporary Ed25519 signing authority, synthetic SQLite
state and TLS identities. Guest root provisioned the installation. The
non-login service and desktop test identities had distinct UIDs and GIDs
812 and 813. No production data, enrollment or workstation installation.

| Check | macOS 15.7.7 ARM64 | Debian 13.5 ARM64 |
| --- | --- | --- |
| Native stage, definition and state | Passed staging, plist lint and initialization | Passed staging, systemd verification and initialization |
| Real service and desktop probes | Passed before and after cold boot | Passed before and after cold boot and upgrade |
| Supervisor launch | Blocked by supplementary groups, exit 1 | Running with dedicated UID, GID and NoNewPrivileges |
| Listener and unauthorized transport | No listener, unqualified | Only 127.0.0.1:34219, pinned TLS returned unauthorized |
| Controlled and forced restart | Blocked | Both recovered with new PIDs |
| Cold boot | State inspected successfully, launch refusal reproduced after manual registration | New boot ID, automatic launch, identical database, TLS key and configuration hashes |
| Changed application bytes and ACL | Guest checks blocked by identity failure | Both refused by native launcher. Restored original application and verified recovery |
| Interrupted upgrade | Blocked | Mismatched selection refused. Matching second launcher restored operation with unchanged database and key |
| Log check | Fixed native refusal diagnostic, no successful service log evidence | Unit journal contained none of the tested query, authorization, private path or key markers |
| Cleanup | Unregistered, verified account, key and database retained, deleted clone | Disabled and unregistered, verified account and private hashes retained, deleted clone |

**macOS blocker.** The standard Tart host-only mode required workstation
elevation. The original clone ran through Virtualization.framework with
a guest-agent socket, isolated DHCP-only attachment, no host shares and
clipboard sharing off. The alternate base was unnecessary. Temporary
diagnostics in the clone identified the group check. Launchd supplied
812, 12 (everyone), 61 (localaccounts), 701 (sharepoint) and 100
(lpoperator) despite `InitGroups=false`. The original definition and
launcher reproduced the failure after reboot. Keep the single-group
contract. The table records the original definitions. A separately approved
[guest experiment](#macos-identity-helper-experiment) followed.

**Debian scope.** Lima initially forwarded an unrelated guest port before
service installation. Stopped the clone and persisted plain mode with empty
mounts, provisioning disabled, no agent forwarding and explicit forwarding
exclusions. Verified no host mounts or application forwards on the test
boots. The service unit restricted addresses to IPv4 loopback. Compile
both native tools with `-D_GNU_SOURCE` on Debian. The first staging build
omitted it and failed to declare `renameat2`. No new dependency was needed.

These runs exercised the native tools, actual system supervisors and
[guest probes](../tests/service-platform-probe.mjs) through disposable
operator scripts. They did not demonstrate end-to-end production installer
provider wiring, release trust distribution, crash-safe configuration
replacement or Debian x64. The upgrade used a second disposable signed
build and tested a mixed configuration and launcher. Cleanup removed the
active definitions, configurations and launchers before clone deletion.
Full runtime removal was tested separately in Phase 4. Keep Phase 5 open.

### macOS identity helper experiment

December 13, 2026. The operator approved a guest-only test in a fresh
isolated clone of the original macOS 15.7.7 ARM64 base. Only the temporary
launchd definition changed. It started a separate root-owned executable
(mode 0555) as guest root. The helper accepted no arguments, checked the
fixed non-login account, set the group list to 812, then dropped GID and
UID to 812. Attempts to restore either ID to zero failed with EPERM.
It checked real and effective IDs and groups before executing the unchanged
launcher with a fixed path and environment. Node ran as 812:812.

- The first build with `_DARWIN_C_SOURCE` reported five groups and
  refused startup. [Apple's unistd.h](https://github.com/apple-oss-distributions/Libc/blob/main/include/unistd.h#L449-L453)
  selects an extended API with this macro. With `-std=gnu11` and neither
  extended group macro, `nm -u` showed the same `_getgroups` symbol as
  the launcher and packaged Node. The helper reported one group. A separate
  post-drop probe opened a root-owned mode 0040 file for GID 812 and got
  EACCES for equivalent files with GIDs 12, 61, 701 and 100.
- Both roles passed file probes and could neither write the helper nor
  invoke it successfully. Only 127.0.0.1:34219 listened. Pinned TLS
  rejected an unauthorized query. Controlled and forced restarts changed
  PIDs. Modified application bytes and an added ACL each caused refusal.
  Restoring the file recovered service.
- A new boot session started the service automatically with identical
  database, key and configuration hashes. Mixed releases failed closed.
  The second matching launcher restored service and both role probes
  passed. The test stderr file contained none of the checked query,
  authorization, bearer, private key or installation path markers.
- Unregistered the job and removed its definition, helper, launcher and
  configuration. Verified account retention and unchanged database and
  key hashes, then deleted the clone.

### Phase 5A macOS bootstrap

Approved December 13, 2026. The [macOS bootstrap](service-installation.md#macos-bootstrap)
integrates the privilege drop and a fixed-path installer writer. The
installer binds reserved IDs and the launcher digest, validates independent
release pins and verifies installed members before registration and start.
The service and Node retain strict identity checks. Debian supervision and
the pilot are unchanged.

- Node 24.17.0 on macOS ARM64 passed 219 tests. Ran the eight search tests
  separately with the verified interpreter and their own macOS sandbox.
  The other 211 ran under a loopback-only network policy. Six new
  [tests](../tests/service-bootstrap.test.mjs) cover source and installed
  substitution, permission bits, simulated account and privilege failures,
  group imports, interrupted replacement and removal, and final checks
  before registration and start.
- Offline `tests/qualify-service-launcher.mjs` and
  `tests/qualify-service-admin.mjs` used the verified Node 24.24.0 archive
  and disposable signing keys. Local staging used compiled binaries and
  a synthetic destination. No root execution or launchd registration.

### Integrated macOS guest results

December 13, 2026. The operator approved a fresh disposable run. Used
a clone of `af-copilot-macos-runner` on macOS 15.7.7 ARM64 with isolated
DHCP, guest sockets, no host shares or clipboard, and guest-only elevation.
Built two disposable signed generations from verified Node 24.24.0.
Guest operator scripts drove the repository staging tool, native writer,
unmodified launchd definition, identity helper, launcher and role probes.

- The writer installed root-owned executables at 0555 and the binding and
  plist at 0444. The service remained offline through the first cold boot
  without a launchctl override. Explicit enable and bootstrap started Node
  as 812:812 on 127.0.0.1:34219 only. Pinned TLS rejected an unauthorized
  search. The service and desktop accounts passed the file and helper
  denial probes. A separate executable using the same identity routines
  read a group-only file for GID 812 and was denied for 12, 61, 701 and 100.
- Controlled and forced restarts changed PIDs. Direct root launch of the
  non-root launcher, a mismatched reserved UID, altered application bytes
  and an added ACL each failed closed. The writer rejected changed installed
  helper and plist bytes and a staged digest mismatch. Restoring the
  originals recovered service. The second cold boot started it automatically
  with identical database, TLS key and configuration hashes.
- A new launcher with the old binding failed before startup. The new pair
  with old configuration also failed. Matching the configuration recovered
  service under the second generation. Both role probes and transport
  passed again. Disabled and unregistered the job, removed the four
  bootstrap members through the writer and removed the test configuration.
  Verified account retention, unchanged database and key hashes and no
  listener. Shut down and deleted only the test clone.

The guest used operator-supplied test pins and direct configuration copies.
This run predates the installed operator and provider integration.
The plist discards stdout and stderr. This run did not audit unified logs.

### Phase 5B installed operator and platform providers

Approved December 13, 2026. The [installed operator](service-installation.md#installed-operator-boundary)
connects administration to native ACL checks, account reservation and ownership
receipts, generation staging and retirement, private initialization, offline
migration, bootstrap verification and observed supervisor state on both
platforms. Installer records use fixed paths and descriptor-relative
publication with prior digest checks and recovery markers.

Local evidence uses synthetic data only. The [provider tests](../tests/service-installer.test.mjs)
exercise directory and supervisor evidence, rejection of a checkout,
open-descriptor ACLs, exclusive publication, certificate creation and
interruption after selection and withdrawal on both simulated targets.
The offline native and administration exercises use the verified macOS
ARM64 Node 24.24.0 archive and disposable signing keys. The administration
exercise uses the local file store.

On macOS ARM64, Node 24.17.0 passed 229 tests, including ten new cases.
Ran 221 with `node --test` under a loopback-only sandbox and the eight
`tests/search.test.mjs` cases separately under their built-in sandbox
with the verified Python interpreter. Both offline qualification scripts
passed, as did plist, local link, syntax, workflow and whitespace checks
and both secret scans. No elevated installation or VM run in Phase 5B.

### Phase 5C hybrid release verification

Implemented [hybrid signing and independent verification](service-installation.md#hybrid-release-verification)
with offline Ed25519 plus SLH-DSA-SHA2-192s delegation and rollback,
and Ed25519 plus ML-DSA-65 release signatures. Operators live in separate
generation directories to retain the previous verified tools during upgrade.
The protected checkpoint records authority changes, revocations, release
sequence and pending activation. Signing uses external callbacks.

Nine [synthetic tests](../tests/service-release.test.mjs) cover signature
substitution, rotation, expiry, revocation, replay, architecture binding,
rollback, inventory tampering, interruption and desktop refusal.
The [offline check](../tests/qualify-service-release.mjs) passed with
a separate verifier and packaged Node 24.24.0 on macOS ARM64. Debian
catalog checks exercise policy only. Production trust provisioning and
private key custody remain open.

The Phase 5D plan required approval for disposable macOS ARM64,
Debian 13 ARM64 and Debian 13 x64 runs. The scope covered
real directory and supervisor responses, registration and restart across
reboot, cross-account denial, interrupted replacements, migration, retention
and cleanup. Simulated interruption does not establish power-loss safety.
No live installation or production authority is granted.

### Phase 5D integrated guest qualification

December 13, 2026. Approved guest-only elevation and cleanup on macOS
ARM64, Debian 13 ARM64 and Debian 13 x64. No workstation installation,
host mounts, clipboard sharing, external guest networking or enrollment.
The fixtures used UID and GID 812, port 34219, empty synthetic state and
two disposable hybrid-signed releases built against Node 24.24.0. Each
run used the standalone verifier, an independently supplied root key set,
a pinned native writer and explicit catalog digests. No checkout ran
with installer privileges.

**macOS 15.7.7 ARM64.** Two disposable clones of
`af-copilot-macos-runner` used isolated DHCP and the guest agent.
Verified the transfer SHA-256 before provisioning the independent verifier.

- Initialized trust and staged the release. Preflight and dry run returned
  ready. Install returned stopped and verify succeeded. Explicit start
  and restart ran under the dedicated account on IPv4 loopback. The
  desktop account could read neither the database nor the TLS key.
- A different boot time confirmed a cold boot. The job was running.
  Upgraded while running and verified the replacement. Database and TLS
  key hashes matched before and after both boot and upgrade. Replaying
  the old catalog and changing the ML-DSA proof mode to 0644 both failed.
  Restoring 0444 allowed stop, start, stop and uninstall. Confirmed
  registration and listener gone, UID and private hashes retained.
- In the second clone, prepared the schema 1 fixture under the service
  identity. Start refused it. Dry run preserved the database. A deliberately
  occupied staging directory interrupted the upgrade after the trust
  checkpoint. The previous release could not start and the database hash
  stayed unchanged. Removed only the empty test obstruction. Retrying the
  same signed upgrade migrated to schema 2, verified and started. Stop
  and uninstall succeeded with unchanged TLS key. Both clones were deleted.

This exercises a controlled staging failure. Abrupt power loss during
publication, production key custody and trust distribution remain untested.

**Debian 13.5.** Used disposable QEMU overlays with no network adapters,
read-only bases and read-only installation media. The operator approved
guest-only build prerequisites. APT used the guest Debian keyring and
signed trixie indexes from local media. Both images lacked gpgv. The x64
image also needed GCC and libc development files. Built with a separate
unprivileged account. Checked the media digest and pinned Node archives
before use. Neither guest received workstation credentials.

- ARM64 used the stopped `af-copilot-linux-base` disk and hardware
  virtualization. The base's Lima per-boot script reported a warning
  without Lima integration. The separate qualification script completed
  both boots. Preflight, dry run, stopped install, verify, start, restart,
  loopback listener and cross-account denial passed. The service came
  back running with a different boot ID. Verified a running upgrade,
  refused replay and stopped and uninstalled. The account and database
  and key hashes survived. The unit and listener were absent.
- x64 used software emulation and a cached Debian 13 generic cloud
  image. Verified the base against its cached SHA-512 digest. This
  establishes behavior under emulation only. Preflight, dry run, stopped
  install, verify, start, restart and IPv4 loopback passed. After a cold
  boot with a new boot ID, all three [platform probes](../tests/service-platform-probe.mjs)
  passed. Checked desktop and service write denial for the checkpoint,
  operator Node and systemd unit. Forced termination produced a different
  PID. The pinned transport rejected the unenrolled credential. The unit
  journal contained none of the tested query, bearer, private key or
  private path markers. With the service stopped, changed one application
  byte, restored it, added an ACL and removed it. The native launcher
  refused each altered tree and verified startup succeeded after recovery.
  The running upgrade passed and replay failed. Verified the new release,
  stopped it and uninstalled. Both private hashes and the account survived.
  Neither the unit nor the listener remained.

Both Debian guests powered down. Removed the disposable overlays and
temporary build material. The QEMU guests had no vsock device. The
systemd SSH generator reported this at boot. No SSH service was needed
for the qualification. The signed release and administrative checks used
the guest console and local media.

### Phase 6 regression, documentation and review

Approved December 14, 2026 as one local implementation phase, 6A–6F.
Use synthetic data, sandboxing on, bypass off and no MCP. Preserve the
dirty worktrees, live approved-only pilot, default plugin and setup.sh.

| Step | Work and evidence required |
| --- | --- |
| 6A | Review tracked and untracked M3 changes against ADR-004. Check protected paths and identities, runtime integrity, both signature suites, delegation, revocation, rollback, installer transactions, SQLite and TLS, supervision and M2 compatibility. Classify findings by severity, fix confirmed defects and add regressions. |
| 6B | Reproduce the 154-test M2 baseline and run the 238-test M3 baseline plus new cases. Cover failure injection, recovery, permissions, signatures, persistence and offline packaging. Repeat timing-sensitive tests. Require all tests to pass with no unexplained omissions. |
| 6C | Map acceptance criteria to tests and Phase 5D evidence for macOS ARM64, Debian 13 ARM64 and emulated Debian 13 x64. Verify default search-only registration, synthetic tools, empty enrollment and pilot isolation. Flag any changed security boundary for targeted guest requalification. |
| 6D | Check Node, Python, Bash 3.2, native warnings as errors, supervisor definitions, workflow syntax and security, links, whitespace, artifact inventory and both secret scans. Review CI coverage and retain pinned actions. Hosted checks follow publication. |
| 6E | Update README, service and installation guides, this tracker and the local handoff. Retain ADR-004. Explain power-loss limits, production trust and custody, emulation, empty enrollment and M4–M7 boundaries. |
| 6F | Prepare one local PR draft from feat/protected-service-runtime into dev. Include architecture, hybrid signing, privilege boundaries, platform evidence, residual risks, reviewer guidance and a complete sanitized file inventory. Present readiness before committing. |

Local readiness requires no open critical or high findings, passing
regressions and repository checks, evidence for each target, unchanged
pilot behavior, clean secret scans, consistent documentation and a
reviewable PR draft. After separately authorized publication, review hosted
checks, reconcile findings with evidence, obtain re-review and present a
merge recommendation. New dependencies, temporary grants, new privileged
runs, production signing or provisioning, commit, push, PR publication,
merge, activation and M4 each remain separately gated.

#### Phase 6 results and review record

December 14, 2026. Reviewed the M3 inventory against
[ADR-004](../adrs/004-production-service-boundaries.md), including new
files outside the tracked diff. No open critical or high findings were
identified in this local review. External review remains pending.

- **6A · Medium, fixed.** The verifier accepted malformed nested checkpoint
  fields during authority updates. It could also accept a matching catalog
  digest with contradictory saved selection fields. The checkpoint is
  installer-owned. No unprivileged write was demonstrated. The verifier
  now validates the complete authority and selection records, pending
  operation and retained generation, then compares each signed selection
  field when reusing a catalog. Two [regression tests](../tests/service-release.test.mjs)
  failed before the change and passed afterward. Corrupt state still
  requires independent recovery.
- **6B · Passed.** Node 24.17.0 on macOS ARM64 passed 154/154 tests in
  an isolated export of M2 at `32f9141`, then 240/240 on M3 (238 existing
  and two new). Ran `node --test` on all test files except search in a
  loopback-only sandbox. The eight search tests ran separately in their
  own sandbox. No skips. Three more runs of lifecycle, adapter-server and
  admin passed 22/22 each. The offline runtime, launcher, admin and
  [release check](../tests/qualify-service-release.mjs) passed with the
  signed Node 24.24.0 macOS ARM64 archive, SQLite 3.54.1 and FTS5.
- **6C · Compatibility.** Compared setup.sh, plugin.json, extensions,
  snapshot publisher and ADR-004 against the merged baseline. No changes.
  [Default entry](../tests/service-entry.test.mjs), [synthetic tools](../tests/service-tools.test.mjs)
  and [native integration](../tests/service-native-integration.test.mjs)
  passed. The service still starts with empty enrollment. No live pilot
  access, client profile changes or CLI/VS Code grant renewals.
- **6D · Low, fixed.** Only Ubuntu ran service tests in CI, leaving macOS
  identity, launchd and ACL cases uncovered. Added a focused Node 24
  run and plist lint to the existing macOS job with the same pinned
  actions. Its 41 tests passed locally. Syntax, Bash 3.2, native compilation
  with warnings as errors, plist lint, systemd contract tests, actionlint,
  offline zizmor, links, whitespace, artifact checks and both working-tree
  secret scans passed. Hosted CI has not run on this unpublished change.
- **6E–6F · Local review package.** Reconciled README and both service
  guides. Prepared the PR description and file inventory locally.
  Production key custody, trust distribution, abrupt power loss and
  hardware-native Debian x64 remain outside the verified evidence.

#### Phase 6 acceptance evidence

| Requirement | Evidence |
| --- | --- |
| Protected runtime and independent verification | [Runtime](../tests/service-runtime.test.mjs), [protected paths](../tests/service-protected-paths.test.mjs) and [hybrid release](../tests/service-release.test.mjs) checks |
| Dedicated identity, supervisor, access denials and persistence | [Phase 5D](#phase-5d-integrated-guest-qualification) plus [supervisor](../tests/service-supervisor.test.mjs) and [installer](../tests/service-installer.test.mjs) tests |
| Bounded shutdown, migrations and interrupted changes | [Lifecycle](../tests/service-lifecycle.test.mjs), [database](../tests/service-database.test.mjs) and [admin](../tests/service-admin.test.mjs) tests, including stalled TLS and offline migration |
| Changed verifier boundary | Targeted disposable requalification below, with separate approval for guest elevation and offline build tools |

The revised standalone verifier ran in fresh macOS 15.7.7 ARM64,
Debian 13.5 ARM64 and emulated Debian 13.5 x64 guests. With the service
installed but stopped, the guest test changed one field at a time in the
synthetic checkpoint. Sequence zero, schema zero and an upgrade without
a retained release blocked authority updates. A contradictory version
blocked verification. Each refusal preserved the supplied bytes. The
fixture restored the original record after each case. All targets emitted
`CHECKPOINT_REFUSAL_PASS`, verified normally, started and ran after a
cold boot. The second signed release upgraded and verified. Each target
rejected replay, stopped and uninstalled with database and TLS key hashes
unchanged (`REQUALIFICATION_PASS`). No external guest network, host
shares, production keys or workstation installation. All test guests
shut down and disposable copies were removed.

### PR 13 review remediation

The [CodeRabbit review](https://github.com/psmfd/copilot-plugin-expertise/pull/13#pullrequestreview-6330336114)
on `e4da188` raised 17 inline findings and four architecture observations.
Two observations repeat the expiry and reinstall findings. The other two
cover independent containment and partial launchd startup. The original
CodeQL run reported no alerts for Actions, Python or JavaScript/TypeScript.
It did not cover the native helpers.

| Approved phase | Changes and regression evidence |
| --- | --- |
| 1. Release validation and tests | Check [catalog fields](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803283) before signing, align [bootstrap limits](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803392) at 4 MiB and use a valid [grammar fixture](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803428). Test [receipt interruptions](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803351) on both platforms. |
| 2. Filesystem recovery | Distinguish [post-rename sync failures](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803214), undo only a [new lock](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803233) on sync failure, reverify [moved releases](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803250), isolate [partial writes](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803270) and resume [interrupted retirement](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803334) by checking each surviving pin. |
| 3. Retained installations | Limit the [TLS expiry exception](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803297) to offline stop and removal. Require explicit [migration after removal](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803311). Write [account intent](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803324) before creation and confirm the group separately. |
| 4. Supervisor recovery | Recognize registered [failed](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803416) and [disabled-running](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803405) units and enabled, unloaded jobs. Verify the definition and confirm stop before offline work. Expose [pending status](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803371) without package execution. |
| 5. Trust recovery and analysis | Use distinct offline root purposes for [expired retries](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803362) and emergency stop. Preserve rollback checks across [reinstall](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4912803380). Add manual-build C/C++ CodeQL on Linux and Clang analysis on macOS ARM64. |

**Receipt finding disputed.** Registration and withdrawal disable a job
that is already offline. The [observer](../scripts/service-supervisor.mjs)
returns `absent` without a receipt and `stopped` with one for the same
disabled, unloaded job. Both operations can repeat. See the
[interruption tests](../tests/service-installer.test.mjs),
[systemctl disable](https://manpages.debian.org/trixie/systemd/systemctl.1.en.html#disable)
and [launchctl disable and print-disabled](https://keith.github.io/xcode-man-pages/launchctl.1.html).
Running or enabled jobs require separate handling.

Local synthetic results on macOS ARM64 with Node 24.17.0 were 254/254
(246 loopback-only and eight isolated search tests), three additional
25/25 lifecycle, adapter and administration runs and 52/52 macOS cases
including Clang analysis. No skips. The offline runtime, launcher, admin
and hybrid release checks passed with signed Node 24.24.0. See the
[release](../tests/service-release.test.mjs), [admin](../tests/service-admin.test.mjs)
and [installer](../tests/service-installer.test.mjs) regressions.

**Disposable requalification.** Approved guest-only root tests used two
freshly signed synthetic releases per target, no external guest network
and no host shares. macOS ARM64 exercised enabled but unloaded launchd.
Debian 13 ARM64 and emulated Debian 13 x64 exercised disabled but running
systemd units. Each guest repeated release staging, rejected a truncated
generation stream, installed, recovered supervision, stopped without
delegation through the independent verifier and started across a cold
boot. After uninstall, the newer release reused the same key and database
bytes. Replay failed. A forced retirement collision preserved the marker
and a simulated interruption with one pinned member already removed
completed on retry.

One immediate macOS stop after reinstall was refused. The launchd report
later showed an earlier exit and a running replacement. Stop succeeded
with the listener present. A further install, start, listener check,
verify, stop and uninstall passed. The cause of the earlier exit was not
established. A supervisor PID alone does not prove listener readiness.
The checks simulate interruption and do not qualify sudden power loss.
Machine-native Debian x64 and production deployment remain outside scope.

### PR 13 second review

The [second review](https://github.com/psmfd/copilot-plugin-expertise/pull/13#pullrequestreview-6331098524)
followed resolution of all 17 original threads at `8379f47`. Both CodeQL
analyses passed. The four follow-up phases were approved on December 14.

1. [Trust initialization](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4913405136).
   Retry only an identical protected initial checkpoint after directory sync.
2. [Restart containment](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4913405160).
   Stop a verified registered Debian job in its automatic restart delay.
3. Require application readiness before completing running upgrades.
   Preserve the transaction and previous generation on failure.
4. Run local regressions, controlled fault tests and offline qualification.
   Record guest and PR evidence under their separate approvals.

#### Second review verification

Local ARM64 macOS tests passed 259/259 with Node 24.17.0, including 251
in the loopback-only sandbox and eight isolated search tests. No skips.
Three further lifecycle, adapter and administration runs passed 28/28 each.
The focused macOS and Clang analysis run passed 54/54. The pinned Node
24.24.0 runtime, native launcher and administrative checks passed. The
offline hybrid verifier reached the test timeout once and passed on an
unchanged rerun. The native build and secret, syntax, link and workflow
checks passed.

- [Trust and containment](../tests/service-release.test.mjs) cover a
  simulated sync failure after visible publication, repeat initialization,
  damaged or advanced state, expiry, definition mismatch and automatic
  restart. [Supervisor tests](../tests/service-installer.test.mjs) reject
  unknown ownership, fragment mismatch and PID changes.
- [Readiness](../tests/service-lifecycle.test.mjs) covers delayed bind,
  stale startup identifiers, identity substitution, selection mismatch
  and an unrelated listener. [Administration tests](../tests/service-admin.test.mjs)
  show the upgrade remains pending through failed readiness, including
  after schema migration. A retry never reruns the completed migration.
- Approved disposable macOS ARM64, Debian 13 ARM64 and emulated Debian 13
  x64 used two synthetic signed releases per target. Repeated initial trust
  preserved identical bytes and initialization after installation failed.
  Both Debian targets entered `auto-restart` with the port occupied and
  accepted independent containment with the delegation withheld. The
  harness checked disabled and inactive state.
- Each target started, verified, restarted and booted again. A separate
  unprivileged process occupied the port during a running upgrade.
  `upgrade-incomplete`, both generations and the upgrade marker survived.
  Releasing the port and retrying the same upgrade restored running
  service, removed the previous generation and allowed verification, stop
  and uninstall. No host shares, external guest network, workstation
  installation, production keys or live data. The guest checks simulate
  faults and do not establish physical power-loss durability.

### PR 13 third review

The [third review](https://github.com/psmfd/copilot-plugin-expertise/pull/13#pullrequestreview-6331893644)
identified two recovery gaps after the 19 inline threads were resolved.
All four phases, isolated guest retests and publication after validation
were approved on December 14.

1. Permit ordinary authenticated stop during a pending installed upgrade.
   Keep its transaction and desired state for an explicit upgrade retry.
2. Persist the installation and desired state in a versioned verifier
   checkpoint. Reconcile local progress through final checkpoint publication.
3. Inject failures around local and verifier commits. Exercise recovery in
   disposable macOS ARM64, Debian 13 ARM64 and emulated Debian 13 x64 guests.
4. Update operator documentation, publish evidence and obtain re-review.
   Merge and production activation remain separate.

#### Third review verification

The [verifier](../scripts/service-release-trust.mjs) now permits a
currently authorized stop of the exact pending installed upgrade. It
keeps both release references and the version 2 installation and
desired-state binding. The [operator](../scripts/service-admin.mjs)
checks the initial observation under lock and reconciles both sides of
local marker cleanup. See [upgrade recovery](service-installation.md#upgrade-recovery-and-ordinary-stop)
for the state combinations and version 1 limits.

- Node 24.17.0 on macOS ARM64 passed 266/266 tests. The loopback-only
  sandbox ran 258 and eight isolated search tests ran separately.
  Three repeated lifecycle, adapter and administration runs passed
  31/31 each. The macOS subset passed 58/58 including Clang analysis.
  No skips. Offline runtime, launcher, administration and hybrid release
  verification passed with pinned Node 24.24.0. Syntax, workflow, plist,
  link, whitespace and working-tree secret checks passed.
- [Release tests](../tests/service-release.test.mjs) cover both sides of
  initial and final checkpoint publication, result mismatch, revoked
  and expired authorization, unchanged stop checkpoints and legacy marker
  validation. [Administration tests](../tests/service-admin.test.mjs)
  cover drift after preflight, missing and conflicting evidence, ordinary
  stop, readiness and supervisor recovery for both desired states.
- Disposable macOS ARM64, Debian 13 ARM64 and emulated Debian 13 x64
  each used three signed synthetic releases. The guest harness refused
  the final native checkpoint write after local retirement and marker
  cleanup. Two ordinary stops preserved the pending checkpoint bytes.
  After cold boot, retry restored running service and verified readiness.
  The stopped case interrupted dispatch before operator mutation and
  again before final publication. Retry preserved stopped state. All
  targets verified and uninstalled. The harness injected failures in
  its own process without changing the signed packages or adding an
  installed fault switch. These checks do not simulate sudden power loss.
- No external guest network, host shares, production data or workstation
  installation. The earlier macOS startup exit remains unexplained.
  Production activation and merge require separate approval.

### PR 13 fourth review

The [security summary](https://github.com/psmfd/copilot-plugin-expertise/pull/13#issuecomment-7698197951)
retained two minor findings for version 1 transactions after local cleanup.
The approved scope separates containment from recovery.

- [Ordinary stop](../scripts/service-release-trust.mjs) verifies current
  authority and both packages. When the marker is absent, the independent
  verifier checks replacement selection, reservation, retirement, receipt
  and supervisor definition under the trust lock. It disables the job
  without executing the legacy operator or publishing a checkpoint.
- [Independent recovery](service-installation.md#containing-a-pending-version-1-upgrade)
  remains required for lost intent. A stop cannot establish the former
  running state. Exact retry still requires the original protected marker.
- [Synthetic regression](../tests/service-release.test.mjs) checks repeat
  stop, unchanged trust bytes, blocked retry and refusal of mismatched
  or conflicting evidence. Prior guest evidence covers version 2 only.

### PR 13 fifth review

The user approved both findings in the [review of 1f039e8](https://github.com/psmfd/copilot-plugin-expertise/pull/13#pullrequestreview-6333042296).

- [macOS containment](https://github.com/psmfd/copilot-plugin-expertise/pull/13#discussion_r4914945444).
  A registered KeepAlive job may be loaded without a running process.
  The [supervisor](../scripts/service-supervisor.mjs) accepts a unique
  matching launchd path for independent containment after verification
  of the registration and definition. The verifier disables and unloads
  the job and requires confirmation of both. Readiness still requires
  a running process.
- [Version 1 recovery](service-installation.md#containing-a-pending-version-1-upgrade).
  When the previous generation remains selected without an upgrade marker,
  treat it as potentially active. Require independently authorized emergency
  containment, preserve the pending checkpoint and seek separate recovery.
- [Synthetic regression tests](../tests/service-release.test.mjs) reproduced
  the launchd refusal before the fix. Both containment paths now pass.
  Tests cover conflicting paths, ineffective control, repeated stop,
  preserved trust bytes and separate authorization for the previous job.
  The macOS subset passed 60/60. Adding administration tests yielded
  80/81 with one sandbox denial binding a loopback listener.
- The approved isolated rerun passed all 268 synthetic tests on macOS
  ARM64 with Node 24.17.0. The loopback sandbox passed 260/260, including
  the previously blocked administration test and both containment cases.
  The eight search tests passed in their own sandbox. Job control was
  simulated in the local suite.

#### Fourth and fifth review guest verification

The user approved disposable retests and publication to PR #13 after
validation. Each guest used the standalone verifier, two synthetic
hybrid-signed releases and pinned Node 24.24.0. The test harness placed
a version 1 pending checkpoint at two points in the installation lifecycle.
This reproduces the saved state, without simulating power loss. Only
the disposable fixture harness restored its own snapshots between cases
and for cleanup. Operators must follow the [independent recovery procedure](service-installation.md#containing-a-pending-version-1-upgrade).

| Disposable target | Observed restart delay | Previous selection | Replacement after retirement | Cold boot |
|---|---|---|---|---|
| macOS 15.7.7 ARM64 | launchd `spawn scheduled`, no PID | Signed emergency stop passed | Two ordinary stops passed | Disabled and unloaded |
| Debian 13 ARM64 | systemd `auto-restart` | Signed emergency stop passed | Two ordinary stops passed | Disabled and inactive |
| Debian 13 x64 under emulation | systemd `auto-restart` | Signed emergency stop passed | Two ordinary stops passed | Disabled and inactive |

- With the previous generation selected, ordinary stop, exact retry and
  unsigned emergency stop were refused. A signed containment grant stopped
  the job. With the replacement selected, a synthetic loopback listener
  occupied its port to exercise actual supervisor restart behavior.
- Both paths preserved the checkpoint bytes and `upgrade-incomplete`.
  Retry remained blocked after containment. A further stop after cold
  boot preserved the same bytes. Verification and uninstall passed after
  the harness restored the completed test fixture.
- The initial Debian media lacked three build dependencies and the first
  ARM64 check counted virtual interfaces. Fresh overlays used corrected
  media, signed Debian indexes, no network adapters and no default route.
  The macOS clone used isolated DHCP and guest sockets. No host shares,
  host elevation, external guest network or production installation.

### PR 13 sixth review

The user approved the [macOS ordinary stop finding](https://github.com/psmfd/copilot-plugin-expertise/pull/13#pullrequestreview-6334239330).
The [installed operator](../scripts/service-installer.mjs) now checks
the protected receipt at inspection and before stop. Only the macOS
stop path accepts a loaded job with a unique matching path and no PID.
It verifies the bootstrap before control and requires the job to be
unloaded and disabled. Readiness retains its PID and TLS requirements.

- [Version 2 recovery](service-installation.md#upgrade-recovery-and-ordinary-stop)
  uses explicit stop before retry when launchd is between attempts.
  Stop preserves the marker and desired state. An explicit retry must
  establish readiness before completing a running upgrade.
- [Installer tests](../tests/service-installer.test.mjs) check receipt
  changes, wrong paths and separation from readiness checks.
  [Administration tests](../tests/service-admin.test.mjs) reproduced
  the refusal before the fix and cover ordinary stop, failed shutdown,
  repeated stop and interrupted upgrade recovery.
- The macOS subset passed 61/61. Administration passed 21/22 with one
  loopback bind denied by the default sandbox. Offline hybrid release
  qualification passed with pinned Node 24.24.0. The preceding guest
  results cover independent containment only.

#### Sixth review verification

The user approved isolated testing, disposable guest requalification
and publication to PR #13 after validation.

- All 270 synthetic tests passed on macOS ARM64 with Node 24.17.0.
  The loopback sandbox passed 262/262, including the previously denied
  listener test. The eight search tests passed in their own sandbox.
- Each guest installed and started the first of two hybrid-signed releases
  with pinned Node 24.24.0. A synthetic loopback listener took the service
  port when the previous generation stopped during upgrade. The upgrade
  failed with the replacement selected, version 2 running intent and the
  original protected marker intact. The harness read the transaction
  evidence directly without rewriting it.
- Two ordinary stops disabled the job, preserving the checkpoint and
  marker byte for byte. After a cold boot the job remained disabled and
  inactive, with status `upgrade-incomplete`. With the port free, explicit
  retry restored running service and passed readiness and verification.
  The pending state cleared, the marker disappeared and stop and uninstall
  passed.

| Disposable guest | Observed state before ordinary stop | Result |
|---|---|---|
| macOS 15.7.7 ARM64 | launchd `spawn scheduled` with no PID | Passed |
| Debian 13 ARM64 | systemd `auto-restart` | Passed after harness adjustment |
| Debian 13 x64 under emulation | systemd `auto-restart` | Passed twice |

On the first Debian ARM64 attempt, systemd stopped restarting before
the harness sampled the delay. The fresh guest reported `failed` with
no main PID. The harness reset the failure and started the unit with
the port still occupied to reproduce the interval. Both x64 guests
observed the delay directly. No service changes were needed. The macOS
clone used isolated DHCP and guest sockets. The Debian overlays had no
network adapters. No host elevation, shared folders, external guest
network or production data were used.

### PR 13 seventh review

The user approved the SQLite stop-confirmation fix from the
[architecture summary for 29b0f0f](https://github.com/psmfd/copilot-plugin-expertise/pull/13#issuecomment-7698197951).
The [installed operator](../scripts/service-installer.mjs) separates
account and supervisor observation from private state inspection.
[Administration](../scripts/service-admin.mjs) uses that path only for
explicit `stop`, including confirmation and repeated requests. It still
checks the selection, registration, bootstrap and pending transaction.
The [recovery guide](service-installation.md#upgrade-recovery-and-ordinary-stop)
explains why shutdown confirmation gives no assurance of database health.

[Regression tests](../tests/service-admin.test.mjs) reproduced the
refusal with synthetic journal files on macOS and Debian fixtures and
during an interrupted upgrade. They check that repeated stops preserve
the private tree and pending marker. An internal restart still refuses
to start when a journal appears during shutdown. These cases use
simulated supervisors and make no claim about SQLite crash recovery.

The default sandbox passed 91 of 92 focused tests, including all four
new cases. One existing listener test was denied loopback access.
Offline hybrid package qualification passed with pinned Node 24.24.0.

#### Seventh review verification

The user approved isolated testing, guest requalification and publication.
With loopback available in the isolated macOS ARM64 sandbox, all 266
service and plugin tests and eight built-in search tests passed on
Node 24.17.0, including the listener test.

Disposable macOS 15.7.7 ARM64, Debian 13 ARM64 and emulated Debian 13
x64 guests used pinned Node 24.24.0, synthetic state and offline packages.
The runs required no external guest network, host shares or host installation.
On each target, the supervisor entered its restart delay with a synthetic
journal present. Two explicit stops confirmed shutdown. The job stayed
disabled and inactive across a cold boot, and another stop succeeded.
The database, journal, TLS files, trust record and selected configuration
retained their contents, ownership, modes and inodes.

Verification, start, restart, upgrade and uninstall each refused the
journal. A clean control in each guest passed verification, a stopped
upgrade, verification of the new release and uninstall with retained state.
The journal was a test placeholder. These checks establish shutdown
and preservation only. A real journal requires independent recovery.

### Approved scope and decisions

Follow the [ADR-004 platform layout and roles](../adrs/004-production-service-boundaries.md#protected-installation-and-layout).
The installer owns versioned runtime generations, configuration, supervisor
definitions and trust anchors. Select a generation by a protected, validated
reference. The dedicated non-login account owns private mutable state and
cannot alter the runtime or trust anchors. Proposed account names are
`_copilotexpertise` on macOS and `copilot-expertise` on Debian 13.
The daemon must refuse root and desktop identities.

Keep `setup.sh`, default plugin behavior and the live pilot unchanged.
Use synthetic data only, sandboxing on, bypass off and no MCP. Begin with
empty enrollment. Synthetic test credentials stay in disposable fixtures.
M3 protects TLS material and reserves the descriptor location. M4 owns
client discovery, enrollment, rotation and revocation. M5 owns review and
publication. M6 owns inference attestation, worker confinement and full
operational recovery. M7 owns complete installation and cutover qualification.

### Six implementation phases

1. **Installation contract and filesystem protection.** Define
   `service/platform-layout.mjs`, `installation-manifest.mjs`,
   `protected-paths.mjs` and `service-config.mjs` under `service/`.
   Establish the trusted bootstrap before any privileged execution.
   Verify identities, versions, ownership, ACLs, parent directories,
   file types and opened object identity. Reject aliases, substitution,
   untrusted configuration and unverified executable inputs. Prove
   rejection with unprivileged synthetic tests. Identify checks that
   still require real platform identities.
2. **Protected runtime packaging.** Build a dedicated pinned Node 24
   distribution and allowlisted service application with
   `scripts/build-service-runtime.mjs`. Verify independently trusted
   release inputs, application digests, SQLite and FTS5 capabilities.
   Test reproducibility, tampering, unexpected files and environment
   poisoning. No runtime downloads, workspace dependencies, user-managed
   Node installation or modification of the indexing installation.
3. **Persistent service and database lifecycle.** Add `service/main.mjs`,
   database, migration and lifecycle modules. Verify identity, installation,
   configuration, private state, schema and TLS before listening on the
   installer-selected fixed IPv4 loopback port. Preserve the synthetic
   harness. Use one private SQLite database with rollback journaling and
   transactional, versioned migrations. Only explicit installation may
   initialize state. Test restart persistence, draft receipt replay,
   migration interruption, invalid or missing state, port conflicts,
   bounded shutdown and refusal to bind beyond loopback.
4. **Installer and administration.** Add a separate command under
   `scripts/` for preflight, install, verify, status, start, stop, restart,
   upgrade and uninstall. Support non-mutating install and upgrade dry
   runs. Verify destinations before mutation, detect account collisions,
   stage and verify generations, and test idempotence, interrupted changes
   and safe recovery. Redact diagnostics. Preserve private data, identity
   state and associated account on uninstall by default. No adapter
   administrative routes.
5. **Platform supervision and qualification.** Qualify a system launchd
   daemon on macOS first, then a system systemd unit on Debian 13. Keep
   templates in `integrations/launchd/` and `integrations/systemd/`.
   Test with distinct installer, service and desktop identities in
   disposable environments. Demonstrate that desktop access to private
   state and keys fails and neither desktop nor service identity can
   modify code, trust anchors or supervisor definitions. Check service
   writes, identity refusal, ACL and byte tampering, restart, unexpected
   termination, reboot, loopback binding, unauthorized requests, log
   redaction and cleanup. Record independent evidence on each platform.
6. **Regression, documentation and review.** Run the 154-test M2 baseline
   plus new regression, failure injection, installer and supervisor tests.
   Verify pilot compatibility, lint, CI and both secret scans. Update this
   tracker, the service guide, README, local handoff and a new
   `docs/service-installation.md`. Retain ADR-004. After separate publication
   approval, submit one M3 PR against `dev`, reconcile review findings with
   linked evidence, obtain re-review and present the merge recommendation.

### Approval and completion gates

Privileged disposable testing needs a separate approval naming each target,
account changes, filesystem writes, service registration, elevation, network
restrictions and cleanup. Obtain separate authorization for new dependencies,
temporary host grants, commits, pushes, PR publication and merge. No privileged
workstation installation, destructive data removal, live import or production
activation is included.

**Exit gate.** Demonstrate installation, verification, startup, shutdown,
restart, upgrade and data persistence on both target platforms. Preserve the
ownership boundary, reject tampering, restore the test environments and
complete documentation and review. Unit tests, Ubuntu CI and container-only
runs cannot substitute for either platform's multi-identity evidence.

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
| 2026-12-12 | Completed M2 | [PR #12](https://github.com/psmfd/copilot-plugin-expertise/pull/12) merged into dev at `32f9141`. Both synthetic host runs passed at `4e32f5b`. Reviewed head `45ad89d` passed 154 tests, nine GitHub checks and CodeRabbit review. |
| 2026-12-12 | Approved the [M3 plan](#m3-implement-protected-runtime-and-installation) | Created the separate feature worktree at `32f9141`. Phase 1 design presented for approval. No implementation, grants or privileged changes. |
| 2026-12-12 | Approved and verified [M3 Phase 1](#phase-1-verification) | 17 focused and 171 total tests passed on macOS. No commit or system installation. Phase 2 packaging awaits approval. |
| 2026-12-12 | Approved and verified [M3 Phase 2](#phase-2-verification) | Qualified a synthetic macOS ARM64 package. Debian policy only. Phase 3 awaits approval. |
| 2026-12-12 | Approved and verified [M3 Phase 3](#phase-3-verification) | 193 total tests passed. Persistent synthetic service and database lifecycle checked. Phase 4 awaits approval. |
| 2026-12-12 | Approved and verified [M3 Phase 4](#phase-4-verification) | 206 tests passed. Synthetic administration and offline package exercise passed. Phase 5 and privileged tests await approval. |
| 2026-12-13 | [Phase 5 disposable runs](#phase-5-disposable-results) | Both clones deleted. Debian ARM64 lifecycle checks passed. Original macOS launch blocked by supplementary groups. |
| 2026-12-13 | [Guest-only helper](#macos-identity-helper-experiment) | macOS ARM64 lifecycle passed and clone deleted. |
| 2026-12-13 | [Phase 5B](#phase-5b-installed-operator-and-platform-providers) | Installed operator wired locally. Privileged qualification pending. |
| 2026-12-13 | [Phase 5C](#phase-5c-hybrid-release-verification) | Hybrid signing and independent verification passed locally. Guest checks pending. |
| 2026-12-13 | [Phase 5D](#phase-5d-integrated-guest-qualification) | Tested the standalone verifier and installed operator with disposable release keys. |
| 2026-12-14 | [Phase 6A–6F](#phase-6-regression-documentation-and-review) | Approved as one local phase through PR preparation. |
| 2026-12-14 | [Phase 6 local results](#phase-6-results-and-review-record) | Fixed checkpoint validation, passed 240 tests and requalified all three guests. PR prepared locally. |
| 2026-12-13 | [Phase 5A](#phase-5a-macos-bootstrap) | Local and [integrated guest checks](#integrated-macos-guest-results) passed. Clone deleted. |
| 2026-12-12 | Approved [M3 Phase 5](#phase-5-local-checks) implementation | 212 tests passed. Native build and negative checks passed on macOS ARM64. Both guest runs await separate authorization. |

The CLI regression checks compared registration and refusal behavior.
Positive fixture retrieval was tested by the synthetic search suite. The
VS Code default-mode check covered packaging only. The native VS Code
callback evidence above covers opt-in service mode. No live snapshot was
opened or replaced. These checks do not qualify a new operator installation.
The five PR review phases, disposable requalification, commit, push and PR
updates were approved. Merge and production activation remain separate.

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
