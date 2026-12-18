# Test Levels

| Level | Boots | Doubles | Rules |
| --- | --- | --- | --- |
| Unit | Nothing: no DI container, runtime, disk, database or network; runs in milliseconds | Real domain objects always (sociable); fake only outbound ports | Group tests by capability, not 1:1 with production files or collaborator topology |
| Component | The app's runtime (routing, serialization, DB mapping, security) or a UI widget | Real local infrastructure through the project's configured tool, else Testcontainers (an in-memory DB like H2 differs from production); stub outbound network calls | New metrics, traces or logs are asserted here (local OTel collector or the framework's telemetry test tools) |
| Integration | The service plus local stub servers and containerized brokers, started automatically in local and CI runs | Stubs, never staging or live sandboxes | Assert messages are consumed and committed; contract tests (OpenAPI, Pact) keep stubs aligned with real schemas |
| System | The app exactly as in production, every internal real, production-equivalent config | Only unreachable third parties, at the network boundary | Happy paths and critical failure paths only; edges and invariants belong to unit and component tests |
| Acceptance | The narrowest level the story needs | As that level | Commit the specification (Gherkin, Markdown or executable) before implementation, see it fail, then pass at slice end; business language only, no HTTP, URLs, SQL or tables |

## Where each level runs

A PR's verdict comes in minutes, so a PR runs the unit, component and integration tests its change can reach, and nothing wider:

- **A screen is a component test.** It draws one screen with fakes behind its state, never the whole app and its router. The helper that draws a screen lives apart from the one that starts the app, so importing one never pulls in the other.
- **Whole-app tests run nightly.** A system test or journey through the started app covers a handful of happy and critical paths, nightly only, never on a PR.
- **Acceptance where its level runs.** An acceptance test at system level runs once locally before the push, then nightly.
- **Counts on the PR, clocks at night.** A deterministic performance count (rebuilds, frames painted, allocations, queries) is an ordinary component test on the PR that reaches it. A wall-clock timing runs nightly, where the machine is quiet.
- **A realtime core gets a soak.** A timing- or performance-critical core (an audio or render engine, a scheduler) also runs a nightly soak: a long real-time run under realistic load with faults injected, counting dropouts or misses against its budget. A red soak stops merges to that core until it is fixed.
- **Coverage on the changed lines.** A PR is held to the coverage bar on the lines it adds or changes; the whole-repository bar runs nightly, so no PR merges short and the nightly run is no surprise.
