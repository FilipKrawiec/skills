# Repository Release EventStorming

## Scope

The release of the repository's common plugins from a `main` commit. The goal is one compatible plugin set, identified by one annotated Git tag, cut and published on every verified push to `main` by `.github/workflows/release.yml` running `just release`.

## Timeline

1. The owner merges pull requests into `main` with conventional commits, each after the loop's review.
2. `verify.yml` passes on the push to `main` (`just verify`: the manifests and the one plugin version), which starts the release workflow on `main`.
3. The workflow checks out `main` at the verified commit. `just release` stops without changes when the last `v*` tag is already `HEAD`.
4. `just release` reads the commits since the last `v*` tag (or the version in `package-metadata.json` when no tag is visible), picks the semver bump (`BREAKING CHANGE:` or `type!:` → major, `feat:` → minor, else patch), writes the version into every package's metadata and plugin manifest, commits them as `chore(release): ...` and creates the annotated tag.
5. The workflow pushes the commit and the tag in one atomic push (`git push --atomic origin HEAD:main refs/tags/v<version>`) with the admin `RELEASE_TOKEN`, past branch protection.
6. The workflow creates the GitHub Release from the tag. The release commit's own verified push finds nothing to release.

## Coverage

| Event | Trigger | Owner | Invariant-bearing decision | Reacting policy or consumer | Failure path |
| --- | --- | --- | --- | --- | --- |
| `ReleaseVerified` | Push to `main` | `verify.yml` | The manifests validate and carry one version on the commit to be released | Release workflow | The workflow does not run; no version changes |
| `ReleaseBaseConfirmed` | Verification passes | Release workflow | The checkout is `main` at the verified commit | Version computation | A moved `main` fails the push below; nothing publishes |
| `VersionComputed` | Base confirmed | `just release` | One bump from the conventional commits since the last tag | Manifest sync | An unparsable history stops the recipe |
| `ManifestsSynchronized` | Version written | `just release` | Every version-bearing manifest carries the one new version | Release commit | The next `just verify` rejects a drifted manifest |
| `ReleaseTagCreated` | Release commit | `just release` | One annotated `v<semantic-version>` tag points to the release commit | Atomic push | A failed tag leaves the commit local and unpublished |
| `ReleasePushed` | Tag created | Release workflow | `main` and the tag reach `origin` together or not at all | GitHub Release | A rejected push (main moved) fails the job; the next verified push releases everything since the last tag |
| `ReleasePublished` | Tag pushed | Release workflow | The GitHub Release names the tag | Plugin consumers | A failed `gh release create` fails the job; the tag is already pushed, so create the release from it by hand |

## Variants

- A push to any branch, or a pull request, verifies only (`verify.yml`); it derives no version and creates no tag.
- `just -n release` shows the recipe without running it.

## Boundaries

Merging releases: `main` takes changes only through pull requests that the owner merges and only admins may create `v*` tags, so the release workflow pushes with an admin's `RELEASE_TOKEN`. `verify.yml` owns verification; the release workflow owns the atomic push and publishing. `just release` owns version selection, manifest synchronization and tag creation. Git stores and transports commits and tags and decides nothing about release validity.

Runtime plugin compatibility gates have one narrower responsibility across every host: verify that declared companion plugins are enabled. They rely on the validated repository-wide release for compatibility and do not implement host-specific version comparison.
