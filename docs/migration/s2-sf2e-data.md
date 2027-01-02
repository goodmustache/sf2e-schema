# Migrating sf2e-data to the S1 core model (S2)

sf2e-data was written against the Phase-0 schema. S1 restructures the model before the first release tag (`v0.1.0`), so these changes are breaking for existing data. See [../model.md](../model.md) for the full semantics.

## Changes

- **The `ADD` override op is removed.** New entities go in the bundle's `entities`. An override is `REPLACE`, `PATCH` or `REMOVE` (`OVERRIDE_OP_*`).
- **`patch` becomes `entity` plus `fieldMask`.** A PATCH carries a partial `entity` and a `fieldMask` string (comma-separated, lowerCamelCase, for example `feat.level,traits`). REPLACE carries `entity` only. REMOVE carries neither.
- **Enums use prefixed names.** For example `RULEBOOK` becomes `SOURCE_KIND_RULEBOOK`, `ORC` becomes `LICENSE_ORC`, `VERBATIM_ORC` becomes `TEXT_ORIGIN_VERBATIM_ORC`, and `REPLACE` becomes `OVERRIDE_OP_REPLACE`. `*_UNSPECIFIED` is never written.
- **`supersedes` goes from `string[]` to `ReleaseRef[]`**, each `{ sourceId, releaseDate }`.
- **`type` becomes the body member.** An entity sets exactly one of `ancestry`, `heritage`, `background`, `class`, `subclass`, `classFeature`, `feat`, `skill`, `condition`, `trait`, `progression`, `variant`, `spell`, `language`, `sense`, `movement`, `damageType`, `weaponGroup`, `tradition` or `item`. The folder `entities/<type>/` stays keyed by the member name, and the id prefix is the member name with `_` changed to `-`. The Phase-0 `type` and `level` fields are rejected; `level` now lives in the body that has one.
- **Vocabulary entities are added.** Traditions, languages, senses, movement types, damage types, weapon groups, traits and skills are entities, and other entities reference them by id (for example `traditionId`, `damageTypeId`, `groupId`).
- **Manifest `kind` and `license` values use prefixed enum names** (`SOURCE_KIND_RULEBOOK`, `LICENSE_ORC`).
- **`Source.kind`, `Source.license` and `TextBlock.origin` must be set** to a real value; `*_UNSPECIFIED` is rejected, and `origin` is required.
- **Required fields (schema v0.2.0, MODEL-031 and MODEL-032).** The schema marks every semantically required field, so sf2e-data's `REQUIRED_FIELDS` presence table is enforced by the generated layers too. Field-level required fields fail the strict JSON Schema and protovalidate; the whole-entity fields and body fields are protovalidate CEL rules on bundle entities and REPLACE entities only, so PATCH partials stay minimal, but a PATCH that sets a deeper message (an `ActionCost`, `Bulk`, `WeaponStats`, `ArmorStats`, predicate, expr or selector) must carry it complete. The lenient JSON Schema also tightens: a required field must use its JSON (lowerCamelCase) name there, not its proto (snake_case) name. See "Validation layers" in [../model.md](../model.md#validation-layers).
- **Ancestries express speed, boosts and languages as effects** (`setSpeed` with a `movementId`, `attributeBoosts`, `grantLanguage`), the same way backgrounds do. `AncestryBody` keeps only `hp` and `size`.
- **References in string fields follow the conventions in [../model.md](../model.md#reference-conventions)**: skill selector keys are skill ids (`skill.<x>`), save keys are `fortitude`, `reflex` or `will`, `TERM_KIND_SELF_CONDITION` and `TERM_KIND_HAS_ENTITY` values are entity ids, and trait names must have a matching `trait.<name>` entity.
- **Validate with the strict JSON Schema and `fromJson`.** The JSON Schema does not enforce oneofs.

## Authoring layout and bundling

- **The per-file layout stays as authoring input**: `source.yaml`, `release.yaml`, `entities/<type>/<id>.yaml` and `overrides/*.yaml`. The bundler assembles one `ReleaseBundle` per release from those files, and the bundle is what the schema validates.
- **`Source` and `SourceRelease` fields are unchanged** apart from the prefixed enum names and `supersedes` becoming `ReleaseRef[]`. Every field `tools/load.ts` reads today (`id`, `title`, `kind`, `productCode`, `publisher`, `license`, `attribution`, `trademarkNotice`, `authors`; `sourceId`, `releaseDate`, `label`, `retrievedOn`, `supersedes`) keeps its name. `Source.homepageUrl` exists in the schema but is new to sf2e-data's types, so add it there as an optional field.
- **`validate.ts` `ID_RE` must change.** It allows only two segments (`^[a-z][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$`). Replace it with the schema's id pattern, `^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$`, which allows more segments.
- **The "id starts with `e.type`" check is replaced.** The new rule is that the id prefix equals the body member name, with `_` changed to `-` (`class_feature` gives `class-feature.<slug>`).

## Authoring notes

- **Quote every date.** Write `releaseDate: "2026-01-01"`, not `releaseDate: 2026-01-01`: a YAML 1.1 parser may turn an unquoted date into a timestamp, which fails validation or round-trips differently. The same goes for `retrievedOn` and `provenance.releaseDate`.

## S2 validator duties

The generated layers do not check these, so the sf2e-data validator must:

- check `fieldMask` paths exist on `Entity` and are lowerCamelCase in JSON, and that a PATCH `fieldMask` path naming a body member (such as `feat.level`) names the target's body member, the same oneof case as the target (otherwise the patch clears the target's body and switches its kind);
- require the whole-entity fields on every patched entity (the target after a PATCH is applied; protovalidate enforces them for bundle entities and REPLACE overrides; a PATCH partial may omit them);
- check the id prefix equals the body member (`_` to `-`);
- check REPLACE and PATCH carry `entity`, PATCH carries `fieldMask`, and REMOVE carries neither;
- check `entity.id` equals `targetId`;
- reject an empty oneof (`buf.validate.oneof.required` is enforced only by protovalidate) and require every required field, if it does not run protovalidate itself;
- check `Effect.id` and `ChoiceSet.id` are unique within an `effects` list (an entity's, or an `ItemVariant`'s), so choice references are unambiguous;
- check `supersedes` has no cycle, and order releases as "Release order" in [../model.md](../model.md) describes (superseded releases first);
- check `toggleId` is set exactly when `activation` is `ACTIVATION_TOGGLED`, and is unique within an `effects` list (an entity's, or an `ItemVariant`'s); the same id in two of an item's and its variants' lists is the same toggle;
- check `Selector.key`, `Term.value` and `Ref.entityId` follow the reference conventions, that a `PROFICIENCY_AT_LEAST` term sets `selector` and `rank`, and that `GrantSpellcasting.choiceIds`, `GrantEntity.choiceId`, `ChoiceFilter.matchesChoice`, `Ref.choiceId` and `Term.choiceId` resolve within the `effects` list;
- check the choice references no generated layer resolves: `ChoicePreset.choiceId` names a `ChoiceSet` of the granted entity; `ChoicePreset.fromChoice`, `GrantFeatPool.fromChoice` and `GrantProficiency.choiceId` name a `ChoiceSet` of the granting entity (for `GrantFeatPool.fromChoice`, one that picks an ancestry); `WeaponMatch.fromChoice`, `WeaponConfig.damageTypeChoice`, `WeaponConfig.groupChoice`, `WeaponConfig.traitsChoice` and `ModifyItem.traitsChoice` name a `ChoiceSet` of the same entity (for the two `traitsChoice` fields, one with an `optionList` in which at least one option has a `trait`); for `REF_KIND_TRACKING`, `Ref.choiceId` names a `ChoiceSet` of the same entity that picks a weapon; for `TERM_KIND_CHOICE_OPTION`, `Term.choiceId` names a `ChoiceSet` with an `optionList` in the same entity and `Term.value` is a slug of one of its options; and `AttributeChoice.fromDeity` is used only where the character has a deity;
- check that `GrantSpellcasting.id`s are unique across the bundle (they are character-scoped), and that every `SPELL_ATTACK`/`SPELL_DC` selector key, `SpellcastingRef.entryId` and id in `SpellcastingMatch.entryIds` names one of them, wherever it was granted;
- check that `GrantSpells.choiceIds`, `GrantSpells.replacesChoice` and the `traditionChoice` of `GrantSpellcasting`, `ModifySpellcasting` and `SpellFilter` name a `ChoiceSet` in the same `effects` list;
- for `TERM_KIND_CHOICE_EQUALS`, check `Term.choiceId` names a `ChoiceSet` in the same entity and `Term.value` is an entity id (no `<choice>=<id>` strings);
- check that the selector of a term with `Term.loreTopic` has the Lore template skill (`isLoreTemplate`) as its key, and that the topic is a bare one, with no " Lore" suffix;
- check that an item's own effects, its variants' included, leave `Effect.temporary` unset;
- check that `Provenance.printedIn` is the `id` of one of the `reprints` of the entity's own source;
- check an item that goes into any slot but a `SLOT_KIND_STORAGE` slot or a mount (`SLOT_KIND_WEAPON_MOUNT`, `SLOT_KIND_SHIELD_MOUNT`) sets `installsInto`;
- check a `GrantSlot` adds no `SLOT_KIND_UPGRADE` slot to a shield (protovalidate checks only the shield's own slots, with `item_body.shield_upgrade_slot`);
- check `GrantPlace.itemId` names an item the character is granted;
- check `GrantPlace.slot` names a slot of that item;
- check that `RitualBody.cast` has the kind `ACTION_KIND_ACTIVITY`;
- check that each id in `ActionBody.skillIds` names a skill;
- check every referenced entity id resolves (see "Validation layers" in [../model.md](../model.md)), and that `provenance.sourceId` equals the bundle's `source.id`.
