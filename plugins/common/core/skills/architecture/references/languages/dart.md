# Dart and Flutter

- Layout `lib/src/<feature>/{domain,application,infrastructure,presentation}/`; domain and application are pure Dart with no Flutter, SDK, HTTP or storage import.
- Aggregate roots keep private fields and change through named behaviours that record events; one `restore` factory for the adapter.
- Value objects are `extension type`s or immutable classes behind one validating factory.
- Failures are `sealed class` outcomes matched with `switch`; domain code has no `Future` or `Stream`, and time comes from a `Clock` port.
- One use case per file, returning a sealed result.
- SDK types never leave `infrastructure/`. Widgets and state holders call use cases, never ports; adapters are built at the composition root.
