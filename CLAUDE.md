# CLAUDE.md — sf2e-schema

sf2e-schema is the versioned, tool-neutral data model for Starfinder Second Edition game content. Protobuf is the source of truth. TypeScript and JSON Schema are generated from it and **committed**, so consumers (Telescope, sf2e-data, third parties) can depend on a git tag. This repo holds no game data; that lives in sf2e-data, written as YAML in the proto3 JSON mapping and validated against the JSON Schema.

## Layout

| Path | What |
|---|---|
| `proto/sf2e/v1/` | Protobuf sources, package `sf2e.v1` (the buf module root is `proto/`) |
| `gen/ts/` | Generated protobuf-es v2 code: ESM `*_pb.js` with `*_pb.d.ts` types. Do not edit. |
| `gen/jsonschema/` | Generated JSON Schema (draft 2020-12): `sf2e.v1.<Message>.jsonschema.json` (lenient) and `sf2e.v1.<Message>.jsonschema.strict.json` (canonical proto3 JSON, use for authored data). Do not edit. |
| `test/` | Vitest tests citing `docs/specs/` requirement IDs |
| `docs/specs/` | Living specs; `docs/versioning.md` is the semver policy |

## Commands

```sh
bun install
bun run generate     # buf generate -> gen/ (commit the result)
bun run lint         # type-aware oxlint (.oxlintrc.json), then buf lint + buf format --diff --exit-code (fix with: buf format -w)
bun run breaking     # buf breaking against the latest v* tag (skips if none)
bun run typecheck    # tsc (TypeScript 7 native compiler)
bun run test         # vitest; SKIP_BUF_GENERATE=1 skips only the rate-limited SCHEMA-004 regeneration test (CI always runs it)
bun run spec:check   # spec <-> test traceability
bun run guard        # repo hygiene and legal notices
bun run release:check  # package.json version vs. tags and CHANGELOG.md (CI runs it)
```

Scripts behind the release workflow: `bun scripts/release.mjs plan ...` (versions), `bun scripts/delta.mjs plan ...` (when delta rebuilds), `bun scripts/build-site.mjs --channel <delta|semver> --commit <sha> --out <dir>` (a channel's site) and `bun scripts/pages.mjs --out <dir>` (assembles Pages from release assets; needs `GH_REPO` and `GH_TOKEN`). The site scripts need an absent or empty output directory.

`bun run generate` uses the remote Buf plugin `buf.build/bufbuild/protoschema-jsonschema` (needs network) and the local `protoc-gen-es` from `node_modules`; protoc-gen-es runs on Bun through `scripts/protoc-gen-es`.

## Releases

Two channels, both published by `.github/workflows/publish.yml` (`docs/specs/release.md`):

- **delta**: every push to `main`. Prerelease and moving tag `delta`; Pages `/delta/`. `git fetch --tags` refuses to update an existing local `delta` without `--force`.
- **semver**: a push that changes `version`, usually a merged PR. A version below the highest merged release tag fails, unless it is already released, which releases nothing. Lightweight, unsigned tag and release `vX.Y.Z`; Pages root, which serves delta until a first semver release with a site exists.

A release is cut by merging a PR that sets `version` in `package.json`, the `## X.Y.Z` section of `CHANGELOG.md` and every `sf2e-schema#vX.Y.Z` pin in `README.md` and `docs/versioning.md`. Nothing else is manual for a normal release (see `docs/versioning.md` for a refused tag and a force-push); `bun run release:check` and a test enforce it. An intentional `0.x` break carries the MINOR bump in the same PR.

Don't merge workflow edits while a release is pending: GitHub may refuse to tag a commit whose workflow files differ from `main`'s. Don't tag by hand otherwise. Forking needs no code change; see `README.md`.

## Schema rules

- **Protobuf Editions 2023** (`edition = "2023";`). The protoschema JSON Schema plugin handles editions. Keep the editions default of **explicit field presence**; don't set `features.field_presence = IMPLICIT`. In TypeScript, use `isFieldSet` to tell "unset" from a zero value.
- **buf lint STANDARD** must pass, and files must be `buf format`ted. Enum values are prefixed with the enum name, and zero is `<ENUM>_UNSPECIFIED`.
- **Never break wire or JSON compatibility within `v1`.** The `buf breaking` (FILE) gate runs in CI. Breaking changes require a new package (`sf2e.v2`).
- **Never reuse field numbers or enum values, and never rename fields** (JSON uses the names). When you remove something, add its number and name to `reserved`. Deprecate first with `[deprecated = true]`.
- **`0.x` exception (see `docs/versioning.md`).** Before the first tag (`v0.1.0`) nothing is released, so the model may be restructured: removed fields go straight into `reserved` without a deprecation cycle. After it and before `1.0.0`, an intentional break follows the procedure in `docs/versioning.md` ("The breaking gate"). From `1.0.0` the two rules above are strict.
- **Semver tags `vX.Y.Z`**, created by the publish workflow. MAJOR is a new proto package, MINOR is additive, PATCH is docs or comments. See `docs/versioning.md`.
- Dates are ISO-8601 strings (`YYYY-MM-DD`), not `google.type.Date`, so YAML stays readable.
- After every proto change, run `bun run generate` and commit `gen/` in the same commit. CI fails if `gen/` is stale.
- The S1 core model (typed entity bodies, effects, overrides, release bundles) is described in `docs/model.md`: release order, stacking, overrides, choice scope, reference conventions, core formulas and the validation layers. Fixtures are in `test/fixtures/`. `docs/migration/s2-sf2e-data.md` covers moving sf2e-data onto it.

## Project family

| Repo | Role |
|---|---|
| [telescope](https://github.com/goodmustache/telescope) | The SvelteKit SPA, plus pure-TypeScript engines (`ruleset`, `character`, `society`) |
| [sf2e-schema](https://github.com/goodmustache/sf2e-schema) | The data model: Protobuf as source of truth, plus generated TypeScript and JSON Schema |
| [sf2e-data](https://github.com/goodmustache/sf2e-data) | Versioned game data (YAML), grouped by source and release date, licensed under ORC |

The cross-repo roadmap is the GitHub Project [goodmustache #1](https://github.com/orgs/goodmustache/projects/1): one draft item per Superpowers cycle (S0, S1, …), with `Step`, `Repos` and `Status` fields. When a step's brainstorm starts, set its item's Status to In progress; when its living spec reaches `status: implemented`, set it to Done (`gh project item-edit`, which needs the `project` token scope).

## How work is done: Spec-Driven Development (mandatory)

Every feature and every bug fix follows this loop, using the **Superpowers** plugin:

1. **Brainstorm** with the `superpowers:brainstorming` skill. The design doc goes in `docs/superpowers/specs/` and must name the requirement IDs it adds, changes or removes.
2. **Update the living spec first.** Edit `docs/specs/<capability>.md` (conventions are in `docs/specs/README.md`) before writing any code.
3. **Plan** with `superpowers:writing-plans`. The plan goes in `docs/superpowers/plans/`. The last task of every plan is "update living specs and run spec-gap-audit".
4. **Implement with TDD** (`superpowers:test-driven-development`, `superpowers:subagent-driven-development`). Tests cite requirement IDs as `[AREA-NNN]`.
5. **Verify.** Run `bun run spec:check`, the `spec-gap-audit` skill (or the `spec-auditor` agent), and `bun scripts/repo-guard.mjs`. Run `legal-check` when game data, UI text, branding, network calls or dependencies change.

**Bugs.** Classify each bug before fixing it: *spec missing*, *spec wrong* or *code violates spec*. Fix the spec where needed, then add a regression test that cites the ID.

**Cross-repo changes.** A schema change starts as an sf2e-schema spec and gets a semver tag. Consumers pin schema versions, and each consumer repo treats a version bump as its own spec.

## Hard rules

- **Never commit source PDFs** or raw extraction output (`*.pdf`, `raw/`). The user's books live outside the repos, at `~/Downloads/Starfinder PDFs`. The pre-commit and reference-transaction hooks in `guard-git/githooks/` (the guard-git subtree, below) refuse a commit or a branch update that would add them, a Claude Code hook blocks commands that would add them or turn those hooks off, and CI is the gate: its per-commit step runs the base branch's copy of repo-guard over every commit a push or pull request brings, so the pull request can't change it. CI's "Repo guard" and `bun run spec:check` steps run the pull request's own scripts on its tree, so a pull request can change their result (it always could, by editing the scripts); like a manual run on an untrusted branch, they are advisory.
- **Legal.**
  - Keep the Paizo Community Use Policy (CUP) notice verbatim, along with the ORC notice and attribution in `LEGAL.md`. In telescope, the app's footer and `/legal` page also carry them.
  - Game *mechanics* text may be reproduced verbatim under ORC, with attribution.
  - Reserved Material can't be copied. That covers proper nouns, lore, flavor, story, dialogue, art and trade dress.
  - Proper nouns may appear only as names and descriptive references.
  - Don't use Paizo art, logos or trade dress.
- **Free, with no tracking.** No analytics, telemetry, ads, accounts, gates, third-party fonts or CDNs. Don't add network origins beyond `'self'` and `goodmustache.github.io`.
- **Companion, not a game engine.**
  - Telescope fully calculates the character's numbers. It applies every bonus and penalty from equipment, boons, feats, spell effects, conditions and so on, follows the stacking rules, and shows breakdowns.
  - It tracks state the player enters.
  - It doesn't adjudicate outcomes against the GM's numbers, and it doesn't run encounters or NPCs.
  - An optional dice roller is planned for later.
- **No force-pushes**, and only push when the user asks you to.

## Tooling
- Bun 1.4.5, `jq` and `bash` (the workflow tests need them), TypeScript 7 (native compiler, invoked as `tsc`), Oxlint 1.96.0 with oxlint-tsgolint (type-aware lint), and buf for the schema.
- Set `DO_NOT_TRACK=1` in your shell. It turns off Bun's crash reports. `bunfig.toml` has `telemetry = false`, but the guards, the Claude Code hooks and the language-server wrapper run Bun with an empty `--config` that skips it, and CI sets the variable at workflow level.
- Run `scripts/setup-claude.sh` once per clone. It sets `core.hooksPath` to `guard-git/githooks` (the pre-commit and reference-transaction hooks; the Claude Code hook blocks commits and branch moves until it is set) and installs the Claude Code plugins enabled in `.claude/settings.json` (Superpowers and the TypeScript LSP).
- `guard-git/` is a git subtree of [goodmustache/guard-git](https://github.com/goodmustache/guard-git): the githooks, the Claude Code hook that guards them, `forbidden` and `escapeForLog`/`errorForLog`, the spec check (`spec-check.mjs`), the Stop hook that runs it (`stop-spec-check.mjs`), and the `spec-gap-audit` skill and `spec-auditor` agent, which `.claude/` links to. Never edit it here (Claude asks first, and CI's `bun scripts/guard-git-drift.mjs` fails on a local edit or an untagged pull); change guard-git itself, tag it, then `git subtree pull --prefix guard-git --squash https://github.com/goodmustache/guard-git vX.Y.Z` by hand in its own pull request, with the spec changes it needs. Oxlint, `tsc` (except through its `.d.mts` files), the source scans and `spec:check` skip it.
