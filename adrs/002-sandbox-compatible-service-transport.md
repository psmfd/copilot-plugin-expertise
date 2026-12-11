# ADR-002: Explicit proxy transport for sandbox qualification

- **Status:** Superseded by [ADR-003](003-verified-host-qualification.md)
- **Date:** 2026-12-10

## Context and problem statement

The direct, pinned HTTPS client cannot assume a sandbox permits loopback
connections. A synthetic VS Code shell probe returned `EPERM` before TLS or
authentication. The captured policy denied direct egress and supplied a local
network proxy. Neither service availability nor a proxy URL authorizes access.

The shared service must preserve Form B draft validation and the separation
between approved search, lower-trust staging and independent human review.
MCP remains disabled and terminal sandboxing must remain enabled.

## Considered options

1. Use the host-supplied local HTTP proxy with an explicitly permitted service
   destination and end-to-end TLS through CONNECT.
2. Introduce a separately authorized host-side broker, after qualifying its
   execution boundary and host-policy compatibility.
3. Use an explicitly permitted file mailbox with a separate bounded protocol.
4. Disable sandboxing or bypass a managed network restriction.

## Decision outcome

Implement an optional, explicitly supplied loopback HTTP proxy in the pinned
client and qualify it with synthetic data before native-tool wiring. CONNECT
targets only the configured loopback service port. The client must retain
hostname validation, certificate trust and exact leaf pinning before sending
the adapter credential. Proxy refusal, certificate substitution and timeout
fail closed, without redirect or direct-connection fallback.

The proxy must be a local literal loopback address without URL credentials or
suffixes. A single deadline bounds connection, CONNECT, TLS and response
completion. Only allowlisted diagnostic codes may supplement the existing
generic failure; credentials and upstream error messages are not surfaced.

This is a candidate transport, not a claim that the actual host permits it.
Host-specific synthetic qualification must demonstrate approved search,
validated staging, draft isolation, rejected unauthorized operations, exact
pin enforcement and continued sandbox network denial for direct connections.
Native-tool wiring follows only after that gate passes. Production activation
remains subject to ADR-001's independent installation and review gates.

Any additional network or file grants need explicit approval of their scope.
Host/domain rules do not establish service-port isolation. Managed restrictions
cannot be overridden by local settings or an alternative harness. Reject
unsandboxed fallback; retain broker and mailbox options only as separately
authorized designs, not automatic workarounds.

## Consequences

- Existing direct callers remain supported; proxy use is explicit.
- Native tools and transport permission are independent qualification gates.
- A TLS-intercepting proxy or one that rejects the synthetic service CA may
  prevent this design from passing. Do not remove pinning or certificate checks.
- CLI and VS Code policies must be checked separately. Neither host is
  qualified by the local proxy tests.
- No production identity, service discovery or human review authority is
  provisioned by this change.
