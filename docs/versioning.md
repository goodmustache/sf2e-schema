# Versioning

sf2e-schema uses [Semantic Versioning](https://semver.org/). A release is a git tag `vX.Y.Z` on `main`. Each tag includes the protos and the committed generated output (`gen/ts`, `gen/jsonschema`), and the release workflow attaches a tarball of `proto/`, `gen/jsonschema/`, `buf.yaml` and `buf.lock` (plus the license and legal files) to a GitHub Release. Before tagging, set `version` in `package.json` to the release version in a PR to `main`, then tag that PR's merge commit.

## What each part of the version means

| Bump | When | Examples |
|---|---|---|
| **MAJOR** | A new proto package version (`sf2e.v2`). This is the only way to make a breaking change. | Renaming or removing a field, changing a field's type or number, changing a field's JSON name |
| **MINOR** | Additive, backward-compatible changes inside the current package. | New messages, new fields, new enum values, new files |
| **PATCH** | No change to the wire or JSON format. | Comments and docs, generator configuration that produces equivalent output |

**Tightening validation** (a new required field, a stricter pattern or rule, or a JSON Schema that rejects input it used to accept) keeps the wire and JSON format but makes some existing data invalid. In `0.x` it is a **MINOR** release; from `1.0.0` it is **MAJOR**. Either way, the release notes must call out each tightened rule and how data migrates.

While the version is `0.x`, the model is still being designed (roadmap item S1) and a minor release may break compatibility, but only through the procedure below. From `1.0.0` the rules above are strict.

## The breaking gate

From `v0.1.0`, the first tag, the CI breaking gate is on: `pnpm breaking` runs `buf breaking` (FILE rules) against the highest `v*` tag, and a breaking change fails CI. Before the first tag there is nothing released to break, so the check skips.

An intentional `0.x` break is done like this:

1. In the PR that makes the break, and in that PR only, set `BUF_BREAKING_AGAINST` (in the CI workflow's breaking step) to the commit being replaced, that is, the PR's base commit on `main`. The gate then checks the PR against its own base instead of the last tag, so it still catches any break beyond the intended one. Keep the override until the new tag exists: the gate compares later PRs against the highest tag, which still has the pre-break schema.
2. Call the break out in the PR description: what changed, and how data or code migrates.
3. Right after the merge, tag the next MINOR version (`0.x+1.0`) on the merge commit, and call the break out again in the release notes.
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

JSON Schemas are published to GitHub Pages at `https://goodmustache.github.io/sf2e-schema/v1/<file>.json`. That URL always tracks the latest `main`. For a pinned version, use the files in the tagged package or the release tarball.

Upgrading the schema is a change in each consumer repo, with its own spec (see CLAUDE.md, "Cross-repo changes").
