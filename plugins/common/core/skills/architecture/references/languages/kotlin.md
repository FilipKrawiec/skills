# Kotlin

- Packages `<root>.<context>.{domain,application,api,infrastructure}`; adapters and persistence entities are `internal`.
- Aggregate roots: private constructor and state, public named behaviours, `create(...)` and `restore(...)` in the companion.
- Value objects are `@JvmInline value class`es or data classes that validate in `init` or a factory.
- Failures are `sealed` outcomes matched exhaustively with `when`.
- Domain code is not `suspend`; async belongs to ports, adapters and use cases.
- Persistence annotations stay on entities; explicit mappers convert to aggregates.
