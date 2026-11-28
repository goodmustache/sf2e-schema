# Data model semantics

This is the normative description of how the S1 core model behaves. The messages live in `proto/sf2e/v1/`. Authored data is YAML in the proto3 JSON mapping (lowerCamelCase fields, prefixed enum names), and is published as one `ReleaseBundle` per source release. The requirements are in [specs/data-model.md](specs/data-model.md).

## Release order

- Releases apply in ascending `releaseDate` order.
- On the same date, `SOURCE_KIND_ERRATA` and `SOURCE_KIND_FAQ` sources apply after `SOURCE_KIND_RULEBOOK` and `SOURCE_KIND_SCENARIO` sources. Then `supersedes` (a list of `ReleaseRef`) decides: a release applies after every release it supersedes.
- A later entity with the same id replaces the earlier one.

## Stacking

- Typed bonuses (circumstance, item, status): only the highest of each type counts.
- Typed penalties: only the worst of each type counts.
- Untyped modifiers all add.

## Overrides

An `Override` changes an entity defined in an earlier release (or earlier in the same bundle). `targetId` names the entity.

| `op` | `entity` | `fieldMask` | Effect |
|---|---|---|---|
| `OVERRIDE_OP_REPLACE` | required | none | The target is replaced by `entity`. |
| `OVERRIDE_OP_PATCH` | required | required | Only the fields named by `fieldMask` are copied from `entity` onto the target. |
| `OVERRIDE_OP_REMOVE` | none | none | The target is removed. |

`fieldMask` is a comma-separated string of paths in lowerCamelCase, for example `feat.level,traits`. `reason` and `errataRef` record why.

## Choice scope

Choice ids (`ChoiceSet.id`, `Ref.choiceId`, `GrantEntity.choiceId`, `ChoiceFilter.matchesChoice`) are local slugs. A choice id is scoped to the entity instance that grants it, so two entities may reuse the same slug without clashing. A reference resolves against the `ChoiceSet` in the same entity.

## Validation layers

Validation has three layers, and each one catches things the others do not.

1. **Strict JSON Schema** (`gen/jsonschema/sf2e.v1.<Message>.jsonschema.strict.json`). It enforces field names, enum names, id patterns, and rejects `*_UNSPECIFIED`. `repeated.min_items` shows up as `minItems`, so it rejects an explicit `[]`.
2. **`fromJson`** (protobuf-es). It rejects a message that sets more than one member of a oneof, and unknown fields.
3. **protovalidate** annotations (`buf.validate`). Some of these constraints (id patterns, enum rules, `min_items`) are carried into the strict JSON Schema; others (required oneofs) are not. A consumer or the S2 validator must either run protovalidate against the annotations or implement the protovalidate-only checks itself. Those checks are listed under "Required oneofs" and in the S2 duties below.

Rules for consumers:

- **Run both the strict JSON Schema and `fromJson`.** The JSON Schema does not enforce oneofs: members render as ordinary optional properties, so a double-set oneof passes the schema and only `fromJson` rejects it.
- **Required oneofs are enforced only by protovalidate.** `buf.validate.oneof.required` (on `Expr.value`, `Predicate.test`, `Effect.kind`, `Entity.body`, `GrantEntity.source` and `ChoiceSet.options`) is not reflected in the strict JSON Schema or in `fromJson`, so both accept an empty oneof.
- **`FieldMask` is a plain string** in JSON, with no path check.

The sf2e-data validator (S2) must also check these rules, because no generated layer does:

- `fieldMask` paths exist on `Entity` and are lowerCamelCase in JSON.
- Required `Entity` fields are present on non-PATCH entities (`name`, and the body).
- The entity id prefix equals the body member name, with `_` changed to `-` (`class_feature` is `class-feature.<slug>`).
- REPLACE and PATCH carry `entity`, PATCH carries `fieldMask`, and REMOVE carries neither.
- `entity.id` equals `targetId`.
- An empty oneof is rejected (every required oneof above).
- Every referenced entity id resolves within the available releases. The level-1 caster fixture shows the closure the test checks: `entityId`, `targetId`, `ancestryId`, `classId`, `featureIds`, `spellIds`, `traditions`, `traditionId`, `movementId`, `senseId`, `damageTypeId`, `groupId`, `explicit.ids`, `grantLanguage.fixed`, and `Term.value` when the kind is `TERM_KIND_HAS_ENTITY`; `provenance.sourceId` equals the bundle's `source.id`.

## Authoring examples

A full level-1 caster, with vocabulary, progression, a free-archetype variant, ancestry, heritage, background, class, subclass, spells, a feat, a weapon and a PATCH override, is in [`test/fixtures/valid/l1-caster/bundle.yaml`](../test/fixtures/valid/l1-caster/bundle.yaml). Every fixture's text is made up and marked `TEXT_ORIGIN_ORIGINAL`.

Each `Effect` carries an `activation`, an optional `when` predicate and exactly one `kind`. One example per kind:

### `attributeBoosts` (attribute-boosts)

From `test/fixtures/valid/effect/attribute-boosts.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
attributeBoosts:
  fixed:
    - ATTRIBUTE_STRENGTH
  freeCount: 2
  chooseOneOf:
    - attributes:
        - ATTRIBUTE_WISDOM
        - ATTRIBUTE_CHARISMA
  flaws:
    - ATTRIBUTE_INTELLIGENCE
```

### `choiceSet` (choice-set-explicit)

From `test/fixtures/valid/effect/choice-set-explicit.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
choiceSet:
  id: example-choice
  explicit:
    ids:
      - feat.example-one
      - feat.example-two
```

### `choiceSet` (choice-set)

From `test/fixtures/valid/effect/choice-set.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
when:
  term:
    kind: TERM_KIND_SELF_TRAIT
    value: example-trait
choiceSet:
  id: example-choice
  prompt: Pick one.
  count:
    constant: 1
  allowLoreTopic: true
  filter:
    bodyKind: heritage
    traits:
      - example-trait
    traitsMatch: TRAITS_MATCH_ANY
    maxLevel:
      ref:
        kind: REF_KIND_LEVEL
    rarity: RARITY_COMMON
    matchesChoice: other-choice
```

### `grantEntity` (grant-entity)

From `test/fixtures/valid/effect/grant-entity.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantEntity:
  entityId: feat.example-feat
```

### `grantFeatSlot` (grant-feat-slot)

From `test/fixtures/valid/effect/grant-feat-slot.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantFeatSlot:
  level: 3
  category: FEAT_CATEGORY_SKILL
```

### `grantLanguage` (grant-language)

From `test/fixtures/valid/effect/grant-language.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantLanguage:
  fixed:
    - language.example-tongue
  choiceCount:
    constant: 1
```

### `grantProficiency` (grant-proficiency)

From `test/fixtures/valid/effect/grant-proficiency.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantProficiency:
  selector:
    target: SELECTOR_TARGET_SAVE
    key: example-save
  rank: PROFICIENCY_RANK_EXPERT
  onRedundant: ON_REDUNDANT_CHOOSE_SKILL
```

### `grantSense` (grant-sense)

From `test/fixtures/valid/effect/grant-sense.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantSense:
  senseId: sense.example-vision
  range: 60
```

### `grantSpellcasting` (grant-spellcasting)

From `test/fixtures/valid/effect/grant-spellcasting.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantSpellcasting:
  traditionId: tradition.example-arcane
  kind: SPELLCASTING_KIND_SPONTANEOUS
  attribute: ATTRIBUTE_CHARISMA
  slots:
    - rank: 1
      count:
        constant: 2
  spellIds:
    - spell.example-spark
```

### `immunity` (immunity)

From `test/fixtures/valid/effect/immunity.yaml`.

```yaml
activation: ACTIVATION_WHILE_INVESTED
immunity:
  damageTypeId: damage-type.example-fire
  value:
    constant: 5
```

### `modifier` (modifier)

From `test/fixtures/valid/effect/modifier.yaml`.

```yaml
id: example-bonus
activation: ACTIVATION_PASSIVE
modifier:
  selector:
    target: SELECTOR_TARGET_SKILL
    key: example-skill
  bonusType: BONUS_TYPE_CIRCUMSTANCE
  value:
    constant: 1
  label: Example bonus
```

### `note` (note)

From `test/fixtures/valid/effect/note.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
note:
  selector:
    target: SELECTOR_TARGET_PERCEPTION
  markdown: An example note.
```

### `resistance` (resistance)

From `test/fixtures/valid/effect/resistance.yaml`.

```yaml
activation: ACTIVATION_WHILE_INVESTED
resistance:
  damageTypeId: damage-type.example-fire
  value:
    constant: 5
```

### `resource` (resource)

From `test/fixtures/valid/effect/resource.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
resource:
  id: example-points
  max:
    constant: 3
  recharge: RECHARGE_DAILY
```

### `setSpeed` (set-speed)

From `test/fixtures/valid/effect/set-speed.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
setSpeed:
  movementId: movement.example-walk
  value:
    constant: 25
```

### `note` (toggled activation)

From `test/fixtures/valid/effect/toggled.yaml`.

```yaml
id: example-stance
activation: ACTIVATION_TOGGLED
label: Example stance
toggleId: example-stance
note:
  selector:
    target: SELECTOR_TARGET_AC
  markdown: While in the stance.
```

### `weakness` (weakness)

From `test/fixtures/valid/effect/weakness.yaml`.

```yaml
activation: ACTIVATION_WHILE_INVESTED
weakness:
  damageTypeId: damage-type.example-fire
  value:
    constant: 5
```
