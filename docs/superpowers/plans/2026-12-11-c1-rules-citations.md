# Rules citations in the schema (C1, sf2e-schema) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every top-level proto declaration that encodes a Starfinder 2e rule cites its book headings in a `rules` annotation option; rule-shaped declarations with no source carry a `modelling_choice` annotation; the rest are named plumbing. MODEL-033 enforces it.

**Architecture:** Custom options defined in `proto/sf2e/v1/annotation.proto` carry the citations from the table below. A test in `test/model.test.ts` reads them from the descriptors embedded in `gen/ts` and checks coverage, the allowlist, the citation form, and that no comment carries a citation.

**Spec:** `docs/superpowers/specs/2026-12-11-c1-rules-citations-design.md`. Living spec: `docs/specs/data-model.md` (MODEL-033).

## Global Constraints

- Source of truth is the printed book in the `Starfinder PDFs/` folder beside the repo checkouts. Re-read each heading on the PDF before writing it (`pdftotext -layout -f N -l M` into a scratch directory outside the repo; PDF page = printed page + 1). No errata exists in that folder.
- A citation has only the book title and printed headings. No pages, no glosses.
- `bun scripts/repo-guard.mjs` before every commit; one commit per theme; commits unsigned with `Co-Authored-By` trailer.
- Run `buf format -w` after editing protos. Local test reruns use `SKIP_BUF_GENERATE=1`; `bun run generate` needs the network (remote Buf plugin) and runs once from the main session.
- A new proto file and extensions: MINOR, with a `CHANGELOG.md` entry and no version bump.

## Tasks

- [ ] **Task 1: design and plan.** This document and the design doc. Commit.
- [ ] **Task 2: MODEL-033 spec and failing test.** Add MODEL-033 to `docs/specs/data-model.md`. Extract the proto-file listing in the MODEL-025 test into a shared helper. Write the test over the generated descriptors (coverage with an exact-name plumbing allowlist from the table's PLUMBING rows, stale allowlist names fail, at least one annotation on each top-level declaration, book and heading checks on every citation, no page or line reference, non-empty modelling choices, no citation in a comment). Each check fails on an inline fixture or a temporary mutation. Commit with the protos and `gen/`.
- [ ] **Task 3: CLAUDE.md.** Citation rule under Schema rules; PDF path under Hard rules. Commit.
- [ ] **Task 4: protos.** Add `annotation.proto`, then apply the table as options, file by file, verifying each citation on the PDF. `buf format -w`. The MODEL-033 test passes. Existing comment defects: `Price.upb` "Universal Polymer Bonds" becomes "Universal Polymer Base"; `Attribute` "ability scores" becomes "attributes"; `WeaponStats.magazine` and `expend` say ammunition, not rounds, and `range` is checked against the book; `FeatCategory`'s comment states that ARCHETYPE is derived.
- [ ] **Task 5: generate and commit.** From the main session: `bun run generate`, commit protos and `gen/`.
- [ ] **Task 6: living specs and audit.** `bun run spec:check`, the `spec-gap-audit` skill, `bun scripts/repo-guard.mjs`, `legal-check`, `bun run lint`, `bun run typecheck`, `bun run test`.

## Citation table

`PC ›` is a `rules` annotation with book `Starfinder Player Core` and the headings that follow; `GM ›` is the same for `Starfinder GM Core`. Several lines in a cell are several annotations. Class: CITE has a source; MODELLING is rule-shaped with no source (`modelling_choice` text); PLUMBING needs no annotation and is in the test's allowlist. "On X" notes are field- or enum-value-level options. Pages are printed folios for checking only; they never go in a citation.

### common.proto

| Declaration | Class | Rules | Field and value notes | Pages |
|---|---|---|---|---|
| Attribute | CITE | PC › Introduction › Character Creation › The Six Attribute Modifiers | Six values. Comment says "attributes", not "ability scores". | 19 |
| ProficiencyRank | CITE | PC › Playing the Game › Checks › Step 1: Roll d20 › Bonuses | Five ranks; bonus is level plus 0/2/4/6/8. UNSPECIFIED is plumbing. | 392 |
| BonusType | CITE | PC › Playing the Game › Checks › Step 1: Roll d20 › Bonuses<br>PC › Playing the Game › Checks › Step 1: Roll d20 › Penalties | `modelling_choice` on BONUS_TYPE_UNTYPED: the book has untyped penalties only; the value serves untyped penalties and flat adjustments. No PROFICIENCY value (ProficiencyRank covers it). GM Core's Automatic Bonus Progression adds a potency type, not modelled. | 392-393 |
| Rarity | CITE | PC › Introduction › Key Terms › Rarity | Four values. | 11 |
| Size | CITE | PC › Playing the Game › Movement › Size, Space, and Reach | Six values. | 413 |
| FeatCategory | CITE | PC › Introduction › Key Terms › Feat<br>PC › Feats › General Feats<br>PC › Classes › Archetypes | `modelling_choice` on FEAT_CATEGORY_ARCHETYPE: Player Core calls them archetype class feats taken in place of class feats; a separate category exists only under GM Core Free Archetype. Skill feats are a subcategory of general feats, kept separate here. | 10, 100, 174, 211 |
| EntityKind | PLUMBING | | | |
| WeaponCategory | CITE | PC › Equipment › Weapons › Weapon Categories<br>PC › Equipment › Weapons › Unarmed Attacks | `modelling_choice` on WEAPON_CATEGORY_UNARMED: simple, martial and advanced are weapon categories; unarmed attacks are a separate proficiency (the book says they aren't weapons). | 262, 253 |
| ArmorCategory | CITE | PC › Equipment › Armor › Armor Statistics › Category | Four values. | 245 |
| ItemGrade | CITE | PC › Equipment › Improving Equipment › Grades of Equipment | Seven grades in order. Only armor, weapons, shields and items that list grades have them. | 236 |
| ActionKind | CITE | PC › Playing the Game › Actions<br>PC › Introduction › Format of Rules › Understanding Actions | RANGE comes from class text and skill actions: PC › Classes › Envoy › Class Features › Envoy Directives › Get 'Em! ACTIVITY: PC › Playing the Game › Actions › Activities › Exploration and Downtime Activities. | 406, 15, 104 |
| ActionCost | CITE | PC › Playing the Game › Actions<br>PC › Introduction › Format of Rules › Understanding Actions | `actions`, `max_actions` as ActionKind. `activity_text`: Exploration and Downtime Activities. Three actions and one reaction regained each turn. | 406, 15 |
| Price | CITE | PC › Equipment › Price<br>PC › Equipment › Credits and Currency | `credits`: Price and Credits and Currency. `upb`: PC › Equipment › Universal Polymer Base (UPB); "Price in Universal Polymer Base". `modelling_choice` on `upb`: credits are the usual price; UPBs are a currency in many settlements and can replace credits when crafting. Price "-" (cannot be purchased) and 0 (free) are not modelled. | 233-234 |
| BulkKind | CITE | PC › Equipment › Carrying and Using Items › Bulk | Three kinds (number, L, negligible). | 234 |
| Bulk | CITE | PC › Equipment › Carrying and Using Items › Bulk | As BulkKind; `value` is an integer. | 234 |
| Trait | CITE | PC › Introduction › Key Terms › Trait<br>PC › Equipment › Weapons › Weapon Traits | `value` is free text; valued traits such as "thrown 10 ft.". | 11, 255 |
| Provenance | PLUMBING | | | |

### effect.proto

| Declaration | Class | Rules | Field and value notes | Pages |
|---|---|---|---|---|
| Activation | CITE | PC › Equipment › Magic Items › Investing Magic Items<br>PC › Equipment › Magic Items<br>PC › Equipment › Weapon Upgrades<br>PC › Equipment › Armor Upgrades<br>PC › Equipment › Items and Sizes › Wielding Items | INVESTED: Investing Magic Items. PASSIVE: Equipment › Magic Items. WHILE_WIELDED: Weapon Upgrades and Wielding Items. WHILE_EQUIPPED: Armor Upgrades and Wielding Items. `modelling_choice` TOGGLED has no source (no stance or toggle rule in a core book). `modelling_choice` WHILE_EQUIPPED merges worn, held and carried, which the book distinguishes. | 282, 272, 268, 235 |
| TraitsMatch | MODELLING | | `modelling_choice` ANY and ALL are this schema's way to combine trait filters; the book has no such rule. | |
| OnRedundant | CITE | PC › Introduction › Character Creation › Step 7: Record Class Details<br>PC › Ancestries & Backgrounds › Backgrounds | CHOOSE_SKILL applies to skills at 1st level only; no general rule. `modelling_choice` on ON_REDUNDANT_NONE (no source). | 21, 92 |
| Recharge | CITE | PC › Introduction › Format of Rules › Reading Rules<br>PC › Equipment › Magic Items › Activating Items › Limited Activations<br>PC › Spells › Focus Spells<br>PC › Spells › Innate Spells | `modelling_choice` the enum is a subset of the book's frequencies (the book also has per round, per minute, per hour and per session, e.g. Hero Points); RECHARGE_NEVER has no source. TEN_MINUTES is the Refocus rule (restores 1 Focus Point, not a full reset). | 16, 282, 296, 297 |
| SpellcastingKind | CITE | PC › Spells › Spell Slots › Prepared Spells<br>PC › Spells › Spell Slots › Spontaneous Spells<br>PC › Spells › Innate Spells<br>PC › Spells › Focus Spells | `modelling_choice` FOCUS is a source pool, not a preparation method, kept here for convenience. | 295, 296, 297 |
| Effect | PLUMBING | | | |
| Modifier | CITE | PC › Playing the Game › Checks › Step 1: Roll d20 › Bonuses<br>PC › Playing the Game › Checks › Step 1: Roll d20 › Penalties | Typed stacking: same-type bonuses use only the highest. | 392-393 |
| Note | PLUMBING | | | |
| GrantEntity | PLUMBING | | | |
| EntityIdList | PLUMBING | | | |
| ChoiceSet | PLUMBING | | `allow_lore_topic`: PC › Skills › Skills › Lore (Int) (each subcategory counts as its own skill; the GM decides). | 200, 92 |
| ChoiceFilter | CITE | PC › Introduction › Key Terms › Rarity<br>PC › Introduction › Key Terms › Trait<br>PC › Spells › Magical Traditions<br>PC › Ancestries & Backgrounds › Ancestry Entries › Ancestry Feats | `rarity`: Rarity. `traits`: Trait. `tradition_id`: Magical Traditions. `max_level`: Ancestry Feats. `modelling_choice` on `traits_match`. `matches_choice` and `kind` are plumbing. | 11, 41, 297 |
| GrantProficiency | CITE | PC › Playing the Game › Checks › Step 1: Roll d20 › Bonuses<br>PC › Introduction › Key Terms › Proficiency | `rank` only; `selector` is plumbing; `on_redundant` see OnRedundant. | 392, 11 |
| AttributeChoice | CITE | PC › Introduction › Character Creation › Attribute Modifier Overview | A boost source applies to a specific attribute modifier, one in a limited list, or is a free boost. | 23 |
| AttributeBoosts | CITE | PC › Introduction › Character Creation › Attribute Modifier Overview<br>PC › Introduction › Character Creation › Step 6: Finish Attribute Modifiers | `fixed`, `free_count`, `choose_one_of`: Attribute Boosts. `flaws`: Attribute Flaws. Overview is its own box, not under The Six Attribute Modifiers. | 23, 21 |
| SetSpeed | CITE | PC › Playing the Game › Movement › Movement Types › Speed<br>PC › Ancestries & Backgrounds › Ancestry Entries › Speed | Penalties cannot reduce Speed below 5 feet. | 412, 41 |
| GrantSense | CITE | PC › Playing the Game › Perception and Detection › Senses<br>PC › Playing the Game › Perception and Detection › Special Senses | `range`: PC › Playing the Game › Perception and Detection › Special Senses › Scent (the book gives no range for darkvision or low-light vision). `modelling_choice` on `range`: used for ranged senses such as limited telepathy. | 424, 425 |
| GrantLanguage | CITE | PC › Ancestries & Backgrounds › Languages<br>PC › Ancestries & Backgrounds › Ancestry Entries › Languages | `choice_count` over Intelligence: additional languages equal to the Intelligence modifier. | 97, 41 |
| Resource | MODELLING | | `modelling_choice` a generic tracked resource with a maximum and a recharge is this schema's abstraction; the book gives each frequency in the feat or feature that uses it (Reading Rules, Frequency). | 16, 296 |
| DamageAdjustment | CITE | PC › Playing the Game › Immunity, Weakness, and Resistance | Weakness and resistance; the highest resistance applies. | 400 |
| Immunity | CITE | PC › Playing the Game › Immunity, Weakness, and Resistance | Immunity covers damage, conditions and trait effects. | 400 |
| SpellSlots | CITE | PC › Spells › Spell Slots | `rank` 1 to 10; per-class counts come from each class's spellcasting advancement table. | 295 |
| GrantSpellcasting | CITE | PC › Spells › Spell Slots<br>PC › Spells › Magical Traditions<br>PC › Spells › Innate Spells<br>PC › Spells › Focus Spells | `kind` as SpellcastingKind. `tradition_id`: Magical Traditions (the magical trait means no tradition). `attribute`: PC › Classes › Reading Class Entries › Key Attribute, and Innate Spells (Charisma). `spell_ids`, `choice_ids`, `id`, `slots` are plumbing. | 295-297, 99 |
| GrantFeatSlot | CITE | PC › Introduction › Leveling Up › Leveling-Up Checklist<br>PC › Classes › Reading Class Entries › Class Features › Class Feats | `level` comes from each class advancement table. `category` ARCHETYPE: GM › Building Games › Variant Rules › Free Archetype, and PC › Classes › Archetypes. | 29, 100, 84, 174 |

### expr.proto

All PLUMBING: RefKind, Operator, Expr, Ref, Op, LevelTable, LevelTableEntry. (`LevelTable.min_level` carries no game bound.)

### selector.proto

| Declaration | Class | Rules | Field and value notes | Pages |
|---|---|---|---|---|
| SelectorTarget | CITE | PC › Playing the Game › Checks › Defenses › Saving Throws<br>PC › Playing the Game › Checks › Defenses › Armor Class<br>PC › Playing the Game › Checks › Perception<br>PC › Introduction › Character Creation › Step 9: Calculate Modifiers<br>PC › Classes › Reading Class Entries › Initial Proficiencies<br>PC › Equipment › Weapons › Unarmed Attacks<br>PC › Equipment › Armor › Armor Statistics › Category<br>PC › Conditions Appendix › Frightened | Per value: SAVE: Defenses › Saving Throws. PERCEPTION, SKILL: Skills › Key Attribute and Step 9. AC: Defenses › Armor Class. CLASS_DC: Step 10: Finishing Details › Class DC. STRIKE_ATTACK: Checks › Attack Rolls. STRIKE_DAMAGE: Playing the Game › Damage Rolls. SPELL_ATTACK, SPELL_DC: Checks › Spell Attack Rolls and Spell DC. SPEED: Movement › Movement Types. HP_MAX: Step 7: Record Class Details. INITIATIVE: Encounter Mode › Step 1: Roll Initiative. WEAPON_PROFICIENCY, UNARMED, ARMOR_PROFICIENCY, UNARMORED: Initial Proficiencies, Unarmed Attacks, Armor Statistics › Category. ALL_CHECKS: Conditions Appendix › Frightened. `modelling_choice` ATTRIBUTE_CHECK, ALL_SAVES, ALL_SKILLS (aggregate targets for effects such as "status bonus to all saves"). | 396, 395, 24-25, 185, 394-395, 398, 412, 427, 100, 253, 245, 437 |
| Selector | PLUMBING | | `key` narrows a target. | |

### item.proto

| Declaration | Class | Rules | Field and value notes | Pages |
|---|---|---|---|---|
| WeaponDamage | CITE | PC › Equipment › Weapons › Weapon Statistics › Damage<br>PC › Equipment › Weapons › Damage Dice<br>PC › Playing the Game › Damage Types | Dice d4 to d12; damage types from Damage Types. | 254-255, 400 |
| WeaponStats | CITE | PC › Equipment › Weapons › Weapon Statistics › Range<br>PC › Equipment › Weapons › Weapon Statistics › Reload<br>PC › Equipment › Weapons › Weapon Statistics › Magazine<br>PC › Equipment › Weapons › Weapon Statistics › Expend<br>PC › Equipment › Weapons › Weapon Statistics › Upgrades<br>PC › Equipment › Weapons › Weapon Statistics › Group | `upgrade_slots`: also PC › Equipment › Weapon Upgrades. `group`: also PC › Equipment › Weapons › Critical Specialization Effects. Comments say ammunition, not rounds; check `range` against the book. Weapon tables are data, not the rule. | 254-255, 272, 258 |
| ArmorStats | CITE | PC › Equipment › Armor › Armor Statistics › AC Bonus<br>PC › Equipment › Armor › Armor Statistics › Dexterity Modifier Cap (Dex Cap)<br>PC › Equipment › Armor › Armor Statistics › Check Penalty<br>PC › Equipment › Armor › Armor Statistics › Speed Penalty<br>PC › Equipment › Armor › Armor Statistics › Strength<br>PC › Equipment › Armor › Armor Statistics › Upgrades | `upgrade_slots`: also PC › Equipment › Armor Upgrades. The Dex Cap heading is printed with its parenthesis. | 245, 268 |
| ShieldStats | CITE | PC › Equipment › Shields › Shield Statistics › AC Bonus<br>PC › Equipment › Shields › Shield Statistics › Hardness<br>PC › Equipment › Shields › Shield Statistics › HP (BT)<br>PC › Equipment › Item Damage | `broken_threshold`: Item Damage, listed with HP in the book column "HP (BT)". | 250, 236 |
| ItemVariant | CITE | PC › Equipment › Improving Equipment › Grades of Equipment | Each grade is an improved version with its own level and Price. | 236 |
| ItemBody | CITE | PC › Equipment › Item Level<br>PC › Equipment › Price<br>PC › Equipment › Carrying and Using Items › Bulk<br>PC › Equipment › Items and Sizes › Wielding Items<br>PC › Equipment › Weapons › Weapon Statistics › Hands | `level`: an item with no listed level is level 0. `hands`: Wielding Items and Weapon Statistics › Hands. `modelling_choice` on `usage` (a free string, a stat-line label such as "worn" or "held in 1 hand"). `weapon`, `armor`, `shield`, `variants`: see their rows. | 233-235 |

### override.proto, predicate.proto, entity.proto, source.proto, text.proto, bundle.proto

All PLUMBING: OverrideOp, Override; TermKind, CompareOp, Predicate, PredicateList, Term, Compare; Automation, Entity; SourceKind, License, Source, SourceRelease, ReleaseRef; TextOrigin, TextBlock; ReleaseBundle, Manifest, ManifestSource, ManifestRelease. (TermKind's weapon group, weapon category and armor category terms use the WeaponCategory, ArmorCategory and WeaponStats citations.)

### bodies.proto

| Declaration | Class | Rules | Field and value notes | Pages |
|---|---|---|---|---|
| AncestryBody | CITE | PC › Ancestries & Backgrounds › Ancestry Entries › Hit Points<br>PC › Ancestries & Backgrounds › Ancestry Entries › Size | `size` values: Movement › Size, Space, and Reach. Speed, boosts and languages are effects. | 41, 413 |
| HeritageBody | CITE | PC › Ancestries & Backgrounds › Ancestry Entries › Heritages<br>PC › Ancestries & Backgrounds › Versatile Heritages › Playing a Versatile Heritage | `modelling_choice` an empty `ancestry_id` means a versatile heritage with no restriction; the book says versatile heritages are open to nearly any ancestry and may list restrictions. | 41, 82 |
| BackgroundBody | CITE | PC › Ancestries & Backgrounds › Backgrounds | Empty message; effects carry the rule. | 92 |
| ClassAdvancement | CITE | PC › Classes › Reading Class Entries › Advancement Table | | 100 |
| SubclassSlot | MODELLING | | `modelling_choice` the book has no "subclass" term; this generalises each class's pick (Envoy Leadership Style, Mystic Connection, Operative's Specialization, Soldier Fighting Style, Witchwarper Paradox). Solarian has no pick. Each class entity cites its own rule. | 104-164 |
| ClassBody | CITE | PC › Classes › Reading Class Entries › Key Attribute<br>PC › Classes › Reading Class Entries › Hit Points<br>PC › Classes › Reading Class Entries › Initial Proficiencies<br>PC › Classes › Reading Class Entries › Advancement Table | `key_attributes` is plural (Witchwarper picks Intelligence or Charisma). `additional_skills`: Initial Proficiencies. `subclass_slots`: see SubclassSlot. | 99-100, 103 |
| SubclassBody | PLUMBING | | | |
| ClassFeatureBody | CITE | PC › Classes › Reading Class Entries › Class Features | | 100 |
| FeatBody | CITE | PC › Introduction › Format of Rules › Reading Rules<br>PC › Introduction › Format of Rules › Understanding Actions<br>PC › Playing the Game › Actions | `level`, `prerequisites`, `prerequisites_text`, `frequency`, `trigger`, `requirements`: Reading Rules. `repeatable`: the Special line. `action_cost`: Actions. `category`: see FeatCategory. | 15-16, 406 |
| SkillBody | CITE | PC › Skills › Key Attribute<br>PC › Skills › Skills › Lore (Int) | `attribute`: Key Attribute. `is_lore_template`: Lore (key attribute Intelligence). | 183, 200 |
| ConditionBody | CITE | PC › Conditions Appendix › Condition Values<br>PC › Conditions Appendix › Overriding Conditions | `has_value`: Condition Values. `overrides`: Overriding Conditions. `modelling_choice` on `max_value`: only Dying has a maximum; the schema generalises it. Each condition entity cites its own entry. | 435-438 |
| TraitBody | CITE | PC › Introduction › Key Terms › Trait | | 11 |
| FeatSlot | CITE | PC › Classes › Reading Class Entries › Class Features › Class Feats<br>PC › Classes › Reading Class Entries › Class Features › Skill Feats<br>PC › Classes › Reading Class Entries › Class Features › General Feats<br>PC › Classes › Reading Class Entries › Class Features › Ancestry Feats | Skill feats at 2nd and every 2 levels; general at 3rd and every 4; ancestry at 1st, 5th, 9th, 13th, 17th. Per-class values live in each advancement table. | 100, 41 |
| MaxRankAtLevel | CITE | PC › Classes › Reading Class Entries › Class Features › Skill Increases | Master at 7th, legendary at 15th at the earliest. | 100 |
| ProgressionBody | CITE | PC › Introduction › Character Creation › Attribute Modifier Overview<br>PC › Introduction › Character Creation › Alternate Ancestry Boosts<br>PC › Introduction › Character Creation › Step 8: Buy Equipment<br>PC › Introduction › Leveling Up | `level1_free_boosts` (4): Attribute Modifier Overview. `alternate_ancestry_free_boosts` (2): Alternate Ancestry Boosts. `starting_wealth` (150 credits): Step 8. `boost_levels`, `boosts_per_level`: Leveling Up. `feat_slots`, `skill_increase_levels`, `max_rank_by_level`: see FeatSlot and MaxRankAtLevel. | 23-24, 29, 100 |
| VariantBody | CITE | GM › Building Games › Variant Rules | Empty message; each variant entity cites its own entry. | GM 82 |
| SpellBody | CITE | PC › Spells › Spell Slots<br>PC › Spells › Cantrips<br>PC › Spells › Magical Traditions | `rank` 1 to 10; `traditions` empty for the magical trait. `cast`: see ActionCost. | 295-297 |
| LanguageBody | CITE | PC › Ancestries & Backgrounds › Languages | | 97 |
| SenseBody | CITE | PC › Playing the Game › Perception and Detection › Senses<br>PC › Playing the Game › Perception and Detection › Special Senses | | 424-425 |
| MovementBody | CITE | PC › Playing the Game › Movement › Movement Types | | 412 |
| DamageTypeBody | CITE | PC › Playing the Game › Damage Types | | 400 |
| WeaponGroupBody | CITE | PC › Equipment › Weapons › Critical Specialization Effects | | 258 |
| TraditionBody | CITE | PC › Spells › Magical Traditions | Arcane, divine, occult, primal. | 297 |

### Counts

CITE 60, PLUMBING 37, MODELLING 3: 100 top-level declarations. The test's plumbing allowlist is the 37 PLUMBING names above.
