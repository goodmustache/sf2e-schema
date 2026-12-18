# Required fields: design

Status: approved 2026-11-29. Requirement IDs: adds **MODEL-031** and **MODEL-032**; MODEL-008, MODEL-009 and MODEL-015 are unchanged and keep their tests.

## Intent

The schema accepts data with semantically required fields missing. The protos mark only `TextBlock.origin` as required. Under Editions 2023 with explicit presence, an unset scalar or enum simply has no value, so protovalidate's `pattern` and `enum` rules are skipped, and the strict JSON Schema lists no `required` properties. A `Modifier` with no `selector`, a `Source` with no `title` or a `FeatBody` with no `category` validated everywhere.

The fix is to say in the schema which fields are semantically required, so every consumer (sf2e-data, Telescope, third parties) gets the same checks from protovalidate and, where the generator can express it, from the strict JSON Schema.

## The list

The required fields (JSON names). sf2e-data's `REQUIRED_FIELDS` in `tools/presence.ts` uses the same list:

| Message               | Required                                                                                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `Source`              | `id`, `title`, `kind`, `publisher`, `license`, `attribution`                                                            |
| `SourceRelease`       | `sourceId`, `releaseDate`                                                                                               |
| `ReleaseRef`          | `sourceId`, `releaseDate`                                                                                               |
| `Override`            | `targetId`, `op`                                                                                                        |
| `Entity`              | `id` (field rule)                                                                                                       |
| `Entity` (whole only) | `name`, `text`, `provenance`, `body` (oneof): container rules on `ReleaseBundle.entities` and REPLACE `Override.entity` |
| `Provenance`          | `sourceId`, `releaseDate`                                                                                               |
| `TextBlock`           | `origin`, `markdown`                                                                                                    |
| `Trait`               | `name`                                                                                                                  |
| `Effect`              | `activation`                                                                                                            |
| `Modifier`            | `selector`, `bonusType`, `value`                                                                                        |
| `Note`                | `selector`, `markdown`                                                                                                  |
| `GrantProficiency`    | `selector`, `rank`                                                                                                      |
| `EntityIdList`        | `ids`                                                                                                                   |
| `SetSpeed`            | `value`                                                                                                                 |
| `GrantSense`          | `senseId`                                                                                                               |
| `DamageAdjustment`    | `damageTypeId`, `value`                                                                                                 |
| `Resource`            | `max`, `recharge`                                                                                                       |
| `GrantSpellcasting`   | `kind`                                                                                                                  |
| `GrantFeatSlot`       | `category`                                                                                                              |
| `AncestryBody`        | `size`                                                                                                                  |
| `ClassBody`           | `keyAttributes`                                                                                                         |
| `SubclassBody`        | `classId`, `subclassKind`                                                                                               |
| `SubclassSlot`        | `subclassKind`                                                                                                          |
| `FeatBody`            | `category`                                                                                                              |
| `SkillBody`           | `attribute`                                                                                                             |
| `FeatSlot`            | `category`                                                                                                              |
| `MaxRankAtLevel`      | `rank`                                                                                                                  |
| `ActionCost`          | `kind`                                                                                                                  |
| `Bulk`                | `kind`                                                                                                                  |
| `WeaponStats`         | `category`                                                                                                              |
| `ArmorStats`          | `category`                                                                                                              |
| `ItemVariant`         | `grade`                                                                                                                 |
| `Selector`            | `target`                                                                                                                |
| `Term`                | `kind`                                                                                                                  |
| `Compare`             | `lhs`, `op`, `rhs`                                                                                                      |
| `Ref`                 | `kind`                                                                                                                  |
| `Op`                  | `operator`                                                                                                              |
| `LevelTableEntry`     | `value`                                                                                                                 |
| `ReleaseBundle`       | `schemaVersion`, `source`, `release`                                                                                    |
| `Manifest`            | `schemaVersion`                                                                                                         |
| `ManifestSource`      | `id`, `title`, `kind`, `license`                                                                                        |
| `ManifestRelease`     | `releaseDate`, `path`, `sha256`                                                                                         |

Deliberately not required: fields whose unset value has a documented meaning, kind-dependent fields (DATA-015 in sf2e-data), optional metadata and filters, integers, and the oneofs that are already `oneof.required`. `GrantProficiency.onRedundant` stays optional; MODEL-031 documents unset as `ON_REDUNDANT_NONE`.

## Approach

"Required" means: a string is non-empty, a list is non-empty, an enum is not `*_UNSPECIFIED`, a message is set.

The table splits into two kinds of rule. The split exists because of PATCH partials: a PATCH override's `entity` carries only what its `fieldMask` names, for example `feat: {level: 2}` under `feat.level`, or `provenance: {page: 3}` under `provenance.page`. A field rule can't see the mask, so a field rule on `FeatBody.category` or `Provenance.sourceId` would reject those partials (the l1-caster bundle has one).

### Field-level rules (MODEL-031)

Every listed field **except** the ones below gets `(buf.validate.field).required = true`. protovalidate reports it unset, and the JSON Schema generator (protoschema-jsonschema) lists it under `required` in both the lenient and the strict schema, by its JSON (lowerCamelCase) name only. So the lenient schema, which accepts proto (snake_case) names for optional fields, now rejects a required field written under its proto name (`{bonus_type: …}` for `Modifier`, `{source_id, release_date}` for `SourceRelease`). That is a tightening of the lenient schema, called out in the release notes; `fromJson` still accepts both names.

- **Strings** also get `string.min_len = 1` unless they already have a `pattern` (which never matches `""`). With explicit presence, `required` means "has presence", so `""` written explicitly would pass `required` alone. `min_len` closes that hole and becomes `minLength: 1`.
- **Enums** already carry `defined_only` and `not_in: [0]`, which reject an explicit `*_UNSPECIFIED`. `required` adds the unset case.
- **Repeated** `EntityIdList.ids`: `required` means "non-empty" in protovalidate. It also gets `repeated.min_items = 1` so the JSON Schema rejects an explicit `[]` too.
- **Messages**: `required` means set.

This includes the deep messages a PATCH can reach through a body (`ActionCost`, `Bulk`, `WeaponStats`, `ArmorStats`, and the predicate, expr and selector messages). The convention is that a PATCH which sets one of them carries it complete: the mask may name `feat.actionCost.actions`, but the partial sets the whole `actionCost`, `kind` included.

### Container rules (MODEL-032)

These fields are required only on a whole entity: on every item of `ReleaseBundle.entities` and on `Override.entity` when `op` is `OVERRIDE_OP_REPLACE`. They are protovalidate CEL rules, one per field, next to the existing body rule. They have no field rule, so a PATCH partial stays minimal and the l1-caster fixture is unchanged.

| Field                       | CEL (on the entity `e`)                                       | Rule id suffix            |
| --------------------------- | ------------------------------------------------------------- | ------------------------- |
| `name`                      | `size(e.name) > 0`                                            | `name`                    |
| `text`                      | `size(e.text) > 0`                                            | `text`                    |
| `provenance`                | `has(e.provenance)`                                           | `provenance`              |
| `Provenance.sourceId`       | `!has(e.provenance) \|\| size(e.provenance.source_id) > 0`    | `provenance_source_id`    |
| `Provenance.releaseDate`    | `!has(e.provenance) \|\| size(e.provenance.release_date) > 0` | `provenance_release_date` |
| `AncestryBody.size`         | `!has(e.ancestry) \|\| e.ancestry.size != 0`                  | `ancestry_size`           |
| `ClassBody.keyAttributes`   | `!has(e.class) \|\| size(e.class.key_attributes) > 0`         | `class_key_attributes`    |
| `SubclassBody.classId`      | `!has(e.subclass) \|\| size(e.subclass.class_id) > 0`         | `subclass_class_id`       |
| `SubclassBody.subclassKind` | `!has(e.subclass) \|\| size(e.subclass.subclass_kind) > 0`    | `subclass_subclass_kind`  |
| `FeatBody.category`         | `!has(e.feat) \|\| e.feat.category != 0`                      | `feat_category`           |
| `SkillBody.attribute`       | `!has(e.skill) \|\| e.skill.attribute != 0`                   | `skill_attribute`         |

The rule ids are `release_bundle.entity_<suffix>` and `override.replace_entity_<suffix>`. The override rules are guarded by `this.op != 1 || !has(this.entity) || …`, so a REPLACE without an entity is reported once, by the body rule. Patterns and `min_len` on these fields stay as field rules: they apply only when the field is set, so they don't affect a partial. CEL rules are not reflected in the JSON Schema, so these fields are protovalidate-only.

## Versioning

MINOR, **v0.2.0**. Field options only: no field, number, name or type changes, so wire and JSON compatibility are untouched and `pnpm breaking` (buf FILE rules) passes. The change tightens what counts as valid data: data that omitted a required field used to validate and now fails, and the lenient schema no longer accepts a required field under its proto name. sf2e-data treats the bump as its own spec. This PR does not change `package.json`; a separate release PR does.

## Testing

Tests cite [MODEL-031] and [MODEL-032]. The field-level set plus the container set equals the table, with no overlap, and exactly the field-level set carries `required`. For every field-level field, a valid sample missing it, or with an explicit `""` or `[]`, fails protovalidate and the strict JSON Schema. For every container field, a whole entity without it fails the bundle and REPLACE rules, while the same entity as a PATCH partial passes protovalidate and the strict JSON Schema. Every valid fixture (`test/fixtures/valid/**`, including the level-1 caster bundle) still passes. A PATCH partial with only `id`, `feat: {level: 2}` or `provenance: {page: 3}` passes, and a PATCH that sets an incomplete `actionCost` fails.
