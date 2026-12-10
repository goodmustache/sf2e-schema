# Versioning

sf2e-schema uses [Semantic Versioning](https://semver.org/). A release is a git tag `vX.Y.Z` on `main`. Each tag includes the protos and the committed generated output (`gen/ts`, `gen/jsonschema`), and a GitHub Release carries a tarball of `proto/`, `gen/jsonschema/`, `buf.yaml` and `buf.lock` (plus the license and legal files) and the release's JSON Schema site.

## Cutting a release

Per [T versioning, "Cutting a release"](https://github.com/goodmustache/telescope/blob/main/docs/versioning.md#cutting-a-release) and [T RELEASE-001](https://github.com/goodmustache/telescope/blob/main/docs/specs/release.md) to [T RELEASE-003](https://github.com/goodmustache/telescope/blob/main/docs/specs/release.md); here: a normal release is one merged PR to `main` that sets all three, and nothing else is manual:

- `version` in `package.json`.
- The `## X.Y.Z` section of `CHANGELOG.md`, which starts the release notes.
- Every documented `sf2e-schema#vX.Y.Z` pin, in `README.md` and this file.

CI's `bun run release:check` enforces the first two, and a test enforces the third ([RELEASE-008](specs/release.md)). A refused tag, a force-push to `main` and a failed release are handled as in T's "Cutting a release". For an intentional `0.x` break, see "The breaking gate".

## Channels

Per [T versioning, "Channels"](https://github.com/goodmustache/telescope/blob/main/docs/versioning.md#channels) and [T RELEASE-004](https://github.com/goodmustache/telescope/blob/main/docs/specs/release.md) to [T RELEASE-005](https://github.com/goodmustache/telescope/blob/main/docs/specs/release.md); here:

| Channel | Release | Pages |
|---|---|---|
| delta (every push to `main`, a manual run, and every 6 hours only if something changed or the published build is missing or incomplete) | Prerelease and moving tag `delta` | `/delta/` |
| semver (a push that changes `version`, or a manual run) | Tag and release `vX.Y.Z` | The root; serves delta until a first semver release with a site exists |

T's base paths from `actions/configure-pages`, "Delta is built with the schema's `delta`", the root redirect to `delta/` and the fork paragraph don't apply: delta's site is unpacked at the root with no redirect, and there is no upstream.

To run a channel by hand, start `publish.yml` with `channel` set to `delta` or `semver`. The workflow runs the tag's own `bun run guard`. In a tag cut with pnpm and Node (`v0.2.0`), that script calls `node`, which the workflow's `No node` stub refuses, so a rebuild of it fails at "Repo guard" with "node is not used here". That is by design: release 0.2.1 or later, and the rebuild picks the new tag.

## What each part of the version means

| Bump | When | Examples |
|---|---|---|
| **MAJOR** | A new proto package version (`sf2e.v2`). This is the only way to make a breaking change. | Renaming or removing a field, changing a field's type or number, changing a field's JSON name |
| **MINOR** | Additive, backward-compatible changes inside the current package. | New messages, new fields, new enum values, new files |
| **PATCH** | No change to the wire or JSON format. | Comments and docs, generator configuration that produces equivalent output |

**Tightening validation** (a new required field, a stricter pattern or rule, or a JSON Schema that rejects input it used to accept) keeps the wire and JSON format but makes some existing data invalid. In `0.x` it is a **MINOR** release; from `1.0.0` it is **MAJOR**. Either way, the release notes must call out each tightened rule and how data migrates.

While the version is `0.x`, the model is still being designed (roadmap item S1) and a minor release may break compatibility, but only through the procedure below. From `1.0.0` the rules above are strict.

## The breaking gate

From `v0.1.0`, the first tag, the CI breaking gate is on: `bun run breaking` runs `buf breaking` (FILE rules) against the highest `v*` tag, and a breaking change fails CI. Before the first tag there is nothing released to break, so the check skips.

An intentional `0.x` break is done like this. Warning: step 1 can't pass CI as written. The override compares the PR with its own pre-break base, which still reports the intended break. The procedure needs fixing before the next intentional break.

1. In the PR that makes the break, and in that PR only, set `BUF_BREAKING_AGAINST` (in the CI workflow's breaking step) to the commit being replaced, that is, the PR's base commit on `main`. The gate then checks the PR against its own base instead of the last tag, so it still catches any break beyond the intended one. Keep the override until the new tag exists: the gate compares later PRs against the highest tag, which still has the pre-break schema.
2. Call the break out in the PR description: what changed, and how data or code migrates.
3. In the same PR, bump `version` to the next MINOR (`0.x+1.0`), with its `CHANGELOG.md` section and pins, so the merge releases it. Call the break out again in that changelog section, which starts the release notes.
4. Only then, in a follow-up PR, remove the override. The gate now compares against the new tag, which has the post-break schema, so it stays green until the new tag exists and never needs the override again.

## Compatibility rules within `sf2e.v1`

- Never break wire or JSON compatibility. CI runs `buf breaking` (FILE rules) against the latest `v*` tag; see "The breaking gate" for the override. If `git tag` fails, the check fails rather than skipping.
- Never reuse or renumber a field number or enum value.
- Never rename a field or enum value. The proto3 JSON mapping uses the names, so a rename breaks data.

## Deprecation

1. Mark the field, message or enum value `[deprecated = true]` and say what replaces it in the comment. Release as MINOR.
2. Keep it for at least one MINOR release so consumers can migrate.
3. To remove it, delete it and add its number **and** name to `reserved` in the same change, so neither can be reused:

   ```proto
   message Source {
     reserved 4;
     reserved product_code;
   }
   ```

   Removing a field breaks compatibility. Inside `v1` that is only allowed before `1.0.0`; after that it waits for `v2`.

## Pinning (consumers)

Depend on an exact tag, never a branch:

```jsonc
// package.json
"dependencies": {
  "@goodmustache/sf2e-schema": "github:goodmustache/sf2e-schema#v0.2.1"
}
```

JSON Schemas are published to GitHub Pages. `https://goodmustache.github.io/sf2e-schema/v1/<file>.json` is the latest semver release (the root serves delta until a semver release has a site), and `https://goodmustache.github.io/sf2e-schema/delta/v1/<file>.json` is the latest `main`. For a pinned version, use the files in the tagged package or the release tarball.

Upgrading the schema is a change in each consumer repo, with its own spec.
