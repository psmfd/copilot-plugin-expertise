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
OS identities. The snapshot pilot remains CLI-only.

## Experimental companion service

The [M1 production-boundary contract](adrs/004-production-service-boundaries.md)
is ratified. See the [service design](docs/companion-service.md) and
[implementation plan and progress tracker](docs/service-implementation-plan.md)
for the development baseline and remaining approval gates. These documents do
not install or activate the service; the existing pilot remains unchanged.

Without service configuration the plugin exposes only `expertise_search`.
With the synthetic service selected, `expertise_search` and `expertise_read`
return approved records and `expertise_stage_draft` submits unverified Form B
drafts for separate review. The synthetic tools passed native macOS CLI and
VS Code checks. Production use remains disabled.

M3 adds a [protected installation and administration path](docs/service-installation.md)
for macOS ARM64 and Debian 13 ARM64 and x64. The dedicated service starts
with no enrolled clients. The independent verifier requires both classical
and post-quantum signatures before executing the installed operator.
For a running upgrade the operator checks [application readiness](docs/service-installation.md#application-readiness)
before retiring the previous generation. An [interrupted upgrade](docs/service-installation.md#upgrade-recovery-and-ordinary-stop)
can be stopped with current release authorization. Retrying restores the
original running or stopped state.
Only disposable guests have been qualified. The x64 runs used emulation.
See [test evidence and remaining gates](docs/service-implementation-plan.md#phase-6-regression-documentation-and-review).
Normal plugin setup leaves the service disabled. Never elevate this checkout.

The synthetic qualification fixture creates `native-service.json` outside
its workspace. For controlled provider testing, the operator selects its
absolute path through `COPILOT_EXPERTISE_SYNTHETIC_CONFIG` when starting the
host. The descriptor contains a synthetic credential: do not display or
commit it. A current host-provided loopback proxy is required; configuration
or proxy failures do not fall back to the default reader or direct networking.
This descriptor is not production discovery or a production trust boundary.
Setting `COPILOT_EXPERTISE_SYNTHETIC_QUALIFY=1` additionally runs the fixed
synthetic denial controls inside the provider on its first tool invocation.
The host run must still independently verify effective policy, tool inventory,
tool results and cleanup; the marker alone is not proof of confinement.
