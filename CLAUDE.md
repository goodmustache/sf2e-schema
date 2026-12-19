# CLAUDE.md — sf2e-schema

sf2e-schema is the versioned, tool-neutral data model for Starfinder Second Edition game content. Protobuf is the source of truth. TypeScript and JSON Schema are generated from it and **committed**, so consumers (Telescope, sf2e-data, third parties) can depend on a git tag. This repo holds no game data; that lives in sf2e-data, written as YAML in the proto3 JSON mapping and validated against the JSON Schema.

## Layout

| Path              | What                                                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `proto/sf2e/v1/`  | Protobuf sources, package `sf2e.v1` (the buf module root is `proto/`)                                                                                                                            |
| `gen/ts/`         | Generated protobuf-es v2 code: ESM `*_pb.js` with `*_pb.d.ts` types. Do not edit.                                                                                                                |
| `gen/jsonschema/` | Generated JSON Schema (draft 2020-12): `sf2e.v1.<Message>.jsonschema.json` (lenient) and `sf2e.v1.<Message>.jsonschema.strict.json` (canonical proto3 JSON, use for authored data). Do not edit. |
| `test/`           | Vitest tests citing `docs/specs/` requirement IDs                                                                                                                                                |
| `docs/specs/`     | Living specs; `docs/versioning.md` is the semver policy                                                                                                                                          |

## Commands

```sh
bun install
bun run generate     # buf generate -> gen/ (commit the result)
bun run lint         # type-aware oxlint (.oxlintrc.json), then buf lint, buf format --diff --exit-code and bun fmt --check (fix with: bun run format, which runs bun fmt, oxlint --fix and bun fmt again, and buf format -w)
bun run breaking     # buf breaking against the latest v* tag (skips if none)
bun run typecheck    # tsrs --noEmit (Rust port of the TypeScript 7 checker)
bun run test         # vitest; SKIP_BUF_GENERATE=1 skips only the rate-limited SCHEMA-004 regeneration test (CI always runs it)
bun run spec:check   # spec <-> test traceability
bun run guard        # repo hygiene and legal notices
bun run release:check  # package.json version vs. tags and CHANGELOG.md (CI runs it)
```

Release scripts ([docs/specs/release.md](docs/specs/release.md)): `bun scripts/release.mjs plan ...` (versions), `bun scripts/delta.mjs plan ...` (when delta rebuilds; `--event schedule` needs `GH_REPO` and `GH_TOKEN`), `bun scripts/build-site.mjs --channel <delta|semver> --commit <sha> --out <dir>` (a channel's site), `bun scripts/pages.mjs --out <dir>` (assembles Pages from release assets; needs `GH_REPO` and `GH_TOKEN` too). The site scripts need an absent or empty output directory.

`bun run generate` uses the remote Buf plugin `buf.build/bufbuild/protoschema-jsonschema` (needs network, and is rate-limited: if it refuses, wait and retry) and the local `protoc-gen-es` from `node_modules`; protoc-gen-es runs on Bun through `scripts/protoc-gen-es`.

## Releases

Channels and rules: [docs/specs/release.md](docs/specs/release.md); how to cut a release: [docs/versioning.md](docs/versioning.md). To release, merge a PR that sets `version` in `package.json`, the `## X.Y.Z` section of `CHANGELOG.md` and every `sf2e-schema#vX.Y.Z` pin; an intentional `0.x` break carries the MINOR bump in the same PR. Don't merge workflow edits while a release is pending, and don't tag by hand unless GitHub refused the tag (then follow versioning.md). Forking needs no code change; see `README.md`.

## Schema rules

- **Protobuf Editions 2023** (`edition = "2023";`). The protoschema JSON Schema plugin handles editions. Keep the editions default of **explicit field presence**; don't set `features.field_presence = IMPLICIT`. In TypeScript, use `isFieldSet` to tell "unset" from a zero value.
- **buf lint STANDARD** must pass, and files must be `buf format`ted. Enum values are prefixed with the enum name, and zero is `<ENUM>_UNSPECIFIED`.
- **Never break wire or JSON compatibility within `v1`.** The `buf breaking` (FILE) gate runs in CI. Breaking changes require a new package (`sf2e.v2`).
- **Never reuse field numbers or enum values, and never rename fields** (JSON uses the names). When you remove something, add its number and name to `reserved`. Deprecate first with `[deprecated = true]`.
- **`0.x` exception (see `docs/versioning.md`).** Before the first tag (`v0.1.0`) nothing is released, so the model may be restructured: removed fields go straight into `reserved` without a deprecation cycle. After it and before `1.0.0`, an intentional break follows the procedure in `docs/versioning.md` ("The breaking gate"). From `1.0.0` the two rules above are strict.
- **Semver tags `vX.Y.Z`**, created by the publish workflow. MAJOR is a new proto package, MINOR is additive, PATCH is docs or comments. See `docs/versioning.md`.
- **Cite rules.** A declaration, field or enum value that encodes a Starfinder rule carries one `sf2e.v1.Annotation` option per source ([annotation.proto](proto/sf2e/v1/annotation.proto); `message_annotations`, `enum_annotations`, `enum_value_annotations`, `field_annotations`), never a citation comment. A source is a `rules` citation: `book` is the book title, `headings` its chapter or appendix, section and entry (e.g. `{rules: {book: "Starfinder Player Core" headings: ["Conditions Appendix", "List of Conditions", "Off-Guard"]}}`): every printed level in title case (a heading printed again below a same-named level is its own level; no level comes from the PDF bookmarks or table of contents alone, Chronicle Sheet being the one named exception; boxed sidebars count; side tabs are left out), parentheses included, chapter numbers dropped, never a page or line; `corpus cite` prints the levels. Errata and Society rulings cite their document and section. Rule-shaped with no book source: `{modelling_choice: "<why>"}`. Prose explaining the rule stays in the comment. Enforced by [MODEL-033](docs/specs/data-model.md). Code outside the protos (scripts, tests) cites in a `Rules: <book title> › <level> › … › <entry>` comment line, same headings, nothing else on the line.
- **Rulings log.** [telescope's `docs/rulings.md`](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md) is the project's single record of rulings against the official rules. Where the books are silent, ambiguous or conflicting, or where we deviate on purpose, the ruling goes there. When this repo's work makes or depends on a ruling, add or update its entry there, in a telescope PR. A `modelling_choice` with a rules effect (it changes which choices are legal or what numbers come out) ends with `(RULING-NNN)`, the ID of its entry; a representation choice with no rules effect stays an annotation only. Docs and specs link the ruling's heading (`https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-nnn`), never the bare ID.
- Dates are ISO-8601 strings (`YYYY-MM-DD`), not `google.type.Date`, so YAML stays readable.
- After every proto change, run `bun run generate` and commit `gen/` in the same commit. CI fails if `gen/` is stale.
- The S1 core model (typed entity bodies, effects, overrides, release bundles) is described in `docs/model.md`: release order, stacking, overrides, choice scope, reference conventions, core formulas and the validation layers. Fixtures are in `test/fixtures/`. `docs/migration/s2-sf2e-data.md` covers moving sf2e-data onto it.

## Project family and workflow

The three repos (telescope, sf2e-schema, sf2e-data), the roadmap project and the Spec-Driven Development loop (mandatory for every feature and bug fix) are described in [telescope's CLAUDE.md](https://github.com/goodmustache/telescope/blob/main/CLAUDE.md); the loop's steps and bug triage are in [docs/specs/README.md](docs/specs/README.md). [telescope's workflow doc](https://github.com/goodmustache/telescope/blob/main/docs/workflow.md) covers the board, plans, reviews, subagents, commits and pull requests. Verify with `bun run spec:check`, the `spec-gap-audit` skill (or the `spec-auditor` agent) and `bun scripts/repo-guard.mjs`.

**Cross-repo changes.** A schema change starts as an sf2e-schema spec and gets a semver tag. Consumers pin schema versions, and each consumer treats a version bump as its own spec.

## Hard rules

- **Never commit source PDFs** or raw extraction output (`*.pdf`, `raw/`). The user's books live outside the repos, in the `Starfinder PDFs/` folder beside the repo checkouts. The enforcement is [SCHEMA-006 and SCHEMA-007](docs/specs/schema-tooling.md) (githooks and Claude Code hook: [guard-git spec](guard-git/docs/spec.md)).
- **Read rules from the corpus, not the PDFs.** The corpus is `raw/corpus/` in the sf2e-data checkout beside this repo (built there with `bun run extract`; query it by running `bun run corpus find|grep|show|page|cite|check-citations|errata` in that checkout). The PDFs are the fallback for tables, icons and `needsReview` blocks. Never paste corpus text into repos, issues or PRs; a block's `class` is a heuristic, not legal clearance. `extract` skips the PDF folder's `Supplement/` subfolder (never read those PDFs), and Society scenario PDFs contribute only their Chronicle Sheet pages (never read the other scenario pages). A scenario's ORC attribution may be read from any page of its PDF (the page carrying the "ORC Notice"; some are page images); nothing else is read from that page.
- **Legal.** Keep the CUP and ORC notices in `LEGAL.md` verbatim. Game _mechanics_ text may be reproduced verbatim under ORC with attribution; Reserved Material (proper nouns beyond names and descriptive references, lore, flavor, story, dialogue, art, trade dress) can't be copied; don't use Paizo art, logos or trade dress.
- **Free, with no tracking.** No analytics, telemetry, ads, accounts, gates, third-party fonts or CDNs; no network origins beyond `'self'` and `goodmustache.github.io`.
- **Companion, not a game engine** (calculates and shows breakdowns; never adjudicates): see telescope's CLAUDE.md.
- **Never edit `guard-git/`** (a subtree holding the githooks, the Claude Code hook that guards them, `forbidden`, the log helpers, the spec check (`spec-check.mjs`) and its Stop hook (`stop-spec-check.mjs`), the `spec-gap-audit` skill, the `spec-auditor` agent and the six workflow agents, which `.claude/` links to; Claude asks first, CI's `bun scripts/guard-git-drift.mjs` fails on a local edit or an untagged pull). Change guard-git itself, tag it, then `git subtree pull -S --prefix guard-git --squash https://github.com/goodmustache/guard-git vX.Y.Z` by hand in its own pull request ([SCHEMA-009](docs/specs/schema-tooling.md)).
- **Never force-push `main`.** On a pull request branch, `git push --force-with-lease` may replace commits already pushed, never plain `--force`. Push only when the user asks you to.
- `docs/superpowers/**` are dated cycle records, not current behavior; `docs/specs` wins on conflict.

## Tooling

- Bun 1.4.5, `jq` and `bash` (the workflow tests need them), tsrs 7.1.0-rc.5 (type check; its `tsrs-lint` is Oxlint's type-aware backend), Oxlint 1.97.0, and buf for the schema.
- Set `DO_NOT_TRACK=1` in your shell: it turns off Bun's crash reports where Bun runs with an empty `--config` (reason: [T RELEASE-007](https://github.com/goodmustache/telescope/blob/main/docs/specs/release.md)).
- Run `scripts/setup-claude.sh` once per clone: it sets `core.hooksPath` to `guard-git/githooks` (the Claude Code hook blocks commits and branch moves until it is set) and installs the plugins enabled in `.claude/settings.json` (Superpowers and the TypeScript LSP). Oxlint, `tsrs` (except through its `.d.mts` files), the source scans and `spec:check` skip `guard-git/`.
