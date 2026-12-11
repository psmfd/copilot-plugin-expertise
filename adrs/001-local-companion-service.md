# ADR-001: Local expertise companion service

- **Status:** Proposed
- **Date:** 2026-12-10

## Context and problem statement

Copilot CLI and VS Code Chat need access to approved expertise across
workspaces. Candidate capture, human review and publication must remain
separate, and future handoff and tracker collections must not become
searchable through the expertise interface. The existing CLI pilot reads an
operator-published snapshot; it does not provide a shared write service.

Search should support keyword and semantic retrieval, with hybrid ranking as
the default. Approved text and provenance are canonical. Vectors are derived
data and must be bound to a specific embedding pipeline.

## Considered options

1. Retain the snapshot reader and separate file-based draft inbox.
2. Use a local service with scoped interfaces and an operator-protected store.
3. Use a remotely hosted service instead of a local store.

## Decision outcome

Develop a local companion service with SQLite-backed, collection-scoped
storage and separate search, draft and review authority. The service is a
shared interface for supported Copilot hosts, not evidence that a request
comes from a particular session. A stolen lower-trust adapter credential may
permit approved search or draft submission; it must not grant review,
publication or database administration.

Use FTS5 for keyword search and an offline embedding provider for semantic
search. Initially use exact similarity over stored vectors and reciprocal-rank
fusion for hybrid results. For chunked records, use the best chunk score for
the record. Benchmark before selecting a vector extension.
Only approved expertise is eligible for either ranking. Embeddings must be
rebuildable from approved canonical content, and model, dimension and
pipeline changes require a separate index generation. Hybrid fallback to
keyword search must be explicit; semantic-only search must report when it is
unavailable.

A separate, protected review path must bind a fresh human decision to the
complete reviewed record and recheck it at commit. A database flag, a
model-callable request, or an adapter credential is not human approval.
Platform-specific process isolation and human authorization must be
qualified before the service is used with live data. The existing pilot
remains in place until separate activation is approved.

## Consequences

- Setup and recovery now include an additional service and its storage.
- macOS and Debian need independently qualified service identities and
  interactive authorization. A Windows user who controls a WSL distribution
  can launch processes as its Linux root; protecting the store from that
  user requires an authority boundary outside that distribution.
- VS Code policy and sandbox restrictions may prevent a Chat adapter from
  invoking the service. Service availability does not override host policy.
- Local administrators can bypass local OS isolation. No protection from an
  already privileged attacker is claimed.
- Pi-compatible candidate formatting remains relevant, but the service's
  review workflow is not Pi's TUI approval mechanism. Reconciliation is
  tracked in [issue #8](https://github.com/psmfd/copilot-plugin-expertise/issues/8).
