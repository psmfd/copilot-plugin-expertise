# Companion service implementation plan and progress

Last updated: 2026-12-11.

**Approval status:** the user ratified M1 and ADR-004 on 2026-12-11; M1 is Done.
M2-M7 remain unapproved. No privileged installation, additional host grants,
new runtime dependencies, live-data migration, commits/pushes or production
activation are authorized by this M1 approval.

The user separately authorized committing, pushing and publishing the M1
documentation PR on 2026-12-11. That publication does not approve M2-M7.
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

This baseline records separate local service development and synthetic runs.
The M1 documentation delivery does not include that service implementation,
native wrapper or qualification harness. Inline source paths below identify
unpublished development work, not capabilities supplied by this docs branch.

| Work | Status | Evidence and limitation |
| --- | --- | --- |
| Service foundation | In progress | Scoped auth, approved-only search/read, Form B staging/isolation, review/publication primitives and indexing exist under `service/`; protected installation, discovery and the independent review broker do not |
| Pinned CONNECT client | Done for synthetic transport | Local development tests in `tests/service-adapter-client.test.mjs`; end-to-end TLS, exact leaf pinning, bounded requests and no proxy-to-direct fallback |
| Qualification controls | Done for synthetic transport | Local development tests in `tests/service-proxy-qualification.test.mjs` and [ADR-003](../adrs/003-verified-host-qualification.md) retain denied-host, denied-file and direct-network controls |
| Actual macOS CLI and VS Code transport | Done in tested configurations | [Qualification record](companion-service.md#sandboxed-transport-qualification); full probes and independent policy evidence passed, temporary grants removed and fixtures stopped |
| Native service tool registration | Pending | `extensions/expertise/service-tools.mjs` exists but is not wired; transport qualification does not qualify native callbacks |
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
| M2 | Wire opt-in native tools against synthetic data | Pending approval | M1; completed synthetic transport baseline | Not delivered |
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
M2 requires its own subsequent execution approval.

**Document evidence:** on macOS, `git diff --check` passed; a read-only Node
checks verified required ADR sections, Accepted status, the M1-only approval
boundary and local Markdown link targets. This is documentation
evidence, not runtime, installation or host qualification.

## M2: Wire opt-in native tools against synthetic data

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
