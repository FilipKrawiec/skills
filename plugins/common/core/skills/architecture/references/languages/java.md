# Java

- Packages `<root>.<context>.{domain,application,api,infrastructure}`; adapters and persistence entities are package-private.
- Aggregate roots: private constructors and fields, public named behaviours, static `create(...)` and `restore(...)`.
- Value objects are `record`s that validate in the compact constructor or `of(...)`.
- Failures are domain-specific exceptions unless the project says otherwise.
- Persistence annotations stay on entities; explicit mappers convert to aggregates.
