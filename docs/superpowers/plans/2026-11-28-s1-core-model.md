# S1 Core Model v0 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Phase-0 `sf2e.v1` skeleton with a typed content model that can describe and compute a full level-1 PC, casters included, with no Telescope code.

**Architecture:**

- **Entities:** every piece of content is an `Entity` envelope with a typed `oneof body`.
- **Mechanics:** a structured `Effect` / `Predicate` / `Expr` tree, with no string expressions.
- **Errata:** dated `Override`s (REPLACE / PATCH via FieldMask / REMOVE).
- **Rules as data:** universal rules live in a `progression` entity, and variant rules in `variant` entities.
- **Validation** has two layers: the strict JSON Schema, including protovalidate rules, plus protobuf-es `fromJson`, which enforces oneofs.

**Tech Stack:**

- Protobuf Editions 2023 and buf 1.75 (with the `buf.build/bufbuild/protovalidate` dep)
- protoc-gen-es v2.17 and protoschema-jsonschema v0.6.0
- TypeScript 7, vitest, ajv 2020 and `yaml` for the fixtures

**Spec:** `docs/superpowers/specs/2026-11-28-s1-core-model-design.md`. Read it first: it holds the model sketch, the semantics, and the spike findings this plan relies on.

## Global Constraints

- **Editions and presence:** `edition = "2023";`, package `sf2e.v1`, files in `proto/sf2e/v1/`. Never set `features.field_presence = IMPLICIT`.
- **Lint and enums:** buf lint STANDARD plus `buf format`. Enum zero is `<ENUM>_UNSPECIFIED`, and every value carries the enum-name prefix.
- **Validated enums:** every enum-typed field, wherever the value is required, carries `[(buf.validate.field).enum = {defined_only: true, not_in: [0]}]`.
- **Entity ids:** every id field carries `[(buf.validate.field).string.pattern = "^[a-z][a-z0-9-]*(\\.[a-z0-9][a-z0-9-]*)+$"]`. That applies to `Entity.id`, `Override.target_id`, and every `*_id` / `*_ids` that references an entity.
- **Dates:** `YYYY-MM-DD` strings. **Never use `Struct` or `Any`.** No string expressions.
- **Generated code:** after any proto change, run `pnpm generate` and commit `gen/` in the same commit.
- **Test names** cite requirement ids, as in `it("[MODEL-0NN] …")`.
- **Fixtures** are made-up content, and their text blocks use `TEXT_ORIGIN_ORIGINAL`. No Player Core names or text.
- **No release tag exists yet.** The Phase-0 shape may be restructured freely. Removed `Entity` fields go into `reserved` by number and name.

## Review Focus

1. **A fixture YAML that sets two members of a oneof** (`expr: {constant, op}`) passes the strict schema. `fromJson` must reject it. Covered by Task 2's MODEL-003 test.
2. **A PATCH `fieldMask` naming a field that doesn't exist** passes both layers, because a FieldMask is a plain string. Expected: documented as an S2 validator duty in `docs/model.md`. Task 7 tests that the doc says so.
3. **Phase-0 data with `type: feat` and `level: 1` on an entity** should fail, not be silently accepted. Task 5 tests the strict schema and `fromJson` against it.
4. **Recursion depth:** a `Predicate` nested `all → not → any → term`, and an `Expr` op inside an op inside a `level_table` value. Both must validate through `$ref` cycles. Covered in Task 3.
5. **A versatile heritage** (a `heritage` body with no `ancestryId`) must validate. Leaving the id unset is the signal, so `ancestry_id` must not carry a required-pattern rule that rejects the empty string. Use `(buf.validate.field).ignore = IGNORE_IF_ZERO_VALUE` on optional id fields. Covered in Task 5.

---

## File structure

| File                                                           | Responsibility                                                         |
| -------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `proto/sf2e/v1/common.proto`                                   | Shared enums plus `Trait`, `Provenance`, `ActionCost`, `Price`, `Bulk` |
| `proto/sf2e/v1/expr.proto`                                     | `Expr` and its parts                                                   |
| `proto/sf2e/v1/predicate.proto`                                | `Predicate` and its parts                                              |
| `proto/sf2e/v1/selector.proto`                                 | `Selector`                                                             |
| `proto/sf2e/v1/effect.proto`                                   | `Effect` and every effect kind                                         |
| `proto/sf2e/v1/item.proto`                                     | Weapon, armor and shield stats, `ItemVariant`                          |
| `proto/sf2e/v1/bodies.proto`                                   | Every `*Body` message                                                  |
| `proto/sf2e/v1/entity.proto`                                   | The `Entity` envelope (rewritten)                                      |
| `proto/sf2e/v1/override.proto`                                 | `Override`                                                             |
| `proto/sf2e/v1/bundle.proto`                                   | `ReleaseBundle`, `Manifest`, `ManifestSource`, `ManifestRelease`       |
| `test/helpers/model.ts`                                        | Fixture loading and the two-layer validation helpers                   |
| `test/fixtures/valid/**.yaml`, `test/fixtures/invalid/**.yaml` | Fixtures                                                               |
| `test/model.test.ts`                                           | MODEL-* tests                                                          |
| `docs/specs/data-model.md`                                     | Living spec                                                            |
| `docs/model.md`                                                | Author and consumer reference, including the normative semantics       |
| `docs/migration/s2-sf2e-data.md`                               | Migration note for sf2e-data                                           |

---

### Task 1: Living spec, tooling, and the tag-based breaking check

**Files:**

- Create: `docs/specs/data-model.md`, `test/helpers/model.ts`, `test/breaking.test.ts`
- Modify:
  - `buf.yaml`: add `deps: [buf.build/bufbuild/protovalidate]`
  - `buf.gen.yaml`: add `include_imports: true` to the protoc-gen-es plugin
  - `package.json`: add devDep `yaml`
  - `scripts/buf-breaking.mjs`
  - `.github/workflows/ci.yml`: rename the breaking step and drop its `BUF_BREAKING_AGAINST` env
- Create: `buf.lock` (via `buf dep update`)

**Interfaces — Produces:**

- `loadYaml(relPath: string): unknown` reads a file under `test/fixtures/`.
- `strictValidator(message: string): ValidateFunction` uses ajv 2020, loaded with every file in `gen/jsonschema/`, for the schema `sf2e.v1.<message>.jsonschema.strict.json`.
- `checkBoth(schema: DescMessage, message: string, json: unknown): { schemaOk: boolean; schemaErrors: string; fromJsonOk: boolean; roundTripOk: boolean }`.
  - `roundTripOk` means `toJson(fromJson(json))` deep-equals `json`.
- `latestTag(): string | undefined` is exported from `scripts/buf-breaking.mjs`.
  - It returns the highest `v*` tag by semver order, using `git tag --list 'v*' --sort=-v:refname`.
  - The script's CLI behavior: with `BUF_BREAKING_AGAINST` set, compare against that ref. Otherwise compare against `latestTag()`. With no tag, print `buf-breaking: no v* tag yet; skipping.` and exit 0.

- [ ] **Step 1: Write `docs/specs/data-model.md`** (`status: draft`, owner `goodmustache`). It contains MODEL-001…MODEL-014, as listed in the appendix of this plan, verbatim.
- [ ] **Step 2: Write the failing test** `test/breaking.test.ts`:
  - `[MODEL-013] latestTag picks the highest semver v* tag`. Create a temp git repo with tags `v0.2.0`, `v0.10.0` and `v0.9.1`, and assert `latestTag()` (run with that cwd) returns `"v0.10.0"`. With no tags, it returns `undefined`.
  - `[MODEL-013] skips when no tag exists`. Run the script in a temp repo with no tags, and assert exit 0 and that stdout contains `no v* tag yet`.
- [ ] **Step 3:** Run `pnpm vitest run test/breaking.test.ts`. Expected: FAIL, because `latestTag` isn't exported.
- [ ] **Step 4: Implement.**
  - Write the `buf-breaking.mjs` changes, giving `latestTag(cwd = process.cwd())` a cwd parameter. Guard the CLI behind `import.meta.main`.
  - Make the buf, gen and package changes, run `pnpm install`, `buf dep update` and `pnpm generate`, and write the helpers.
- [ ] **Step 5:** Run `pnpm lint && pnpm typecheck && pnpm test && pnpm spec:check && pnpm breaking`. Expected: all pass, and `pnpm breaking` prints the skip message.
- [ ] **Step 6: Commit** with the message `build: protovalidate dep, fixture helpers, tag-based breaking check (MODEL-013)`.

### Task 2: `common.proto`, plus the first fixture checks

**Files:**

- Create: `proto/sf2e/v1/common.proto`, `test/model.test.ts`, `test/fixtures/valid/common/*.yaml`, `test/fixtures/invalid/common/*.yaml`
- Modify: `proto/sf2e/v1/entity.proto`. Remove `Trait` and `Provenance` (they move to `common.proto`) and import `common.proto`.

**Interfaces — Produces (proto JSON names in parentheses where they differ):**

- `Attribute`: STRENGTH, DEXTERITY, CONSTITUTION, INTELLIGENCE, WISDOM, CHARISMA.
- `ProficiencyRank`: UNTRAINED, TRAINED, EXPERT, MASTER, LEGENDARY.
- `BonusType`: CIRCUMSTANCE, ITEM, STATUS, UNTYPED.
- `Rarity`: COMMON, UNCOMMON, RARE, UNIQUE.
- `Size`: TINY, SMALL, MEDIUM, LARGE, HUGE, GARGANTUAN.
- `ItemGrade`: COMMERCIAL, TACTICAL, ADVANCED, SUPERIOR, ELITE, ULTIMATE, PARAGON.
- `ActionKind`: ACTIONS, REACTION, FREE, RANGE, ACTIVITY.
- `ActionCost{kind ActionKind, actions int32, max_actions int32, activity_text string}`.
- `Price{credits int32, upb int32}`.
- `BulkKind`: VALUE, LIGHT, NEGLIGIBLE. `Bulk{kind BulkKind, value int32}`.
- `Trait{name string, value string}` and `Provenance{source_id, release_date, page}`, unchanged from Phase 0.

- [ ] **Step 1: Write the failing tests** in `test/model.test.ts`. Each enum-typed field carries `defined_only` plus `not_in: [0]`.
  - `[MODEL-002] strict schema rejects *_UNSPECIFIED`. An `ActionCost` with `kind: ACTION_KIND_UNSPECIFIED` gives `schemaOk === false`. With `ACTION_KIND_ACTIONS` and `actions: 2`, it gives true.
  - `[MODEL-005] rejects unknown enum names and unknown fields`. Test `Bulk{kind: "BULK_KIND_HEAVY"}` and `Price{credits: 5, cost: 1}`, plus the non-canonical snake_case `ActionCost{kind: "ACTION_KIND_ACTIONS", max_actions: 2}`.
  - `[MODEL-004] valid common fixtures pass both layers and round-trip`. Iterate `test/fixtures/valid/common/*.yaml`. Each file is `{ message: "<Name>", value: {...} }`. Look up the schema by name in the generated registry, and assert all three flags are true.
- [ ] **Step 2:** Run `pnpm vitest run test/model.test.ts`. Expected: FAIL, because `ActionCost` doesn't exist yet.
- [ ] **Step 3: Implement** `common.proto`, then run `pnpm generate`.
- [ ] **Step 4:** Run `pnpm lint && pnpm test`. Expected: PASS. Then update the existing SCHEMA-003 message-list test to include `file_sf2e_v1_common`.
- [ ] **Step 5: Commit** with the message `feat(proto): common enums and value types (MODEL-002, -004, -005)`.

The fixture file shape `{ message, value }` is used by every later task. `test/model.test.ts` gains one `describe` block per task, and each block iterates its own fixture folder.

### Task 3: `expr.proto`, `predicate.proto`, `selector.proto`

**Interfaces — Produces:**

- `Expr` is a oneof `value` of:
  - `constant int32`
  - `ref Ref`
  - `op Op`
  - `level_table LevelTable`
- `Ref{kind RefKind, attribute Attribute, choice_id string}`.
  - `RefKind`: LEVEL, ATTRIBUTE_MODIFIER, CHOICE, ITEM_GRADE, ITEM_LEVEL, CONDITION_VALUE.
- `Op{operator Operator, args repeated Expr}`.
  - `Operator`: ADD, SUB, MUL, DIV_FLOOR, DIV_CEIL, MIN, MAX.
- `LevelTable{entries repeated LevelTableEntry{min_level int32, value Expr}}`.
- `Predicate` is a oneof `test` of:
  - `all PredicateList{items repeated Predicate}`
  - `any PredicateList`
  - `not Predicate`
  - `term Term{kind TermKind, value string}`
  - `compare Compare{lhs Expr, op CompareOp, rhs Expr}`
- `TermKind`:
  - SELF_TRAIT, SELF_CONDITION, HAS_ENTITY, PROFICIENCY_AT_LEAST
  - EFFECT_TRAIT, ACTION_TRAIT, ITEM_TRAIT, WEAPON_GROUP, WEAPON_CATEGORY, ARMOR_CATEGORY
  - TARGET_TRAIT, CHOICE_EQUALS, TOGGLE_ACTIVE
- `CompareOp`: EQ, NE, LT, LE, GT, GE.
- `Selector{target SelectorTarget, key string}`.
  - `SelectorTarget`: SAVE, SKILL, PERCEPTION, AC, CLASS_DC, STRIKE_ATTACK, STRIKE_DAMAGE, SPELL_ATTACK, SPELL_DC, SPEED, HP_MAX, ALL_SAVES, ALL_SKILLS, ALL_CHECKS, ATTRIBUTE_CHECK, INITIATIVE, WEAPON_PROFICIENCY, UNARMED, ARMOR_PROFICIENCY, UNARMORED.

- [ ] **Step 1: Write the failing tests:**
  - `[MODEL-006] deeply nested Predicate and Expr validate`. Use a fixture with `all → not → any → term`, and a `compare` whose `lhs` is an `op` MAX over `[ref LEVEL, level_table{entries: [{minLevel: 1, value: {op ADD [constant 1, ref ATTRIBUTE_MODIFIER DEXTERITY]}}]}]`. Use `checkBoth`, and expect all flags true.
  - `[MODEL-003] fromJson rejects a double-set oneof`. `Expr{constant: 1, op: {operator: OPERATOR_ADD}}` gives `fromJsonOk === false`, and `schemaOk === true`, which documents the spike finding.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the three files, then run `pnpm generate`.
- [ ] **Step 4:** Run `pnpm lint && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(proto): Expr, Predicate, Selector (MODEL-003, -006)`.

### Task 4: `effect.proto`

**Interfaces — Consumes:** Task 2 and Task 3 types. **Produces:**

- `Effect{id string, when Predicate, activation Activation, label string, toggle_id string, oneof kind {...}}`.
  - `Activation`: PASSIVE, TOGGLED, WHILE_EQUIPPED, WHILE_INVESTED, WHILE_WIELDED. `toggle_id` and `label` are used when the activation is TOGGLED.
  - `Effect.id` is a local slug, not an entity id, so it uses the pattern `^[a-z][a-z0-9-]*$`.
- The `kind` oneof members:
  - `modifier Modifier{selector, bonus_type, value Expr, label}`
  - `note Note{selector, markdown}`
  - `grant_entity GrantEntity{oneof source {entity_id, choice_id}}`
  - `choice_set ChoiceSet{id, prompt, count Expr, allow_lore_topic bool, oneof options {explicit EntityIdList{ids}, filter ChoiceFilter}}`
    - `ChoiceFilter{body_kind string, traits repeated string, traits_match TraitsMatch(ANY, ALL), max_level Expr, rarity Rarity, matches_choice string}`
    - `body_kind` is the `Entity.body` oneof member name, e.g. `"heritage"`.
  - `grant_proficiency GrantProficiency{selector, rank, on_redundant OnRedundant(NONE, CHOOSE_SKILL)}`
  - `attribute_boosts AttributeBoosts{fixed repeated Attribute, free_count int32, choose_one_of repeated AttributeChoice{attributes}, flaws repeated Attribute}`
  - `set_speed SetSpeed{movement_id, value Expr}`
  - `grant_sense GrantSense{sense_id, range int32}`
  - `grant_language GrantLanguage{fixed repeated string (ids), choice_count Expr}`
  - `resource Resource{id, max Expr, recharge Recharge(DAILY, TEN_MINUTES, NEVER)}`
  - `resistance DamageAdjustment{damage_type_id, value Expr}`, `weakness DamageAdjustment` and `immunity DamageAdjustment`
  - `grant_spellcasting GrantSpellcasting{tradition_id, kind SpellcastingKind(PREPARED, SPONTANEOUS, INNATE, FOCUS), attribute, slots repeated SpellSlots{rank int32, count Expr}, spell_ids repeated string}`
  - `grant_feat_slot GrantFeatSlot{level int32, category FeatCategory}`
    - `FeatCategory` is defined here: ANCESTRY, CLASS, SKILL, GENERAL, ARCHETYPE.

- [ ] **Step 1: Write the failing tests:**
  - `[MODEL-007] every effect kind validates`. Use one valid fixture per `kind` member in `test/fixtures/valid/effect/`. The test also asserts that the set of fixture kinds equals the set of oneof members, read from `EffectSchema.oneofs[0].fields`, so a new kind without a fixture fails.
  - `[MODEL-001] bad entity id in grant_entity rejected`. `entityId: "Feat.Bad"` gives `schemaOk === false`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement, then run `pnpm generate`.
- [ ] **Step 4:** Run `pnpm lint && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(proto): Effect and effect kinds (MODEL-001, -007)`.

### Task 5: Items, bodies and the `Entity` envelope

**Files:**

- Create: `proto/sf2e/v1/item.proto`, `proto/sf2e/v1/bodies.proto`
- Rewrite: `proto/sf2e/v1/entity.proto`
- Modify: the SCHEMA-003 `$ref` test in `test/schema.test.ts`. It moves to the new envelope: a `feat` body replaces `type`/`level`.

**Interfaces — Produces:**

- `Entity{id, name, rarity, traits, text repeated TextBlock, effects repeated Effect, provenance, automation Automation(FULL, PARTIAL, NONE), oneof body {...}}`.
  - Add `reserved 2, 4; reserved "type", "level";`. Keep 1/3/5/6/7 as `id`, `name`, `traits`, `text`, `provenance`.
- Body oneof member names, which are also id prefixes: `ancestry`, `heritage`, `background`, `class`, `subclass`, `class_feature`, `feat`, `skill`, `condition`, `trait`, `progression`, `variant`, `spell`, `language`, `sense`, `movement`, `damage_type`, `weapon_group`, `tradition`, `item`.
  - Id prefix = the member name with `_` replaced by `-` (`class-feature.*`, `damage-type.*`, `weapon-group.*`).
- Bodies (fields as in the spec's model sketch):
  - `AncestryBody{hp, size, speed, boosts AttributeBoosts, languages GrantLanguage}`
  - `HeritageBody{ancestry_id (IGNORE_IF_ZERO_VALUE)}`
  - `ClassBody{key_attributes, hp_per_level, additional_skills Expr, advancement repeated{level, feature_ids}, subclass_slots repeated{id, label, level, subclass_kind}}`
  - `SubclassBody{class_id, subclass_kind}`
  - `ClassFeatureBody{class_id, level}`
  - `FeatBody{level, category FeatCategory, action_cost, prerequisites Predicate, prerequisites_text, frequency, trigger, requirements, repeatable}`
  - `SkillBody{attribute, is_lore_template}`
  - `ConditionBody{has_value, max_value, overrides repeated string}`
  - `ProgressionBody{level1_free_boosts, alternate_ancestry_free_boosts, boost_levels repeated int32, boosts_per_level, feat_slots repeated{level, category}, skill_increase_levels repeated int32, max_rank_by_level repeated{level, rank}}`
  - `VariantBody{}`. A variant's changes are its `Entity.effects`.
  - `SpellBody{rank, traditions repeated string (ids), cast ActionCost, cantrip bool}`
  - `LanguageBody{}`, `SenseBody{}`, `MovementBody{}`, `DamageTypeBody{}`, `WeaponGroupBody{}`, `TraditionBody{}`, `BackgroundBody{}`, `TraitBody{}`
  - `ItemBody{level, price, bulk, hands, usage, weapon WeaponStats, armor ArmorStats, shield ShieldStats, variants repeated ItemVariant{grade, level, price}}`
  - `item.proto` holds `WeaponStats`, `ArmorStats` and `ShieldStats`, with the fields listed in the spec.
- Empty bodies are messages, never bools, as the spec's anti-goal requires.

- [ ] **Step 1: Write the failing tests:**
  - `[MODEL-008] one valid fixture per body kind`. Use `test/fixtures/valid/entity/<member>.yaml`, and assert that the fixture set equals the oneof members, as in MODEL-007.
  - `[MODEL-008] Phase-0 fields rejected`. An entity with `type: "feat"` or `level: 1` gives `schemaOk === false` and `fromJsonOk === false`.
  - `[MODEL-008] versatile heritage (no ancestryId) validates`.
  - `[MODEL-001] Entity.id pattern`. Ids `feat.a`, `class-feature.x.y` and `ancestry.a-b` pass. Ids `feat`, `Feat.a`, `feat.`, `feat..a` and `1feat.a` fail.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement, then run `pnpm generate`.
- [ ] **Step 4:** Run `pnpm lint && pnpm typecheck && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(proto): typed entity bodies and items (MODEL-001, -008)`.

### Task 6: `Override` and bundles

**Interfaces — Produces:**

- `Override{target_id, op OverrideOp(REPLACE, PATCH, REMOVE), entity Entity, field_mask google.protobuf.FieldMask, reason string, errata_ref string}`.
- `ReleaseBundle{schema_version, source Source, release SourceRelease, entities repeated Entity, overrides repeated Override}`.
- `Manifest{schema_version, sources repeated ManifestSource}`.
  - `ManifestSource{id, title, kind SourceKind, license License, releases repeated ManifestRelease}`.
  - `ManifestRelease{release_date, label, path, sha256, entity_count int32, override_count int32}`.
  - This mirrors `sf2e-data/tools/bundle.ts` `Manifest`; only the enum spellings change.

- [ ] **Step 1: Write the failing tests:**
  - `[MODEL-009] override ops validate`. Use three fixtures:
    - REPLACE with a full `entity`;
    - PATCH with `fieldMask: "feat.level,traits"` and a partial entity;
    - REMOVE with only `targetId` and `op`.
  - `[MODEL-009] PATCH fieldMask is a JSON string`. `fieldMask: ["feat.level"]` gives `schemaOk === false`.
  - `[MODEL-010] manifest matches sf2e-data's grouped shape`. Use a fixture with one source and two releases, all fields set, `kind: "SOURCE_KIND_RULEBOOK"` and `license: "LICENSE_ORC"`, and check both layers.
  - `[MODEL-010] empty manifest validates`. `{schemaVersion: "0.1.0", sources: []}` passes the strict schema. That's the published sf2e-data `v1/index.json`, with `sources: []` dropped by toJson, so check `schemaOk` and `fromJsonOk` only.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement, then run `pnpm generate`.
- [ ] **Step 4:** Run `pnpm lint && pnpm test`. Expected: PASS.
- [ ] **Step 5: Commit** with the message `feat(proto): Override, ReleaseBundle, Manifest (MODEL-009, -010)`.

### Task 7: Level-1 caster fixture set, invalid fixtures, docs and migration note

**Files:**

- Create:
  - `test/fixtures/valid/l1-caster/bundle.yaml`, one `ReleaseBundle`
  - `test/fixtures/invalid/*.yaml`
  - `docs/model.md`
  - `docs/migration/s2-sf2e-data.md`
- Modify:
  - `docs/versioning.md`: `buf breaking` now compares against the latest tag.
  - `CLAUDE.md`: the "Phase 0 is a skeleton" bullet becomes a pointer to `docs/model.md`.
  - `README.md`: a usage line.
  - `docs/specs/data-model.md` → `status: implemented`.
- Test: `test/model.test.ts`

The l1-caster bundle contains:

- the vocabulary entities it references;
- `progression.standard` with the full 1–20 schedule;
- `variant.free-archetype`, with a `grant_feat_slot` at every even level 2–20 (category ARCHETYPE);
- an ancestry and a versatile heritage;
- a background (choose-one-of-two boosts plus one free boost, a Lore skill via `choiceSet allowLoreTopic`, and redundant training CHOOSE_SKILL);
- a class with key-attribute choice, advancement and two subclass slots;
- a caster subclass with `grantSpellcasting`;
- three spells (two cantrips and one rank 1);
- a feat with a `when`-predicated circumstance `modifier`, plus a `choiceSet` filter;
- a graded weapon with two variants and an `ITEM_GRADE` ref;
- one PATCH override.

- [ ] **Step 1: Write the failing tests:**
  - `[MODEL-011] l1 caster bundle validates and is closed`. Check both layers on the bundle. Then collect every string at keys ending `Id`/`Ids` and every `entityId` (including `grantEntity`, `explicit.ids`, `featureIds`, `spellIds`, `traditions`, `fixed` languages and `targetId`). Assert each one is the id of an entity in the bundle.
  - `[MODEL-004] every valid fixture passes both layers; every invalid fixture fails at least one`. Iterate both folders. Invalid fixtures:
    - `bad-id`
    - `unknown-enum`
    - `stray-field`
    - `unspecified-enum`
    - `double-oneof`
    - `phase0-type-field`
  - `[MODEL-012] docs/model.md documents the semantics`. The doc contains these headings: `## Release order`, `## Stacking`, `## Overrides`, `## Choice scope`, `## Validation layers`. Under Validation layers it must mention both `fromJson` and `fieldMask`.
  - `[MODEL-014] generated TS imports resolve inside the package`. For every `gen/ts/**/*_pb.js`, each import is relative and the file exists, or else the import starts with `@bufbuild/protobuf`.
- [ ] **Step 2:** Run. Expected: the fixture and doc tests FAIL.
- [ ] **Step 3: Write the fixture bundle, the invalid fixtures and `docs/model.md`.**
  - In `docs/model.md`, copy the spec's Semantics section into the five headings above. Under "Validation layers":
    - **(a)** consumers must run both the strict JSON Schema and `fromJson`, because the JSON Schema does not enforce oneofs;
    - **(b)** `fieldMask` paths and required `Entity` fields on non-PATCH entities are checked by the sf2e-data validator (S2).
  - Add an authoring example for each effect kind, copied from the fixtures.
- [ ] **Step 4: Write `docs/migration/s2-sf2e-data.md`:**
  - the `ADD` op is removed;
  - `patch` becomes `entity` plus `fieldMask`;
  - enums use prefixed names (`RULEBOOK` → `SOURCE_KIND_RULEBOOK`, `VERBATIM_ORC` → `TEXT_ORIGIN_VERBATIM_ORC`, …);
  - `supersedes` goes from string[] to `ReleaseRef[]`;
  - `type` becomes the body member, and the folder `entities/<type>/` stays keyed by the member name;
  - vocabulary entities are added;
  - validate with the strict JSON Schema **and** `fromJson`;
  - the manifest `kind`/`license` values use prefixed enum names.

  Then update `docs/versioning.md`, `CLAUDE.md` and `README.md`.

- [ ] **Step 5:** Run `pnpm generate && pnpm lint && pnpm typecheck && pnpm test && pnpm spec:check && pnpm guard && pnpm breaking`. Expected: all pass. Set `docs/specs/data-model.md` to `status: implemented` and rerun `pnpm spec:check`.
- [ ] **Step 6: Commit** with the message `test: level-1 caster fixture set, model docs, S2 migration note (MODEL-004, -011, -012, -014)`.

### Task 8: Spec-gap audit and PR

- [ ] **Step 1:** Run the `spec-gap-audit` skill, or the `spec-auditor` agent, against `docs/specs/data-model.md` and the design doc. Fix any gaps it finds, with tests that cite the ids.
- [ ] **Step 2:** Run `node scripts/spec-check.mjs && node scripts/repo-guard.mjs`, then the `legal-check` skill (fixtures add text). Expected: clean.
- [ ] **Step 3:** Ask the user before pushing. Then push `s1-core-model` and open a PR whose body lists MODEL-001…014 and SCHEMA-003 (changed). After the merge, the user tags `v0.1.0`, and `pnpm breaking` then compares against it.

---

## Appendix: `docs/specs/data-model.md` requirements

- **[MODEL-001]** Every entity id, and every field that references an entity id, must match `^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$`, and the strict JSON Schema enforces it. Optional reference fields may be empty.
- **[MODEL-002]** Enum-typed fields reject `*_UNSPECIFIED` in the strict JSON Schema.
- **[MODEL-003]** `fromJson` rejects a message that sets more than one member of a oneof. The strict JSON Schema does not.
- **[MODEL-004]** Every valid fixture passes the strict JSON Schema, decodes with `fromJson`, and round-trips through `toJson` unchanged. Every invalid fixture fails at least one of those checks.
- **[MODEL-005]** The strict JSON Schema rejects unknown fields, non-canonical field names, and unknown enum names.
- **[MODEL-006]** `Expr` and `Predicate` nest to any depth and validate through recursive `$ref`s.
- **[MODEL-007]** Every `Effect.kind` member has a valid fixture.
- **[MODEL-008]** An `Entity` has a typed `body` oneof covering the S1 body kinds, and every body kind has a valid fixture. The Phase-0 `type` and `level` fields are reserved and rejected. A heritage with no `ancestryId` is versatile.
- **[MODEL-009]** An `Override` has a `targetId`, an `op` (REPLACE, PATCH or REMOVE), an optional `entity`, and a `fieldMask` in the JSON string form.
- **[MODEL-010]** `Manifest` has sf2e-data's grouped shape (`schemaVersion`, `sources[].releases[]`), and the empty manifest validates.
- **[MODEL-011]** The level-1 caster `ReleaseBundle` fixture validates, and every id it references resolves within the bundle.
- **[MODEL-012]** `docs/model.md` documents release order, stacking, overrides, choice scope and the validation layers.
- **[MODEL-013]** `pnpm breaking` compares against the highest `v*` tag (or `BUF_BREAKING_AGAINST`), and skips when no tag exists.
- **[MODEL-014]** The generated TypeScript needs no runtime package beyond `@bufbuild/protobuf`, because the protovalidate descriptors are generated into `gen/ts/buf/validate/`.
