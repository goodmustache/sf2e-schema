# S1 — sf2e-schema core model v0: design

Status: approved 2026-11-28. Roadmap item S1. Next step: spike, then `superpowers:writing-plans`.

## Context and intent

Roadmap item S1 replaces the Phase-0 skeleton in `sf2e-schema/proto/sf2e/v1/` with the real content model:

- Today: `Entity` with a free-form `type`, plus `Trait`, `Provenance`, `Source`, `SourceRelease`, `ReleaseRef` and `TextBlock`.
- Three items depend on it: S2 (sf2e-data validator and bundler), S3 (ruleset resolution) and S5 (level-1 builder and modifier pipeline).

**Why (the user's words, from the brainstorm):**

- S1 is done when the data alone describes a **full level-1 PC, casters included**.
- **Real third-party apps** must be able to compute that PC correctly from schema plus data, without any Telescope code.
- The YAML is **written by the S7 pipeline and reviewed by the user**. Explicit, verbose structure is fine as long as diffs stay readable.

## Goals

- A level-1 character can be fully described and computed from data: ancestry, heritage, background, class, subclass, boosts, skills, feats, spells and starting gear (150 credits).
- **Universal build rules live in the data**, as a `progression` entity that holds the **full level 1–20 schedule**: boosts, feat slots by category, skill increases and maximum ranks. (Claude's call: third parties will need levels beyond 1, and it costs little.)
- **Variant rules are their own entities** (user's decision), e.g. `variant.free-archetype` with a `VariantBody`. Their effects can add feat slots by level and change progression. A character file lists the variants it uses (S4). Overrides stay errata-only.
- Every mechanic is structured and typed. The strict JSON Schema validates structure, and protobuf-es `fromJson` enforces oneof exclusivity.
- Errata and reprints are expressed as **dated changes**, so S3 can fold releases in order and S12 can diff them.
- Every text block records its origin, for legal compliance.
- The semantics are part of the published contract, documented in `docs/model.md`: stacking, release order, override application and choice scope.

## Non-goals (S1)

- **Society chronicles and boons.** Deferred to S11 as an additive minor version. The effect model must be reusable by boons.
- Levels 2–20 content beyond what `progression` needs to express.
- Archetypes, rituals, companions, starships and vehicles, creatures and hazards, and standalone actions.
- Engine evaluation (S3/S5), the character save format (S4) and localization.

## Anti-goals

- String expressions or mini-languages that consumers must parse.
- `Struct` or `Any`, or any untyped bag.
- Anything that makes a third party depend on Telescope's code to get correct numbers.
- GM-side or adjudication data (outcome resolution, encounter math).

## Constraints (from the repo)

- Protobuf Editions 2023 with explicit presence, buf lint STANDARD and `buf format`.
- Enum zero values are `<ENUM>_UNSPECIFIED`, and enum values carry the enum-name prefix.
- `gen/` is committed and must match `buf generate`.
- The JSON Schema comes from `protoschema-jsonschema` v0.6.0 (lenient and strict variants).
- Dates are `YYYY-MM-DD` strings.
- Field-numbering and rename rules (`docs/versioning.md`). While the version is `0.x` the model may still break.
- Legal: text origin is tagged, and Reserved Material is never stored verbatim.

## Approaches considered (mechanics encoding — user picked A)

- **A. Structured typed tree (chosen).** Effects, predicates and values are nested messages. The schema validates everything and no parser is needed. The cost is verbosity, which is acceptable because the pipeline writes the YAML.
- **B. Typed bodies with string expressions.** Terse, but every consumer needs the same parser, the schema can only regex-check, and typos pass validation. That works against strict validation for third parties.
- **C. Foundry-style loose rule objects (`Struct`).** Untyped, so the schema can't validate it. Rejected.

## Design calls (Claude's, stated to the user; all correctable)

| Topic               | Call                                                                                                                                                                                                                         | Why                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Entity shape        | A shared envelope plus a typed `oneof body` per entity type                                                                                                                                                                  | Bundles and overrides deal with one message; separate top-level types complicate both       |
| Errata and reprints | `Override{target_id, op REPLACE\|PATCH\|REMOVE, entity, field_mask}`, applied in release order; PATCH replaces each masked path wholesale, lists included                                                                    | Precise and validatable; JSON Merge Patch is ambiguous for lists and nulls                  |
| Identity            | One canonical id per concept across books, pattern `^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$`, prefix = body type; a reprint reuses the id                                                                                   | Matches sf2e-data's file-name rule; the latest release wins and provenance records the book |
| Vocabularies        | Enums for fixed concepts: attribute, proficiency rank, bonus type, size, rarity, item grade, action kind. **Entities by id** for lists that grow: languages, senses, movement types, damage types, weapon groups, traditions | A new book shouldn't need a schema release                                                  |
| Spells              | A minimal `SpellBody`: rank, traditions, traits, cast action cost, cantrip flag                                                                                                                                              | Picking level-1 spells is part of describing a caster                                       |

## Model sketch (`proto/sf2e/v1/`, package `sf2e.v1`)

- **Kept:** `source.proto` and `text.proto`. `Trait` and `Provenance` move to `common.proto`.
- **`common.proto`**
  - Enums: `Attribute`, `ProficiencyRank`, `BonusType` (CIRCUMSTANCE/ITEM/STATUS/UNTYPED), `Rarity`, `Size`, `ItemGrade`.
  - `ActionCost`: a kind (ACTIONS/REACTION/FREE/RANGE/ACTIVITY), an action count and a max.
  - `Price`: credits and upb.
  - `Bulk`: VALUE/LIGHT/NEGLIGIBLE plus a value.
  - `Trait`: name plus optional value.
- **`expr.proto`** — `Expr` is a oneof of:
  - `constant`
  - `ref`, which can point at the level, an attribute modifier, a choice, the item grade, the item level or a condition value
  - `op`: ADD, SUB, MUL, DIV_FLOOR, DIV_CEIL, MIN, MAX
  - `level_table`
- **`predicate.proto`** — `Predicate` is a oneof of:
  - `all`, `any`, `not`
  - `term{kind, value}`, which can test:
    - the character: its traits, conditions, held entities, minimum proficiency
    - the action or effect being resolved: effect, action and item traits; weapon group or category; armor category
    - the target and the player's choices: target traits, chosen values, active toggles
  - `compare{lhs, op, rhs}` over `Expr`s
- **`selector.proto`** — `Selector{target, key}`.
  - Targets: saves, skills, perception, AC, class DC, strike attack and damage, spell attack and DC, speed, max HP, all-saves, all-skills, all-checks, initiative, weapon and armor proficiency, unarmed, unarmored.
  - `key` names the specific one, e.g. `will`, `skill.computers`, `lore:<topic>`, `movement.fly`.
- **`effect.proto`** — `Effect{id, when Predicate, activation, kind}`.
  - Activation: PASSIVE, TOGGLED (with an id and a label), WHILE_EQUIPPED, WHILE_INVESTED or WHILE_WIELDED.
  - Kinds:
    - `Modifier`, `Note`
    - `GrantEntity` (a fixed id or a choice)
    - `ChoiceSet`: an explicit option list or a filter on type, traits, max level, rarity, or a match against an earlier choice. This covers "a heritage of the chosen ancestry".
    - `GrantProficiency`, with a redundant-training rule
    - `AttributeBoosts`: fixed, free, choose-one-of, and flaws
    - `SetSpeed`, `GrantSense`, `GrantLanguage`
    - `Resource`
    - `Resistance`, `Weakness`, `Immunity`
    - `GrantSpellcasting`: tradition, kind (prepared, spontaneous, innate or focus), attribute, slots by level, and spell ids
- **`entity.proto`** — `Entity{id, name, rarity, traits, text, effects, provenance, automation FULL/PARTIAL/NONE, oneof body}`. The Phase-0 `type` string is removed.
- **`bodies.proto`**
  - Character options: Ancestry, Heritage (an empty ancestry means a versatile heritage), Background, Class (key attributes, HP, skills, advancement, subclass slots), Subclass, ClassFeature, Feat (level, category, action cost, prerequisites, frequency, trigger, requirements, repeatable).
  - Rules: Skill, Condition, Trait, **Progression**, **Variant**, **Spell**. A variant changes the schedule through a new effect kind, `GrantFeatSlot{level, category}`.
  - Vocabularies: Language, Sense, Movement, DamageType, WeaponGroup, Tradition.
  - Items: Item with grade variants. Grade-dependent numbers come from `ITEM_GRADE` refs.
- **`item.proto`** — `WeaponStats`, `ArmorStats`, `ShieldStats`, including Starfinder-specific fields: reload, magazine, expend and upgrade slots.
- **`override.proto`** — `Override`. `field_mask` uses the JSON form `"feat.level,traits"`. Because a PATCH carries only some fields, the strict schema can't require any `Entity` fields, so S2's validator enforces required fields.
- **`bundle.proto`**
  - `ReleaseBundle{source, release, entities, overrides}`
  - `Manifest`: keeps sf2e-data's current grouped `v1/index.json` shape, with releases grouped under `sources` and per-source metadata, plus `schema_version`. (Claude's call: don't break what's already published.)

## Semantics (normative, in `docs/model.md`)

- **Release order:**
  - Releases apply in ascending date order.
  - On the same date, ERRATA and FAQ apply after RULEBOOK and SCENARIO, and then `supersedes` decides.
  - A later entity with the same id replaces the earlier one.
- **Stacking:**
  - Typed bonuses: only the highest of each type counts.
  - Typed penalties: only the worst of each type counts.
  - Untyped modifiers all add.
- **Choice scope:** choice ids are scoped to the entity instance that grants them.
- **Validation (user's decision):**
  - Use **protovalidate annotations** (id pattern, rejecting `*_UNSPECIFIED`) **if the spike shows they carry into the JSON Schema**. The extra Buf registry and runtime dependency is accepted.
  - Any rule that doesn't carry over is documented in `docs/model.md` and enforced in S2.

## Left to the builder

Field numbers, enum lists beyond those named, comments, exact message nesting, and which validation rules the JSON Schema plugin carries over.

## Known risks → spike first (throwaway, on the branch)

1. Does protoschema v0.6.0 enforce oneofs in the strict schema?
2. Does protovalidate (or an equivalent) carry over into the JSON Schema, and what does the protoc-gen-es import need?
3. How does `google.protobuf.FieldMask` render in the strict schema?
4. Does `buf breaking --against .git#tag=…` work in CI with `fetch-depth: 0`?

Spike findings may change the design. Any change goes back to the user before planning.

## After approval

1. Write and commit the design doc on `s1-core-model`.
2. **Run the spike before planning** (Claude's call). Bring any design change back to the user. Then invoke `superpowers:writing-plans`.
3. Inside the plan: update the living spec `docs/specs/data-model.md` with MODEL-0xx requirements, backed by valid and invalid YAML fixtures in `test/fixtures/`. The fixtures use made-up content, never Player Core text. Removed Phase-0 `Entity` fields (`type`, `level`) go into `reserved`. The tag-based breaking check skips until `v0.1.0` exists.
4. Implement with TDD:
   - protos
   - `pnpm generate`
   - tests
   - `buf-breaking.mjs` changed to compare against the latest tag
   - `docs/model.md` and `docs/versioning.md`
5. Write a migration note for sf2e-data S2:
   - the `ADD` op is removed
   - `patch` becomes `fieldMask`
   - enums use their prefixed names
   - `supersedes` becomes a `ReleaseRef`
   - `type` becomes the body case
   - vocabulary entities are added
6. Run spec-gap-audit, open a PR, and tag `v0.1.0` after it merges.

## Verification

- These all pass: `pnpm generate && pnpm lint && pnpm typecheck && pnpm test && pnpm spec:check && pnpm guard`.
- Every valid fixture passes the strict schema **and** round-trips through `fromJson`/`toJson`. Every invalid fixture fails at least one of the two. Invalid fixtures cover a bad id, an unknown enum, a stray field, an unspecified enum and a double-set oneof.
- A fixture set describes a full level-1 caster PC: progression, ancestry, versatile heritage, background, class with subclass, `GrantSpellcasting`, spells, a feat with a predicated modifier and a `ChoiceSet`, a graded weapon, a PATCH override, and a `variant.free-archetype` fixture.
- `pnpm breaking` passes against `v0.1.0`, and a deliberately breaking edit fails.

## Requirement IDs

- **Adds:** a new living spec `docs/specs/data-model.md` with `MODEL-001`… (numbered in the plan). The requirements cover each verification bullet above, plus the documented semantics in `docs/model.md`.
- **Changes:** `SCHEMA-003`, so that its message list covers the new proto files.
- **Removes:** none.

## Spike findings (2026-11-28)

Throwaway spike with protoschema-jsonschema v0.6.0, protoc-gen-es v2.17.0, and the `buf.build/bufbuild/protovalidate` dep. None of the findings changes the design.

1. **Oneofs are not enforced by the strict JSON Schema.** Members render as ordinary optional properties. protobuf-es `fromJson` rejects a double-set oneof ("oneof set multiple times"). Validation is therefore two layers, strict schema plus `fromJson`, as the Verification section already requires. `docs/model.md` must tell third parties that JSON Schema alone does not catch this.
2. **protovalidate carries over.** `string.pattern` becomes `pattern`, and `enum {defined_only, not_in: [0]}` drops `*_UNSPECIFIED` from the strict `enum` list. For TypeScript, set `include_imports: true` on the protoc-gen-es plugin, so `gen/ts/buf/validate/validate_pb.js` is generated alongside the rest. Consumers need **no extra runtime package** beyond `@bufbuild/protobuf`. `buf.lock` must be committed.
3. **`google.protobuf.FieldMask` renders as a plain `string`,** with no path check. The S2 validator checks mask paths against the entity's fields.
4. **`buf breaking --against '.git#tag=vX.Y.Z'` works.** It passes on no change and fails (exit 100) on a field rename. CI already uses `fetch-depth: 0`. `buf-breaking.mjs` will compare against the latest `v*` tag and skip when no tag exists.
