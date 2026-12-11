# ADR-004: Protect service installation, discovery and operator authority

- **Status:** Accepted
- **Date:** 2026-12-11

## Context and problem statement

The service components implement scoped authentication, approved search/read,
Form B staging, review/publication primitives and offline indexing. Both
tested macOS hosts passed synthetic pinned-proxy transport qualification.
Neither establishes a protected installation or independently authorized human
review. The review/publication functions trust their caller; the authorizer
currently accepts a fixed in-memory record set without an enrollment or
revocation lifecycle.

The user ratified this production contract on 2026-12-11, completing
Milestone 1. It supplements ADR-001 and ADR-003 without changing their status
or body, and does not authorize implementation of subsequent milestones or
production activation.

The desktop account, its model tools, workspace content and other same-account
processes are lower-trust clients. A reusable adapter credential does not prove
which person, session or application submitted a request. An administrator
exercising privileged host control can bypass local OS isolation and is outside
that isolation claim; membership in an admin group or cached elevation is not
proof of fresh review authorization.

## Considered options

1. Keep service code, database, keys and review commands under the desktop
   account. This is easiest to install but cannot protect approved state or
   review authority from another process under that account.
2. Use a protected system installation, a dedicated unprivileged data-service
   identity, scoped adapter credentials and a separate authorized review path.
   This adds setup and qualification work but preserves the required boundary.
3. Give adapters review/admin credentials, or treat a TTY, nonce, confirmation
   dialog or cached elevation as approval. This confuses caller capability with
   fresh human authorization and does not satisfy the review contract.
4. Introduce remote hosting, MCP or a new transport stack. Remote hosting is not
   the approved local-service direction, MCP remains prohibited, and a new
   transport is unnecessary before the qualified pinned transport is integrated.

## Decision outcome

Select option 2. Ratification establishes the design contract; the
implementation/qualification gates below remain mandatory. A selected path
or candidate OS primitive is not evidence that the associated protection has
been implemented.

### Roles and process authority

- The privileged installer/operator owns deployment, trust configuration and
  maintenance. Installation and maintenance use explicit authorization; the
  application data-service daemon does not run as root.
- A dedicated non-login service account owns mutable private state. It cannot
  update installer-owned application code, dependencies, models or trust anchors.
- Desktop adapter profiles receive only `expertise:search` and/or
  `expertise:stage`. The search capability includes bounded approved-record
  reads. CLI and VS Code enroll as separate revocable profiles.
- Independently authorized operator actions perform review and publication
  through a separate protected control path, never adapter HTTP routes.
- Offline workers receive only the input and protected runtime/model access
  needed to produce embeddings. They must not inherit credentials, TLS key
  access, review authority or writable service state.

Enrollment, review and publication are distinct permissions. Neither an
adapter credential nor OS authentication by itself is an entry approval.
The broker must authorize the action against the actual OS-authenticated peer,
not a submitter name, UID field or provenance string supplied in a request.

### Protected installation and layout

| Asset | macOS | Debian 13 |
| --- | --- | --- |
| Code, dependencies and model generations | `/Library/Application Support/Copilot Expertise/runtime/` | `/usr/local/lib/copilot-expertise/` |
| Public connection descriptor | `/Library/Application Support/Copilot Expertise/service.json` | `/etc/copilot-expertise/service.json` |
| Private database, key and credential state | `/Library/Application Support/Copilot Expertise/state/` | `/var/lib/copilot-expertise/` |
| System supervisor configuration | `/Library/LaunchDaemons/io.github.psmfd.copilot-expertise.plist` | `/etc/systemd/system/copilot-expertise.service` |

Use the system launchd domain on macOS and the system systemd instance on
Debian, with an explicit dedicated service identity. A per-user LaunchAgent
or user service does not provide the required desktop-account boundary.
The supervisor owns restart/shutdown behavior; do not build PID-based
replacement supervision.

The installer owns the runtime, descriptor and supervisor definition. The
service identity owns private mutable state with owner-only access. Public
metadata may be readable by clients but must not be writable by the desktop
or service account. Reject writable ancestors, unsafe ACLs, aliases and
untrusted executable/dependency/model bytes, not just an unsafe final filename.
Use absolute protected executables and a constrained environment; do not load
code, hooks, options or packages from a workspace or desktop-writable runtime.

Private backups and temporary files retain the state boundary. A privileged
operation must not follow desktop-controlled paths to write files. Per-user
credential storage is performed without granting a desktop-controlled path
privileged write authority.

M3 must implement and qualify this layout, service-account provisioning,
permissions and supervisor behavior. M6 must attest complete runtime/model
bytes and worker confinement. Existing indexing installations are not modified
or trusted merely because their runtime can execute.

### Authenticated discovery and transport

Use one installer-provisioned, secret-free, versioned connection descriptor at
the protected platform path. It identifies the installation, protocol version,
configuration generation, fixed loopback port and exact leaf certificate.
The TLS verification name remains `localhost`; the adapter destination remains
`127.0.0.1`. Do not add arbitrary hosts, URLs, paths or certificate overrides.

The installer selects an available port; ordinary users do not copy it.
Clients verify the descriptor's protected source and supported versions before
constructing the existing pinned client. Workspace settings, tool parameters,
endpoint responses, redirects and trust-on-first-use cannot establish or replace
the endpoint or trust anchor. Missing, unsafe, unsupported or inconsistent
configuration is unavailable, not a discovery fallback.

Production native adapters must obtain a current permitted sandbox proxy and
use the qualified CONNECT/TLS path. A missing or refused proxy must not select
the client's optional direct mode. Preserve end-to-end TLS, hostname checking,
exact leaf pinning, bounds and deadlines; never send a credential in CONNECT.
No new transport, mTLS or general network-listener grant is adopted here.

Changing the certificate, port or protocol is a coordinated operator operation
updating the protected descriptor and service generation. Controlled restarts
are acceptable initially; do not weaken pinning for a rotation window or
silently expand the set of trusted endpoints.

### Enrollment, credentials and revocation

Retain the existing high-entropy secret and protected digest-record approach.
Add protected enrollment/profile/lifecycle state around the existing strict
authorizer contract; do not pretend its current record schema already provides
expiry, persistence or revocation.

Enrollment is operator-authorized for the intended local account and profile.
Store the client credential outside workspaces with account-private access;
the public descriptor contains no credential. Never put secrets in command
arguments, prompts, tool results, diagnostics or logs.

Initial credentials are explicitly revocation-based, not claimed to be
short-lived, session-bound or independently human-authenticated. Do not invent
an automatic expiry/renewal policy without defining and approving its user
experience and enforcement. A future short-lived credential would still not
establish human review authority.

Profiles are independently revocable. Rotation and replacement cannot increase
scopes without operator authorization. Revocation succeeds only when the old
authorizer no longer accepts new requests and affected in-flight work has
completed or been canceled. A controlled stop/replace/restart can satisfy this;
acknowledging a failed reload while retaining the revoked record cannot.

Restoring state invalidates prior adapter credentials and requires reenrollment;
do not reactivate credential records from a backup. Certificate/trust restoration
must remain coordinated with protected configuration, not relearned from a
restored endpoint. M4 implements the lifecycle and M6 qualifies recovery.

### Independent review and publication

The protected broker obtains the complete canonical record from protected
state, presents all fields and provenance, and computes its own reviewed-record
digest/version. The adapter's `canonical_blob_sha` is unverified source
metadata, not an authorization digest.

Each decision binds the reviewer, operation, record, digest/version and current
state. The broker re-reads and checks them in the transaction, rejects stale
or replayed decisions and records the result without secrets. Publication is a
separately explicit operation, not a side effect of review. No adapter request
can choose an arbitrary administrative path, operation or SQL statement.

A protected operator control channel must establish its actual peer and
authorization independently of the adapter bearer token. Socket permissions,
UID membership, a TTY, model text, a nonce, a dialog click and cached elevation
alone are not proof of fresh per-entry human authorization.

Platform OS-authorization mechanisms are candidates only until their subject,
freshness, replay and trusted-presentation behavior is established. This ADR
does not claim that a generic OS authentication prompt proves that the human
reviewed the record or that the API binds authorization to its bytes. The
trusted broker must supply that binding and protect the complete-record review
interaction from the same-account model process. Actual mechanism selection
and qualification remain explicit M5/M7 production gates; inability to
establish that boundary blocks production, not an excuse to weaken it.

#### Candidate OS-authorization components

On macOS, evaluate an Authorization Services-controlled operator component
separate from Copilot's model execution path. Apple's guide states that the
API is not supported inside an App Sandbox. That is a placement constraint
for the separate operator component, not permission to disable or bypass
Copilot's sandbox. A granted OS right is not a trusted display or a signature
over the reviewed record.

On Debian, evaluate a polkit-authorized protected mechanism using explicit
action policy and the actual requesting subject. A non-root service must
have narrowly configured authority to check the relevant subjects; do not
silently promote the application daemon to root. Do not retain authorization
with `auth_admin_keep`, `auth_self_keep` or an equivalent reusable grant, or
use permissive implicit authorization as a human decision.

These are authorization-component candidates, not selected dependencies or
qualified complete review flows. An existing sudo/terminal flow can at most
provide a credential check plus record-integrity controls; it is not inherited
as a proven service-review mechanism. New helpers, policy installation,
bindings or hardware requirements need explicit design/adoption approval.

M5/M7 must demonstrate complete protected presentation, fresh action-specific
authorization, real peer identity, rejected cached/replayed decisions, and
resistance to applicable same-account terminal/UI input injection. Verify the
actual platform behavior; do not assume Debian terminal hardening or macOS
automation permissions make a generic terminal trustworthy. No OS API can
prove that a person understood the content; the required claim is protected
presentation and a fresh authorized decision, not proof of comprehension.

### Scope and qualification gates

macOS is first, Debian 13 next; each requires its own multi-identity and
actual-host evidence. A Windows-native protected service with an unprivileged
WSL client remains a candidate tracked in
[issue #9](https://github.com/psmfd/copilot-plugin-expertise/issues/9).
WSL root must be contained by a Windows-side boundary, not treated as an
excluded Windows administrator.

Preserve canonical Form B and approved-only search/read. Do not silently capture
content, approve drafts, publish, export or synchronize. Service approval is
not Pi TUI approval; reconciliation remains in
[issue #8](https://github.com/psmfd/copilot-plugin-expertise/issues/8).
Full remote export/bootstrap remains in
[API issue #528](https://github.com/psmfd/agent-expertise-api/issues/528).

| Gate | Required evidence before production |
| --- | --- |
| M2 native tools | Actual CLI/VS Code callback placement, inventory and synthetic search/read/stage; pinning and sandbox denial controls preserved, no MCP dependency |
| M3 installation | Separate service/desktop identities; failed attempts to modify runtime, descriptor, state and keys; bounded supervision and unsafe-install refusal |
| M4 lifecycle | Authorized enrollment; rejected tampered discovery, wrong pins and unauthorized scopes; effective revocation and coordinated rotations |
| M5 authority | Fresh per-entry authorization with complete protected presentation; rejected peer spoofing, bypass, replay, stale records and adapter approval/publication |
| M6 operations | Attested offline runtime, confined workers, version refusal, crash recovery and restoration without credential resurrection |
| M7 integrated platforms | Independent macOS/Debian and native-host evidence, approved-only import verification and a tested cutover/rollback procedure |

MCP remains prohibited, sandboxing remains enabled and unsandboxed fallback
is forbidden. Host grants need separate explicit approval at their actual
scope; domain rules are not per-port isolation. Do not interpret denied built-in
MCP startup diagnostics as proof that no internal startup was attempted.

## Consequences

- Setup needs one explicit enrollment and protected system installation.
  Ordinary use avoids pasted credentials, ports and repeated manual exceptions.
- Protected code/model deployment and separate review authority add operational
  cost, but a desktop-owned service cannot meet the required boundary.
- A same-account process may reuse an adapter credential within its limited
  scopes. Neither provenance nor possession is verified human identity.
- Review authorization and trusted presentation remain production blockers
  until qualified; this document does not supply a permission-dialog shortcut.
- M1 ratifies the contract only. M2-M7, privileged installation, host grants,
  new runtime dependencies, live-data migration, commits/pushes and production
  activation are not authorized by ratifying it.

### References

- [Service plan and progress](../docs/service-implementation-plan.md)
- [Current service design and qualification](../docs/companion-service.md)
- [Apple: Creating Launch Daemons and Agents](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html)
- [Apple: Authorization Services introduction](https://developer.apple.com/library/archive/documentation/Security/Conceptual/authorization_concepts/01introduction/introduction.html)
- [systemd execution environment](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html)
- [polkit authorization architecture and policy](https://www.freedesktop.org/software/polkit/docs/latest/polkit.8.html)

The OS references describe platform mechanisms, not qualification of this
service. Debian implementation must verify behavior on its actual supported
systemd version rather than assume every feature in the latest manual exists.
