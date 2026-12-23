---
name: architecture
description: Domain-driven design (DDD) and hexagonal architecture. Use when modeling a business domain or placing code across API, application, domain and infrastructure layers, aggregates, value objects, events, ports and adapters, or writing an epic's module map.
allowed-tools: Read Edit
---

# Architecture

The style is domain-driven design (DDD) inside a hexagonal architecture (ports and adapters).

Read `references/languages/<language>.md` for the language you write. Follow the project's own vocabulary, layout and boundary check; this skill sets the rules every project shares.

## Domain

- Split the system into bounded contexts by who owns each event and invariant. Name every term once, in business language. Contexts talk through identifiers, events or a published contract, never shared tables or types.
- Value objects replace raw primitives on every entity attribute, domain method parameter and event payload. Each has one validating creation entry, is immutable and is equal by its attributes.
- An aggregate has one creation entry that takes value objects, assigns identity, records the creation event and returns a valid aggregate or the project's failure form, and one rebuild entry for its persistence adapter that runs no rules and raises no events.
- Change an aggregate only through named behaviours (`cancel(reason)`, never `setStatus`). A behaviour checks its invariants first and takes no port. When an invariant needs outside state, the use case reads it and passes it in as a value.
- A use case changes one aggregate; others react to its domain events, recorded by the aggregate and dispatched after save. Reference another aggregate by identifier only.
- Expected failures use the project's established form, never an adapter exception.

## Layers

- Layout is feature first, one directory per layer: domain, application, API, infrastructure. The domain imports only the language and itself.
- Name a repository port for its aggregate in the plural (`Users`), a read port `Queries`, an adapter by its technology (`PostgresUsers`). A repository loads and saves a whole aggregate root.
- The layer that owns the policy declares each port; infrastructure implements it and wires at the composition root.
- Every inbound adapter calls a use case, reads included. A use case coordinates transactions, authorization and domain calls, holds no business rule and imports no adapter. Queries return application-owned read models, never aggregates.
- The API layer owns transport only: routing, status codes, serialization, DTOs. Infrastructure keeps persistence models and maps them inside the adapter.
- Features form a DAG: they have a declared order, a feature imports only features earlier in it, and one feature's wiring never imports another's. Only the composition root sees every feature. The project's boundary check refuses an import cycle across features, since one makes every test depend on the whole app.
- UI composes the project's component library; a missing primitive is added there first, never inline in a feature.

## Module map

For an epic, list the contexts and modules that change, the existing unit each criterion reuses by path, and what moves into a shared home first. Search the whole repository before adding a unit; lift the original, never copy it.

**Exit gate:** the project's boundary check passes, or the domain imports nothing outside itself.
