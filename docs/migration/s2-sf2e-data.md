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
- **Validate with the strict JSON Schema and `fromJson`.** The JSON Schema does not enforce oneofs.

## Authoring layout and bundling

- **The per-file layout stays as authoring input**: `source.yaml`, `release.yaml`, `entities/<type>/<id>.yaml` and `overrides/*.yaml`. The bundler assembles one `ReleaseBundle` per release from those files, and the bundle is what the schema validates.
- **`Source` and `SourceRelease` fields are unchanged** apart from the prefixed enum names above and `supersedes` becoming `ReleaseRef[]`. Every field `tools/load.ts` reads today (`id`, `title`, `kind`, `productCode`, `publisher`, `license`, `attribution`, `trademarkNotice`, `authors`; `sourceId`, `releaseDate`, `label`, `retrievedOn`, `supersedes`) keeps its name. `Source.homepageUrl` is a new optional field.
- **`validate.ts` `ID_RE` must change.** It allows only two segments (`^[a-z][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$`). Replace it with the schema's id pattern, `^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$`, which allows more segments.
- **The "id starts with `e.type`" check is replaced.** The new rule is that the id prefix equals the body member name, with `_` changed to `-` (`class_feature` gives `class-feature.<slug>`).

## S2 validator duties

The generated layers do not check these, so the sf2e-data validator must:

- check `fieldMask` paths exist on `Entity` and are lowerCamelCase in JSON;
- require the `Entity` fields on non-PATCH entities;
- check the id prefix equals the body member (`_` to `-`);
- check REPLACE and PATCH carry `entity`, PATCH carries `fieldMask`, and REMOVE carries neither;
- check `entity.id` equals `targetId`;
- reject an empty oneof (`buf.validate.oneof.required` is enforced only by protovalidate);
- check every referenced entity id resolves (see "Validation layers" in [../model.md](../model.md)).
