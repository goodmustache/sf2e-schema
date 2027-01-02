# Data model semantics

This is the normative description of how the S1 core model behaves. The messages live in `proto/sf2e/v1/`. Authored data is YAML in the proto3 JSON mapping (lowerCamelCase fields, prefixed enum names), and is published as one `ReleaseBundle` per source release. The requirements are in [specs/data-model.md](specs/data-model.md).

[telescope's `docs/rulings.md`](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md) is the project's single record of rulings against the official rules. Where the books are silent, ambiguous or conflicting, or where we deviate on purpose, the ruling goes there. When this repo's work makes or depends on a ruling, add or update its entry there, in a telescope PR. A `modelling_choice` annotation that implements a ruling ends with `(RULING-NNN)`.

Rule sources are options in the generated descriptors (MODEL-033), so an app can show them: read them with `getOption` from `@bufbuild/protobuf` and the `*_annotations` extensions. All four extensions use number 50000, from the range kept for an organization's own use. Never change it: a reader built against the old number would silently find no annotations.

## Release order

Releases apply in a total, deterministic order built in two parts. It reads the relation fields on `Source` (MODEL-049):

| Field      | Meaning                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| `core`     | The source every selection includes (Player Core). Every other source implicitly requires it.           |
| `requires` | Source ids this source depends on, beyond the core source.                                              |
| `amends`   | The one source this errata or FAQ corrects. Set exactly for `SOURCE_KIND_ERRATA` and `SOURCE_KIND_FAQ`. |
| `revises`  | Source ids this remaster replaces, entity by entity.                                                    |

**Hard constraints.** A release always applies after every release it supersedes (its `supersedes` list of `ReleaseRef`s), directly or transitively, whatever their dates or kinds. `supersedes` names releases of the same source, or of the errata and FAQs that amend it, so a later printing that incorporates an errata applies after it. A release also applies after the releases, dated on or before it, of each source it requires (the core source included), amends or revises, directly or transitively. So an errata dated 2025 applies after its book's 2024 printing, and a 2027 printing that supersedes the errata applies after the errata, with no cycle. When a same-date relation edge and a `supersedes` path disagree, `supersedes` wins and the relation edge is dropped. A cycle in `supersedes` is invalid data (an S2 validator check); a cycle within the relation edges alone is a relation problem, and its edges don't order releases.

**Tie-break among the rest.** Repeatedly apply, out of the releases whose constraints are all met, the smallest by these keys, compared in turn until one differs:

1. **`releaseDate`**, ascending. Dates are `YYYY-MM-DD`, so string order is date order.
2. **Kind rank** of the release's source: `SOURCE_KIND_RULEBOOK`, `SOURCE_KIND_ADVENTURE`, `SOURCE_KIND_SCENARIO`, `SOURCE_KIND_GUIDE`, then `SOURCE_KIND_ERRATA`, then `SOURCE_KIND_FAQ`. So on one date, content sources apply first, then errata, then FAQs.
3. **`source.id`**, ascending (plain string comparison).

This is a topological sort by those constraints with those keys as the tie-break. For example, a same-date rulebook printing that supersedes a FAQ amending it applies after the FAQ, even though rulebooks normally sort first.

**Composition.** Sources are additive; errata, remasters and declared dependencies are the only ways one source changes or needs another ([RULING-026](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-026)). Release order alone never decides between unrelated sources. An entity's owner is the source of its latest define, and a removed entity keeps its owner:

- A define by a later release of the owner's source replaces the entity.
- A define by a source that revises the owner's source, directly or transitively, replaces the entity and continues its history.
- Any other define of the same id is a collision: the entity stays as it was.
- An override (REPLACE, PATCH or REMOVE) doesn't change the owner. It applies only to an entity owned by its own source, the source it amends, or a source it revises, directly or transitively. So an errata and a FAQ that amend one book both apply to its entities, and an errata of a revised source doesn't overwrite the remaster's entity.

**Relation checks.** Protovalidate checks each `Source` on its own: `amends` is set exactly for errata and FAQs, and the ids in `requires`, `amends` and `revises` follow the source-id pattern, unique within each list. The rest needs the whole catalog, so sf2e-data rejects it at publish and consumers report it: at most one core source; `requires`, `amends` and `revises` naming catalog sources other than the source itself; the core source declaring none of them; no cycle across those relations; every release of a source carrying the same relation fields; and `supersedes` naming only the releases above. Collisions and out-of-scope overrides are catalog checks too.

## Stacking

> There are three other types of bonus that frequently appear: circumstance bonuses, item bonuses, and status bonuses. If you have different types of bonuses that would apply to the same roll, you'll add them all. But if you have multiple bonuses of the same type, you can use only the highest bonus on a given roll—they aren't cumulative. For instance, if you have both a proficiency bonus and an item bonus, you add both to your d20 result, but if you have two item bonuses, you add only the higher of the two.
>
> — _Starfinder Player Core_, p. 392 (ORC; text as on Archives of Nethys, which matches the book)

> Penalties work very much like bonuses. You can have circumstance penalties, status penalties, and sometimes even item penalties. Like bonuses of the same type, you take only the worst all of various penalties of a given type. However, you can apply both a bonus and a penalty of the same type on a single roll. For example, if you had a +1 status bonus from an akashic download spell but a –2 status penalty from the sickened condition, you'd apply them both to your roll—so akashic download still helps even though you're feeling unwell.
>
> Unlike bonuses, penalties can also be untyped, in which case they won't be classified as “circumstance,” “item,” or “status.” Unlike other penalties, you always add all your untyped penalties together rather than simply taking the worst one. For instance, when you use attack actions, you incur a multiple attack penalty on each attack you make on your turn after the first attack of the turn, and when you attack a target that's beyond your weapon's normal range increment, you incur a range penalty on the attack. Because these are both untyped penalties, if you make multiple attacks at a faraway target, you'd apply both the multiple attack penalty and the range penalty to your roll.
>
> — _Starfinder Player Core_, p. 392 (ORC; text as on Archives of Nethys, which matches the book)

In the model, a `Modifier` has a `bonusType` (`BONUS_TYPE_CIRCUMSTANCE`, `BONUS_TYPE_ITEM`, `BONUS_TYPE_STATUS`, `BONUS_TYPE_POTENCY` or `BONUS_TYPE_UNTYPED`) and a signed `value`:

- Typed bonuses (circumstance, item, status, potency): only the highest of each type counts. Potency comes only from the Automatic Bonus Progression variant (_Starfinder GM Core_, p. 83), which replaces item bonuses to rolls and DCs (except armor's base item bonus to AC) with it. GM Core gives no stacking rule of its own, so it follows the general rule for typed bonuses: "If you have more than one bonus of the same type, you use only the highest bonus" (_Starfinder Player Core_, p. 10).
- Typed penalties: only the worst of each type counts, and a bonus and a penalty of the same type both apply.
- Untyped penalties all add. (The rules don't define untyped bonuses beyond the proficiency bonus, which the model computes from `ProficiencyRank`; an untyped bonus in data also adds.)

The quoted penalties text keeps the book's own wording, including "the worst all of various penalties", which is a typo in print and on AoN alike.

## Overrides

An `Override` changes an entity defined in an earlier release (or earlier in the same bundle). `targetId` names the entity. Its scope (the entities of its own source, of the source it amends, or of a source it revises) is a convention the schema can't express; sf2e-data and the consumers check it (see "Composition" under "Release order").

| `op`                  | `entity` | `fieldMask` | Effect                                                                         |
| --------------------- | -------- | ----------- | ------------------------------------------------------------------------------ |
| `OVERRIDE_OP_REPLACE` | required | none        | The target is replaced by `entity`.                                            |
| `OVERRIDE_OP_PATCH`   | required | required    | Only the fields named by `fieldMask` are copied from `entity` onto the target. |
| `OVERRIDE_OP_REMOVE`  | none     | none        | The target is removed.                                                         |

`fieldMask` is a comma-separated string of paths in lowerCamelCase, for example `feat.level,traits`. `reason` and `errataRef` record why.

## Choice scope

Choice ids (`ChoiceSet.id`, `Ref.choiceId`, `Term.choiceId`, `GrantEntity.choiceId`, `GrantProficiency.choiceId`, `ChoiceFilter.matchesChoice`, `ChoicePreset.fromChoice`, `GrantFeatPool.fromChoice`, `WeaponMatch.fromChoice`, `WeaponConfig.damageTypeChoice`, `WeaponConfig.groupChoice`, `WeaponConfig.traitsChoice`, `ModifyItem.traitsChoice`, `GrantSpellcasting.choiceIds`, `GrantSpellcasting.traditionChoice`, `GrantSpells.choiceIds`, `GrantSpells.replacesChoice`, `ModifySpellcasting.traditionChoice`, `SpellFilter.traditionChoice`) are local slugs. A choice id is scoped to the entity instance that grants it, so two entities may reuse the same slug without clashing. A reference resolves against the `ChoiceSet` in the same entity, or, inside an `ItemVariant`, in that variant's own `effects`. `ChoicePreset.choiceId` is a local slug too, but names a `ChoiceSet` of the granted entity.

A `ChoiceSet` picks from one of three sources: `explicit` entity ids, a `filter` over entities, or an `optionList` of non-entity options (`ChoiceOption`: a slug `id`, a `label`, an optional `cost` of at least 1, an optional `when`, and an optional `trait` that the option adds to a weapon). A pick of an option list is the option's slug, tested with `TERM_KIND_CHOICE_OPTION`.

- **Count and budget.** `count` keeps its meaning. `budget` replaces it on an option list: each pick costs its option's `cost` (1 when unset; `cost` is used only under `budget`), a sum over the budget is illegal, and the choice is complete when the sum equals the budget, or, when `optional`, at any sum up to it (including no picks). A choice sets at most one of `count` and `budget`, and a `budget` needs an `optionList`. Solarian's "up to two traits, Reach counts as two" is a budget of 2 with Reach at cost 2 and `optional: true`.
- **Option `when`.** An option's `when` is evaluated on the character's final level-1 state, inside the consumer's prerequisite fixed point, not on the state of the entity that grants the choice; so a feat can gate options of a class feature's choice (Twin Weapons adds the agile and twin traits to Solar Weapon's list), and `when` can read picks (`TERM_KIND_CHOICE_OPTION`, `TERM_KIND_CHOICE_EQUALS`) of that entity. An option whose `when` is false is not offered, and a pick of it is illegal. A `when` with `HAS_ENTITY` or another positive term is monotone, like a prerequisite ([RULING-007](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-007)).
- **Optional.** `optional` lets a `budget` choice stay short of completion without leaving the character incomplete (see above). `optional` needs a `budget`: with `count` or neither it fails protovalidate (`choice_set.optional_needs_budget`).
- **Distinct across instances.** When an entity is granted more than once, `distinctAcrossInstances` requires each instance's picks to differ from the others' (a feat that says to select the other attack the second time).
- **Lore topics.** With `allowLoreTopic`, a pick names a Lore topic as a `{lore}` pick, a bare topic ("Spacefaring", no " Lore" suffix). `loreTopics` restricts the topics to that list; each entry is a bare topic in the same form; a `{lore}` pick matches a topic when they compare equal the way [T CHAR-004](https://github.com/goodmustache/telescope/blob/main/docs/specs/character.md) compares Lore topics (NFC, then lowercase). `loreTopics` needs `allowLoreTopic`. Empty means free text.
- **Presets.** `GrantEntity.presets` fill choices of the granted entity: a `ChoicePreset` names one of its `ChoiceSet`s by `choiceId` and supplies the picks as `picks` (entity ids, bare Lore topics or option slugs, compared like [T CHAR-004](https://github.com/goodmustache/telescope/blob/main/docs/specs/character.md) picks), as `fromChoice` (the picks of the granting entity's `ChoiceSet` with that slug), or as `deityDivineSkill`. A choice a preset fills is complete and the player makes no pick for it. `GrantEntity.ignorePrerequisites` grants the entity even when its prerequisites are unmet. It is set where the entry waives them, and also for a grant of a named feat that prints no waiver; a feat picked from a granted choice, or gained through an archetype feat, has it only when the entry waives it ([RULING-066](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-066)).
- **Skill from a choice.** `GrantProficiency.choiceId` trains every skill picked in that `ChoiceSet` of the same entity; `deityDivineSkill` trains the deity's divine skill (the one the character picks when the deity lists two). Either needs `selector` to be `SELECTOR_TARGET_SKILL` with no key.

## Deities

A deity is an entity of kind `ENTITY_KIND_DEITY`. Its `DeityBody` carries what rules read: two `divineAttributes`, one or two `divineSkillIds`, a `sanctification` and `edicts` and `anathema` as `TextBlock`s. Its title, description and Areas of Concern are lore and are not modelled. A proper noun inside edict or anathema text is flagged for human review (legal-check rule 3).

- **Divine attributes.** An `AttributeChoice` with `fromDeity` (and no `attributes`) is a choice between the deity's two `divineAttributes`.
- **Divine skill.** `GrantProficiency.deityDivineSkill` and `ChoicePreset.deityDivineSkill` read the deity's divine skill. A deity that lists two `divineSkillIds` leaves the choice to the character (the engine's `character/divine-skill` slot): those rules read the pick.
- **Sanctification.** `Sanctification` records whether the deity sanctifies its devotees and whether the devotee may or must take the trait: `CAN_HOLY`, `CAN_UNHOLY`, `CAN_EITHER`, `MUST_HOLY`, `MUST_UNHOLY`, or `NONE`; unset means `NONE`. A `GrantSanctification` effect (no fields; the pick is keyed by its `Effect.id`) offers the pick, bounded by the deity's value, and grants the trait `trait.holy` or `trait.unholy`, never both. Both ids are convention references: they must resolve to trait entities.
- **Worshipping a deity.** `TERM_KIND_HAS_KIND` with `entityKind: ENTITY_KIND_DEITY` tests that the character has a deity.
- **Worshipping several deities and philosophies.** A character may worship several deities and philosophies. Rules that read the character's deity use one deity the character names as patron ([RULING-024](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-024)); a deity with two `divineSkillIds` leaves the divine skill to the character's pick ([RULING-023](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-023)).

From `test/fixtures/valid/entity/deity.yaml`, a made-up deity with two divine skills:

```yaml
id: deity.example
name: Example
rarity: RARITY_COMMON
automation: AUTOMATION_NONE
traits:
  - name: example
text:
  - origin: TEXT_ORIGIN_ORIGINAL
    markdown: Made-up example text.
deity:
  divineAttributes:
    - ATTRIBUTE_CONSTITUTION
    - ATTRIBUTE_CHARISMA
  divineSkillIds:
    - skill.example-crafting
    - skill.example-performance
  sanctification: SANCTIFICATION_CAN_EITHER
  edicts:
    - origin: TEXT_ORIGIN_ORIGINAL
      markdown: Made-up edict, repair what is broken.
  anathema:
    - origin: TEXT_ORIGIN_ORIGINAL
      markdown: Made-up anathema, waste what could be mended.
```

### Philosophies

A philosophy is an entity of kind `ENTITY_KIND_PHILOSOPHY`. Its `PhilosophyBody` has only `edicts` and `anathema` as `TextBlock`s: a philosophy has no external godhead that offers benefits to devotees, so it has no divine attributes, divine skills or sanctification. A philosophy is not a deity: `TERM_KIND_HAS_KIND` with `entityKind: ENTITY_KIND_DEITY` is false for it, and rules that read the character's deity never read it. Consumers may let a character worship several deities and philosophies.

From `test/fixtures/valid/entity/philosophy.yaml`, a made-up philosophy:

```yaml
id: philosophy.example
name: Example
rarity: RARITY_COMMON
automation: AUTOMATION_NONE
traits:
  - name: example
text:
  - origin: TEXT_ORIGIN_ORIGINAL
    markdown: Made-up example text.
philosophy:
  edicts:
    - origin: TEXT_ORIGIN_ORIGINAL
      markdown: Made-up edict, keep the lamps lit.
  anathema:
    - origin: TEXT_ORIGIN_ORIGINAL
      markdown: Made-up anathema, snuff a lamp in anger.
```

## Rituals, actions and materials

These three bodies are entries the player reads. Nothing is computed from them.

### Rituals

A ritual is an entity of kind `ENTITY_KIND_RITUAL` with a `RitualBody`. Of its fields, `rank` and `primaryCheck` are required on a whole entity, because some rituals print no other line.

| Field              | Value                                                                       |
| ------------------ | --------------------------------------------------------------------------- |
| `rank`             | The lowest rank the ritual can be cast at, 1 to 10.                         |
| `cast`             | The printed casting time, an `ACTION_KIND_ACTIVITY` with an `activityText`. |
| `cost`             | The printed line, a `TextBlock` like the four below.                        |
| `requirements`     | The printed line.                                                           |
| `secondaryCasters` | The printed line. It can be more than a number.                             |
| `primaryCheck`     | The printed line: the skills, and the rank the check needs.                 |
| `secondaryChecks`  | The printed line.                                                           |

The lines are those of the base version. What heightening changes stays in the entity's text. A ritual has no traditions: the skill of its primary check decides which one it uses.

From `test/fixtures/valid/entity/ritual.yaml`, a made-up ritual:

```yaml
id: ritual.example
name: Example
rarity: RARITY_COMMON
automation: AUTOMATION_NONE
traits:
  - name: example
text:
  - origin: TEXT_ORIGIN_ORIGINAL
    markdown: Made-up example text.
ritual:
  rank: 2
  cast:
    kind: ACTION_KIND_ACTIVITY
    activityText: 1 day
  cost:
    origin: TEXT_ORIGIN_ORIGINAL
    markdown: Made-up cost, 50 credits of lamp oil.
  requirements:
    origin: TEXT_ORIGIN_ORIGINAL
    markdown: Made-up requirement, every lamp is lit.
  secondaryCasters:
    origin: TEXT_ORIGIN_ORIGINAL
    markdown: "2"
  primaryCheck:
    origin: TEXT_ORIGIN_ORIGINAL
    markdown: Arcana (expert)
  secondaryChecks:
    origin: TEXT_ORIGIN_ORIGINAL
    markdown: Crafting, Society
```

### Actions

An action is an entity of kind `ENTITY_KIND_ACTION` with an `ActionBody`: a basic or specialty basic action, a skill action, or an exploration or downtime activity. The traits `exploration` and `downtime` tell the last two apart.

| Field               | Value                                                                                                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `actionCost`        | The printed icon. Unset when the entry prints no icon, although its text may say how long it takes.                                                                                                   |
| `skillIds`          | The skills that the heading or the printed Skills line names, each once. It is never a complete list of the skills that can be used. Empty: none is named there, though the text may ask for a check. |
| `trainedOnly`       | The action needs training in the skill. Allowed only with at least one of `skillIds`, in an override too, so a PATCH that sets it sets `skillIds` too.                                                |
| `prerequisitesText` | The printed line, a `TextBlock` like the two below.                                                                                                                                                   |
| `trigger`           | The printed line.                                                                                                                                                                                     |
| `requirements`      | The printed line.                                                                                                                                                                                     |

From `test/fixtures/valid/entity/action.yaml`, a made-up action:

```yaml
id: action.example
name: Example
rarity: RARITY_COMMON
automation: AUTOMATION_NONE
traits:
  - name: example
text:
  - origin: TEXT_ORIGIN_ORIGINAL
    markdown: Made-up example text.
action:
  actionCost:
    kind: ACTION_KIND_ACTIONS
    actions: 1
  skillIds:
    - skill.example-acrobatics
  trainedOnly: true
  prerequisitesText:
    origin: TEXT_ORIGIN_ORIGINAL
    markdown: Made-up prerequisite, a lamp licence.
  trigger:
    origin: TEXT_ORIGIN_ORIGINAL
    markdown: Made-up trigger, a lamp goes out.
  requirements:
    origin: TEXT_ORIGIN_ORIGINAL
    markdown: Made-up requirement, you hold a lamp.
```

### Precious materials

A precious material for weapons and ammunition is an entity of kind `ENTITY_KIND_MATERIAL` with a `MaterialBody`. Its `grades` has one `MaterialStats` for each printed grade, at least one on a whole entity and each grade once.

| Field                | Value                                                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| `grade`              | The `MaterialGrade`: low, standard or high. It is not an `ItemGrade`. Required.                                 |
| `level`              | The printed level, 1 or more.                                                                                   |
| `ammunitionPrice`    | The printed price. Player Core calls it the price of one projectile, and Tech Core reads it as the price of 10. |
| `weaponPrice`        | The printed price of a weapon, without the part for Bulk.                                                       |
| `weaponPricePerBulk` | The printed price added for each Bulk of the weapon.                                                            |

A price that isn't printed is unset. Hardness and Hit Points are not stored. A material's id and name leave out "Ammunition".

From `test/fixtures/valid/entity/material.yaml`, a made-up material:

```yaml
id: material.example
name: Example
rarity: RARITY_COMMON
automation: AUTOMATION_NONE
traits:
  - name: example
text:
  - origin: TEXT_ORIGIN_ORIGINAL
    markdown: Made-up example text.
material:
  grades:
    - grade: MATERIAL_GRADE_LOW
      level: 2
      ammunitionPrice:
        credits: 3
      weaponPrice:
        credits: 70
      weaponPricePerBulk:
        credits: 7
    - grade: MATERIAL_GRADE_STANDARD
      level: 11
      weaponPrice:
        credits: 9000
      weaponPricePerBulk:
        credits: 900
```

## Ancestry feat pools

An ancestry feat is a feat entity carrying a trait, and the character may pick ancestry feats from a pool of traits. `AncestryBody.featTraits` lists the traits of the ancestry feats the ancestry offers (the pool starts with them). A versatile heritage (a `HeritageBody` with no `ancestryId`) adds its own `HeritageBody.featTraits`: the character may pick ancestry feats from the ancestry and from the heritage. A `GrantFeatPool` effect adds more: its `traits` name the traits to add, or its `fromChoice` names a `ChoiceSet` of the same entity that picks an ancestry, whose `featTraits` join the pool (Adopted Ancestry). Exactly one of `traits` and `fromChoice` is set.

`ProgressionBody.lineageTrait` names the trait that marks a lineage feat: a character has at most one feat with it, and takes it only at level 1.

Trait names in these fields are slugs, and each of `AncestryBody.featTraits`, `HeritageBody.featTraits`, `GrantFeatPool.traits`, `ProgressionBody.lineageTrait` and `ClassBody.classTrait` must resolve to `trait.<name>`.

## Reference conventions

Some references travel in general-purpose string fields that the schema does not pattern. Authors and the S2 validator follow these conventions, and the closure check in the tests enforces the entity-id ones.

### `Selector.key`

| `target`                                                         | `key`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SELECTOR_TARGET_SAVE`                                           | `fortitude`, `reflex` or `will`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `SELECTOR_TARGET_SKILL`                                          | A skill entity id, `skill.<x>`. A Lore skill uses the lore-template skill id (the skill with `isLoreTemplate`, for example `skill.lore`); the topic is not in the key but comes from a `ChoiceSet` with `allowLoreTopic: true` in the same entity, whose pick is a `{lore}` pick ([T CHAR-004](https://github.com/goodmustache/telescope/blob/main/docs/specs/character.md)). A term is the exception: its topic is `Term.loreTopic`, and without one it holds for any topic, whatever the entity's choices. |
| `SELECTOR_TARGET_SPEED`                                          | A movement entity id, `movement.<x>`. Unset means every speed.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SELECTOR_TARGET_WEAPON_PROFICIENCY`                             | A `WeaponCategory` enum name, for example `WEAPON_CATEGORY_SIMPLE`.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `SELECTOR_TARGET_ARMOR_PROFICIENCY`                              | An `ArmorCategory` enum name, for example `ARMOR_CATEGORY_UNARMORED`.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `SELECTOR_TARGET_STRIKE_ATTACK`, `SELECTOR_TARGET_STRIKE_DAMAGE` | Optional. An item entity id (`item.<x>`) narrows to Strikes with that item; unset means every Strike.                                                                                                                                                                                                                                                                                                                                                                                                        |
| `SELECTOR_TARGET_SPELL_ATTACK`, `SELECTOR_TARGET_SPELL_DC`       | Optional. A `GrantSpellcasting.id` (unique across the character) narrows to that spellcasting entry, wherever it was granted; unset means every entry.                                                                                                                                                                                                                                                                                                                                                       |
| `SELECTOR_TARGET_ATTRIBUTE_CHECK`                                | Optional. An `Attribute` enum name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `SELECTOR_TARGET_BULK_LIMIT`                                     | `encumbered` or `maximum`. Required.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Every other target                                               | No key.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

A match can replace the key: `weapon` (a `WeaponMatch`) on `SELECTOR_TARGET_WEAPON_PROFICIENCY`, `SELECTOR_TARGET_STRIKE_ATTACK`, `SELECTOR_TARGET_STRIKE_DAMAGE` and `SELECTOR_TARGET_AREA_DC`, and `armor` (an `ArmorMatch`) on `SELECTOR_TARGET_ARMOR_PROFICIENCY`. At most one of `key`, `weapon` and `armor` is set. `SELECTOR_TARGET_AREA_DC` without a match means every area attack with a weapon. [Matches, slots and areas](#matches-slots-and-areas) defines the matches.

`SELECTOR_TARGET_STRIKE_DAMAGE` doesn't reach area attacks, which aren't Strikes. They deal the damage the weapon itself gives: its dice, the extra dice from its grade, traits or upgrades, and the 1 additional damage of the kickback trait. An effect worded for area attacks does apply to them. Whether a damage effect worded for weapons, naming neither Strikes nor area attacks, applies too isn't decided yet; weapon specialization is one ([RULING-033](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-033)).

An operative is expert in martial guns, but a Striker is only trained in them and stays expert in simple guns. The expert grant in martial guns is therefore on a level-1 class feature whose condition excludes Striker, not on the class ([RULING-036](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-036)).

`SELECTOR_TARGET_UNARMED` and `SELECTOR_TARGET_UNARMORED` select unarmed attacks and AC while unarmored, for modifiers. A modifier on `SELECTOR_TARGET_UNARMED` applies to both the attack and the damage of unarmed Strikes. Proficiency in them is granted with `WEAPON_PROFICIENCY` / `WEAPON_CATEGORY_UNARMED` and `ARMOR_PROFICIENCY` / `ARMOR_CATEGORY_UNARMORED`.

A character is unarmored when no armor counts for AC, or when the armor that counts for AC is in the unarmored category, such as a flight suit. `SELECTOR_TARGET_UNARMORED` modifiers apply in both cases. A flight suit worn over armor that counts for AC, such as a Plated Vesk's scales, leaves the character armored ([RULING-042](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-042)).

Wearing armor means light, medium or heavy armor. That meaning decides only whether other effects and rules that ask for it apply. A worn armor item's own statistics (check penalty, Speed penalty), traits and installed upgrades always apply while it is worn, whatever its category. So a character in a rescue suit is unarmored and still takes the suit's penalties ([RULING-042](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-042)).

`SELECTOR_TARGET_ALL_CHECKS_AND_DCS` reaches everything `SELECTOR_TARGET_ALL_CHECKS` reaches and also class DC, AC and spell DC ("all your checks and DCs", as Frightened and Sickened read); `SELECTOR_TARGET_ALL_CHECKS` reaches none of those three.

### `Term.value`

| `kind`                                                                                                                       | `value`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `TERM_KIND_SELF_CONDITION`                                                                                                   | A condition entity id, `condition.<x>`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `TERM_KIND_HAS_ENTITY`                                                                                                       | Any entity id.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `TERM_KIND_SELF_TRAIT`, `TERM_KIND_EFFECT_TRAIT`, `TERM_KIND_ACTION_TRAIT`, `TERM_KIND_ITEM_TRAIT`, `TERM_KIND_TARGET_TRAIT` | A trait name. `trait.<name>` must be a trait entity.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `TERM_KIND_WEAPON_GROUP`                                                                                                     | A weapon-group entity id, `weapon-group.<x>`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `TERM_KIND_WEAPON_CATEGORY`                                                                                                  | A `WeaponCategory` enum name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `TERM_KIND_ARMOR_CATEGORY`                                                                                                   | An `ArmorCategory` enum name. Outside an attack the term reads the category of the armor that counts for AC, and `ARMOR_CATEGORY_UNARMORED` when none does. In a prerequisite it can't be checked: see [Gear terms](#gear-terms).                                                                                                                                                                                                                                                                                                                                                                                                                |
| `TERM_KIND_CHOICE_EQUALS`                                                                                                    | The picked entity id. The term's `choiceId` (a local slug) names the `ChoiceSet` in the same entity; the term is true when that `ChoiceSet` picked this entity.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `TERM_KIND_CHOICE_OPTION`                                                                                                    | The picked option's slug (`ChoiceOption.id`), not an entity id. The term's `choiceId` names the `ChoiceSet` in the same entity; the term is true when that `ChoiceSet`'s `optionList` pick includes this option.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `TERM_KIND_HAS_KIND`                                                                                                         | Unused. The term uses its `entityKind` (an `EntityKind`, set only with this kind) instead: true when the character has any granted entity of that kind, such as `ENTITY_KIND_DEITY` for "you worship a deity".                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `TERM_KIND_GEAR`                                                                                                             | Unused. The term uses its `items`, `states` and `choiceId` instead: see [Gear terms](#gear-terms).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `TERM_KIND_SIZE`                                                                                                             | Unused. The term uses its `size` instead: true when the character has that size.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `TERM_KIND_TOGGLE_ACTIVE`                                                                                                    | A `toggleId` (local slug) in the same entity. The term reads the toggle, not its effect: it is true while that toggle is on, whether or not the toggled effect applies, such as while its item is stowed or not invested. The player switches the toggle in play, so the builder leaves the term open.                                                                                                                                                                                                                                                                                                                                           |
| `TERM_KIND_PROFICIENCY_AT_LEAST`                                                                                             | Unused. The term uses its structured `selector` and `rank` fields instead: true when the proficiency rank in `selector` is at least `rank`. With a `SELECTOR_TARGET_SKILL` selector, `loreTopic` names the Lore topic that must have the rank: a bare topic (no " Lore" suffix), compared as [T CHAR-004](https://github.com/goodmustache/telescope/blob/main/docs/specs/character.md) compares Lore topics (NFC, then lowercase). It belongs only on a selector whose key is the Lore template. Without it, a term on the Lore template is true when any Lore topic has the rank, also in an entity with a `ChoiceSet` that allows Lore topics. |

Trait names elsewhere (`SpellcastingMatch.featTraits`, `SpellGrant.removeTraits`, `Entity.traits[].name`, `ChoiceFilter.traits`, `Immunity.trait`, `AncestryBody.featTraits`, `HeritageBody.featTraits`, `GrantFeatPool.traits`, `ProgressionBody.lineageTrait`, `ClassBody.classTrait`, `WeaponMatch.traits`, `ArmorMatch.traits`, `ItemMatch.traits`, `Slot.occupantTraits`, `WeaponMode.traits`, `ItemVariant.traits`, `ModifyItem.removeTraits`, `ModifyItem.addTraits`, `ChoiceOption.trait`) follow the same rule: `trait.<name>` must be a trait entity.

### `Ref`

| `kind`                            | Reads                                                                                                                                                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `REF_KIND_LEVEL`                  | The character's level.                                                                                                                                                                            |
| `REF_KIND_ATTRIBUTE_MODIFIER`     | The modifier of `attribute`.                                                                                                                                                                      |
| `REF_KIND_KEY_ATTRIBUTE_MODIFIER` | The modifier of the class key attribute.                                                                                                                                                          |
| `REF_KIND_CHOICE`                 | The number of entities currently picked for the `ChoiceSet` named by `choiceId` (0 when none). S1 has no numeric choice values, so this is the only integer a choice yields.                      |
| `REF_KIND_ITEM_GRADE`             | The grade of the item carrying the effect, as its `ItemGrade` number (commercial 1 … paragon 7).                                                                                                  |
| `REF_KIND_ITEM_LEVEL`             | The level of the item carrying the effect.                                                                                                                                                        |
| `REF_KIND_CONDITION_VALUE`        | The value of the condition named by `entityId` (0 when the character does not have it).                                                                                                           |
| `REF_KIND_HANDS`                  | How many hands the character has.                                                                                                                                                                 |
| `REF_KIND_FREE_HANDS`             | How many of those hands hold nothing.                                                                                                                                                             |
| `REF_KIND_WEAPON_DICE`            | The attack's number of weapon damage dice.                                                                                                                                                        |
| `REF_KIND_TRACKING`               | The value of a weapon's tracking trait; 0 at the lowest grade. `choiceId` names a `ChoiceSet` of the same entity, and the ref reads the weapon picked there. Unset, it reads the attack's weapon. |
| `REF_KIND_RESILIENCE`             | The value of the resilient trait of the armor that counts for AC; 0 at the lowest grade.                                                                                                          |

`Ref.entityId` names the entity a ref reads. It is required for `REF_KIND_CONDITION_VALUE` and unused by the other kinds for now.

### Toggles

A toggle's id is `Effect.toggleId`. It is set exactly when `activation` is `ACTIVATION_TOGGLED` (an S2 validator check) and is unique within one `effects` list. An item's list and each variant's are separate scopes, and the same toggle id in two of them is the same toggle.

`Effect.label` of a toggled effect is the toggle's display text. `label` has one other use: it names the area attack that a `ModifyItem` with `area` adds.

### Activations

| `activation`                | The effect applies                                                                                                                                                                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ACTIVATION_PASSIVE`        | Always, while the character has the entity. An item's passive effects apply in every state but `ITEM_STATE_ELSEWHERE`. A stowed item's apply too, except in an extradimensional space of an item. On an item with the invested trait, only for a benefit that needs no investiture (below). |
| `ACTIVATION_TOGGLED`        | While the player has the toggle on. An item's not while it is stowed or at `ITEM_STATE_ELSEWHERE`, and one of an item with the invested trait only while the item is also invested and is worn, held, wielded or implanted.                                                                 |
| `ACTIVATION_WHILE_EQUIPPED` | While the item is worn, held, wielded, carried or implanted. Not while it is stowed.                                                                                                                                                                                                        |
| `ACTIVATION_WHILE_INVESTED` | While the item is invested and is worn, held, wielded or implanted. Not while it is only carried or stowed.                                                                                                                                                                                 |
| `ACTIVATION_WHILE_WIELDED`  | While the item is wielded.                                                                                                                                                                                                                                                                  |
| `ACTIVATION_WHILE_HELD`     | While the item is held or wielded.                                                                                                                                                                                                                                                          |

`ACTIVATION_WHILE_EQUIPPED` is the widest of the states: an implanted item counts too, and so does one that is only carried, with no container. An item at `ITEM_STATE_ELSEWHERE` doesn't, because it isn't on the character ([RULING-021](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-021)). The book's rules for carrying items know only held, worn and stowed ones, so carried with no container is this schema's own state. `invested` is a flag, not a state.

An item with the invested trait can be activated only while it is invested, and some of its benefits need it invested too. Data uses `ACTIVATION_WHILE_INVESTED` for each benefit that needs the item invested, except a toggled one, which uses `ACTIVATION_TOGGLED` and needs the same besides its toggle. The mundane benefits of such an item need no investiture: their effects have `ACTIVATION_PASSIVE` or another `ACTIVATION_WHILE_*` value, and apply as the table says, whether or not the item is invested.

The book's general rule asks for the item to be worn as well as invested; this project reads held, wielded and implanted the same way ([RULING-021](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-021)). An item with the invested trait whose printed usage is worn or held has a [gear term](#gear-terms) for that usage in the `when` of its `ACTIVATION_WHILE_INVESTED` and `ACTIVATION_TOGGLED` effects, except in an [effect whose `when` can't read gear](#effects-that-cant-read-gear), of which only a `GrantSlot` or a `GrantHands` can have an `ACTIVATION_WHILE_*` value. For a printed usage of held in 1 hand, or of held without a number of hands, the term lists `ITEM_STATE_HELD` and `ITEM_STATE_WIELDED`, because a wielded item is held too. For held in 2 hands, it lists `ITEM_STATE_WIELDED` alone, because an item held in one hand can't be used until the grip changes. Without the term, another of the states would keep the effect on. The schema doesn't say what an activation itself needs, so the player judges it: one with the manipulate trait needs the item held, or touched with a free hand.

An item is stowed when it is in a slot of kind `SLOT_KIND_STORAGE`, of an item or of the body, or in, installed in or built into a stowed item. Stowed isn't a state: the item stays `ITEM_STATE_CARRIED`, and a gear term reads it as such. Only its passive effects apply, and not even those at any depth in an [extradimensional space](#slots) of an item. In a storage slot of the body they still apply. What is in, installed in or built into an item at `ITEM_STATE_ELSEWHERE`, at any depth, is elsewhere too and not stowed, so none of its effects apply.

An item that is still marked `invested` counts toward `ProgressionBody.investedLimit` in any state, so while it is stowed or elsewhere too. By the book, an item that loses its investiture still counts against the day's limit ([RULING-021](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-021)).

An armor upgrade whose effect applies only while it is worn says so in the effect's `when`: a [gear term](#gear-terms) with the upgrade's own id in `itemIds`, the effect's grade in `grades` and `states: [ITEM_STATE_WORN]`, joined by `all` to any other condition the effect has. The term names the upgrade and not its `host`, because an upgrade in a slot of the body is worn but has no host item; one installed in armor has the armor's state. For an item without `variants`, leave `grades` out.

What a bought or found item gives counts as temporary, so it meets no prerequisite. What a granted item always gives can meet one, so only a passive effect can meet a prerequisite, with two exceptions ([RULING-057](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-057)):

- one that depends on the character's gear, which is worked out after prerequisites are checked: an effect of an item the character file replaces, of a grade variant with its own effects, or of an item that is `ITEM_STATE_ELSEWHERE` or on a companion, and an effect behind a gear term, `TERM_KIND_ARMOR_CATEGORY` or `REF_KIND_FREE_HANDS`;
- one whose own text says it can't be used to meet a prerequisite, or calls what it gives temporary, which is entered with `ACTIVATION_WHILE_EQUIPPED`, not `ACTIVATION_PASSIVE`, and without `temporary`, when its kind [can have that value](#effects-that-cant-read-gear). No `ACTIVATION_WHILE_*` effect meets a prerequisite.

An effect of anything but an item can have [`temporary`](#temporary-gains-and-daily-choices), and then meets a prerequisite only as its limit allows. What an item gives meets one only as that limit allows too when a temporary gain grants the item.

Two fields make exceptions for a stowed item. An effect with `whileStowed` applies while its item is stowed or only carried too, whatever state its activation asks for, and still needs the item invested when its activation does. In an extradimensional space of an item, at any depth, it has no effect, unless that slot's `contentsWork` says otherwise ([RULING-021](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-021)). `contentsWork` on a slot says which effects apply of what is in that slot: see [Slots](#slots).

An effect with `whileStowed` has the gear term for its item's printed usage like any other, and the term's `states` include `ITEM_STATE_CARRIED`, which is how a stowed item reads. An item used while held in 1 hand or stowed has `ITEM_STATE_HELD`, `ITEM_STATE_WIELDED` and `ITEM_STATE_CARRIED`, and one that needs 2 hands has `ITEM_STATE_WIELDED` and `ITEM_STATE_CARRIED`. Without the last, stowing the item would turn the effect off. The field doesn't cover an item that is merely within reach: its state is `ITEM_STATE_ELSEWHERE`, where no effect applies.

### Temporary gains and daily choices

`temporary` marks an effect whose gain is held only for a time, and says what the gain can't support meanwhile. It is allowed on `grantEntity`, `grantProficiency`, `choiceSet` and `grantFeatSlot`. The effect keeps its activation, and unset means that the effect itself sets no limit. An item's own effects don't set it: one whose text calls what it gives temporary is entered as [Activations](#activations) says. What a bought or found item gives is still limited, as [Activations](#activations) says ([RULING-057](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-057)).

| `temporary`                         | The gain can't support                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `TEMPORARY_LIMIT_PERMANENT_OPTIONS` | A prerequisite of a permanent option, or anything else permanent, a skill increase included. It can support another temporary option. |
| `TEMPORARY_LIMIT_ANY_OPTION`        | Any option, temporary ones included.                                                                                                  |

An entry whose text gives no limit has the first ([RULING-085](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-085)). Everything a granted or picked entity gives is temporary too, and so is the feat in a temporary slot. Where an effect among them sets its own limit, the stricter of the two holds. A temporary gain never blocks or replaces the same permanent one, and a feat held both ways applies once, as the permanent one ([RULING-086](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-086)).

`remadeDaily` marks a choice the player makes again during each daily preparations. It is allowed on `choiceSet`, `grantFeatSlot` and `grantLanguage`, and doesn't make the gain temporary: an entry that prints a limit sets both fields. Prepared spells, invested items and resources that return daily don't set it, because their own fields say so.

### Choices and spellcasting

- `ChoiceFilter.kind` is the `EntityKind` the choice picks from. `traditionId` matches spells whose `traditions` contain it. For spells, `maxLevel` compares against the spell `rank`. A cantrip has rank 1, so a choice asks for cantrips with `spell.cantrip`, not with `maxLevel`.
- `prerequisiteSkillId` keeps only the feats whose prerequisites name that skill and no other skill, and is allowed only with `kind` `ENTITY_KIND_FEAT`. A feat that names several skills, or is for any skill, counts for none of them, so such a choice leaves it out ([RULING-087](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-087)).
- A spell that only a Pathfinder book prints has its printed traditions only when a Starfinder book makes the spell generally available. When Starfinder gives it only through the entries of one ancestry, class or the like, it has none, and its text keeps the printed line ([RULING-074](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-074)).
- `GrantSpellcasting.id` is a required slug naming the entry, unique across the character's spellcasting entries (all the entities the character has, not just the granting one). `SPELL_ATTACK` and `SPELL_DC` selectors, `SpellcastingRef.entryId` and `SpellcastingMatch.entryIds` in any of the character's entities name an entry by it. In a bundle, the ids are unique across all entities. `attribute` is optional; unset means Charisma on an innate entry and the class key attribute on any other.
- The class entry is the prepared or spontaneous entry that the character's class or one of its class features grants; `SpellcastingRef.classEntry` names it. A class's `SPELL_ATTACK` and `SPELL_DC` proficiencies have no key, so they reach its innate spells too.
- `GrantSpellcasting.spellIds` are fixed spells the entry always grants. Repertoire and spellbook picks come from `ChoiceSet`s in the same entity, named by `GrantSpellcasting.choiceIds`.
- An entry's tradition is `traditionId`, the pick of its `traditionChoice`, or what a `ModifySpellcasting` sets, which replaces the other two. A subclass that decides its class's tradition sets it that way.
- `SpellSlots.rank` 0 is the number of cantrips a prepared caster prepares each day, and is only for a prepared entry. Protovalidate rejects it in another entry's own `slots`, but can't check a `GrantSpells`, whose entry another entity can grant. `count` is required. An innate spell's uses are slots of its rank, and spells with separate uses need separate entries. Slots return daily, unless `recharge` says otherwise.
- A `GrantSpells` adds spells, picks or slots to an entry that any entity grants, and does nothing for a character without that entry. The entry's tradition is used for every spell in it, on that tradition's list or not. Its `replacesChoice` names a choice whose picks leave the entry, and does nothing unless the entry is spontaneous ([RULING-069](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-069)). A `GrantEntity` of a spell puts it in no entry.
- `SpellGrant.rank` unset is the spell's own rank, except that a cantrip or a focus spell heightens with level. A set rank fixes it. A spell no source prints leaves `spellId` unset, and its `note` names it; a spell that only a Pathfinder book prints is referred to by its id, as any other entry that a Starfinder book names is ([RULING-072](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-072); [Entries another book prints](#entries-another-book-prints)).
- A focus pool is worked out from the spells of the focus entries. It is not a `Resource`.
- A level-1 character starts with `ProgressionBody.startingWealth` (150 credits in the standard progression).
- The standard progression's feat slots are the ones every class shares. Class feats start "at 1st or 2nd level, depending on the class" (_Starfinder Player Core_, p. 100), so the shared schedule has class feats from 2nd level, and a class that grants a 1st-level class feat carries its own `grantFeatSlot` effect (`level: 1`, `FEAT_CATEGORY_CLASS`).

### Feat slots

A feat slot's `FeatCategory` says which feats fill it (_Starfinder Player Core_, pp. 41, 100, 174, 211, 215, 453; _Starfinder GM Core_, p. 84):

- A class slot takes a class feat carrying the class's `classTrait`, within the slot's level limit, or an archetype class feat (`FEAT_CATEGORY_ARCHETYPE`, which does not carry the class trait) within the restrictions of the class feat it replaces: "an archetype feat is subject to any restrictions on the class feat it replaces".
- A skill slot takes a skill feat, or an archetype feat with the skill trait if the character has that archetype's dedication feat.
- A general slot takes a general feat or a skill feat.
- An ancestry slot takes an ancestry feat the character can select: normally their own ancestry's, or another ancestry's through a feat such as Adopted Ancestry.
- An archetype slot takes only an archetype feat. Only the Free Archetype variant grants these, through its `GrantFeatSlot` effects (`FEAT_CATEGORY_ARCHETYPE`), so archetype feats keep a category of their own.

### Repeatable feats

A feat with `repeatable` can be taken more than once, and any other feat only once ([RULING-013](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-013)). `maxTimes` holds the limit a feat prints, such as three times: the character can have at most `maxTimes` permanent copies of the feat, picked or granted. A temporary copy doesn't count against a permanent one. A feat that can be taken a second time has a limit of 2. Unset means the data states no limit: the feat prints none, or prints one without a fixed number, such as once for each attack an ancestry has, which only its text states. It is 2 or more and allowed only with `repeatable`, so a PATCH that sets it sets `repeatable` too.

### Entries another book prints

An entry that a Starfinder book names and only another book prints belongs to the source that names it, and keeps the id its kind and name give it. The source lists the other book in `reprints`, and the entry's provenance names that book in `printedIn`.

| Field of a `Reprint` | Meaning                                                                         |
| -------------------- | ------------------------------------------------------------------------------- |
| `id`                 | A slug, unique within the source's `reprints`. `Provenance.printedIn` holds it. |
| `title`              | The book's title.                                                               |
| `printing`           | The printing the entries follow.                                                |
| `attribution`        | The credit line the book's license requires, verbatim.                          |
| `trademarkNotice`    | The book's trademark notice, verbatim.                                          |

All five are required. `Provenance.printedIn` names a reprint of the entity's own source, which sf2e-data checks, and the `page` beside it is a page of that book. An `ENTITY_KIND_LANGUAGE` entity with `printedIn` is granted by the effects that name it, and a choice whose `explicit` list names it offers it. No open language pick, and no choice with a `filter`, offers or accepts it ([RULING-081](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-081)).

## Matches, slots and areas

A match picks items by what they are. It is used by selectors (`Selector.weapon`, `Selector.armor`) and by the slots below. The lists inside a match are any-of, the fields of one match combine as "and", and an unset field matches anything; so an empty match matches every weapon (but no unarmed attack), every armor or every item. Where a field repeats a whole match, any one of them is enough.

Links to rulings go to [telescope's rulings log](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md).

### Fields shared by the matches

| Field         | Matches                                                                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `traits`      | Items with the trait, by name. When the match sets a trait's `value`, the value must be the same too (the skill of a professional weapon). |
| `traitsMatch` | How `traits` combine: `TRAIT_MODE_ANY` (also when unset) needs one of them, `TRAIT_MODE_ALL` needs all.                                    |
| `itemIds`     | The listed items, and every item based on a listed one: one whose `baseItemId` is listed.                                                  |
| `host`        | When true, only the item this effect's own item is installed in, so an upgrade can change the weapon or armor that holds it.               |

`ArmorMatch` has no `host`; an `ItemMatch` with `host` covers armor.

### `WeaponMatch`

| Field            | Matches                                                                                                                                                                                                                                                                                                                    |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `categories`     | Weapons of these categories. Empty means every weapon and no unarmed attack, because unarmed attacks aren't weapons ([RULING-029](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-029)). Unarmed attacks are known by `WEAPON_CATEGORY_UNARMED`, not by a trait, since some of them print none. |
| `includeUnarmed` | When true, unarmed attacks as well as every weapon. Only valid with `categories` empty.                                                                                                                                                                                                                                    |
| `range`          | Melee or ranged, judged for each Strike: a thrown Strike is ranged, so an effect on ranged analog weapons reaches a thrown analog weapon for that Strike ([RULING-030](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-030)).                                                                   |
| `hands`          | Weapons that need this many hands. 0 or unset means any.                                                                                                                                                                                                                                                                   |
| `groupIds`       | Weapons of these groups (weapon-group entity ids).                                                                                                                                                                                                                                                                         |
| `damageTypeIds`  | Weapons that deal one of these damage types (damage-type entity ids).                                                                                                                                                                                                                                                      |
| `fromChoice`     | What was picked in the `ChoiceSet` with this id, in the entity that holds the effect. A picked item matches by item, so every copy of it counts; a picked item the character owns matches only that one. Not valid inside a `ChoiceFilter`.                                                                                |

Where an item as a whole is matched, as by a slot, no Strike is being made. `range` then reads the weapon's printed type, so a mount for ranged weapons refuses a thrown melee weapon. Damage types, groups and traits match the weapon's base statistics or any of its modes.

### `ArmorMatch`

| Field        | Matches                                                                                                                                                                                                                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `categories` | Armor of these categories. Empty matches armor of every category, a flight suit included, so an effect that needs armor worn lists light, medium and heavy, and its term [names the worn state](#gear-terms) ([RULING-042](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-042)). |
| `removable`  | When true, only armor that can be taken off. Armor that is part of the body, such as a Plated Vesk's scales, never is. A flight suit can be taken off, so it matches unless `categories` leaves it out ([RULING-041](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-041)).       |

### `ItemMatch`

| Field                  | Matches                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `kinds`                | Items of one of these kinds (see below).                                                                                             |
| `installsOn`           | Upgrades that go into a host of one of these kinds, which tells an armor upgrade from a weapon upgrade.                              |
| `weapon`               | Only items with weapon statistics that one of these `WeaponMatch`es matches.                                                         |
| `armor`                | Only items with armor statistics that one of these `ArmorMatch`es matches.                                                           |
| `grades`               | Items of one of these grades.                                                                                                        |
| `maxLevel`             | Items of this level or lower.                                                                                                        |
| `minBulk`, `maxBulk`   | Items of at least, or at most, this Bulk.                                                                                            |
| `maxPrice`             | Items that cost this many credits or less.                                                                                           |
| `levelAtMostCharacter` | When true, only items whose level is at most the character's.                                                                        |
| `levelAtMostHost`      | When true, only items whose level is at most that of the item they go into.                                                          |
| `gradeAtMostHost`      | When true, only items whose grade is at most that of the item they go into. It doesn't match when the item or its host has no grade. |
| `hasInstalledIds`      | Only items in which one of these items is installed (item entity ids).                                                               |

A Bulk bound compares the Bulk the item prints, which is its Bulk at Small or Medium size, whatever size it is made for and without the 1 Bulk armor adds when carried ([RULING-047](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-047)).

An item can be of several kinds:

| `ItemKind`               | The item                                                                               |
| ------------------------ | -------------------------------------------------------------------------------------- |
| `ITEM_KIND_WEAPON`       | has weapon statistics.                                                                 |
| `ITEM_KIND_ARMOR`        | has armor statistics.                                                                  |
| `ITEM_KIND_SHIELD`       | has shield statistics.                                                                 |
| `ITEM_KIND_AUGMENTATION` | is flagged as an augmentation (`augmentation`).                                        |
| `ITEM_KIND_UPGRADE`      | lists in `installsInto` a slot kind other than `SLOT_KIND_STORAGE` and the two mounts. |
| `ITEM_KIND_CONTAINER`    | has a `SLOT_KIND_STORAGE` slot.                                                        |
| `ITEM_KIND_OTHER`        | is none of the above.                                                                  |

### Slots

A `Slot` is a place in an item or in the body that holds other items.

| `SlotKind`                   | Holds                                                                                                                                                                                                                                                |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SLOT_KIND_UPGRADE`          | An armor or weapon upgrade, or a shield or weapon installed as one. A shield has no such slot at any grade; a weapon built into a shield has its own ([RULING-059](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-059)). |
| `SLOT_KIND_CHARM`            | A charm. Every item a charm's `installHost` matches has one such slot, which takes no upgrade slot, so no data lists it.                                                                                                                             |
| `SLOT_KIND_WEAPON_MOUNT`     | A mounted weapon.                                                                                                                                                                                                                                    |
| `SLOT_KIND_SHIELD_MOUNT`     | A shield braced on armor.                                                                                                                                                                                                                            |
| `SLOT_KIND_STORAGE`          | Stowed items: a container, a compartment in the body or a custom rig. What is in a holster is worn, so a holster has no such slot, except a null-space holster.                                                                                      |
| `SLOT_KIND_POTENCY_CRYSTAL`  | A solarian potency crystal.                                                                                                                                                                                                                          |
| `SLOT_KIND_STRIKING_CRYSTAL` | A solarian striking crystal.                                                                                                                                                                                                                         |
| `SLOT_KIND_ORBITAL_CRYSTAL`  | A solarian orbital crystal. These slots belong to the potency crystal.                                                                                                                                                                               |
| `SLOT_KIND_STONE`            | An aeon stone or a spell gem.                                                                                                                                                                                                                        |

| Field            | Meaning                                                                                                                                                                                                                                              |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | A local slug, unique within its `slots` list. Required.                                                                                                                                                                                              |
| `kind`           | Required.                                                                                                                                                                                                                                            |
| `count`          | How many such slots there are. Unset means one.                                                                                                                                                                                                      |
| `accepts`        | The items the slot takes: one that any of these `ItemMatch`es matches. Empty means whatever its kind takes.                                                                                                                                          |
| `capacityBulk`   | The most Bulk the slot holds; unset means no limit. A container inside counts with everything in it, except the content of an extradimensional space ([RULING-050](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-050)). |
| `ignoredBulk`    | How much of the Bulk inside doesn't count against the character's Bulk limits. Equal to `capacityBulk`, it marks an extradimensional space.                                                                                                          |
| `maxItems`       | The most items the slot holds. Unset means no limit.                                                                                                                                                                                                 |
| `bulkIncluded`   | True when the owner's Bulk already includes what is in the slot; otherwise an installed item adds its own ([RULING-054](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-054)).                                            |
| `wieldHands`     | The hands a mounted weapon needs while the owner is held. Unset means none ([RULING-043](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-043)).                                                                           |
| `occupantTraits` | Traits an item has while it is in the slot.                                                                                                                                                                                                          |
| `standsFor`      | For a slot in the body: it takes what a host of this `ItemKind` takes. Where an item limits its host, the limit is checked against this kind alone, so one that asks for more than a kind fails.                                                     |
| `contentsWork`   | Which effects apply of what is in the slot, in place of the rules for stowed items and extradimensional spaces: see below.                                                                                                                           |

| `contentsWork`                   | Effects that apply of what is in the slot                                                                                                                                                                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unset                            | The rules for stowed items: only passive effects and those with `whileStowed` in a storage slot, and none in an extradimensional space of an item ([RULING-021](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-021)). |
| `SLOT_CONTENTS_NOTHING`          | None, passive effects and those with `whileStowed` included.                                                                                                                                                                                      |
| `SLOT_CONTENTS_CONSTANT_EFFECTS` | Those of an item that is invested or an augmentation, without its toggled ones, which aren't constant. No other item has an effect.                                                                                                               |
| `SLOT_CONTENTS_EVERYTHING`       | All, also while the item with the slot is itself stowed or only carried. An item that must be invested still must be.                                                                                                                             |

An item in several slots, one inside another, is judged first by the slot it is in. Each slot further out only takes effects away, at any depth and whatever a slot inside says:

- `SLOT_CONTENTS_NOTHING`, and an extradimensional space of an item with `contentsWork` unset, take all of them. So an aeon stone in an aeon weapon does nothing while the weapon is in a null space chamber.
- `SLOT_CONTENTS_CONSTANT_EFFECTS` takes all but those it keeps.
- `SLOT_CONTENTS_EVERYTHING`, and any other slot with `contentsWork` unset, take none.

For an effect that `SLOT_CONTENTS_CONSTANT_EFFECTS` or `SLOT_CONTENTS_EVERYTHING` keeps on, the item counts as used the way its activation asks, and a gear term that matches the item itself is met whichever state it lists. Any other effect's gear term still reads the item's state.

The two Bulk numbers of a container change with size: `capacityBulk` with the size the container is made for, `ignoredBulk` with the character's. A slot in the body isn't made for a size and keeps both printed numbers ([RULING-046](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-046)).

A slot whose printed `ignoredBulk` equals its whole printed `capacityBulk` is an extradimensional space, such as a null space chamber, a null-space holster or an extradimensional cavity: it ignores everything in it, and its content counts only toward its own capacity, not toward that of a container it is in. Data for such a space sets both fields to the same value. The holster and the cavity print that they work as a null space chamber does, so a null-space holster has such a slot although other holsters have no `SLOT_KIND_STORAGE` slot. An item whose entry gives its Bulk by its contents, such as a null-space pocket, follows that entry instead: its slot sets neither `ignoredBulk` nor `bulkIncluded`, so what is in it counts for the wearer ([RULING-050](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-050)).

By the book, an extradimensional space inside another one stops working until it is taken out (the extradimensional trait in the Player Core's glossary). The text here departs from that: the builder doesn't check this, so an extradimensional item in an extradimensional space of the body still counts its own content ([RULING-050](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-050)) and keeps its passive effects ([RULING-021](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-021)).

### Areas

`AreaStats` describes an area a weapon attacks.

| Field           | Meaning                                                                                                                                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `shape`         | A burst, a cone or a line. Required.                                                                                                                                                                                                                                                                   |
| `size`          | In feet: the radius of a burst, the length of a cone or a line. Unset means the weapon's range increment for a cone or a line, unless `sizeFromReach` is true. A burst must set `size` or `sizeFromReach`, because the books print every burst's radius. It excludes `sizeFromReach`, for every shape. |
| `sizeFromReach` | When true, the size is the weapon's reach: the value of its reach trait, 10 feet when that trait prints no value, 5 feet without the trait.                                                                                                                                                            |
| `save`          | Reflex when unset, another save, or `AREA_SAVE_NONE` for an area that allows no save.                                                                                                                                                                                                                  |
| `actions`       | The actions the attack takes. Unset means two, as the Area Fire action takes.                                                                                                                                                                                                                          |

A grenade fired from a launcher uses the launcher's range, tracking bonus and number of actions. Its area, damage, traits and other effects are the grenade's ([RULING-035](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-035)).

## Items

`ItemBody` holds an item's statistics. An item can have weapon, armor and shield statistics at once, and is then of each of those kinds.

### Weapon modes and launchers

`WeaponStats.modes` lists the ways a weapon can be used: the configurations of a modular weapon, the attunements of a solar flare, the arrays of a turret. The weapon's own statistics are the base, which every mode starts from.

| `WeaponMode` field                                 | Meaning                                                                                       |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `id`                                               | A local slug, unique among the modes of one weapon. Required.                                 |
| `label`                                            | What the player picks it by. Required.                                                        |
| `damage`, `groupId`, `range`, `magazine`, `expend` | Replace the weapon's own when set. A `range` of 0 makes the mode melee.                       |
| `traits`                                           | Used in place of the item's traits when not empty, so a trait the mode keeps is listed again. |
| `area`                                             | Makes the mode an area attack. Unset keeps the weapon's own `area`.                           |
| `when`                                             | While it is false, the mode isn't there. Unset means always.                                  |

When a weapon has no mode left, its base statistics apply. So a weapon that a trained character alone can set to an area attack or to another damage type, as a subliminator, has a mode for each configuration, the area one and the Strike, both with the same `when`. The base is then the Strike everyone else makes.

A weapon or mode with `area` makes only that area attack. An effect can allow a Strike as well, but adds none when another mode already gives a Strike with the same damage, as one with its own range does. An area only some modes have goes on those modes, not on the weapon, because a mode can't take it away. An automatic weapon sets no `area`: its automatic trait gives an area attack beside the Strike.

A grenade is a simple weapon with `area`, whose damage, if it has any, is the weapon's. An item is a grenade when it has the `grenade` trait.

`WeaponStats.launches` makes a weapon a launcher, which makes no Strike and no area attack without a grenade.

| `Launches` field | Meaning                                                                     |
| ---------------- | --------------------------------------------------------------------------- |
| `items`          | The grenades it fires. Unset means any.                                     |
| `actions`        | The actions a launch takes. Unset means two, as the Area Fire action takes. |

### Variants

`ItemBody.variants` lists every grade the item's entry prints, the lowest included, each grade once. An item whose grade isn't given has the lowest its `variants` list; else its `baseGrade`, when set; else `ITEM_GRADE_COMMERCIAL` for a weapon, armor or shield, and none for any other item. A variant's `weapon`, `armor`, `shield`, `bulk`, `effects`, `slots`, `builtIn` and `traits` each replace the item's own when set, whole and not field by field, for equipment whose grades print their own statistics. Unset, or an empty list, keeps the item's. `traits` is used in place of the entity's `traits`, so a trait the grade keeps is listed again.

The grades of a null space chamber differ in how much they hold, so each variant has the storage slot with its own `capacityBulk`. Hardlight handwraps gain upgrade slots with their grade, so each variant lists as many as it has. A list can't be emptied, so a slot, part or trait that only some grades have is stated in those variants and not on the item.

Slot ids are unique within one variant, and so are built-in ids. The same id in two grades, or in a grade and the item, means the same slot or part, so what is installed there stays when the item's grade changes.

The item's `effects` and each variant's are separate scopes: an effect, choice or toggle id is unique within one list, and a reference resolves in its own list. A choice id used in several of the lists means the same choice, so a pick or a preset carries over when the item's grade changes. A new pick replaces only the player's own, never a preset. The same toggle id in several of the lists is the same toggle, so it stays on when the grade changes.

### Armor and shields

| Field                            | Meaning                                                                                                                                                                                                                                                               |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ArmorStats.exclusive`           | True for armor that can't be taken off, such as scales or a shell. No other armor is worn with it. `ArmorMatch.removable` matches only armor without it.                                                                                                              |
| `ArmorStats.allowedBeside`       | The armor that can be worn over `exclusive` armor all the same. Unset means none, and it is valid only with `exclusive`.                                                                                                                                              |
| `ArmorStats.groupId`             | The armor's group, an entity of kind `ENTITY_KIND_ARMOR_GROUP` with an `ArmorGroupBody`. The group's armor specialization effect is the text of that entity; the Hardness, HP and BT of an armor's material aren't in the data. Unset for armor that prints no group. |
| `ShieldStats.hp`                 | Unset when the shield's entry prints no Hit Points, so it has none to track, whether or not it is implanted. A shield implanted in the body can be raised and takes no hand.                                                                                          |
| `ArmorStats.checkPenalty`        | The printed check penalty as a positive number, before the Strength threshold and other changes.                                                                                                                                                                      |
| `ArmorStats.speedPenalty`        | The printed Speed penalty in feet, as a positive number, before the Strength threshold and other changes.                                                                                                                                                             |
| `ArmorStats.strengthRequirement` | The Strength modifier at which the armor gives no check penalty and its Speed penalty is 5 feet less: its Strength threshold.                                                                                                                                         |
| `ShieldStats.speedPenalty`       | Feet taken from the character's Speed while the shield is held: the printed penalty as a positive number, before other changes.                                                                                                                                       |
| `ShieldStats.coverAcBonus`       | The circumstance bonus to AC from taking cover behind the raised shield, when it isn't the usual one.                                                                                                                                                                 |

A Plated Vesk's scales list neither a Speed penalty nor Bulk, so they have none. With a flight suit on, the item bonus, Dexterity cap and proficiency come from the scales ([RULING-040](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-040)).

`upgradeSlots` on weapons and armor counts their slots of kind `SLOT_KIND_UPGRADE`, so `slots` doesn't list them. `ShieldStats` has no such field, because a shield has no upgrade slots at any grade ([RULING-059](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-059)). An item with a shield therefore can't set `upgradeSlots` above 0 in the item's `weapon` or `armor`, or in a variant's.

`Price.notForSale` marks an item that can't be bought, whose price is printed as a dash. It excludes `credits` and `upb`. A price of 0 is normally free.

### Item fields

| `ItemBody` field   | Meaning                                                                                                                                                                                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `slots`            | The places in the item that hold others (see "Slots"), each with its own `id`.                                                                                                                                                                                                                                                 |
| `installsInto`     | The kinds of slot the item goes into. Required of an item that goes into any kind but `SLOT_KIND_STORAGE` and the two mounts, where only the slot's `accepts` decides.                                                                                                                                                         |
| `installHost`      | The hosts the item can go in: any item that one of these `ItemMatch`es matches. Empty means any.                                                                                                                                                                                                                               |
| `exclusiveGroups`  | Names (local slugs) of which a host holds one item each: of two upgrades that share a name, only one fits.                                                                                                                                                                                                                     |
| `upgradesApplyTo`  | Upgrades in this item also affect the weapons and unarmed attacks that any of these `WeaponMatch`es matches. An item with the invested trait lends its upgrades only while it is invested and worn, held, wielded or implanted ([RULING-021](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-021)). |
| `builtIn`          | Items that are part of this one (see "Built-in parts"), each with its own `id`.                                                                                                                                                                                                                                                |
| `augmentation`     | True for an augmentation.                                                                                                                                                                                                                                                                                                      |
| `implantExemption` | When the augmentation doesn't count against the implant limit (see below).                                                                                                                                                                                                                                                     |
| `lightWhenNotWorn` | True for a worn container whose Bulk is light while it is carried or stowed instead.                                                                                                                                                                                                                                           |
| `unitSize`         | How many items one purchase gives, for items sold in sets. Unset means one.                                                                                                                                                                                                                                                    |
| `baseItemId`       | The item this one is made from or is a variant of: the weapon behind a variant weapon, or the listed shield that a feat's own shield copies. A match that lists the base in `itemIds` matches this item too.                                                                                                                   |
| `baseGrade`        | The grade of the base item that this item's entry names. Unset when it names none.                                                                                                                                                                                                                                             |
| `strikeWhen`       | For an unarmed attack that isn't always usable: it gives a Strike only while this predicate is true.                                                                                                                                                                                                                           |

`installHost` is checked against the host itself. Only a host with `upgradesApplyTo` and no weapon, armor or shield statistics of its own is checked by the items any of that field's matches match, so a weapon upgrade fits handwraps or a turret's rig as it fits the weapons they upgrade. In a slot with `standsFor` it is checked against that kind alone.

For this check, among the items `upgradesApplyTo` matches, an unarmed attack counts as a melee weapon in the brawling group with light Bulk, and any other item counts as itself. So a `WeaponMatch` in `installHost` needs neither a category nor `includeUnarmed` to match the attack, and a match for ranged weapons never matches it, even when the attack itself is ranged. Its damage types and traits are its own, and `WeaponMatch.hands` reads the hands the attack itself prints (1 for a fist), although wielding it takes no hand.

`installHost` and a slot's `accepts` read the base item, before any `ModifyItem`, so an upgrade still fits after removing the trait its host needs.

### Built-in parts

A `BuiltIn` is an item that comes with this one, such as an upgrade preinstalled in armor or the weapon of a battlement shield. It can't be removed and takes no slot. It can be improved, and a weapon built into a shield has its own upgrade slots.

| Field     | Meaning                                                                                                         |
| --------- | --------------------------------------------------------------------------------------------------------------- |
| `id`      | A local slug, unique within its `builtIn` list. Required. It is part of the part's address in a character file. |
| `itemId`  | The item the part is. Required.                                                                                 |
| `grade`   | The grade it comes in. Unset means the item's default grade ("Variants").                                       |
| `presets` | Choices of that item already made, as on `GrantEntity`.                                                         |

### Implant exemption

| `ImplantExemption` field | Meaning                                                    |
| ------------------------ | ---------------------------------------------------------- |
| `when`                   | While it is true, the exemption holds. Unset means always. |
| `copies`                 | How many copies of the item are exempt. Unset means all.   |
| `grades`                 | The grades that are exempt. Empty means all.               |

### Trait values

The builder reads `Trait.value` of these traits, so it takes exactly this form:

| Trait                                       | `value`                                                                                  | Example    |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------- |
| `thrown`, `volley`, `reach`                 | A distance in whole feet, without a unit. A `reach` trait that prints none has no value. | `20`       |
| `two-hand`, `deadly`, `fatal`               | A die, `d` and its size.                                                                 | `d10`      |
| `bulwark`, `hefty`, `tracking`, `resilient` | A number, without a sign.                                                                | `3`        |
| `professional`                              | The name of a skill or Lore, in lower case.                                              | `piloting` |

Anything else a trait prints is display text.

## Gear effects

These effects give the character items and change what items do.

### Item grants

A `GrantEntity` that grants an item can also say how the character has it:

| Field           | Meaning                                                                                                                                                                                                                                                                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `state`         | How the item is held, worn or carried (below). Unset, an item with `place` takes its state from that place, and any other is implanted for an augmentation, worn for armor, wielded for an unarmed attack, which takes no hand, and carried for anything else.                                                                                      |
| `grade`         | The item's grade. Unset means the item's default grade ("Variants").                                                                                                                                                                                                                                                                                |
| `invested`      | The item is invested. Stays set until the player clears it, whatever the item's state; by the book an item loses its investiture when it is removed, except where its rules say otherwise, as for an aeon stone or an item in virtual storage.                                                                                                      |
| `place`         | Where it sits, a `GrantPlace`: the `body`, or the item `itemId`, which this entity or any other grants the character. When several granted items have that id, it is the first one in application order. `slot` is the host's `Slot.id`, needed only when several of its slots fit.                                                                 |
| `separate`      | This copy is an item of its own, such as a second solar weapon. Otherwise granted copies with the same item, grade and configured choices are one item.                                                                                                                                                                                             |
| `implantExempt` | The item doesn't count against the implant limit.                                                                                                                                                                                                                                                                                                   |
| `charge`        | What the item costs. `ITEM_CHARGE_FREE`, also when unset: nothing ([RULING-056](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-056)). `ITEM_CHARGE_FREE_FIRST_INSTANCE`: only the first instance of a repeatable feat gives its item for free, and only an item of level 1 or lower; the character pays for the others. |
| `weaponConfig`  | The choices of the granting entity that configure the weapon (below).                                                                                                                                                                                                                                                                               |

| `ItemState`            | The item is                                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ITEM_STATE_WORN`      | On the body, such as armor or a garment.                                                                                                                                                    |
| `ITEM_STATE_HELD`      | In hand, but not ready to use.                                                                                                                                                              |
| `ITEM_STATE_WIELDED`   | Held in the hands it needs, ready to use. An unarmed attack takes no hand.                                                                                                                  |
| `ITEM_STATE_CARRIED`   | On the character, but not worn, held, wielded or implanted, whether or not it is stowed in a storage slot; or a granted weapon that isn't manifested. It takes no hand and makes no Strike. |
| `ITEM_STATE_IMPLANTED` | Implanted.                                                                                                                                                                                  |
| `ITEM_STATE_ELSEWHERE` | Owned, but not on the character. It has no Bulk, takes no hand or slot, makes no Strike and applies no effect. An invested one still counts toward the limit on invested items.             |

What is in or installed in an item at `ITEM_STATE_ELSEWHERE` is elsewhere too, whatever the slot. Otherwise the slot decides. In a storage slot, of the body or of another item, a placed item is carried. In any other slot of the body an augmentation is implanted (`ITEM_STATE_IMPLANTED`), a weapon is wielded (`ITEM_STATE_WIELDED`) and anything else is worn (`ITEM_STATE_WORN`). Such an augmentation counts against the implant limit unless it is exempt, and a `TERM_KIND_GEAR` term for `ITEM_STATE_IMPLANTED` sees it. In any other slot of another item it has the state of that host, except that in a slot with `wieldHands` it is wielded while it is deployed and the host is held or wielded, and carried otherwise. A weapon installed in an item can attack while that item is worn or wielded, but not while it is only held. One in a slot with `wieldHands` can attack only while it is deployed and so wielded itself, even when its host is only held.

Beside `place`, `state` can only be `ITEM_STATE_WIELDED` or `ITEM_STATE_CARRIED`. It says whether an item in a slot with `wieldHands` is deployed: wielded is deployed; carried, or unset, isn't. Protovalidate rejects any other state there (`grant_entity.state_in_place`).

A weapon mount in the body always wields its weapon and uses no hands, so its slot leaves `wieldHands` unset:

```yaml
- id: mount
  activation: ACTIVATION_PASSIVE
  grantSlot:
    slot:
      id: mount
      kind: SLOT_KIND_WEAPON_MOUNT
    body: true
- id: weapon
  activation: ACTIVATION_PASSIVE
  grantEntity:
    entityId: item.example-blaster
    place:
      body: true
      slot: mount
```

A granted weapon that is carried is dormant: it takes no hand and makes no Strike ([RULING-039](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-039)). The grant of a weapon that starts in hand, such as a solar weapon, therefore sets `ITEM_STATE_WIELDED`.

`WeaponConfig` names `ChoiceSet`s of the granting entity. `damageTypeChoice` picks the damage type, `groupChoice` the weapon group, and `traitsChoice` picks from an option list, where each picked option adds its `ChoiceOption.trait` to the weapon. An unset field keeps the weapon's own value. A solar-style weapon is one item entity, one grant and up to three choices; its example is under [Authoring examples](#authoring-examples).

A feat that makes an item of its own, such as a shield built from scrap, has its own item entity, with `baseItemId` when it counts as a printed item.

### Item choices

A `ChoiceFilter` with `kind` `ENTITY_KIND_ITEM` offers items. `minRank` also works with `ENTITY_KIND_SKILL`, and the other two only with items:

| Field     | Offers                                                                                                                                                                     |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `item`    | Items this `ItemMatch` matches. A weapon match in it has no `fromChoice`.                                                                                                  |
| `owned`   | The items the character owns, not entries of the rules.                                                                                                                    |
| `minRank` | Weapons and armor in which the character already has this rank or a higher one. With skills, the skills it already has at that rank or a higher one, Lore topics included. |

Access to uncommon and rare items isn't checked: a pick of one stands and is flagged as unverified. The exception is `grantAccess`: an uncommon item that one of its `items` matches is verified, whether picked, bought or found, unless the option that gives the access is itself unverified. A rare or unique one stays unverified. Any one of the `items` is enough, and a weapon match with `fromChoice` gives access to the weapon picked in that choice of the same entity. It covers items only, not feats or languages. For the languages that an effect lets the player choose, `GrantLanguage.allowsUncommon` does the same. A filter that names a `rarity` still limits the picks to it ([RULING-012](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-012)).

### Spell and tradition choices

The `spell` (a `SpellFilter`), `notTraditionOf` and `anyOf` fields of a `ChoiceFilter` narrow a choice of spells or traditions (MODEL-066):

| Field                   | Offers                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `spell.cantrip`         | Only cantrips when true, only other spells when false.                                                                                                                                                                                                                                                                                                                                                 |
| `spell.traditionOf`     | Spells on the list of that entry's tradition.                                                                                                                                                                                                                                                                                                                                                          |
| `spell.traditionChoice` | Spells on the list of the tradition picked in that choice of the same entity.                                                                                                                                                                                                                                                                                                                          |
| `spell.pickedIn`        | Spells the player picked for that entry, when it is spontaneous. For any other entry, without the entry, or when no other choice joins the entry, there is no limit and the choice is complete without a pick. A choice that a preset fills, or that itself replaces others, isn't another choice here ([RULING-069](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-069)). |
| `spell.pickRank`        | Each spell at each rank from its own through `maxLevel`. The pick is a spell and a rank; without this field it is the spell's id. A preset's `entityId` means the spell at its own rank.                                                                                                                                                                                                               |
| `notTraditionOf`        | Traditions other than that entry's.                                                                                                                                                                                                                                                                                                                                                                    |
| `anyOf`                 | What also matches at least one of these filters. The fields beside `anyOf` still apply. None of the filters holds `anyOf`, `owned`, `maxLevel`, `matchesChoice`, `spell.pickedIn` or `spell.pickRank`.                                                                                                                                                                                                 |

### Granted slots

A `GrantSlot` adds its `slot` to one target: the `body`, the `wornArmor` (the armor that counts for AC, a flight suit included when it is that armor) or every item `items` matches. A granted slot replaces an earlier slot of the same target with the same `Slot.id`, and what is in that slot stays there. So a feat that enlarges a cheek pouch grants the larger slot under the pouch's id. An item that fits only one slot kind goes into a granted slot of that kind as into any other.

The `when` of a `GrantSlot` can't read gear, whatever its activation ([Effects that can't read gear](#effects-that-cant-read-gear)).

### Effects that can't read gear

While a character is built, some of what it has is settled before it is known what the character wears, wields or holds. The `when` of an effect that settles it can't read gear, whatever its activation: it has no `TERM_KIND_GEAR` or `TERM_KIND_ARMOR_CATEGORY` term and no `REF_KIND_FREE_HANDS`. These effects are a `GrantEntity`, a `GrantFeatSlot`, a `GrantFeatPool`, `AttributeBoosts`, a `GrantSanctification`, a `MirrorProficiency`, a `SetSize`, a `WeaponFamiliarity`, an `ArmorFamiliarity`, a `GrantSlot`, a `GrantHands`, a `ModifyItem` with `grade`, a `ChoiceSet` and a `GrantLanguage` with `choiceCount`. This is a limit of the model, not of the rules.

Of these only a `GrantSlot` and a `GrantHands` can have an `ACTIVATION_WHILE_*` value. Telescope skips any other that has one ([T BUILD-037](https://github.com/goodmustache/telescope/blob/main/docs/specs/builder.md)), except a choice on an item the character buys or finds, which opens anyway ([T BUILD-035](https://github.com/goodmustache/telescope/blob/main/docs/specs/builder.md)). Skipping a `ModifyItem` with `grade` is [T BUILD-048](https://github.com/goodmustache/telescope/blob/main/docs/specs/builder.md) instead. So an item's `GrantEntity`, `GrantFeatSlot` or `ChoiceSet` whose text calls what it gives temporary is text only until Telescope supports it. On an item the character buys or finds, Telescope also skips a `GrantEntity`, a `GrantFeatSlot`, a `GrantFeatPool`, `AttributeBoosts`, a `GrantSanctification`, a `MirrorProficiency`, a `SetSize`, a `WeaponFamiliarity` and an `ArmorFamiliarity`, whatever their activation. The schema checks neither.

### Changes to items

A `ModifyItem` changes every item `items` matches, bought or granted, and an unset field changes nothing.

The effect is matched for each Strike and each mode: a trait for guns reaches a thrown analog weapon only when it is thrown, and one for weapons that deal electricity changes only that mode. An effect whose `when` reads play state is situational: its damage and numbers show as situational lines that name the condition, and its traits as a note. A solar weapon's added fire damage, for example, applies only while the character is photon-attuned.

| Field                     | Change                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `removeTraits`            | Takes traits away, by name, and by value too when the value is set.                                                                                                                                                                                                                                                                                                                                 |
| `addTraits`               | Adds traits. A trait the item already has keeps its value, so an effect that sets a new value removes the trait and adds it again.                                                                                                                                                                                                                                                                  |
| `traitsChoice`            | Adds the `trait` of each option picked in this choice of the same entity.                                                                                                                                                                                                                                                                                                                           |
| `die`                     | Replaces the number of sides of the weapon's damage dice, with no limit. Not with `dieSteps`.                                                                                                                                                                                                                                                                                                       |
| `dieSteps`                | Raises the damage die. However many steps apply, the die goes up one step at most and never past d12.                                                                                                                                                                                                                                                                                               |
| `dice`                    | Replaces the number of weapon damage dice.                                                                                                                                                                                                                                                                                                                                                          |
| `damageTypeId`, `groupId` | Replace the damage type and the weapon group.                                                                                                                                                                                                                                                                                                                                                       |
| `rangeBonus`              | Added to the range increment, in feet.                                                                                                                                                                                                                                                                                                                                                              |
| `extraDamage`             | Added to the weapon's attacks (below).                                                                                                                                                                                                                                                                                                                                                              |
| `armor`                   | An `ArmorChange`. `acBonusIncrease` is added to the armor's item bonus to AC, after the increase its grade gives. `category`, `dexCap`, `checkPenalty`, `speedPenalty` and `strengthRequirement` replace the armor's own values; penalties are positive, as in `ArmorStats`.                                                                                                                        |
| `shield`                  | A `ShieldChange`: `coverAcBonus` replaces the shield's own number.                                                                                                                                                                                                                                                                                                                                  |
| `bulk`                    | Replaces the item's Bulk.                                                                                                                                                                                                                                                                                                                                                                           |
| `grade`                   | Replaces the item's grade. On a granted item it changes the statistics, never which `effects`, `slots`, `builtIn` or `traits` the item has: those come from the grade its grant gives, or the one the character file records; a grade recorded there for it wins over the change. A bought item takes everything from the new grade.                                                                |
| `ignoreKickbackPenalty`   | No penalty for firing a kickback weapon with too little Strength.                                                                                                                                                                                                                                                                                                                                   |
| `allowAreaStrike`         | An area or automatic weapon can also make a Strike.                                                                                                                                                                                                                                                                                                                                                 |
| `fullRangeAutoFire`       | Auto-Fire covers the whole range increment, not half of it.                                                                                                                                                                                                                                                                                                                                         |
| `area`                    | Adds one area attack beside the Strike of each matched mode. On a launcher, each grenade gets a second attack with this shape and size; only its `shape` and `size` are read on a launcher. A cone or line starts from the character, and its `size` replaces the launcher's range; a burst is placed within that range. Its name is the effect's `label`, or the entity's name when that is unset. |
| `strikeWhen`              | The matched attack can be made only while this holds.                                                                                                                                                                                                                                                                                                                                               |

Each `ExtraDamage` is `dice` with `die` (a number of sides), a `value`, or both. It has the weapon's own damage type unless it sets `damageTypeId`, and `persistent` marks persistent damage.

An item is computed in this order:

1. Its grade. `ModifyItem.grade` is settled before items are placed in each other, so its match can't read a host or installed items, and the effect's `when` can't read gear. The effect is passive or toggled: Telescope skips one that applies only while its item is in some state ([T BUILD-048](https://github.com/goodmustache/telescope/blob/main/docs/specs/builder.md)), and the schema doesn't check it. This is a limit of the model, not of the rules: Duo-Enhancers copy a wielded weapon's grade, for damage dice and tracking only.
2. Its printed statistics at that grade.
3. The other fields of every `ModifyItem`, first those of the character's feats, features and other granted entities, then those of items. Each one matches and changes the item as the earlier ones left it: what they add is added up, and of several that replace the same value the last one wins. Within one, `removeTraits` applies first, then `addTraits`, then `traitsChoice`.
4. The choices of its `WeaponConfig`.

Armor Ace takes two effects: bulwark armor has its value raised by a removal and an addition, and other armor gains the trait. Armor Ace needs light, medium or heavy armor, so both matches list those categories. A flight suit is none of these, worn alone or over a Plated Vesk's scales, so it never gains bulwark ([RULING-042](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-042)). The second match also asks for `removable` armor, because armor that can't be removed is never donned ([RULING-041](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-041)).

### What a character can do with gear

| Effect              | Fields                                                                                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WeaponFamiliarity` | Weapons that one of the matches in `weapon` matches count one category lower, for proficiency only.                                                                                                            |
| `ArmorFamiliarity`  | The same for armor, with the matches in `armor`.                                                                                                                                                               |
| `MirrorProficiency` | The statistic `to` has at least the rank of `from`, once `from` reaches `minRank`. With `classFeaturesOnly` only ranks from class features count. It reads no rank another mirror gave.                        |
| `GrantHands`        | Changes the number of hands by `add`, which can be negative, or replaces it with `set`. `holdOnly` hands hold, draw and stow items but don't wield them. `maxBulk` is the most Bulk each of these hands takes. |
| `SetSize`           | Sets the character's `size`, or moves the ancestry's size by `steps` as far as `limit`. The last one applied counts.                                                                                           |
| `ArmorStrength`     | Changes how the character meets their armor's Strength threshold: `penaltyAlternatives`, `bonus` and `reduceWornBulk` (below).                                                                                 |

- **Familiarity.** A weapon moves one category at most. Its rank is the best of its own category's, the one familiarity gives and the one the professional trait gives, each from the printed category; the professional one is capped at the rank in the listed skill ([RULING-032](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-032)).
- **A rank that only some subclasses get.** It sits on a class feature with a condition, not on the class. The Striker operative is expert in simple guns and trained in martial guns, so the expert `GrantProficiency` in martial guns is on a level-1 class feature whose condition leaves Striker out ([RULING-036](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-036)).
- **Hands.** `maxBulk` is compared with an item's printed Bulk, not with what it counts for after other rules change it ([RULING-047](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-047)).
- **Size.** A size already past the `limit` doesn't change, so a Tiny ancestry stays Tiny ([RULING-052](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-052)).
- **Strength threshold.** `bonus` is added to the Strength modifier for the comparison. `penaltyAlternatives` are other attributes that meet the threshold for the check penalty, the Speed penalty and the ponderous trait, and for nothing else ([RULING-038](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-038)). `reduceWornBulk` is how much less Bulk worn armor has, to a minimum of 1, when the Strength modifier, with `bonus`, meets the threshold. Another attribute doesn't count for this. It never raises armor of light Bulk ([RULING-053](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-053)).

Three bodies hold the numbers these effects start from:

- `AncestryBody.hands` is how many hands the ancestry has; unset means 2, and 0 is a valid number.
- `ProgressionBody.implantLimit` and `ProgressionBody.investedLimit` are how many implants and invested items a character can have, and `ProgressionBody.unarmedAttackIds` lists the unarmed attacks every character has, such as a fist. `SELECTOR_TARGET_AUGMENTATION_LIMIT` modifiers change the implant limit.
- `VariantBody.removesItemBonuses` says that under the variant items give no item bonus to a statistic or to damage dice, other than armor's item bonus to AC.

### Gear terms

`TERM_KIND_GEAR` is true when an item the character has matches `items` and is in one of the `states`. With `states` empty, every state but `ITEM_STATE_ELSEWHERE` counts. `choiceId` narrows the term to the owned item picked there. `TERM_KIND_SIZE` is true when the character has the `size`.

An effect that needs the character to be wearing armor lists `ARMOR_CATEGORY_LIGHT`, `ARMOR_CATEGORY_MEDIUM` and `ARMOR_CATEGORY_HEAVY` in the `ArmorMatch` of its term and names `states: [ITEM_STATE_WORN]`. Without `categories` a flight suit matches too, and without `states` so does armor that is only carried.
A passive effect reads the size and hands (`REF_KIND_HANDS`) from before its own place in the order; prerequisites and later stages read the final ones.

What an item is doing isn't known when prerequisites are checked, so a pick whose prerequisite has a gear term or `TERM_KIND_ARMOR_CATEGORY`, or reads `REF_KIND_FREE_HANDS`, stands and is flagged as unverified, unless another part of the prerequisite is enough to fail it ([RULING-060](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-060)).

## Core formulas

These are the rules a consumer uses to compute a character from the data. Each quote is followed by how it maps onto the model. Every sum of modifiers applies the Stacking rules above.

**max HP**

> This section tells you how many Hit Points your character gains from their class at each level. To determine your character's starting Hit Points, add together the Hit Points they got when you chose their ancestry and the amount listed in this entry, which equals your Constitution modifier plus a fixed number. Classes that intend for characters to rush into battle with weapons raised gain a higher number of Hit Points each level, while characters who cast spells or engage in trickery gain fewer.
>
> Each time your character gains a level, they increase their maximum Hit Points by the amount listed in this entry. For more about calculating your character's Constitution modifier and determining their Hit Points, see Step 7: Record Class Details.
>
> — _Starfinder Player Core_, p. 99 (ORC; text as on Archives of Nethys, which matches the book)

Max HP = ancestry `hp` + (class `hpPerLevel` + Constitution modifier) × level, plus `SELECTOR_TARGET_HP_MAX` modifiers.

**proficiency bonus**

> When attempting a check that involves something you have some training in, you also add your proficiency bonus. This bonus depends on your proficiency rank: untrained, trained, expert, master, or legendary. If you're untrained, your bonus is +0—you must rely on raw talent and any situational bonuses. Otherwise, the bonus equals your character's level plus a certain amount depending on your rank. If your proficiency rank is trained, this bonus is equal to your level + 2, and higher proficiency ranks further increase the amount you add to your level.
>
> — _Starfinder Player Core_, p. 392 (ORC; text as on Archives of Nethys, which matches the book)

The bonus is 0 when untrained, otherwise level + 2, 4, 6 or 8 for `PROFICIENCY_RANK_TRAINED`, `_EXPERT`, `_MASTER` or `_LEGENDARY`.

**check modifier**

> Your character’s Perception modifier measures how alert they are, and is equal to their proficiency bonus in Perception plus their Wisdom modifier. See Perception for more.
>
> — _Starfinder Player Core_, p. 24 (ORC; text as on Archives of Nethys, which matches the book)

> For each kind of saving throw, add your character’s Fortitude, Reflex, or Will proficiency bonus (as appropriate) plus the attribute modifier associated with that kind of saving throw. For Fortitude saving throws, use your character’s Constitution modifier. For Reflex saving throws, use your character’s Dexterity modifier. For Will saving throws, use your character’s Wisdom modifier.
>
> — _Starfinder Player Core_, p. 24 (ORC; text as on Archives of Nethys, which matches the book)

A check modifier is the attribute modifier + proficiency bonus + modifiers. The attribute is the skill's `SkillBody.attribute`; Wisdom for Perception; Constitution, Dexterity and Wisdom for Fortitude, Reflex and Will; the spellcasting attribute for spell attacks.

**DC**

> When someone attempts a check against you, you might need to defend with one of your statistics that's normally a modifier, such as your “Reflex DC.” Rather than rolling a check of your own, you need to generate a fixed DC based on your modifier. Your DC for a given statistic is 10 + the total modifier for that statistic. So if you have a +4 Reflex save, your Reflex DC is 14.
>
> — _Starfinder Player Core_, p. 393 (ORC; text as on Archives of Nethys, which matches the book)

> Spell DC = 10 + spellcasting attribute modifier + proficiency bonus + other bonuses + penalties
>
> — _Starfinder Player Core_, p. 395 (ORC; text as on Archives of Nethys, which matches the book)

A DC is 10 + the matching check modifier (spell DC = 10 + spell attack modifier, without attack-only modifiers).

**additional trained skills**

> You gain the trained proficiency rank in several skills. The exact number depends on your class, and some classes specify certain additional skills that you're trained in.
>
> — _Starfinder Player Core_, p. 100 (ORC; text as on Archives of Nethys, which matches the book)

> Trained in a number of additional skills equal to 3 plus your Intelligence modifier
>
> — _Starfinder Player Core_, p. 116 (ORC; book text, from a class entry)

The number is `ClassBody.additionalSkills` + Intelligence modifier, picked at level 1.

**key attribute**

> For instance, this is the attribute modifier you'll use to determine the Difficulty Class (DC) associated with your character's class features and feats. This is called your class DC. If your character is a member of a spellcasting class, this key attribute is used to calculate spell DCs and similar values.
>
> Most classes are associated with one key attribute modifier, but some allow you to choose from two options. For instance, if you're a witchwarper, you can choose either Intelligence or Charisma as your key attribute.
>
> Additionally, when you choose your character's class, they gain an attribute boost to their key attribute modifier, increasing that attribute modifier by 1.
>
> — _Starfinder Player Core_, p. 99 (ORC; text as on Archives of Nethys, which matches the book)

The class's `keyAttributes`. With more than one, the player picks one (the class carries an `attributeBoosts` effect whose `chooseOneOf` lists them), and the class boost goes to it. `REF_KIND_KEY_ATTRIBUTE_MODIFIER` and an unset `GrantSpellcasting.attribute` read it, except on an innate entry, where unset means Charisma.

**class DC**

> A class DC sets the difficulty for certain abilities granted by your character’s class. This DC equals 10 plus their proficiency bonus for their class DC (+3 for most 1st-level characters) plus the modifier for the class’s key attribute modifier.
>
> — _Starfinder Player Core_, p. 25 (ORC; text as on Archives of Nethys, which matches the book)

Class DC = 10 + key attribute modifier + proficiency bonus for `SELECTOR_TARGET_CLASS_DC` (granted by the class) + modifiers.

**AC**

> Armor Class = 10 + Dexterity modifier (up to your armor's Dex Cap) + proficiency bonus + armor's item bonus to AC + other bonuses + penalties
>
> Use your proficiency bonus for the category (light, medium, or heavy) or the specific type of armor you're wearing.
>
> — _Starfinder Player Core_, p. 395 (ORC; text as on Archives of Nethys, which matches the book)

AC = 10 + Dexterity modifier (capped by the `dexCap` of the armor that counts for AC) + proficiency bonus for that armor's `category` (`ARMOR_CATEGORY_UNARMORED` when no armor counts) + its `acBonus` + modifiers. `SELECTOR_TARGET_UNARMORED` modifiers count only while the character is unarmored (see [`Selector.key`](#selectorkey)).

## Validation layers

Validation has three layers; each catches things the others do not.

1. **Strict JSON Schema** (`gen/jsonschema/sf2e.v1.<Message>.jsonschema.strict.json`). It enforces field names, enum names and id patterns, and rejects `*_UNSPECIFIED`. `repeated.min_items` shows up as `minItems` (so an explicit `[]` fails) and `string.min_len` as `minLength`. Field-level required fields (`buf.validate.field.required`) are listed under `required` by their JSON (lowerCamelCase) names. The lenient schema (`*.jsonschema.json`) accepts proto (snake_case) names for optional fields, but a required field must use its JSON name: `{bonus_type: …}` fails `Modifier` there while `fromJson` accepts it (tightened in v0.2.0).
2. **`fromJson`** (protobuf-es). It rejects a message that sets more than one member of a oneof, and unknown fields.
3. **protovalidate** annotations (`buf.validate`). Id patterns, enum rules, `min_items`, `min_len` and field-level `required` are also carried into the strict JSON Schema; required oneofs and CEL rules are not. A consumer or the S2 validator must run protovalidate or implement those checks itself (see "Required oneofs" and the S2 duties below).

Rules for consumers:

- **Run both the strict JSON Schema and `fromJson`.** Oneof members render as ordinary optional properties, so a double-set oneof passes the schema and only `fromJson` rejects it.
- **Required oneofs are enforced only by protovalidate.** `buf.validate.oneof.required` (on `Expr.value`, `Predicate.test`, `Effect.kind`, `GrantEntity.source`, `ChoicePreset.value`, `PresetPick.kind`, `ChoiceSet.options`, `Immunity.target`, `GrantPlace.host`, `GrantSlot.target`, `GrantHands.amount` and `SetSize.to`) is reflected in neither the strict JSON Schema nor `fromJson`, so both accept an empty oneof.
- **Required fields are enforced at one of two levels.** Under explicit presence an unset scalar or enum has no value, so pattern and enum rules never check presence ([MODEL-031 and MODEL-032](specs/data-model.md)).
  - **Field-level** (`buf.validate.field.required`): the fields listed in MODEL-031. protovalidate rejects them unset and the strict JSON Schema lists them under `required`; `fromJson` accepts them missing. Strings without a pattern also carry `min_len: 1`, so an explicit `""` fails.
  - **Container-only** (protovalidate CEL, not in the JSON Schema's `required`): a whole entity's `name`, `text`, `provenance` (with `sourceId` and `releaseDate`), body, and body fields `ancestry.size`, `class.keyAttributes`, `class.classTrait`, `subclass.classId`, `subclass.subclassKind`, `feat.category`, `skill.attribute`, `deity.divineAttributes`, `deity.divineSkillIds`, `ritual.rank`, `ritual.primaryCheck` and `material.grades`. One rule per field checks every item of `ReleaseBundle.entities` (`release_bundle.entity_<field>`) and `Override.entity` when `op` is `OVERRIDE_OP_REPLACE` (`override.replace_entity_<field>`, next to `override.replace_entity_body`). They are not field rules because a PATCH override carries a partial entity with only what its `fieldMask` names: `feat: {level: 2}` under `feat.level`, or `provenance: {page: 3}` under `provenance.page`, is valid.
  - **PATCH convention.** A PATCH partial needs only `id`. Deeper messages keep their field rules, so a PATCH that sets one (an `ActionCost`, `Bulk`, `WeaponStats`, `ArmorStats`, or a predicate, expr or selector message) carries it complete: under the mask `feat.actionCost.actions` the partial still sets `actionCost.kind`.
- **`FieldMask` is a plain string** in JSON, with no path check.

The sf2e-data validator (S2) must also check what no generated layer does; the checklist is [S2 validator duties](migration/s2-sf2e-data.md#s2-validator-duties). Nine of the duties shape authored data:

- `fieldMask` paths exist on `Entity` and are lowerCamelCase in JSON; a PATCH `fieldMask` path that names a body member (such as `feat.level`) names the target's body member, the same oneof case as the target, otherwise the patch clears the target's body and switches its kind.
- `Effect.id`, `ChoiceSet.id` and `Effect.toggleId` are each unique within an `effects` list, an entity's or an `ItemVariant`'s. The same toggle id in two of an item's and its variants' lists is the same toggle. So `Ref.choiceId`, `Term.choiceId` and the other choice references are unambiguous (`GrantSpellcasting.id` is scoped differently: see "Reference conventions").
- No layer resolves the choice references, so the S2 validator checks them: the choice ids listed in [Choice scope](#choice-scope), `ChoicePreset.choiceId`, the option slug in `Term.value`, and `AttributeChoice.fromDeity` (see the checklist).
- An item that goes into any slot but a `SLOT_KIND_STORAGE` slot or a mount sets `installsInto`.
- A `GrantSlot` adds no `SLOT_KIND_UPGRADE` slot to a shield (protovalidate checks only the shield's own slots).
- `GrantPlace.itemId` names an item the character is granted.
- `GrantPlace.slot` names a slot of that item.
- `RitualBody.cast` has the kind `ACTION_KIND_ACTIVITY`.
- Each id in `ActionBody.skillIds` names a skill.

### Reference closure

The closure is every entity id an entity or override refers to. The tests of the two level-1 bundles (Authoring examples) check exactly this list, and every item must resolve to an entity:

Entity-id keys: `entityId`, `targetId`, `ancestryId`, `classId`, `conditionId`, `featureIds`, `spellId`, `spellIds`, `traditions`, `traditionId`, `movementId`, `senseId`, `damageTypeId`, `groupId`, `divineSkillIds`, `overrides`, `explicit.ids`, `grantLanguage.fixed`, `groupIds`, `damageTypeIds`, `itemIds`, `hasInstalledIds`, `itemId`, `baseItemId`, `unarmedAttackIds`, `prerequisiteSkillId`, `skillIds`

(`parent.key` means `key` directly inside `parent`; `overrides` is `ConditionBody.overrides`.) In addition:

- `Selector.key` when `target` is `SELECTOR_TARGET_SKILL`, `SELECTOR_TARGET_SPEED`, `SELECTOR_TARGET_STRIKE_ATTACK` or `SELECTOR_TARGET_STRIKE_DAMAGE`;
- `Term.value` when `kind` is `TERM_KIND_SELF_CONDITION`, `TERM_KIND_HAS_ENTITY`, `TERM_KIND_WEAPON_GROUP` or `TERM_KIND_CHOICE_EQUALS`;
- the `entityId` of a `PresetPick` and of a `GrantProficiency.redundantGrant` (a `GrantEntity`, so its `entityId` is already a key above);
- trait names, as `trait.<name>`: `SpellcastingMatch.featTraits`, `Entity.traits[].name`, `ChoiceFilter.traits`, `Immunity.trait`, `AncestryBody.featTraits`, `HeritageBody.featTraits`, `GrantFeatPool.traits`, `ProgressionBody.lineageTrait`, `ClassBody.classTrait`, `WeaponMatch.traits`, `ArmorMatch.traits`, `ItemMatch.traits`, `Slot.occupantTraits`, `WeaponMode.traits`, `ItemVariant.traits`, `ModifyItem.removeTraits`, `ModifyItem.addTraits`, `SpellGrant.removeTraits`, `ChoiceOption.trait` and `Term.value` for the `*_TRAIT` kinds;
- `trait.holy` and `trait.unholy` whenever a `GrantSanctification` effect is present (convention ids, no field names them).

`choiceId` (also on `GrantProficiency` and `ChoicePreset`), `choiceIds`, `fromChoice` (also on `GrantFeatPool` and `WeaponMatch`), `damageTypeChoice`, `groupChoice`, `traitsChoice` (also on `ModifyItem`), `matchesChoice`, `traditionChoice`, `replacesChoice`, `toggleId`, `Slot.id`, `GrantPlace.slot`, `WeaponMode.id`, `BuiltIn.id` and `ItemBody.exclusiveGroups` are local slugs. `GrantSpellcasting.id` is a character-scoped slug, which `entryId` and `entryIds` name. None is an entity id, and `sourceId` names a source.

## Authoring examples

A full level-1 caster, with vocabulary, progression, a variant that grants extra archetype feat slots (`variant.example-extra-feats`), ancestry, heritage, background, class, subclass, spells, a feat, a weapon and a PATCH override, is in [`test/fixtures/valid/l1-caster/bundle.yaml`](../test/fixtures/valid/l1-caster/bundle.yaml). The gear counterpart is [`test/fixtures/valid/l1-gear/bundle.yaml`](../test/fixtures/valid/l1-gear/bundle.yaml): a fist every character has, a pistol, light armor with an upgrade slot and the upgrade for it, a container, a shield, a grenade, a launcher that fires grenades, a class feature that grants a weapon configured by its choices, and a heritage that grants natural armor. Every fixture's text is made up and marked `TEXT_ORIGIN_ORIGINAL`.

Each `Effect` carries an `activation`, an optional `when` predicate and exactly one `kind`. One example per kind:

### `armorFamiliarity` (armor-familiarity)

From `test/fixtures/valid/effect/armor-familiarity.yaml`. Medium armor counts as light and heavy armor as medium for proficiency.

```yaml
activation: ACTIVATION_PASSIVE
armorFamiliarity:
  armor:
    - categories:
        - ARMOR_CATEGORY_MEDIUM
        - ARMOR_CATEGORY_HEAVY
```

### `armorStrength` (armor-strength)

From `test/fixtures/valid/effect/armor-strength.yaml`. Constitution also meets the armor's Strength threshold, and armor is lighter once Strength does.

```yaml
activation: ACTIVATION_PASSIVE
armorStrength:
  penaltyAlternatives:
    - ATTRIBUTE_CONSTITUTION
  bonus: 2
  reduceWornBulk: 1
```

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

### `attributeBoosts` (attribute-boosts-barred)

From `test/fixtures/valid/effect/attribute-boosts-barred.yaml`. The ancestry's free boosts can't raise the attributes in `barredAncestryBoosts`. That covers both free boosts of a player who takes two in place of the printed ones ([RULING-082](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-082)). Fixed boosts and boosts from other sources aren't affected.

```yaml
activation: ACTIVATION_PASSIVE
attributeBoosts:
  fixed:
    - ATTRIBUTE_CHARISMA
  barredAncestryBoosts:
    - ATTRIBUTE_CHARISMA
```

### `attributeBoosts` (attribute-boosts-from-deity)

From `test/fixtures/valid/effect/attribute-boosts-from-deity.yaml`. With `fromDeity`, the choice is between the character's deity's divine attributes; `attributes` stays empty.

```yaml
activation: ACTIVATION_PASSIVE
attributeBoosts:
  chooseOneOf:
    - fromDeity: true
```

### `choiceSet` (choice-set-item-filter)

From `test/fixtures/valid/effect/choice-set-item-filter.yaml`. A pick from the simple ranged weapons the character is already trained in.

```yaml
activation: ACTIVATION_PASSIVE
choiceSet:
  id: example-weapon
  prompt: Pick a weapon.
  count:
    constant: 1
  filter:
    kind: ENTITY_KIND_ITEM
    rarity: RARITY_UNCOMMON
    item:
      kinds:
        - ITEM_KIND_WEAPON
      weapon:
        - categories:
            - WEAPON_CATEGORY_SIMPLE
          range: WEAPON_RANGE_RANGED
    minRank: PROFICIENCY_RANK_TRAINED
```

### `choiceSet` (choice-set-option-list)

From `test/fixtures/valid/effect/choice-set-option-list.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
choiceSet:
  id: example-traits
  prompt: Pick up to two traits.
  budget:
    constant: 2
  optional: true
  distinctAcrossInstances: true
  optionList:
    options:
      - id: sweep
        label: Sweep
      - id: reach
        label: Reach
        cost: 2
        when:
          term:
            kind: TERM_KIND_CHOICE_OPTION
            choiceId: example-form
            value: long
      - id: agile
        label: Agile
        cost: 1
        when:
          not:
            term:
              kind: TERM_KIND_CHOICE_OPTION
              choiceId: example-form
              value: short
```

### `choiceSet` (choice-set-lore-topics)

From `test/fixtures/valid/effect/choice-set-lore-topics.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
choiceSet:
  id: example-lore
  prompt: Pick a Lore.
  count:
    constant: 1
  allowLoreTopic: true
  loreTopics:
    - Spacefaring
    - Sampling
  filter:
    kind: ENTITY_KIND_SKILL
```

### `choiceSet` (choice-set-spell-filter)

From `test/fixtures/valid/effect/choice-set-spell-filter.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
choiceSet:
  id: example-spell
  prompt: Pick a spell and its rank.
  count:
    constant: 1
  filter:
    kind: ENTITY_KIND_SPELL
    maxLevel:
      constant: 3
    spell:
      cantrip: false
      traditionOf:
        classEntry: true
      pickedIn:
        entryId: example-casting
      pickRank: true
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
    kind: ENTITY_KIND_HERITAGE
    traits:
      - example-trait
    traitsMatch: TRAITS_MATCH_ANY
    maxLevel:
      ref:
        kind: REF_KIND_LEVEL
    rarity: RARITY_COMMON
    matchesChoice: other-choice
```

### `choiceSet` (choice-set-skill-min-rank)

From `test/fixtures/valid/effect/choice-set-skill-min-rank.yaml`. It offers only skills in which the character is already trained or better.

```yaml
activation: ACTIVATION_PASSIVE
choiceSet:
  id: example-skill
  prompt: Choose a skill
  filter:
    kind: ENTITY_KIND_SKILL
    minRank: PROFICIENCY_RANK_TRAINED
```

### `grantAccess` (grant-access)

From `test/fixtures/valid/effect/grant-access.yaml`. A pick of an uncommon item that any of these matches is verified ([Item choices](#item-choices)).

```yaml
activation: ACTIVATION_PASSIVE
grantAccess:
  items:
    - weapon:
        - itemIds:
            - item.example-cannon
    - itemIds:
        - item.example-lamp
```

### `grantEntity` (grant-entity)

From `test/fixtures/valid/effect/grant-entity.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantEntity:
  entityId: feat.example-feat
```

### `grantEntity` (grant-entity-item)

From `test/fixtures/valid/effect/grant-entity-item.yaml`. Grants an item with its grade and place; the place gives its state.

```yaml
activation: ACTIVATION_PASSIVE
grantEntity:
  entityId: item.example-optic
  grade: ITEM_GRADE_TACTICAL
  invested: true
  place:
    itemId: item.example-rig
    slot: mount
  charge: ITEM_CHARGE_FREE
```

### `grantEntity` (grant-entity-preset-lore)

From `test/fixtures/valid/effect/grant-entity-preset-lore.yaml`. Assurance-style: `presets` fill the granted entity's `assured-skill` choice with a Lore topic, so the player picks nothing for it.

```yaml
activation: ACTIVATION_PASSIVE
grantEntity:
  entityId: feat.example-assurance
  presets:
    - choiceId: assured-skill
      picks:
        picks:
          - lore: Spacefaring
```

### `grantEntity` (grant-entity-preset-from-choice)

From `test/fixtures/valid/effect/grant-entity-preset-from-choice.yaml`. `fromChoice` copies the picks of the granting entity's `example-deity-skill` choice; `ignorePrerequisites` grants the feat without meeting its prerequisites.

```yaml
activation: ACTIVATION_PASSIVE
grantEntity:
  entityId: feat.example-assurance
  ignorePrerequisites: true
  presets:
    - choiceId: assured-skill
      fromChoice: example-deity-skill
```

### `grantFeatPool` (grant-feat-pool)

From `test/fixtures/valid/effect/grant-feat-pool.yaml`. `fromChoice` names a `ChoiceSet` of the same entity that picks an ancestry; that ancestry's `featTraits` join the pool.

```yaml
id: example-adopted-ancestry
activation: ACTIVATION_PASSIVE
grantFeatPool:
  fromChoice: adopted-ancestry
```

### `grantFeatPool` (grant-feat-pool-traits)

From `test/fixtures/valid/effect/grant-feat-pool-traits.yaml`. `traits` adds the named traits to the pool.

```yaml
id: example-feat-pool
activation: ACTIVATION_PASSIVE
grantFeatPool:
  traits:
    - example-ancestry
```

### `grantFeatSlot` (grant-feat-slot)

From `test/fixtures/valid/effect/grant-feat-slot.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantFeatSlot:
  level: 3
  category: FEAT_CATEGORY_SKILL
```

### `grantHands` (grant-hands)

From `test/fixtures/valid/effect/grant-hands.yaml`. A pair of hands that can hold light items but not wield them.

```yaml
activation: ACTIVATION_PASSIVE
grantHands:
  add: 2
  maxBulk:
    kind: BULK_KIND_LIGHT
  holdOnly: true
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

### `grantLanguage` (grant-language-uncommon)

From `test/fixtures/valid/effect/grant-language-uncommon.yaml`. With `allowsUncommon`, the chosen languages can be uncommon, and such a pick is allowed and verified, unless the option that gives the languages is itself unverified. Without it, an uncommon pick is flagged as unverified. The field says nothing about rare languages.

```yaml
activation: ACTIVATION_PASSIVE
grantLanguage:
  choiceCount:
    constant: 2
  allowsUncommon: true
```

### `grantProficiency` (grant-proficiency)

From `test/fixtures/valid/effect/grant-proficiency.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantProficiency:
  selector:
    target: SELECTOR_TARGET_SAVE
    key: reflex
  rank: PROFICIENCY_RANK_EXPERT
  onRedundant: ON_REDUNDANT_CHOOSE_SKILL
```

A grant names the skill with the `selector`, or, with `choiceId` or `deityDivineSkill`, from a choice or the deity: the `selector` is then `SELECTOR_TARGET_SKILL` with no key.

### `grantProficiency` (grant-proficiency-choice)

From `test/fixtures/valid/effect/grant-proficiency-choice.yaml`. `choiceId` names a `ChoiceSet` in the same entity; every skill picked there is trained.

```yaml
activation: ACTIVATION_PASSIVE
grantProficiency:
  selector:
    target: SELECTOR_TARGET_SKILL
  rank: PROFICIENCY_RANK_TRAINED
  onRedundant: ON_REDUNDANT_CHOOSE_SKILL
  choiceId: example-leadership-skill
```

### `grantProficiency` (grant-proficiency-deity-skill)

From `test/fixtures/valid/effect/grant-proficiency-deity-skill.yaml`. The skill is the character's deity's divine skill (the one the character picks when the deity lists two).

```yaml
activation: ACTIVATION_PASSIVE
grantProficiency:
  selector:
    target: SELECTOR_TARGET_SKILL
  rank: PROFICIENCY_RANK_TRAINED
  onRedundant: ON_REDUNDANT_CHOOSE_SKILL
  deityDivineSkill: true
```

### `grantProficiency` (grant-proficiency-redundant-grant)

From `test/fixtures/valid/effect/grant-proficiency-redundant-grant.yaml`. With `ON_REDUNDANT_GRANT_ENTITY`, a character already trained in the skill at that rank or better gets `redundantGrant` instead; it is set exactly with that value, and its `presets` can name the skill.

```yaml
activation: ACTIVATION_PASSIVE
grantProficiency:
  selector:
    target: SELECTOR_TARGET_SKILL
    key: skill.example-performance
  rank: PROFICIENCY_RANK_TRAINED
  onRedundant: ON_REDUNDANT_GRANT_ENTITY
  redundantGrant:
    entityId: feat.example-assurance
    presets:
      - choiceId: assured-skill
        picks:
          picks:
            - entityId: skill.example-performance
```

### `grantProficiency` (grant-proficiency-choose-any-skill)

From `test/fixtures/valid/effect/grant-proficiency-choose-any-skill.yaml`. With `ON_REDUNDANT_CHOOSE_ANY_SKILL`, a character already trained in the skill at that rank or better ([RULING-025](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-025)) has to pick any skill or Lore they aren't trained in, whatever the redundant skill is. With `ON_REDUNDANT_CHOOSE_SKILL`, the replacement is a skill other than a Lore that they aren't trained in, or a Lore when the redundant skill is a Lore ([RULING-001](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-001)). Use the any-skill value only where an entry trains a Lore and its own text allows any skill as the replacement ([RULING-078](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-078)).

```yaml
activation: ACTIVATION_PASSIVE
grantProficiency:
  selector:
    target: SELECTOR_TARGET_SKILL
  rank: PROFICIENCY_RANK_TRAINED
  onRedundant: ON_REDUNDANT_CHOOSE_ANY_SKILL
  choiceId: example-order-lore
```

### `grantSanctification` (grant-sanctification)

From `test/fixtures/valid/effect/grant-sanctification.yaml`. The player picks holy, unholy or neither as the deity allows (keyed by the enclosing `Effect.id`); the pick grants `trait.holy` or `trait.unholy`.

```yaml
id: example-sanctification
activation: ACTIVATION_PASSIVE
grantSanctification: {}
```

### `grantSense` (grant-sense)

From `test/fixtures/valid/effect/grant-sense.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantSense:
  senseId: sense.example-vision
  range: 60
```

### `grantSlot` (grant-slot)

From `test/fixtures/valid/effect/grant-slot.yaml`. A compartment in the character's own body.

```yaml
activation: ACTIVATION_PASSIVE
grantSlot:
  slot:
    id: pouch
    kind: SLOT_KIND_STORAGE
    capacityBulk:
      kind: BULK_KIND_VALUE
      value: 1
  body: true
```

### `grantSpellcasting` (grant-spellcasting)

From `test/fixtures/valid/effect/grant-spellcasting.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantSpellcasting:
  id: example-casting
  traditionId: tradition.example-arcane
  kind: SPELLCASTING_KIND_SPONTANEOUS
  attribute: ATTRIBUTE_CHARISMA
  slots:
    - rank: 1
      count:
        constant: 2
  spellIds:
    - spell.example-spark
  choiceIds:
    - repertoire
```

### `grantSpells` (grant-spells)

From `test/fixtures/valid/effect/grant-spells.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantSpells:
  entry:
    entryId: example-casting
  spells:
    - spellId: spell.example-spark
    - spellId: spell.example-glow
      rank: 1
      removeTraits:
        - manipulate
    - rank: 3
      note:
        origin: TEXT_ORIGIN_ORIGINAL
        markdown: Example Chant, a made-up spell without an entry.
  choiceIds:
    - example-extra-spell
  signature: true
  onSpellList: true
```

### `grantSpells` (grant-spells-replace)

From `test/fixtures/valid/effect/grant-spells-replace.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
grantSpells:
  entry:
    classEntry: true
  choiceIds:
    - example-new-cantrip
  replacesChoice: example-old-cantrip
```

### `immunity` (immunity)

From `test/fixtures/valid/effect/immunity.yaml`.

```yaml
activation: ACTIVATION_WHILE_INVESTED
immunity:
  damageTypeId: damage-type.example-fire
```

### `mirrorProficiency` (mirror-proficiency)

From `test/fixtures/valid/effect/mirror-proficiency.yaml`. Once a class feature makes the character expert in simple weapons, the rank applies to martial ones.

```yaml
activation: ACTIVATION_PASSIVE
mirrorProficiency:
  from:
    target: SELECTOR_TARGET_WEAPON_PROFICIENCY
    key: WEAPON_CATEGORY_SIMPLE
  to:
    target: SELECTOR_TARGET_WEAPON_PROFICIENCY
    key: WEAPON_CATEGORY_MARTIAL
  minRank: PROFICIENCY_RANK_EXPERT
  classFeaturesOnly: true
```

### `modifier` (modifier)

From `test/fixtures/valid/effect/modifier.yaml`.

```yaml
id: example-bonus
activation: ACTIVATION_PASSIVE
modifier:
  selector:
    target: SELECTOR_TARGET_SKILL
    key: skill.example-skill
  bonusType: BONUS_TYPE_CIRCUMSTANCE
  value:
    constant: 1
  label: Example bonus
```

### `modifier` (modifier-all-checks-and-dcs)

From `test/fixtures/valid/effect/modifier-all-checks-and-dcs.yaml`. The selector has no key; the penalty reaches every check and DC.

```yaml
id: example-penalty
activation: ACTIVATION_PASSIVE
modifier:
  selector:
    target: SELECTOR_TARGET_ALL_CHECKS_AND_DCS
  bonusType: BONUS_TYPE_STATUS
  value:
    constant: -1
  label: Example penalty
```

### `modifyItem` (modify-item-area)

From `test/fixtures/valid/effect/modify-item-area.yaml`. An area attack beside the Strike of each melee weapon.

```yaml
id: example-sweep
activation: ACTIVATION_PASSIVE
label: Example Sweep
modifyItem:
  items:
    weapon:
      - range: WEAPON_RANGE_MELEE
  area:
    shape: AREA_SHAPE_BURST
    sizeFromReach: true
    save: AREA_SAVE_REFLEX
    actions: 2
```

### `modifyItem` (modify-item-armor)

From `test/fixtures/valid/effect/modify-item-armor.yaml`. The character's plates become heavy armor: the item bonus to AC goes up by 1, and the other numbers are replaced.

```yaml
activation: ACTIVATION_PASSIVE
modifyItem:
  items:
    itemIds:
      - item.example-plates
  armor:
    category: ARMOR_CATEGORY_HEAVY
    acBonusIncrease: 1
    dexCap: 1
    checkPenalty: 2
    speedPenalty: 10
    strengthRequirement: 3
```

### `modifyItem` (modify-item-bulk-grade)

From `test/fixtures/valid/effect/modify-item-bulk-grade.yaml`. The feat's own shield gets lighter and one grade better.

```yaml
activation: ACTIVATION_PASSIVE
modifyItem:
  items:
    itemIds:
      - item.example-scrap-shield
  bulk:
    kind: BULK_KIND_LIGHT
  grade: ITEM_GRADE_TACTICAL
```

### `modifyItem` (modify-item-damage)

From `test/fixtures/valid/effect/modify-item-damage.yaml`. A stronger unarmed attack of another damage type and group, with more range.

```yaml
activation: ACTIVATION_PASSIVE
modifyItem:
  items:
    itemIds:
      - item.example-jaws
  die: 8
  dice: 2
  damageTypeId: damage-type.example
  groupId: weapon-group.example
  rangeBonus: 10
```

### `modifyItem` (modify-item-extra-damage)

From `test/fixtures/valid/effect/modify-item-extra-damage.yaml`. An installed upgrade adds a die of another damage type, and persistent damage that grows with level.

```yaml
activation: ACTIVATION_WHILE_EQUIPPED
modifyItem:
  items:
    host: true
  extraDamage:
    - dice: 1
      die: 6
      damageTypeId: damage-type.example
    - value:
        levelTable:
          entries:
            - minLevel: 1
              value:
                constant: 1
            - minLevel: 11
              value:
                constant: 2
      damageTypeId: damage-type.example-other
      persistent: true
```

### `modifyItem` (modify-item-firing)

From `test/fixtures/valid/effect/modify-item-firing.yaml`. Area and automatic weapons can also make a Strike, and Auto-Fire reaches the whole range increment.

```yaml
activation: ACTIVATION_PASSIVE
modifyItem:
  items:
    weapon:
      - traits:
          - name: area
          - name: automatic
        traitsMatch: TRAIT_MODE_ANY
  allowAreaStrike: true
  fullRangeAutoFire: true
```

### `modifyItem` (modify-item-kickback)

From `test/fixtures/valid/effect/modify-item-kickback.yaml`. The weapon an upgrade is installed in has no kickback penalty.

```yaml
activation: ACTIVATION_WHILE_EQUIPPED
modifyItem:
  items:
    weapon:
      - host: true
  ignoreKickbackPenalty: true
```

### `modifyItem` (modify-item-shield)

From `test/fixtures/valid/effect/modify-item-shield.yaml`. A shield that gives more AC when its user takes cover behind it.

```yaml
activation: ACTIVATION_PASSIVE
modifyItem:
  items:
    itemIds:
      - item.example-plates
  shield:
    coverAcBonus: 4
```

### `modifyItem` (modify-item-strike-when)

From `test/fixtures/valid/effect/modify-item-strike-when.yaml`. An unarmed attack that only works in one form.

```yaml
activation: ACTIVATION_PASSIVE
modifyItem:
  items:
    itemIds:
      - item.example-claw
  strikeWhen:
    term:
      kind: TERM_KIND_TOGGLE_ACTIVE
      value: example-form
```

### `modifyItem` (modify-item-traits)

From `test/fixtures/valid/effect/modify-item-traits.yaml`. Sets the value of a trait the item may already have, and adds the traits picked in a choice.

```yaml
activation: ACTIVATION_PASSIVE
modifyItem:
  items:
    armor:
      - categories:
          - ARMOR_CATEGORY_LIGHT
          - ARMOR_CATEGORY_MEDIUM
          - ARMOR_CATEGORY_HEAVY
        traits:
          - name: bulwark
  removeTraits:
    - name: bulwark
  addTraits:
    - name: bulwark
      value: "4"
  traitsChoice: example-traits
```

### `modifySpellcasting` (modify-spellcasting-ids)

From `test/fixtures/valid/effect/modify-spellcasting-ids.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
modifySpellcasting:
  match:
    entryIds:
      - example-casting
      - example-focus
  traditionId: tradition.example-arcane
```

### `modifySpellcasting` (modify-spellcasting-kind)

From `test/fixtures/valid/effect/modify-spellcasting-kind.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
modifySpellcasting:
  match:
    kind: SPELLCASTING_KIND_INNATE
    featCategory: FEAT_CATEGORY_ANCESTRY
    featTraits:
      - example-folk
  classStatistics: true
```

### `note` (note)

From `test/fixtures/valid/effect/note.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
note:
  selector:
    target: SELECTOR_TARGET_PERCEPTION
  text:
    origin: TEXT_ORIGIN_ORIGINAL
    markdown: An example note.
```

### `note` (note-when-has-kind)

From `test/fixtures/valid/effect/note-when-has-kind.yaml`. `TERM_KIND_HAS_KIND` tests for a granted entity of a kind, here a deity.

```yaml
activation: ACTIVATION_PASSIVE
when:
  term:
    kind: TERM_KIND_HAS_KIND
    entityKind: ENTITY_KIND_DEITY
note:
  selector:
    target: SELECTOR_TARGET_PERCEPTION
  text:
    origin: TEXT_ORIGIN_ORIGINAL
    markdown: An example note that applies only to a character with a deity.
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

### `setSize` (set-size)

From `test/fixtures/valid/effect/set-size.yaml`.

```yaml
activation: ACTIVATION_PASSIVE
setSize:
  size: SIZE_SMALL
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
  text:
    origin: TEXT_ORIGIN_ORIGINAL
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

### `weaponFamiliarity` (weapon-familiarity)

From `test/fixtures/valid/effect/weapon-familiarity.yaml`. Weapons with a trait count one category lower for proficiency.

```yaml
activation: ACTIVATION_PASSIVE
weaponFamiliarity:
  weapon:
    - traits:
        - name: example
    - itemIds:
        - item.example-blade
```

### A configured weapon

From `test/fixtures/valid/gear/configured-weapon.yaml`: a class feature whose own weapon takes its damage type, group and traits from the player's picks.

```yaml
id: class-feature.example-forged-weapon
name: Example Forged Weapon
rarity: RARITY_COMMON
automation: AUTOMATION_FULL
text:
  - origin: TEXT_ORIGIN_ORIGINAL
    markdown: You shape a weapon of light.
classFeature:
  level: 1
effects:
  - id: type
    activation: ACTIVATION_PASSIVE
    choiceSet:
      id: example-type
      prompt: Pick a damage type.
      count:
        constant: 1
      explicit:
        ids:
          - damage-type.example
          - damage-type.example-other
  - id: group
    activation: ACTIVATION_PASSIVE
    choiceSet:
      id: example-group
      prompt: Pick a weapon group.
      count:
        constant: 1
      filter:
        kind: ENTITY_KIND_WEAPON_GROUP
  - id: traits
    activation: ACTIVATION_PASSIVE
    choiceSet:
      id: example-traits
      prompt: Pick traits.
      budget:
        constant: 2
      optionList:
        options:
          - id: sweep
            label: Sweep
            trait:
              name: sweep
          - id: reach
            label: Reach
            cost: 2
            trait:
              name: reach
          - id: two-hand
            label: Two-hand d10
            cost: 2
            trait:
              name: two-hand
              value: d10
  - id: weapon
    activation: ACTIVATION_PASSIVE
    grantEntity:
      entityId: item.example-forged-weapon
      state: ITEM_STATE_WIELDED
      weaponConfig:
        damageTypeChoice: example-type
        groupChoice: example-group
        traitsChoice: example-traits
  - id: attuned
    activation: ACTIVATION_PASSIVE
    when:
      term:
        kind: TERM_KIND_TOGGLE_ACTIVE
        value: example-attunement
    modifyItem:
      items:
        itemIds:
          - item.example-forged-weapon
      extraDamage:
        - value:
            ref:
              kind: REF_KIND_WEAPON_DICE
          damageTypeId: damage-type.example-other
```
