# Copilot Expertise Plugin

Local SQLite lookup for GitHub Copilot CLI. The standalone pilot reader uses
an operator-published, approved-only keyword snapshot and returns bounded
advisory results with provenance.

The fixture plugin can also test semantic lookup with a compatible existing
indexing installation. This prototype uses synthetic fixtures. Keep private
corpus exports, live snapshots, and workstation settings outside the checkout.

## Development

Use Node 24 and Python 3.11 or later with SQLite FTS5. Run the keyword tests
with `node --test tests/*.test.mjs`. If the default interpreter is under a
group-writable installation, set `EXPERTISE_TEST_PYTHON` to an interpreter
under a trusted path. On macOS the reader starts its own OS sandbox.

See `setup.sh --help` for the synthetic prototype setup. The publisher is an
operator tool. Use a disposable environment for tests that require multiple
OS identities. VS Code Chat compatibility is deferred.

## Companion service planning

The [M1 production-boundary contract](adrs/004-production-service-boundaries.md)
is ratified. See the [service design](docs/companion-service.md) and
[implementation plan and progress tracker](docs/service-implementation-plan.md)
for the development baseline and remaining approval gates. These documents do
not install or activate the service; the existing pilot remains unchanged.
