# CLAUDE.md — sf2e-schema

sf2e-schema is the versioned, tool-neutral data model for Starfinder Second Edition game content. Protobuf is the source of truth; TypeScript and JSON Schema are generated from it and **committed**, so consumers (Telescope, sf2e-data, third parties) can depend on a git tag. Game data lives in sf2e-data, as YAML in the proto3 JSON mapping, validated against the JSON Schema.

## Layout

- `proto/sf2e/v1/`: Protobuf sources, package `sf2e.v1` (buf module root `proto/`).
- `gen/ts/`: generated protobuf-es v2 code (ESM `*_pb.js`, `*_pb.d.ts`). Do not edit.
- `gen/jsonschema/`: generated JSON Schema (draft 2020-12): `sf2e.v1.<Message>.jsonschema.json` (lenient) and `….jsonschema.strict.json` (canonical proto3 JSON, for authored data). Do not edit.
- `test/`: vitest tests citing `docs/specs/` requirement IDs; fixtures in `test/fixtures/`.
- `docs/specs/`: living specs. `docs/model.md` is the model reference (typed entity bodies, effects, overrides, release bundles, release order, stacking, choice scope, reference conventions, core formulas, validation layers). `docs/versioning.md` is the semver policy.

## Commands

```sh
bun install
bun run generate     # buf generate -> gen/ (commit it); remote protoschema-jsonschema plugin: needs network, rate-limited (wait and retry); protoc-gen-es runs on Bun via scripts/protoc-gen-es
bun run lint         # type-aware oxlint, buf lint, buf format --diff, bun fmt --check, together (fix: bun run format, then buf format -w)
bun run breaking     # buf breaking against the latest v* tag (skips if none)
bun run typecheck    # tsrs --noEmit
bun run test         # vitest; SKIP_BUF_GENERATE=1 skips only the rate-limited SCHEMA-004 regeneration test (CI always runs it)
bun run spec:check   # spec <-> test traceability
bun run guard        # repo hygiene and legal notices
bun run release:check  # package.json version vs. tags and CHANGELOG.md
bun run checks       # spec:check, release:check, lint and typecheck together
bun run wf           # guard-git's workflow commands (guard-git/README.md); wf ship asks first
```

**Releases.** Rules: [docs/specs/release.md](docs/specs/release.md); cutting a release, the release scripts and the breaking gate: [docs/versioning.md](docs/versioning.md). A release is one merged PR that sets `version`, the `## X.Y.Z` section of `CHANGELOG.md` and every documented `sf2e-schema#vX.Y.Z` pin; an intentional `0.x` break carries the MINOR bump in the same PR. Don't merge workflow edits while a release is pending, and don't tag by hand unless GitHub refused the tag. Forking needs no code change (`README.md`).

## Schema rules

- **Protobuf Editions 2023** (`edition = "2023";`). Keep the default **explicit field presence**; never set `features.field_presence = IMPLICIT`. In TypeScript, `isFieldSet` tells "unset" from a zero value.
- **buf lint STANDARD** passes and files are `buf format`ted. Enum values are prefixed with the enum name; zero is `<ENUM>_UNSPECIFIED`.
- **Never break wire or JSON compatibility within `v1`** (CI's `buf breaking` FILE gate). Breaking changes need a new package (`sf2e.v2`).
- **Never reuse field numbers or enum values, never rename fields** (JSON uses the names). Removed items go into `reserved` (number and name); deprecate first with `[deprecated = true]`.
- **`0.x` exception.** Before `1.0.0` an intentional break follows "The breaking gate" in `docs/versioning.md`. From `1.0.0` the two rules above are strict.
- **Semver tags `vX.Y.Z`**, created by the publish workflow: MAJOR a new proto package, MINOR additive, PATCH docs or comments.
- **Cite rules.** A declaration, field or enum value that encodes a Starfinder rule carries one `sf2e.v1.Annotation` option per source ([annotation.proto](proto/sf2e/v1/annotation.proto); `message_annotations`, `enum_annotations`, `enum_value_annotations`, `field_annotations`), never a citation comment.
  - A `rules` citation: `book` is the book title, `headings` its chapter or appendix, section and entry (e.g. `{rules: {book: "Starfinder Player Core" headings: ["Conditions Appendix", "List of Conditions", "Off-Guard"]}}`); `corpus cite` prints the levels.
  - Every printed level in title case; a heading printed again below a same-named level is its own level; no level from the PDF bookmarks or table of contents alone (Chronicle Sheet is the one exception); boxed sidebars count; side tabs left out; parentheses kept; chapter numbers dropped; never a page or line.
  - Errata and Society rulings cite their document and section. Rule-shaped with no book source: `{modelling_choice: "<why>"}`. Prose explaining the rule stays in the comment. Enforced by [MODEL-033](docs/specs/data-model.md).
  - Code outside the protos (scripts, tests) cites in a `Rules: <book title> › <level> › … › <entry>` comment line, same headings, nothing else on the line.
- **Rulings log.** [telescope's `docs/rulings.md`](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md) is the single record of rulings against the official rules (books silent, ambiguous or conflicting, or a deliberate deviation). Work here that makes or depends on a ruling adds or updates its entry there, in a telescope PR. A `modelling_choice` with a rules effect (it changes which choices are legal or what numbers come out) ends with `(RULING-NNN)`; a representation choice with no rules effect stays an annotation only. Docs and specs link the ruling's heading (`https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-nnn`), never the bare ID.
- Dates are ISO-8601 strings (`YYYY-MM-DD`), not `google.type.Date`.
- After every proto change, run `bun run generate` and commit `gen/` in the same commit; CI fails on a stale `gen/`.

## Workflow

Spec-Driven Development is mandatory for every feature and bug fix: the loop and bug triage are in [docs/specs/README.md](docs/specs/README.md); board, plans, reviews, subagents, commits and pull requests are in [telescope's docs/workflow.md](https://github.com/goodmustache/telescope/blob/main/docs/workflow.md).

- Spec first: update the living spec **before** code. Tests cite requirement IDs as `[AREA-NNN]`.
- A schema change starts as a spec here and gets a semver tag; each consumer treats a pin bump as its own spec.

## Hard rules

- **Never commit source PDFs** or raw extraction output (`*.pdf`, `raw/`). The books live in `Starfinder PDFs/` beside the repo checkouts. Enforced by [SCHEMA-006 and SCHEMA-007](docs/specs/schema-tooling.md) ([guard-git spec](guard-git/docs/spec.md)).
- **Read rules from the corpus, not the PDFs.** The corpus is `raw/corpus/` in the sf2e-data checkout beside this repo (`bun run extract` builds it; query with `bun run corpus find|grep|show|page|cite|check-citations|errata` there). PDFs are the fallback for tables, icons and `needsReview` blocks.
  - Never paste corpus text into repos, issues or PRs; a block's `class` is a heuristic, not legal clearance.
  - Never read the PDF folder's `Supplement/` subfolder (`extract` skips it).
  - Society scenario PDFs: read only their Chronicle Sheet pages, plus the scenario's ORC attribution from the page carrying the "ORC Notice" (some are page images); nothing else from that page.
- **Legal.** Keep the CUP and ORC notices in `LEGAL.md` verbatim. Game _mechanics_ text may be reproduced verbatim under ORC with attribution; Reserved Material (proper nouns beyond names and descriptive references, lore, flavor, story, dialogue, art, trade dress) can't be copied; no Paizo art, logos or trade dress.
- **Free, with no tracking.** No analytics, telemetry, ads, accounts, gates, third-party fonts or CDNs; no network origins beyond `'self'` and `goodmustache.github.io`.
- **Companion, not a game engine.** Telescope calculates the character's numbers with breakdowns and tracks state the player enters; it never adjudicates outcomes or runs encounters or NPCs. A roll is described as structured data a dice roller can use, never only as text.
- **Never edit `guard-git/`**, a shared subtree that `.claude/` links into. Claude asks first; CI's `bun scripts/guard-git-drift.mjs` fails on a local edit or an untagged pull. Change guard-git itself, tag it, then `git subtree pull -S --prefix guard-git --squash https://github.com/goodmustache/guard-git vX.Y.Z` by hand in its own pull request ([SCHEMA-009](docs/specs/schema-tooling.md)).
- **Never force-push `main`.** On a pull request branch, `git push --force-with-lease` may replace pushed commits, never plain `--force`. Push only when the user asks.
- `docs/superpowers/**` are dated cycle records, not current behavior; `docs/specs` wins on conflict.

## Tooling

- Bun, tsrs and Oxlint (versions pinned in `package.json`), buf, and `jq` and `bash` (the workflow tests need them).
- Set `DO_NOT_TRACK=1` in your shell: it turns off Bun's crash reports where Bun runs with an empty `--config` ([T RELEASE-007](https://github.com/goodmustache/telescope/blob/main/docs/specs/release.md)).
- Run `scripts/setup-claude.sh` once per clone: it sets `core.hooksPath` to `guard-git/githooks` (the Claude Code hook blocks commits and branch moves until it is set) and installs the plugins enabled in `.claude/settings.json`. Oxlint, tsrs (except through its `.d.mts` files), the source scans and `spec:check` skip `guard-git/`.
