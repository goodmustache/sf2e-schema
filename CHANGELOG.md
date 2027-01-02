# Changelog

## 0.14.0

MINOR: rituals, actions and precious materials as entities, and two gaps in choices. Every new field, enum and message is additive, and existing data stays valid with the same meaning.

- `RitualBody` is a new body, with the member `Entity.ritual` and the kind `ENTITY_KIND_RITUAL`. A whole ritual sets `rank` and `primaryCheck` (MODEL-078).
- `ActionBody` is a new body, with the member `Entity.action` and the kind `ENTITY_KIND_ACTION`, for basic actions, skill actions, and exploration and downtime activities (MODEL-079).
- `MaterialBody` is a new body, with the member `Entity.material` and the kind `ENTITY_KIND_MATERIAL`. Its `grades` are `MaterialStats`, each with a `MaterialGrade`, a level and the printed prices, and a whole material has at least one (MODEL-080).
- `GrantLanguage.allowsUncommon` says that the chosen languages can be uncommon, and such a pick is verified, unless the option that gives the languages is itself unverified (MODEL-081, [RULING-012](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-012)).
- `ChoiceFilter.minRank` also works with `ENTITY_KIND_SKILL`, where it offers only skills the character already has at that rank or a higher one (MODEL-057).
- The reference closure (MODEL-018) has the key `skillIds`.

## 0.13.0

MINOR: what the remaining entries of Starfinder Player Core need. Every new field, enum and message is additive, and existing data stays valid with the same meaning.

- `Effect.temporary` marks a gain held only for a time and says what it can't support meanwhile (`TemporaryLimit`): permanent options, skill increases included, or any option. It is allowed on `grantEntity`, `grantProficiency`, `choiceSet` and `grantFeatSlot` (MODEL-068, [RULING-085](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-085), [RULING-086](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-086)).
- `Effect.remadeDaily` marks a choice the player makes again during each daily preparations. It is allowed on `choiceSet`, `grantFeatSlot` and `grantLanguage` (MODEL-076).
- `GrantAccess` is a new effect: an uncommon item it matches is verified, whether picked, bought or found, and a rare or unique one stays unverified (MODEL-069, [RULING-012](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-012)).
- `Effect.whileStowed` keeps an effect on while its item is stowed or only carried, and `Slot.contentsWork` (`SlotContents`) says which effects of a slot's contents apply (MODEL-070, [RULING-021](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-021)).
- `ArmorGroupBody` is a new body, with the member `Entity.armorGroup` and the kind `ENTITY_KIND_ARMOR_GROUP`, and `ArmorStats.groupId` names an armor's group (MODEL-071).
- `Source.reprints` (`Reprint`) lists the other books a source takes entries from, for entries it names and only they print, and `Provenance.printedIn` names the one that prints an entry (MODEL-072, [RULING-072](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-072)).
- `ChoiceFilter.prerequisiteSkillId` keeps only the feats whose prerequisites name the given skill and no other skill (MODEL-073, [RULING-087](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-087)).
- `AttributeBoosts.barredAncestryBoosts` lists attributes that the ancestry's free boosts can't raise (MODEL-074, [RULING-082](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-082)).
- `Term.loreTopic` names the topic of a proficiency term on the Lore template; without it, the term holds for any topic (MODEL-075).
- `SpellBody.traditions` is empty for a spell that only a Pathfinder book prints and that Starfinder gives only through the entries of one ancestry, class or the like (MODEL-067, [RULING-074](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-074)).
- `FeatBody.maxTimes` is the most permanent copies of a repeatable feat a character can have, for a feat that prints a limit (MODEL-077).
- `Source.homepageUrl` can also be a document's own page.
- The reference closure (MODEL-018) has the key `prerequisiteSkillId`, and `groupId` of armor is one of its keys.

## 0.12.0

MINOR: a redundant skill can be replaced by any skill, even when it is a Lore. The new value is additive, and existing data stays valid with the same meaning.

- `ON_REDUNDANT_CHOOSE_ANY_SKILL` is a new `OnRedundant` value, for an entry that trains a Lore and whose own text lets any skill replace a redundant one, such as Xenodruid Bond. The replacement is mandatory and is any skill or Lore the character isn't trained in, whatever the redundant skill is (MODEL-038, [RULING-078](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-078)). `ON_REDUNDANT_CHOOSE_SKILL` still replaces a Lore with a Lore. A consumer that handles each `OnRedundant` value has to add this one.
- `LEGAL.md` attributes Pathfinder Player Core.

## 0.11.0

MINOR: spellcasting for level-1 characters. The new fields are additive on the wire and in JSON, but this release tightens validation (0.x, `docs/versioning.md`) for spellcasting entries and their slots (first item), and a consumer reads some existing values differently (second item).

- Tightened:
  - `SpellSlots.rank` is required and is from 0 to 10 (MODEL-023, MODEL-031). Migration: set `rank` on every slot entry, with 0 for the cantrips a prepared caster prepares.
  - `SpellSlots.count` is required (MODEL-023, MODEL-031). Migration: set `count` on every slot entry.
  - `GrantSpellcasting.id` is required (MODEL-023, MODEL-031). Migration: give every entry a slug that is unique across the character's entries.
  - `GrantSpellcasting.slots` has rank 0 only on a prepared entry (`grant_spellcasting.rank_zero_needs_prepared`, MODEL-023). Migration: remove those slots from entries of another kind.
- Existing values with a changed or newly defined meaning:
  - An unset `GrantSpellcasting.attribute` means Charisma on an innate entry. On any other entry it still means the class key attribute (MODEL-023). Migration: set `attribute` on an innate entry that uses another one.
  - A class's `SPELL_ATTACK` and `SPELL_DC` proficiencies carry no key, because they also apply to innate spells. Migration: remove the key from them (MODEL-023).
  - `SpellSlots.rank` 0 is the number of cantrips a prepared caster prepares each day (MODEL-023).
  - A cantrip has `SpellBody.rank` 1, and a choice asks for cantrips with `spell.cantrip` (MODEL-066, MODEL-067). Migration: set cantrips to rank 1, replace `maxLevel: 0` with `spell.cantrip: true`, and add `spell.cantrip: false` to choices of ranked spells.
  - The focus pool is worked out from the spells of the focus entries and is not a `Resource` (MODEL-023). Migration: remove the resource and grant an entry of kind `SPELLCASTING_KIND_FOCUS`.
  - A `GrantEntity` of a spell puts it in no spellcasting entry. Migration: grant the spells of a subclass with `GrantSpells` (MODEL-064).
  - `SpellBody.cantrip` follows the printed heading, not the cantrip trait ([RULING-073](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-073)), and `SpellBody.traditions` holds the traditions the entry prints, except that a starship station spell has none ([RULING-074](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-074)) (MODEL-067).
- New effects: `GrantSpells` adds spells, picks or slots to a spellcasting entry that any entity grants (MODEL-064), and `ModifySpellcasting` sets the tradition of entries or gives them the class's spell statistics (MODEL-065).
- `GrantSpellcasting` has `traditionChoice`, for a tradition the player picks, and `recharge`, for slots that don't return daily (MODEL-023).
- `ChoiceFilter` has `spell` (`SpellFilter`), `notTraditionOf` and `anyOf`, for choices of cantrips, of spells on an entry's tradition list, of spells already picked and of a spell with its rank (MODEL-066).
- `DeityBody.spells` lists the spells a deity gives (MODEL-067).
- The reference closure (MODEL-018) has the key `spellId` and the trait lists `SpellGrant.removeTraits` and `SpellcastingMatch.featTraits`. The new local slugs are `traditionChoice`, `replacesChoice`, `entryId` and `entryIds` (MODEL-001, MODEL-028).

## 0.10.1

PATCH: comments, annotations and docs say more exactly when an item's effects apply, what a grenade is and how penalties are written. No change to the wire or JSON format, or to validation. A consumer that computes effects should check its reading of a stowed or invested item.

- An item is stowed when it is in a slot of kind `SLOT_KIND_STORAGE`, of an item or of the body, or in, installed in or built into a stowed item. Its state stays `ITEM_STATE_CARRIED`, and an item can be carried without being stowed (MODEL-062, [RULING-021](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-021)).
- Of a stowed item only the `ACTIVATION_PASSIVE` effects apply, and not even those at any depth in an extradimensional space of an item, such as a null-space holster. `ACTIVATION_TOGGLED` and `ACTIVATION_WHILE_EQUIPPED` effects don't apply while the item is stowed or at `ITEM_STATE_ELSEWHERE`.
- `ACTIVATION_WHILE_INVESTED` needs the item invested and worn, held, wielded or implanted. An `ACTIVATION_TOGGLED` effect of an item with the invested trait needs the same, besides its toggle being on. In the data, such an item whose printed usage is worn or held has a gear term for that usage in the `when` of both kinds of effect, except in a `GrantSlot`, a `GrantHands` or a `ModifyItem` with `grade`, whose `when` can't read gear (MODEL-058, MODEL-060, MODEL-062).
- Data uses `ACTIVATION_WHILE_INVESTED` for each benefit that needs the item invested, except a toggled one. The mundane benefits of such an item need no investiture, and their `ACTIVATION_PASSIVE` and other `ACTIVATION_WHILE_*` effects apply whether or not it is invested (MODEL-062).
- `TERM_KIND_TOGGLE_ACTIVE` reads the toggle itself, so it holds while the toggle is on, whether or not the toggled effect applies (MODEL-062).
- An item that is still marked `invested` counts toward `ProgressionBody.investedLimit` in any state, so while it is stowed or at `ITEM_STATE_ELSEWHERE` too. `GrantEntity.invested` stays set until the player clears it (MODEL-057, MODEL-062).
- What is in, installed in or built into an item at `ITEM_STATE_ELSEWHERE` is elsewhere too, so none of its effects apply (MODEL-057, MODEL-062).
- An item is a grenade when it has the `grenade` trait (MODEL-053).
- `ArmorStats.checkPenalty`, `ArmorStats.speedPenalty` and `ShieldStats.speedPenalty` hold the printed penalty as a positive number, before other changes (MODEL-054).
- `strengthRequirement` of `ArmorStats` and `ArmorChange` is the Strength modifier at which the armor gives no check penalty and its Speed penalty is 5 feet less, not one that avoids both penalties (MODEL-054).
- A `toggleId` is unique within one `effects` list, and the same id in two of an item's and its variants' lists is the same toggle, so it stays on when the grade changes (MODEL-054). The data repository has to check that it is unique (MODEL-012).

## 0.10.0

MINOR: gear for level-1 characters. The new fields are additive on the wire and in JSON, but this release tightens validation (0.x, `docs/versioning.md`) for existing items (first item), and a consumer reads some existing values differently (second item).

- Tightened:
  - `WeaponStats.upgradeSlots` and `ArmorStats.upgradeSlots` can't be above 0 on an item that has `shield`, because a shield has no upgrade slots at any grade (`item_body.shield_upgrade_slot`, MODEL-056). Migration: remove the field or set it to 0.
  - `ItemBody.variants` lists each grade once (`item_body.variant_grades_unique`, MODEL-054). Migration: merge the variants that have the same grade into one.
- Existing values with a changed or newly defined meaning:
  - `ACTIVATION_WHILE_EQUIPPED` also holds while the item is implanted. An item's `ACTIVATION_PASSIVE` effects apply in every state but `ITEM_STATE_ELSEWHERE`, and of a granted item's effects only passive ones can meet a prerequisite, except one that depends on the character's gear or whose own text says it can't.
  - A modifier on `SELECTOR_TARGET_UNARMED` applies to both the attack and the damage of unarmed Strikes. `SELECTOR_TARGET_STRIKE_DAMAGE` doesn't reach area attacks.
  - `SELECTOR_TARGET_UNARMORED` modifiers apply while no armor counts for AC, and while the armor that counts for AC is in the unarmored category, such as a flight suit.
  - `TERM_KIND_ARMOR_CATEGORY` outside an attack reads the category of the armor that counts for AC, and unarmored when none does. In a prerequisite it leaves the pick standing, flagged as unverified.
  - A `Price` of 0 is normally free.
  - `ItemBody.variants` lists every grade the item's entry prints, the lowest included, each grade once. An item whose grade isn't given has the lowest one listed; else its `baseGrade`, when set; else commercial for a weapon, armor or shield, and none for any other item.
  - `Trait.value` has a fixed form for the traits the builder reads, so a distance is whole feet without a unit (`20`). `docs/model.md`, "Trait values", lists them.
- `WeaponMatch`, `ArmorMatch` and `ItemMatch` pick items by what they are: category, traits, range, group, damage type, kind, grade, level, Bulk, price or id (MODEL-051).
- `Selector.weapon` and `Selector.armor` narrow proficiency, Strike and area DC selectors, and the targets `STARTING_WEALTH`, `BULK_LIMIT`, `CONTAINER_IGNORED_BULK`, `AUGMENTATION_LIMIT` and `AREA_DC` exist (MODEL-052).
- `WeaponStats` has `modes`, `area` (`AreaStats`) and `launches`, for weapons used in several ways, area attacks and grenade launchers (MODEL-053).
- `ItemVariant` can set the statistics, Bulk, effects, slots, built-in parts and traits a grade prints. `ArmorStats.exclusive` and `allowedBeside` describe armor that can't be taken off, `ShieldStats` has a Speed penalty and the AC bonus while taking cover, and `Price.notForSale` marks an item that can't be bought (MODEL-054).
- `ItemBody` has `slots` (`Slot`), `builtIn` parts, `installsInto` and `installHost` for upgrades, and fields for augmentations, containers, item sets, base items and conditional Strikes. A shield can't have an upgrade slot, at any grade (MODEL-055, MODEL-056). Counts, sizes and numbers of actions in the new fields have lower bounds, which the specs of MODEL-051 to MODEL-060 state.
- `GrantEntity` says how the character has a granted item: its state, grade, place, charge, and whether it is invested, separate or exempt from the implant limit. `WeaponConfig` names the choices that set a granted weapon's damage type, group and traits, and `ChoiceOption.trait` the trait an option gives (MODEL-057).
- `ChoiceFilter.item`, `owned` and `minRank` filter picks of items (MODEL-057).
- New effects: `GrantSlot` (MODEL-058), `ModifyItem` (MODEL-059), `WeaponFamiliarity`, `ArmorFamiliarity`, `MirrorProficiency`, `GrantHands`, `SetSize` and `ArmorStrength` (MODEL-060).
- `AncestryBody.hands`, `ProgressionBody.implantLimit`, `investedLimit` and `unarmedAttackIds`, and `VariantBody.removesItemBonuses` (MODEL-061).
- `TERM_KIND_GEAR` and `TERM_KIND_SIZE`, the refs `REF_KIND_HANDS`, `REF_KIND_FREE_HANDS`, `REF_KIND_WEAPON_DICE`, `REF_KIND_TRACKING` and `REF_KIND_RESILIENCE`, and `ACTIVATION_WHILE_HELD` (MODEL-062).
- The reference closure (MODEL-018) has the keys `groupIds`, `damageTypeIds`, `itemIds`, `itemId`, `hasInstalledIds`, `baseItemId` and `unarmedAttackIds`, and the trait lists of the new messages.
- A level-1 gear example, `test/fixtures/valid/l1-gear/bundle.yaml` (MODEL-063).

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
