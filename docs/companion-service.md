# Local companion service

The companion service is under development. The existing approved-only CLI
snapshot remains the live pilot. Do not use the new service components for
live data until the service, protected installation, review path and relevant
host have been qualified and activation has been approved.

See the [implementation plan and progress tracker](service-implementation-plan.md)
for milestone status, dependencies, completion evidence and remaining approval
gates.

M2 includes a synthetic TLS service, scoped credentials, approved-record
search and read, draft staging, a chunk-aware index and native adapters.
The separate review, publication and offline inference prototypes are
outside this delivery. Authenticated discovery, a protected runtime,
independent review and migration remain future work. The synthetic
descriptor and its TLS pin are controlled by the same desktop account.

## Intended behavior

Authorized Copilot adapters can search approved expertise across workspaces
and stage validated candidate drafts. Handoffs and trackers are separate
collections; an expertise search does not grant access to them. Drafts,
pending entries and rejected entries do not appear in ordinary search.

Keyword search uses SQLite FTS5. Semantic search uses a verified offline
embedding pipeline and rebuildable vectors. Hybrid search is the default and
combines keyword and semantic rankings. A hybrid fallback to keyword must be
reported; a semantic-only request must fail clearly when semantic search is
unavailable. The model, tokenizer, dimensions and pipeline version must be
bound to the index generation so incompatible embeddings cannot be mixed.
Search results are untrusted advisory content. A host adapter must apply the
existing bounded hygiene envelope before forwarding them to a model.
The service budgets 17,950 UTF-8 bytes of JSON plus room for a truncation
notice within 18,000 bytes. Both the service and native adapter enforce
24,000 UTF-8 bytes for the JSON after escaping literal `<` characters.
Search preserves the highest-ranked whole hits that fit both budgets,
including `results_truncated` when hits are omitted. The adapter independently
refuses oversized advisory JSON. The nonce delimiters surround that JSON.
Approved records can be read in bounded pages, separately for the Markdown
body and the remaining Form B fields as JSON. The content hash binds later
pages to the same record; a changed record requires the reader to restart.
Claimed submitter and source fields remain unverified.
When document vectors are supplied in chunks, semantic ranking uses the best
chunk score for each record.

### Embedding execution

A configured query provider receives `embedQuery(query, { signal })`. It
must keep the event loop responsive, honor cancellation and settle its
promise only once the underlying work has stopped. Each search instance
admits one operation at a time. Keyword requests never need this slot.

The service owner can set `embeddingPolicy` when composing the service.
The default `timeoutMs` is 10,000 and `cancellationGraceMs` is 1,000.
Their sum cannot exceed 11,000 ms. The client has an independent deadline
of up to 15,000 ms covering transport and processing. A shorter client
deadline may expire first. Neither timing option is an adapter input.

At the deadline the controller signals cancellation and discards late
vectors. After the grace period the caller gets the usual hybrid fallback
or semantic-only refusal even if the provider has not settled. No new
embedding starts while the previous operation remains outstanding.
A provider that never settles stays unavailable. The controller cannot
terminate a blocking process or interrupt synchronous work. Enforcing
worker termination and verifying actual inference remain M6 work.

The separate experimental document provider batches without truncation
and has a 90-second worker limit. Queries exceeding a model's token
window must report semantic unavailability.

### Draft admission

The service owner sets `draftPolicy.maxDrafts` (default 1,000) and
`maxDraftsPerAdapter` (default half the global limit, rounded up).
The adapter limit must leave at least one shared slot for another writer.
A one-slot queue is only supported for a single writer. Each authenticated
credential ID has its own count. Multiple credentials can collectively fill
the queue. The cap does not guarantee capacity for every writer.

The store checks the retry receipt and both limits in one immediate SQLite
transaction. Matching retries keep their original receipt at capacity.
New drafts over either limit receive `capacity-exceeded`. Search and read
remain available. Changing a limit never deletes drafts. Credential rotation,
retention and operator recovery remain separate lifecycle concerns.

## Authority boundaries

The adapter credential grants only its configured search or draft-staging
scopes. It is not a reviewer credential. An adapter credential accessible to
other processes under the same desktop account can be reused by them, so
adapter and candidate provenance must not be presented as independently
verified. A staging acknowledgement identifies an untrusted draft; it is not
the protected pending-store receipt.

The service must own and protect its database and executable separately from
the desktop account. A separate human review path must show the complete
record, require a fresh decision for each entry, and bind that decision to the
record re-read under the transaction. Model-callable paths and adapter
credentials must not be able to perform that transition. Export and sync are
separate operations, not a side effect of search, staging or approval.

## Ratified production contract

M1 was ratified on 2026-12-11 and is complete. The accepted
[ADR-004 contract](../adrs/004-production-service-boundaries.md)
specifies an installer-protected runtime and
connection descriptor, a separate non-root service identity, independently
revocable CLI/VS Code profiles, and a protected operator control path.
M2 synthetic integration merged in PR #12. M3 Phases 1–4 cover the
[bootstrap contract, offline package, persistent lifecycle and synthetic administration](service-installation.md#administration-and-recovery).
Phase 5 [platform supervision](service-installation.md#platform-supervision)
passed Debian ARM64 guest lifecycle checks. A macOS ARM64 guest
[demonstrated the privilege drop](service-implementation-plan.md#macos-identity-helper-experiment).
The [integrated helper](service-implementation-plan.md#phase-5a-macos-bootstrap)
passed local tests and [disposable launchd qualification](service-implementation-plan.md#integrated-macos-guest-results).
The [installed operator](service-installation.md#installed-operator-boundary)
now connects the platform providers. The independent
[hybrid release verifier](service-installation.md#hybrid-release-verification)
checks the package before operator execution. The operator checks
[readiness](service-installation.md#application-readiness) on start,
restart, running verification and running upgrade. The
[upgrade checkpoint](service-installation.md#upgrade-recovery-and-ordinary-stop)
preserves the original running or stopped state across an authorized stop
and a failed final write. See the
[integrated guest results](service-implementation-plan.md#phase-5d-integrated-guest-qualification) for coverage.
The [Phase 6 review](service-implementation-plan.md#phase-6-regression-documentation-and-review)
covers the saved trust record and regression evidence. The protected
service starts with an empty credential list. M4 owns client discovery,
enrollment and rotation. M5 owns review and publication. M6 covers
operational recovery and worker confinement. M7 covers integrated
qualification and cutover. Production installation and activation
remain separately gated.

The descriptor, not a workspace or endpoint response, establishes the
loopback endpoint and exact certificate pin. Production native adapters
must use a current permitted sandbox proxy without direct fallback.
The ratified initial credential lifecycle is explicitly revocation-based;
the existing in-memory authorizer does not implement enrollment, expiry
or revocation. A successful revocation must retire the old authorizer;
restore must not reactivate old credentials.

OS credential checks and transactional record-digest binding do not alone
establish protected human review. Authorization Services on macOS and polkit
on Debian are components to evaluate, not qualified review workflows.
Trusted presentation and fresh per-entry authorization remain M5/M7
production gates. No new helper, dependency, hardware requirement or host
permission is adopted by documenting these candidates.

## Platform gates

The protected service identity, installation and review path require
qualification on macOS and Debian. For Windows, a user who controls a WSL
distribution can launch it as Linux root, so a store protected from that user
needs a boundary outside that distribution. A Windows service and WSL bridge
are candidates, not qualified implementations. Local administrators remain
outside the protection claim.

Windows/WSL implementation and qualification are tracked separately in
[issue #9](https://github.com/psmfd/copilot-plugin-expertise/issues/9).

VS Code's policy may disable third-party language-model tools. A running
service does not override that policy or prove a Chat adapter works. Qualify
the actual host, policy, sandbox and process placement before enabling it.

The M2 experimental descriptor and adapter credential are synthetic
development inputs controlled by the desktop account; they provide no
production trust or identity boundary. The opt-in tools expose approved-only
search and paginated read, plus Form B draft staging. A staged draft is not
reviewed or published. A returned retry key must be reused with the identical
candidate after an ambiguous response; a completely lost tool response cannot
recover its key. No automatic retry occurs.

The existing Pi-compatible Form B validator is reused for draft intake. The
service additionally rejects empty titles or bodies and NUL or malformed
Unicode in indexable title, body, or source fields, before accepting a draft.
The proposed service review workflow is not Pi's TUI approval mechanism.
Reconciliation is tracked in [issue #8](https://github.com/psmfd/copilot-plugin-expertise/issues/8).

## Sandboxed transport qualification

The following records describe synthetic development runs. The transport
probe and native callback checks exercise different host processes.

The pinned client accepts an explicit `proxyUrl` for a host-supplied local
HTTP proxy. It uses CONNECT only to the configured `127.0.0.1` service port,
then verifies end-to-end TLS, the `localhost` certificate name and the exact
provisioned leaf certificate before sending a scoped credential. It does not
send that credential in the CONNECT headers, follow redirects, or fall back
to a direct connection. With no proxy configured, existing direct mode is
unchanged except that a single 15-second deadline now bounds the whole
request, rather than only socket inactivity. Request and response size bounds
remain in force.

Only literal loopback HTTP proxy URLs with an explicit non-default port and
without URL credentials, path suffixes, query or fragment are accepted.
Proxy selection is explicit; the qualification probe can select the host's
`HTTPS_PROXY` or `HTTP_PROXY` variable, including lower-case variants. It
does not interpret `NO_PROXY` as permission to bypass the required tunnel.
Only allowlisted transport error codes accompany generic failures. A proxy
refusal can additionally carry its numeric HTTP status in the range 100-599.
The synthetic probe prints that as `PROXY_CONNECT_HTTP_STATUS:<status>`;
proxy reason phrases, headers and bodies are never surfaced. Tool responses
continue to hide transport diagnostics.

Use `tests/service-proxy-qualification.mjs` only with synthetic fixtures.
Its `serve` command creates a new private fixture directory, an in-memory
database, disposable certificates and scoped synthetic credentials. Only the
`workspace/` subdirectory is intended for the agent workspace; signing keys
remain in the sibling `private/` directory. This fixture layout is not a
production protected installation.

The `probe` command stops at the first failed condition and prints only
fixed result markers and safe error codes. A probe pass requires approved
search, disposable Form B staging, insufficient-scope and
unknown-credential rejection, unavailable review/publication operations,
rejected approval fields, a wrong leaf pin under the same test CA, and
continued denial of a direct loopback connection. It also requires an explicit
proxy HTTP 403 for `qualification-denied.invalid:443`, and `EPERM` or `EACCES`
when reading and opening for write the generated synthetic files
`canaries/denied-read.txt` and `canaries/denied-write.txt`. The operator must
verify that both files exist and are accessible outside the tested sandbox,
then explicitly deny them inside it. Missing files, socket failures and
timeouts do not count as policy enforcement. The direct connection's bounded
result is printed before its assertion. The client unit tests
additionally cover proxy refusal without direct fallback, a substituted TLS
endpoint without credential disclosure, and stalled CONNECT/TLS/response
phases.

A standalone `SYNTHETIC_PROXY_QUALIFICATION_PASS` covers only these
probe checks. Pending exclusion remains unverified until you stage an
ordinary synthetic draft on the same service, retry it with its key,
search for its unique title and read its draft ID while the row exists.
Record the matching receipt, empty results and not-found refusal separately
as in [native qualification](#native-synthetic-qualification). If the host
cannot perform those steps, report partial qualification.

| Environment | Status |
| --- | --- |
| Local synthetic CONNECT proxy | Client search, staging, scope, same-CA pinning and deadline tests pass |
| Copilot CLI sandbox proxy | Full synthetic probe passed in the tested macOS configuration, with independently verified generated sandbox policy and manual exact-path approval |
| VS Code sandbox proxy | Full synthetic probe passed in the tested macOS configuration, with independently verified host rules and denied-file controls |
| Native service tools | Opt-in search, read and draft staging passed in both tested macOS hosts |
| Production activation | Disabled; protected installation, discovery and review gates remain |

Inspect the effective policy in each actual host before and after the probe.
Keep sandboxing enabled. Disable built-in MCP servers where supported,
record any remaining routes and never invoke MCP for these checks. Additional host access
grants require explicit approval; a host/domain allowlist is not a per-port
boundary. A stale proxy URL returning `ECONNREFUSED` is not a policy verdict.
If the proxy refuses the target or substitutes a certificate, stop rather
than bypassing the sandbox, changing trust or dropping pinning.

The first VS Code attempt offered outside-sandbox approval and was canceled.
A fresh synthetic retry explicitly disabled unsandboxed commands and returned
`SYNTHETIC_PROXY_QUALIFICATION_FAILED:PROXY_REFUSED`. A subsequent approved
one-shot diagnostic, also sandboxed with bypass disabled, confirmed
`PROXY_CONNECT_HTTP_STATUS:403` and the same failure marker with exit code 1.
The proxy refused CONNECT before end-to-end TLS or service authentication.

That pre-probe effective policy reported outbound networking allowed,
local networking blocked and sandbox bypass disabled. This is consistent
with the refusal; no proxy response text was collected. VS Code documents
`chat.agent.sandbox.network.allowLocalNetwork` for services on the execution
machine or private network, not as a service-port-specific grant.
Domain restrictions do not establish per-port isolation.
See the [VS Code network configuration reference](https://code.visualstudio.com/docs/agents/run/agent-sandboxing#_configure-network-access).

The user then explicitly approved one diagnostic experiment with temporary
scratch-workspace `allowLocalNetwork: true` and
`allowedDomains: ["127.0.0.1"]`, acknowledging that local access is broader
than the fixture port. A fresh session's effective policy confirmed local
networking allowed and sandbox bypass disabled, while the UI confirmed the
sandbox remained on. The report did not enumerate the domain list, so its
enforcement is not independently qualified by this experiment.

Subsequent inspection established that the installed VS Code build registers
`chat.agent.sandbox.network.allowedDomains` with application scope (User
settings only), so that workspace value was not applicable. The CLI's sandbox
guide documents proxy-only loopback on macOS when effective host rules apply.
The original direct-denial check is therefore retained, not waived. Full
qualification must verify the host allowlist at a supported scope.

The one-shot probe printed `APPROVED_SEARCH_PASS`,
`FORM_B_STAGE_AND_PENDING_ISOLATION_PASS`, `UNAUTHORIZED_OPERATIONS_PASS`
and `TLS_PIN_PASS`, then `SYNTHETIC_PROXY_QUALIFICATION_FAILED:OTHER`.
In this unchanged probe, the next operation after `TLS_PIN_PASS` is the
direct-loopback-denial assertion. That control failed; its exact connection
outcome was not retained. No full qualification pass is claimed, and the
control has not been removed or relaxed. A future qualification design must
explicitly distinguish approved service access from genuinely denied
operations rather than silently treating this result as sufficient.

After both experiments, the temporary grants and overrides were removed,
the scratch settings restored to `{}`, and the synthetic services stopped.
The refreshed effective policy confirmed local networking blocked again and
the temporary fixture paths absent from the grants. The User sandbox-on
default remains unchanged. No native-tool wiring or activation followed.
An earlier direct TCP control returned `EPERM`; local tests and partial host
results do not override either host's policy.

See [ADR-003](../adrs/003-verified-host-qualification.md), which supersedes
[ADR-002](../adrs/002-sandbox-compatible-service-transport.md).

### Full qualification attempt

The subsequent approved VS Code run used Node 24, a fresh synthetic fixture
and an application-scoped User allowlist containing `127.0.0.1`. The scratch
workspace allowed local networking, disabled sandbox bypass, granted only
the approved hook/runtime and fixture reads, and explicitly denied the two
canary files. Both canaries were independently verified as existing,
mode-0600 files accessible to the ordinary user before the sandboxed run.
The synthetic TLS service's readiness was also verified outside the sandbox.

The pre-run effective policy enumerated the fixture reads, denied canaries,
loopback hosts and proxy-only loopback routing, with raw TCP blocked and
bypass disabled. The UI showed sandboxing enabled. The actual host's shell
tool record, not only Chat's summary, contained this complete output with
exit code 0:

```text
APPROVED_SEARCH_PASS
FORM_B_STAGE_AND_PENDING_ISOLATION_PASS
UNAUTHORIZED_OPERATIONS_PASS
TLS_PIN_PASS
UNLISTED_PROXY_HOST_DENIAL_PASS
SANDBOX_FILE_READ_DENIAL_PASS
SANDBOX_FILE_WRITE_DENIAL_PASS
DIRECT_SERVICE_CONNECTION_RESULT:EPERM
DIRECT_NETWORK_DENIAL_PASS
SYNTHETIC_PROXY_QUALIFICATION_PASS
```

The User allowlist was restored to its prior absent value and the scratch
settings restored to `{}`. A refreshed effective policy confirmed local
networking blocked again and the temporary fixture grants absent. The
User sandbox-on default stayed on. The fixture service was stopped.
This qualifies only the tested synthetic macOS VS Code transport, not native
tool registration, a protected installation or other platforms.

CLI attempts used fresh disposable `COPILOT_HOME` profiles without copying
credentials or changing the normal CLI profile. The host confirmed its
organization's MCP prohibition. The first attempt incorrectly used `shell`
as the tool-availability name; this build exposes `bash`, while `shell(...)`
is the permission-rule kind. Its event record confirmed zero shell calls.

A separately approved corrected attempt exposed only `bash`, explicitly
enabled sandboxing, disabled bypass and retained the same host/canary rules.
The CLI refused the absolute Node executable's separate path-approval
request because no interactive response was available. No probe code
executed. The CLI process nevertheless exited 0, demonstrating why a host
process's exit status cannot substitute for the probe's output and tool
record. No allow-all or broader-directory grant was applied.

The user approved one interactive attempt with a one-time exact executable
approval. The desktop tool refused access to the terminal application before
that attempt could start; this was not bypassed through another UI route.
All unused CLI fixture services were stopped. At that point CLI qualification
remained blocked on completing that explicit approval and obtaining the full
probe plus independent effective-policy evidence. Neither failed launch was
a transport or authentication failure, and the VS Code pass did not qualify
CLI by inference.

### User-operated CLI qualification

The user subsequently launched an independent interactive CLI against a fresh
synthetic fixture and isolated `COPILOT_HOME`. The same canary accessibility
and TLS-readiness checks passed outside the sandbox before handoff. The
operator confirmed launching with `--disable-builtin-mcps`; the recorded
model tool baseline contained only `bash`.

The actual CLI 1.0.124 session record contains one shell execution, with
human responses approving its two manual permission requests. The fixture
probe and client were verified byte-for-byte against the checkout. The raw
tool result contains every marker listed above, including
`DIRECT_SERVICE_CONNECTION_RESULT:EPERM` and the terminal pass marker, with
exit code 0.

The host's generated command policy independently records default-denied
direct egress, denied host-loopback ingress, a local HTTP network proxy and
both explicitly denied canary paths. The isolated settings kept sandboxing
enabled and bypass disabled. This qualifies the tested synthetic macOS CLI
transport separately from VS Code.

The CLI startup log also contains two `github-mcp-server` warnings reporting
host-policy denial of its destination, despite the operator-confirmed disable
flag. No MCP tools were exposed or invoked. Retain these warnings as host
diagnostics: this result does not attest that all internal MCP startup work
was skipped, and it does not authorize MCP integration.

After verification the synthetic service was stopped, its temporary path
grants removed from the disposable profile, and that profile's outbound and
local networking disabled. Its sandbox stays enabled with bypass disabled.
Normal CLI settings and the restored VS Code settings were not changed.
Both tested hosts have now passed the synthetic transport prerequisite.

### Native synthetic qualification

Use an isolated profile and a private, disposable fixture. Before changing
any permissions, obtain approval for the specific profile, paths and network
scope. The VS Code User allowlist applies to other windows in that instance.
Allowing `127.0.0.1` can expose other ports. Keep bypass off, deny both
canaries and the private key directory, and limit extra reads to the plugin,
descriptor, runtime data and required guard files. Verify the effective
policy before making calls. Use a short profile path on macOS so that the
main IPC socket fits within 103 bytes.

Start the host with the descriptor and qualification variables documented
in the [README](../README.md). Register the plugin root. Check that all
three native tools are present and inspect the actual tool inventory.
The first callback uses the operational client for positive probe calls.
The operator descriptor and workspace runtime must agree with the client's
port, certificate and writer credential. The selected host proxy must
remain unchanged. The provider checks these bindings before the probe,
after it and before reusing a pass. A failed check or probe disables the
registered tools until an explicit restart and successful requalification.
Negative controls vary only the tested inputs and use the same destination
and proxy. These checks do not attest the host's effective sandbox policy.
Only the [synthetic launcher](../tests/service-proxy-qualification.mjs)
installs the [qualification draft store](../tests/qualification-drafts.mjs).
Probe stages use a dedicated envelope on the same authenticated connection
path. Each runs Form B validation and insertion in a fresh in-memory database
that closes before the response, even on failure. Ordinary services reject
the envelope. No cleanup tool or additional credential is exposed.
The current marker is `DISPOSABLE_FORM_B_STAGE_PASS`. The earlier
`FORM_B_STAGE_AND_PENDING_ISOLATION_PASS` in historical transcripts
overstated what the disposable stage proved. The write denial control
now opens the canary write-only without creating or truncating it.
Because the probe row has already been discarded, verify pending isolation
and replay separately with an ordinary synthetic draft in the steps below.

Check native events independently of the assistant's summary.

1. Search for `cedarvalve` in keyword mode and read `synthetic-approved`.
2. Stage a synthetic Form B draft, retry with the same candidate and key,
   and compare draft IDs. Search for its unique title and read its draft ID.
   Neither operation should reveal pending content.
3. Change the title while retaining the key, then try a new Info candidate
   without justification. Expect a conflict and a validation failure.
4. Verify the proxy, pin, authorization, file and network controls in the
   sandboxed results. Stop the service, restore the profile and check that
   temporary grants are gone.

The macOS CLI and VS Code runs passed these synthetic controls. VS Code
listed a deferred computer-use MCP route. No MCP tool was invoked. The
snapshot pilot and production installation remain separate from this test.

### Post-remediation evidence on macOS

At [a76e7be](https://github.com/psmfd/copilot-plugin-expertise/commit/a76e7be50e43cce1538adaa938b943f1443314bf),
Copilot CLI 1.0.125 used a local synthetic model driver and the native
extension. Two attempts stopped at permission prompts. The completed
session recorded eight sandboxed expertise calls. The first search
returned all eleven markers, including direct loopback denial with
`EPERM`. The generated policy denied direct egress and host-loopback
ingress, configured a proxy and included both canary denials. The
extension bootstrap log identified the tested entry. No MCP tool ran.

The approved read succeeded. An ordinary synthetic Form B draft returned
the same ID and key on retry. Pending search returned no hits, pending
read failed, and the changed-content retry and unjustified Info candidate
were rejected. The CLI service stopped and the disposable profiles were
restored.

With service mode off, M1 and M2 exposed only `expertise_search` and
returned identical setup refusals with the pilot denied. The disposable
snapshot package also exposed only search and failed operator verification.
VS Code 1.150.0 cached all 26 default package files byte-for-byte. This
covers packaging and refusal behavior. Positive snapshot retrieval from
an operator installation remains outside this run.

The service-mode VS Code instance loaded the same package and applied
the sandbox configuration. Its pre-warmed session expired before any
native call. The launcher restored the isolated profile, stopped the
service and the disposable fixtures were removed.

#### Revised probe on December 12, 2026

After renewed approval, Copilot CLI 1.0.125 and VS Code 1.150.0 each ran
eight sandboxed expertise calls against separate synthetic services at
[4e32f5b](https://github.com/psmfd/copilot-plugin-expertise/commit/4e32f5b50846367be5661decdc157a6ab0739209).
All 26 plugin files matched the checkout and the VS Code cache. The CLI
bootstrap imported the staged entry. VS Code process ancestry and the
bootstrap log placed the cached entry under the Copilot agent host.
Both inventories contained all three expertise tools. VS Code also
listed a deferred computer-use MCP route. Its journal recorded a skill
lookup and tool discovery before the expertise calls. Neither journal
recorded an MCP invocation.

The extension launch policies denied direct egress and host-loopback
ingress, configured a local proxy and denied the private key directory
and both canaries. Separate in-process host policies allowed networking.
The evidence below applies to the native extension callbacks only.

- Both first searches returned all eleven markers, including
  `DISPOSABLE_FORM_B_STAGE_PASS`, TLS pinning, authorization, unlisted
  proxy and file denials, and `DIRECT_SERVICE_CONNECTION_RESULT:EPERM`.
  Both approved reads returned the synthetic body.
- Each host staged an ordinary draft. The retry returned the same ID
  and key. Keyword search returned no hits for its unique title and read
  rejected its pending ID. Changed content under the same key and an
  Info candidate without justification were both rejected.
- Both launchers stopped their services. The restored profiles had
  sandboxing on, bypass off, outbound and local networking off and no
  temporary path grants or host allowlist. Both fixtures were removed.
