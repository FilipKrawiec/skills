# TypeScript

- Layout `src/<context>/{domain,app,api,infra}/`; a domain package depends on no app, api, infra or framework package.
- Entities are `readonly` types and pure functions returning the new state and events; no classes, no `Promise` in the domain.
- Brand IDs and small values (`string & { readonly __brand: unique symbol }`), applied by one parser.
- Failures are discriminated unions; use cases return union results.
- One `restoreUser(...)` for the adapter; creation is a pure `createUser(...)`.
- Export only ports from `infra`.
