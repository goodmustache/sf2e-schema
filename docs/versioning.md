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

| Channel                                                                                                                                 | Release                           | Pages                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------------------------- |
| delta (every push to `main`, a manual run, and every 6 hours only if something changed or the published build is missing or incomplete) | Prerelease and moving tag `delta` | `/delta/`                                                              |
| semver (a push that changes `version`, or a manual run)                                                                                 | Tag and release `vX.Y.Z`          | The root; serves delta until a first semver release with a site exists |

T's base paths from `actions/configure-pages`, "Delta is built with the schema's `delta`", the root redirect to `delta/` and the fork paragraph don't apply: delta's site is unpacked at the root with no redirect, and there is no upstream.

To run a channel by hand, start `publish.yml` with `channel` set to `delta` or `semver`. The workflow runs the tag's own `bun run guard`. In a tag cut with pnpm and Node (`v0.2.0`), that script calls `node`, which the workflow's `No node` stub refuses, so a rebuild of it fails at "Repo guard" with "node is not used here". That is by design: release 0.2.1 or later, and the rebuild picks the new tag.

## Release scripts

`.github/workflows/publish.yml` runs these ([specs/release.md](specs/release.md)); run them by hand only to debug a release.

- `bun scripts/release.mjs plan ...`: which version to release.
- `bun scripts/delta.mjs plan ...`: whether delta rebuilds; `--event schedule` needs `GH_REPO` and `GH_TOKEN`.
- `bun scripts/build-site.mjs --channel <delta|semver> --commit <sha> --out <dir>`: a channel's site.
- `bun scripts/pages.mjs --out <dir>`: assembles Pages from release assets; needs `GH_REPO` and `GH_TOKEN`.

The site scripts need an absent or empty output directory.

## What each part of the version means

| Bump      | When                                                                                     | Examples                                                                                      |
| --------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **MAJOR** | A new proto package version (`sf2e.v2`). This is the only way to make a breaking change. | Renaming or removing a field, changing a field's type or number, changing a field's JSON name |
| **MINOR** | Additive, backward-compatible changes inside the current package.                        | New messages, new fields, new enum values, new files                                          |
| **PATCH** | No change to the wire or JSON format.                                                    | Comments and docs, generator configuration that produces equivalent output                    |

**Tightening validation** (a new required field, a stricter pattern or rule, or a JSON Schema that rejects input it used to accept) keeps the wire and JSON format but makes some existing data invalid. In `0.x` it is a **MINOR** release; from `1.0.0` it is **MAJOR**. Either way, the release notes must call out each tightened rule and how data migrates.

While the version is `0.x`, the model is still being designed (roadmap item S1) and a minor release may break compatibility, but only through the procedure below. From `1.0.0` the rules above are strict.

## The breaking gate

From `v0.1.0`, the first tag, the CI breaking gate is on: `bun run breaking` runs `buf breaking` (FILE rules) against the highest `v*` tag, and a breaking change fails CI. Before the first tag there is nothing released to break, so the check skips.

An intentional `0.x` break is done like this:

1. The PR makes the break in its own commit first.
2. In that PR only, it sets `BUF_BREAKING_AGAINST` in the CI workflow's breaking step (`env:`) to that break commit's SHA. The gate then compares the PR head with the post-break schema: it passes, and it still catches any further break made later in the PR. `scripts/buf-breaking.mjs` takes a SHA as a ref, and the check job's checkout (`fetch-depth: 0`) holds the full history, so the SHA is present. The break commit must be final before the override is set: a rewrite of it (rebase, amend or autosquash) changes its SHA, which CI then can't read, so reset the override to the new SHA after any rewrite.
3. The PR is merged with a merge commit, never squashed or rebased, so the SHA stays reachable: a squash leaves the override naming a commit that is not in `main`, which fails CI on `main` until the follow-up PR removes the override.
4. The PR description and the `CHANGELOG.md` section (which starts the release notes) each call the break out: what changed, and how data or code migrates.
5. In the same PR, bump `version` to the next MINOR (`0.x+1.0`), with its changelog section and pins, so the merge releases it.
6. After the new tag exists, a follow-up PR removes the override. Removing it earlier would make the gate compare against the highest tag, which still has the pre-break schema.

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
  "@goodmustache/sf2e-schema": "github:goodmustache/sf2e-schema#v0.14.0"
}
```

JSON Schemas are published to GitHub Pages. `https://goodmustache.github.io/sf2e-schema/v1/<file>.json` is the latest semver release (the root serves delta until a semver release has a site), and `https://goodmustache.github.io/sf2e-schema/delta/v1/<file>.json` is the latest `main`. For a pinned version, use the files in the tagged package or the release tarball.

Upgrading the schema is a change in each consumer repo, with its own spec. [Telescope's policy](https://github.com/goodmustache/telescope/blob/main/docs/versioning.md#schema-and-data-versions) sets what a new line (MAJOR.MINOR, with all its patches) means:

- A telescope release supports two lines: the one it pins and the one released just before. So a new minor or major here ends telescope's support for the older of the two at telescope's next pin move.
- This repo releases the new line, then telescope releases support for it, then sf2e-data publishes a semver release built with it. This order applies from telescope's first semver release; sf2e-data's first semver release comes before that.
- Once telescope has a semver release, telescope and sf2e-data each release on each line before moving their pin to the next. So if a new line can wait, don't release it before both have released on the current one.
- Telescope's delta build fails from the moment `main` here declares a new line until telescope's pin reaches that line; its last published delta stays up.
- Never skip a new line whose release failed: release it before you merge the next line. Telescope reads the released lines from `CHANGELOG.md`, while the release checks read the tags, so a line with a section and no tag stops telescope and sf2e-data from releasing. If a line was skipped, move its section into the next version's and release a patch.

Patches need none of this.
