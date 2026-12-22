# Issue example

One filled issue body:

````text
Title: feat(auth): expired sessions read as signed out

## Summary
Part of epic #40. An expired session returns 401.

### Acceptance criteria
- [ ] `readSession` returns null once `expiresAt` is past. Check: `node --test test/auth/session.test.mjs`, case "expired".
- [ ] A live session still returns its user. Check: the same file, case "live".

### Device
Simulator (no hardware needed).

### Non-goals
- Changing how sessions are issued.

```scope
{"paths": ["src/auth/", "test/auth/"], "dependencies": []}
```
````

## UI criteria

UI criteria have feature code compose the project's own component library; a missing primitive is added to the library first, never inline in the feature.
