# Versioning

sf2e-schema uses [Semantic Versioning](https://semver.org/). A release is a git tag `vX.Y.Z` on `main`. Each tag includes the protos and the committed generated output (`gen/ts`, `gen/jsonschema`), and a GitHub Release carries a tarball of `proto/`, `gen/jsonschema/`, `buf.yaml` and `buf.lock` (plus the license and legal files) and the release's JSON Schema site.

## Cutting a release

Merge a PR to `main` that sets all three of these, and nothing else is manual for a normal release:

- `version` in `package.json`.
- The `## X.Y.Z` section of `CHANGELOG.md`, which becomes the start of the release notes.
- Every documented `sf2e-schema#vX.Y.Z` pin, in `README.md` and this file.

CI's `bun run release:check` enforces the first two, and a test enforces the third. On the push, `.github/workflows/publish.yml` sees the changed version, builds it, tags the pushed commit, creates the release and updates the Pages root. The tag is lightweight and not signed; the commit is typically one that GitHub signed.

GitHub may refuse to tag a commit whose workflow files differ from `main`'s. Don't merge a workflow edit until a pending release is published. If the tag is refused, push it by hand and re-run the workflow (this recovery is untested).

A force-push to `main` can leave the push's `before` commit outside the pushed commit's history, though a tag such as `delta` may still hold it. Then the push's semver planning fails, because `before` isn't an ancestor of the pushed commit. Start a manual semver run of `publish.yml` to release instead. Delta is unaffected.

A failed release isn't retried. A later push that keeps the version prints a warning. Before the next bump, re-run the failed run, or wait until no run is publishing the version and start a manual semver run. The manual run releases the current commit of `main`. If a later version is merged first, the failed version is skipped, and its changelog section is in no release's notes, because notes start with the released version's own section only. Publishing a new release also fails if its commit has left `main`. Going back to an already released version releases nothing, and the plan warns.

## Channels

| Channel | Published when | Release | Pages |
|---|---|---|---|
| delta | Every push to `main`, a manual run, and every 6 hours only if something changed or the published build is missing or incomplete | Prerelease and moving tag `delta` | `/delta/` |
| semver | A push that changes `version` (a version below the highest merged release tag fails unless it is already released, which releases nothing), or a manual run | Tag and release `vX.Y.Z` | The root |

Every scheduled run also redeploys Pages, so a failed deploy is retried. Until a first semver release with a site exists, the root serves delta. Because `delta` moves, `git fetch --tags` refuses to update an existing local `delta` unless you pass `--force`.

To run a channel by hand, start `publish.yml` with `channel` set to `delta` or `semver`. A manual semver run publishes the version on `main` if it has no tag, and otherwise rebuilds the highest tag, which must contain `scripts/release.mjs`. A rebuild adds a newer site to that tag's release and leaves the uploaded files in place. If the tag has no release yet, `## X.Y.Z` must exist in `CHANGELOG.md` on `main`.

The workflow runs the tag's own `bun run guard`. In a tag cut with pnpm and Node (`v0.2.0`), that `guard` script calls `node`, which the workflow's `No node` stub refuses, so the rebuild fails at "Repo guard" with "node is not used here". That is by design: release 0.2.1 or later, and the rebuild picks the new tag.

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

- Never break wire or JSON compatibility. CI runs `buf breaking` (FILE rules) against the latest `v*` tag, and skips while no tag exists. Set `BUF_BREAKING_AGAINST` to compare against something else (see "The breaking gate" for the only time that is allowed in `0.x`). If `git tag` fails, the check fails rather than skipping.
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
  "@goodmustache/sf2e-schema": "github:goodmustache/sf2e-schema#v0.2.0"
}
```

JSON Schemas are published to GitHub Pages. `https://goodmustache.github.io/sf2e-schema/v1/<file>.json` is the latest semver release (the root serves delta until a semver release has a site), and `https://goodmustache.github.io/sf2e-schema/delta/v1/<file>.json` is the latest `main`. For a pinned version, use the files in the tagged package or the release tarball.

Upgrading the schema is a change in each consumer repo, with its own spec (see CLAUDE.md, "Cross-repo changes").
