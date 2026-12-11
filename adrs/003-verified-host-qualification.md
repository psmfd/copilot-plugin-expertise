# ADR-003: Verify effective host restrictions during qualification

- **Status:** Proposed
- **Date:** 2026-12-11

## Context and problem statement

ADR-002 requires pinned proxy transport and actual-host qualification before
native-tool wiring. A VS Code synthetic experiment passed functional,
authorization and pinning checks but failed direct-loopback denial. Its
workspace domain setting was not applicable: the installed VS Code build
registers that setting with application scope. A saved setting is not proof
that a host enforced the intended restriction.

The CLI documents proxy-only loopback access on macOS when host rules apply.
We must verify those rules rather than remove a failing control. MCP stays
disabled and sandbox bypass is forbidden throughout qualification.

## Considered options

1. Retain the original gate and verify effective host restrictions with
   independent network and filesystem controls.
2. Accept functional and TLS results without verifying sandbox restrictions.
3. Remove direct-loopback denial when local access is approved.
4. Disable sandboxing or bypass managed policy.

## Decision outcome

Supersede ADR-002 while retaining its explicit loopback CONNECT transport,
end-to-end trust, hostname and exact leaf pinning, credential boundaries,
deadlines, bounds and no-fallback behavior.

Qualify CLI and VS Code separately using synthetic data and fresh fixtures.
Require approved search, Form B staging and pending-record exclusion,
unauthorized-operation rejection and wrong-pin rejection. Additionally require
HTTP 403 for an unlisted reserved host through the same proxy, OS access denial
for explicitly denied synthetic read/write canaries, and continued direct
loopback denial. Missing files, connection failures and timeouts are not proof
of policy enforcement. A direct connection's bounded result must be reported.

Before each run, verify the host's effective sandbox policy and the existence
and ordinary user accessibility of the canaries. Put settings at their
supported scope; VS Code application-scoped domain settings require User
configuration. Any temporary permission changes need explicit scope approval.
Afterward restore settings, refresh policy and stop fixtures. Preserve managed
restrictions, do not copy credentials, and keep MCP disabled.

Only a complete probe pass plus independently observed host-policy evidence
qualifies that tested environment. Unavailable authentication, restrictions or
evidence block qualification. Native-tool wiring remains a subsequent gate;
production activation still requires ADR-001's installation and review gates.

## Consequences

- Previous partial results remain evidence, not retrospective passes.
- Domain or host rules do not provide service-port isolation.
- Read/write denials use harmless synthetic files, never real sensitive files.
- The reserved unlisted hostname receives no application data or credentials.
- Temporary User-level domain restrictions can affect other VS Code sessions.
- A disposable CLI configuration qualifies only that configuration and host.
