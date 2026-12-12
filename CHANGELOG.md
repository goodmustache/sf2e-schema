# Changelog

## 0.4.0

New enum values and documented feat slots. All changes are additive: existing data stays valid.

- `Recharge` gains `RECHARGE_HOUR`, `RECHARGE_MINUTE`, `RECHARGE_ROUND` and `RECHARGE_SESSION` (a pool granted at the start of each session).
- `BonusType` gains `BONUS_TYPE_POTENCY`, for the Automatic Bonus Progression variant. It is a typed bonus: only the highest applies.
- `docs/model.md` has a new "Feat slots" section saying which feats each slot takes. `FEAT_CATEGORY_ARCHETYPE` stays: class slots accept archetype class feats, skill slots accept those with the skill trait (given the dedication), and Free Archetype slots take only archetype feats.
- The package now includes `LEGAL.md` and `NOTICE`.

## 0.3.0

The schema cites the Starfinder rules it models. The wire and JSON formats are unchanged.

- New `proto/sf2e/v1/annotation.proto`: `Annotation` (either `rules`, a `RulesCitation` of `book` and printed `headings`, or `modellingChoice`) and the repeated custom options `message_annotations`, `enum_annotations`, `enum_value_annotations` and `field_annotations` (MODEL-033).
- Every declaration, field and enum value that encodes a rule carries these options: the book and headings that state it, or why the schema models it this way when no book does. The generated TypeScript embeds them: read them with `getOption(desc, message_annotations)` and the like from `@bufbuild/protobuf`.
- New JSON Schemas for `sf2e.v1.Annotation` and `sf2e.v1.RulesCitation` (lenient and strict).

## 0.2.1

Development moved from Node and pnpm to Bun. The published package is otherwise unchanged: `gen/`, `proto/`, `exports`, `files` and `dependencies` are the same as in 0.2.0, and the wire and JSON formats are unchanged.

- `engines` is now `bun >=1.4.5`, with no `node` entry.
- `packageManager` is now `bun@1.4.5`.
- Consuming the package doesn't need Bun: npm, pnpm and bun all install it.

## 0.2.0

### Tightened validation

Tightened validation (MODEL-031, MODEL-032). The wire and JSON formats are unchanged, but data that omitted these fields no longer validates.

- 60 fields are now required in protovalidate and in both JSON Schemas (the field-level list in docs/model.md, "Validation layers"). Explicit empty strings and an empty EntityIdList.ids also fail. To migrate, set each field.
- Entities in a ReleaseBundle and REPLACE override entities must set name, text, provenance (with sourceId and releaseDate), and their body's required fields: ancestry.size, class.keyAttributes, subclass.classId, subclass.subclassKind, feat.category, skill.attribute. These are protovalidate rules. PATCH partials may still omit them.
- A PATCH that sets a deeper message (ActionCost, Bulk, WeaponStats, ArmorStats, predicate, expr or selector) must carry it complete, even when the mask names one subfield.
- The lenient JSON Schema accepts a required field only under its JSON (lowerCamelCase) name. Rename proto (snake_case) keys.

## 0.1.0

The core content model, in the Protobuf package `sf2e.v1`: sources and releases with provenance, entities with typed bodies for character options, items and shared game terms, effects with their predicates, selectors and expressions, overrides that replace, patch or remove an entity, and release bundles. It comes with generated TypeScript and JSON Schema (lenient and strict) and with validation rules.
