# Changelog

## 0.9.0

MINOR, breaking (0.x, `docs/versioning.md`): book text is a `TextBlock` that declares its `TextOrigin` (MODEL-050), so existing data fails to decode until it migrates.

- `Note.markdown` (string) becomes `Note.text` (`TextBlock`, required). Migration: `markdown: "..."` becomes `text: { origin: TEXT_ORIGIN_ORIGINAL, markdown: "..." }`; use the origin that matches the wording (original, paraphrased or verbatim).
- `FeatBody.prerequisitesText`, `frequency`, `trigger` and `requirements` (strings) become `TextBlock`s; the JSON names are unchanged. Migration: `trigger: "..."` becomes `trigger: { origin: TEXT_ORIGIN_ORIGINAL, markdown: "..." }`, likewise for the other three. The old field numbers 5 to 8 and `Note` field 2 are reserved.
- LEGAL.md names the five released Starfinder Society scenarios (#1-04 to #1-08) and points its contact at the telescope issue tracker; repo-guard checks the trade-dress sentence and the Free bullet.
- Release notes carry the Community Use Policy notice and a link to LEGAL.md at the released commit.

## 0.8.3

PATCH: two Starfinder Player Core citations follow the printed box placement: `WeaponCategory` cites Equipment › Weapons › Weapon Descriptions › Weapon Categories, and `WeaponDamage` cites Equipment › Weapons › Damage Dice. No change to the wire or JSON format.

## 0.8.2

PATCH: rules citations in the annotations name the printed headings of Starfinder Player Core, with the intermediate levels they were missing (the step, subsection or entry a rule sits under). `ProgressionBody.alternate_ancestry_free_boosts` and its message also cite Attribute Flaws, and `ClassBody.class_trait` no longer cites the glossary's envoy entry. No change to the wire or JSON format.

## 0.8.1

PATCH: the `RulesCitation.headings` doc comment and its example name every printed level in title case (`["Conditions Appendix", "List of Conditions", "Off-Guard"]`). No change to the wire or JSON format.

## 0.8.0

MINOR: new `Source` fields, and tightened validation (0.x, `docs/versioning.md`), so existing errata and FAQ sources fail until they name the source they amend.

- `Source.core`, `Source.requires`, `Source.amends` and `Source.revises` declare how sources relate: the source every selection includes, the sources a source depends on, the one source an errata or FAQ corrects, and the sources a remaster replaces entity by entity (MODEL-049). Relation ids follow `^[a-z0-9][a-z0-9-]*$` and are unique within each list.
- Tightened: `amends` is set exactly when `kind` is `SOURCE_KIND_ERRATA` or `SOURCE_KIND_FAQ` (`source.amends_iff_errata_or_faq`). Migration: add `amends`, the id of the corrected source, to every errata and FAQ source, and leave it off every other kind.
- Narrower `SourceRelease.supersedes` scope: a release supersedes only releases of its own source, or of the errata and FAQs that amend it. The schema can't express this rule, since it depends on other sources' `amends`; sf2e-data rejects a violation at publish, and the engine reports it. Migration: a `supersedes` entry naming another source's release goes, and the relation it stood for is declared with `requires`, `amends` or `revises`.
- `docs/model.md` "Release order" orders releases by these relations as well as `supersedes`, and states how sources compose ([RULING-026](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-026)): only a later release of the owner's source or a source that revises it replaces an entity, any other same-id define is a collision, and an override applies only to its own source, the source it amends, or a source it revises (MODEL-024, MODEL-009).

## 0.7.0

MINOR: tightens validation (0.x, `docs/versioning.md`), so existing class data may fail until it adds a trait entity.

- `ClassBody.classTrait` is in the reference closure (MODEL-018) and must resolve to `trait.<name>`, like the other trait-name fields. Migration: add a `trait.<name>` entity for each class's `classTrait`.

## 0.6.0

One new required field for class feat slots (existing class data must add it), and a comment fix.

- `ClassBody.classTrait` (a trait name) is the trait of the class's class feats; a class slot takes a class feat only when it carries it. It is required on a whole entity (MODEL-032): a class entity or class REPLACE override without it fails `release_bundle.entity_class_class_trait` or `override.replace_entity_class_class_trait`. Migration: add `classTrait`, the class's trait name, to every class entity and every class REPLACE override.
- Fixed the `GrantProficiency.redundantGrant` comment and model docs: the grant applies when the skill is already trained at that rank or better (MODEL-038). `OnRedundant` carries this as a modelling choice ([RULING-025](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-025)).

## 0.5.0

Choices, grants, deities, feat pools and rulings suffixes for level-1 character building. All changes are additive on the wire and in JSON: existing data stays valid.

- `ChoiceSet.optionList` (`OptionList`, `ChoiceOption`) for picks that are not entities, and `TERM_KIND_CHOICE_OPTION` to test them (MODEL-034).
- `ChoiceSet.budget`, `optional` and `distinctAcrossInstances` (MODEL-035).
- `ChoiceSet.loreTopics` restricts Lore picks to a list (MODEL-036).
- `GrantProficiency.skillSource` (`choiceId` or `deityDivineSkill`) names the skills a grant trains (MODEL-037).
- `ON_REDUNDANT_GRANT_ENTITY` and `GrantProficiency.redundantGrant` grant an entity instead when a skill is already trained (MODEL-038).
- `GrantEntity.presets` (`ChoicePreset`, `PresetPicks`, `PresetPick`) fill choices of the granted entity, and `GrantEntity.ignorePrerequisites` (MODEL-039).
- `DeityBody` (`ENTITY_KIND_DEITY`) and `Sanctification` (MODEL-040).
- `AttributeChoice.fromDeity` (MODEL-041).
- `GrantSanctification` effect kind, which grants `trait.holy` or `trait.unholy` (MODEL-042).
- `TERM_KIND_HAS_KIND` and `Term.entityKind` (MODEL-043).
- `AncestryBody.featTraits` and `HeritageBody.featTraits` list the traits of the ancestry feats a character may pick (MODEL-044).
- `GrantFeatPool` effect kind adds ancestry feat traits to the pool, by `traits` or from a picked ancestry (`fromChoice`) (MODEL-045).
- `ProgressionBody.lineageTrait` marks the lineage feat limit (MODEL-046).
- `SELECTOR_TARGET_ALL_CHECKS_AND_DCS` selects every check plus class DC, AC and spell DC (MODEL-047).
- `ChoiceOption.when` is evaluated on the character's final level-1 state, so a feat can gate the options of a class feature's choice; `ChoiceSet.optional` needs `budget` (`choice_set.optional_needs_budget`) (MODEL-034, MODEL-035).
- `DeityBody.divineAttributes` (exactly two) and `divineSkillIds` (at least one) are whole-entity container rules, so a `deity.sanctification` PATCH override validates; the item rules stay field rules (MODEL-032, MODEL-040).
- `PhilosophyBody` (`ENTITY_KIND_PHILOSOPHY`, `Entity.philosophy`): a non-deific faith with edicts and anathema, which is not a deity (MODEL-048).
- `modelling_choice` annotations with a rules effect end with `(RULING-NNN)`, the ID of an entry in [telescope's rulings log](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md) (MODEL-033).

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
