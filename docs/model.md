# Data model semantics

This is the normative description of how the S1 core model behaves. The messages live in `proto/sf2e/v1/`. Authored data is YAML in the proto3 JSON mapping (lowerCamelCase fields, prefixed enum names), and is published as one `ReleaseBundle` per source release. The requirements are in [specs/data-model.md](specs/data-model.md).

## Release order

Releases apply in a total, deterministic order built in two parts.

**Hard constraint: `supersedes`.** A release always applies after every release it supersedes (its `supersedes` list of `ReleaseRef`s), directly or transitively, whatever their dates or kinds. A cycle in `supersedes` is invalid data (an S2 validator check).

**Tie-break among the rest.** Repeatedly apply, out of the releases whose superseded releases have all been applied, the smallest by these keys, compared in turn until one differs:

1. **`releaseDate`**, ascending. Dates are `YYYY-MM-DD`, so string order is date order.
2. **Kind rank** of the release's source: `SOURCE_KIND_RULEBOOK`, `SOURCE_KIND_ADVENTURE`, `SOURCE_KIND_SCENARIO`, `SOURCE_KIND_GUIDE`, then `SOURCE_KIND_ERRATA`, then `SOURCE_KIND_FAQ`. So on one date, content sources apply first, then errata, then FAQs.
3. **`source.id`**, ascending (plain string comparison).

This is a topological sort by `supersedes` with those keys as the tie-break. For example, a same-date rulebook reprint that supersedes a FAQ applies after the FAQ, even though rulebooks normally sort first.

A later entity with the same id replaces the earlier one.

## Stacking

> There are three other types of bonus that frequently appear: circumstance bonuses, item bonuses, and status bonuses. If you have different types of bonuses that would apply to the same roll, you'll add them all. But if you have multiple bonuses of the same type, you can use only the highest bonus on a given roll—they aren't cumulative. For instance, if you have both a proficiency bonus and an item bonus, you add both to your d20 result, but if you have two item bonuses, you add only the higher of the two.
>
> — *Starfinder Player Core*, p. 392 (ORC; text as on Archives of Nethys, which matches the book)

> Penalties work very much like bonuses. You can have circumstance penalties, status penalties, and sometimes even item penalties. Like bonuses of the same type, you take only the worst all of various penalties of a given type. However, you can apply both a bonus and a penalty of the same type on a single roll. For example, if you had a +1 status bonus from an akashic download spell but a –2 status penalty from the sickened condition, you'd apply them both to your roll—so akashic download still helps even though you're feeling unwell.
>
> Unlike bonuses, penalties can also be untyped, in which case they won't be classified as “circumstance,” “item,” or “status.” Unlike other penalties, you always add all your untyped penalties together rather than simply taking the worst one. For instance, when you use attack actions, you incur a multiple attack penalty on each attack you make on your turn after the first attack of the turn, and when you attack a target that's beyond your weapon's normal range increment, you incur a range penalty on the attack. Because these are both untyped penalties, if you make multiple attacks at a faraway target, you'd apply both the multiple attack penalty and the range penalty to your roll.
>
> — *Starfinder Player Core*, p. 392 (ORC; text as on Archives of Nethys, which matches the book)

In the model, a `Modifier` has a `bonusType` (`BONUS_TYPE_CIRCUMSTANCE`, `BONUS_TYPE_ITEM`, `BONUS_TYPE_STATUS` or `BONUS_TYPE_UNTYPED`) and a signed `value`:

- Typed bonuses (circumstance, item, status): only the highest of each type counts.
- Typed penalties: only the worst of each type counts, and a bonus and a penalty of the same type both apply.
- Untyped penalties all add. (The rules don't define untyped bonuses beyond the proficiency bonus, which the model computes from `ProficiencyRank`; an untyped bonus in data also adds.)

The quoted penalties text keeps the book's own wording, including "the worst all of various penalties", which is a typo in print and on AoN alike.

## Overrides

An `Override` changes an entity defined in an earlier release (or earlier in the same bundle). `targetId` names the entity.

| `op` | `entity` | `fieldMask` | Effect |
|---|---|---|---|
| `OVERRIDE_OP_REPLACE` | required | none | The target is replaced by `entity`. |
| `OVERRIDE_OP_PATCH` | required | required | Only the fields named by `fieldMask` are copied from `entity` onto the target. |
| `OVERRIDE_OP_REMOVE` | none | none | The target is removed. |

`fieldMask` is a comma-separated string of paths in lowerCamelCase, for example `feat.level,traits`. `reason` and `errataRef` record why.

## Choice scope

Choice ids (`ChoiceSet.id`, `Ref.choiceId`, `Term.choiceId`, `GrantEntity.choiceId`, `ChoiceFilter.matchesChoice`) are local slugs. A choice id is scoped to the entity instance that grants it, so two entities may reuse the same slug without clashing. A reference resolves against the `ChoiceSet` in the same entity.

## Reference conventions

Some references travel in general-purpose string fields that the schema does not pattern. Authors and the S2 validator follow these conventions, and the closure check in the tests enforces the entity-id ones.

### `Selector.key`

| `target` | `key` |
|---|---|
| `SELECTOR_TARGET_SAVE` | `fortitude`, `reflex` or `will`. |
| `SELECTOR_TARGET_SKILL` | A skill entity id, `skill.<x>`. A Lore skill uses the lore-template skill id (the skill with `isLoreTemplate`, for example `skill.lore`); the topic is not in the key but comes from a `ChoiceSet` with `allowLoreTopic: true` in the same entity, whose pick is recorded as `lore:<topic>`. |
| `SELECTOR_TARGET_SPEED` | A movement entity id, `movement.<x>`. Unset means every speed. |
| `SELECTOR_TARGET_WEAPON_PROFICIENCY` | A `WeaponCategory` enum name, for example `WEAPON_CATEGORY_SIMPLE`. |
| `SELECTOR_TARGET_ARMOR_PROFICIENCY` | An `ArmorCategory` enum name, for example `ARMOR_CATEGORY_UNARMORED`. |
| `SELECTOR_TARGET_STRIKE_ATTACK`, `SELECTOR_TARGET_STRIKE_DAMAGE` | Optional. An item entity id (`item.<x>`) narrows to Strikes with that item; unset means every Strike. |
| `SELECTOR_TARGET_SPELL_ATTACK`, `SELECTOR_TARGET_SPELL_DC` | Optional. A `GrantSpellcasting.id` (unique across the character) narrows to that spellcasting entry, wherever it was granted; unset means every entry. |
| `SELECTOR_TARGET_ATTRIBUTE_CHECK` | Optional. An `Attribute` enum name. |
| Every other target | No key. |

`SELECTOR_TARGET_UNARMED` and `SELECTOR_TARGET_UNARMORED` select unarmed attacks and AC while unarmored, for modifiers. Proficiency in them is granted with `WEAPON_PROFICIENCY` / `WEAPON_CATEGORY_UNARMED` and `ARMOR_PROFICIENCY` / `ARMOR_CATEGORY_UNARMORED`.

### `Term.value`

| `kind` | `value` |
|---|---|
| `TERM_KIND_SELF_CONDITION` | A condition entity id, `condition.<x>`. |
| `TERM_KIND_HAS_ENTITY` | Any entity id. |
| `TERM_KIND_SELF_TRAIT`, `TERM_KIND_EFFECT_TRAIT`, `TERM_KIND_ACTION_TRAIT`, `TERM_KIND_ITEM_TRAIT`, `TERM_KIND_TARGET_TRAIT` | A trait name. `trait.<name>` must be a trait entity. |
| `TERM_KIND_WEAPON_GROUP` | A weapon-group entity id, `weapon-group.<x>`. |
| `TERM_KIND_WEAPON_CATEGORY` | A `WeaponCategory` enum name. |
| `TERM_KIND_ARMOR_CATEGORY` | An `ArmorCategory` enum name. |
| `TERM_KIND_CHOICE_EQUALS` | The picked entity id. The term's `choiceId` (a local slug) names the `ChoiceSet` in the same entity; the term is true when that `ChoiceSet` picked this entity. |
| `TERM_KIND_TOGGLE_ACTIVE` | A `toggleId` (local slug) in the same entity. |
| `TERM_KIND_PROFICIENCY_AT_LEAST` | Unused. The term uses its structured `selector` and `rank` fields instead: true when the proficiency rank in `selector` is at least `rank`. |

Trait names elsewhere (`Entity.traits[].name`, `ChoiceFilter.traits`, `Immunity.trait`) follow the same rule: `trait.<name>` must be a trait entity.

### `Ref`

| `kind` | Reads |
|---|---|
| `REF_KIND_LEVEL` | The character's level. |
| `REF_KIND_ATTRIBUTE_MODIFIER` | The modifier of `attribute`. |
| `REF_KIND_KEY_ATTRIBUTE_MODIFIER` | The modifier of the class key attribute. |
| `REF_KIND_CHOICE` | The number of entities currently picked for the `ChoiceSet` named by `choiceId` (0 when none). S1 has no numeric choice values, so this is the only integer a choice yields. |
| `REF_KIND_ITEM_GRADE` | The grade of the item carrying the effect, as its `ItemGrade` number (commercial 1 … paragon 7). |
| `REF_KIND_ITEM_LEVEL` | The level of the item carrying the effect. |
| `REF_KIND_CONDITION_VALUE` | The value of the condition named by `entityId` (0 when the character does not have it). |

`Ref.entityId` names the entity a ref reads. It is required for `REF_KIND_CONDITION_VALUE` and unused by the other kinds for now.

### Toggles

`Effect.label` and `Effect.toggleId` apply only when `activation` is `ACTIVATION_TOGGLED`. `toggleId` is set exactly when the activation is `ACTIVATION_TOGGLED` (an S2 validator check), and `label` is the toggle's display text.

### Choices and spellcasting

- `ChoiceFilter.kind` is the `EntityKind` the choice picks from. `traditionId` matches spells whose `traditions` contain it. For spells, `maxLevel` compares against the spell `rank`.
- `GrantSpellcasting.id` is a slug naming the entry, unique across the character's spellcasting entries (all the entities the character has, not just the granting one). `SPELL_ATTACK` and `SPELL_DC` selectors in any of the character's entities use it as their key; a class, for example, grants spell DC proficiency keyed to an entry its class feature grants. In a bundle, the ids are unique across all entities. `attribute` is optional; unset means the class key attribute.
- `GrantSpellcasting.spellIds` are fixed spells the entry always grants. Repertoire and spellbook picks come from `ChoiceSet`s in the same entity, named by `GrantSpellcasting.choiceIds`.
- A level-1 character starts with `ProgressionBody.startingWealth` (150 credits in the standard progression).
- The standard progression's feat slots are the ones every class shares. Class feats start "at 1st or 2nd level, depending on the class" (*Starfinder Player Core*, p. 100), so the shared schedule has class feats from 2nd level, and a class that grants a 1st-level class feat carries its own `grantFeatSlot` effect (`level: 1`, `FEAT_CATEGORY_CLASS`).

## Core formulas

These are the rules a consumer uses to compute a character from the data. Each quote is followed by how it maps onto the model. Every sum of modifiers applies the Stacking rules above.

**max HP**

> This section tells you how many Hit Points your character gains from their class at each level. To determine your character's starting Hit Points, add together the Hit Points they got when you chose their ancestry and the amount listed in this entry, which equals your Constitution modifier plus a fixed number. Classes that intend for characters to rush into battle with weapons raised gain a higher number of Hit Points each level, while characters who cast spells or engage in trickery gain fewer.
>
> Each time your character gains a level, they increase their maximum Hit Points by the amount listed in this entry. For more about calculating your character's Constitution modifier and determining their Hit Points, see Step 7: Record Class Details.
>
> — *Starfinder Player Core*, p. 99 (ORC; text as on Archives of Nethys, which matches the book)

Max HP = ancestry `hp` + (class `hpPerLevel` + Constitution modifier) × level, plus `SELECTOR_TARGET_HP_MAX` modifiers.

**proficiency bonus**

> When attempting a check that involves something you have some training in, you also add your proficiency bonus. This bonus depends on your proficiency rank: untrained, trained, expert, master, or legendary. If you're untrained, your bonus is +0—you must rely on raw talent and any situational bonuses. Otherwise, the bonus equals your character's level plus a certain amount depending on your rank. If your proficiency rank is trained, this bonus is equal to your level + 2, and higher proficiency ranks further increase the amount you add to your level.
>
> — *Starfinder Player Core*, p. 392 (ORC; text as on Archives of Nethys, which matches the book)

The bonus is 0 when untrained, otherwise level + 2, 4, 6 or 8 for `PROFICIENCY_RANK_TRAINED`, `_EXPERT`, `_MASTER` or `_LEGENDARY`.

**check modifier**

> Your character’s Perception modifier measures how alert they are, and is equal to their proficiency bonus in Perception plus their Wisdom modifier. See Perception for more.
>
> — *Starfinder Player Core*, p. 24 (ORC; text as on Archives of Nethys, which matches the book)

> For each kind of saving throw, add your character’s Fortitude, Reflex, or Will proficiency bonus (as appropriate) plus the attribute modifier associated with that kind of saving throw. For Fortitude saving throws, use your character’s Constitution modifier. For Reflex saving throws, use your character’s Dexterity modifier. For Will saving throws, use your character’s Wisdom modifier.
>
> — *Starfinder Player Core*, p. 24 (ORC; text as on Archives of Nethys, which matches the book)

A check modifier is the attribute modifier + proficiency bonus + modifiers. The attribute is the skill's `SkillBody.attribute`; Wisdom for Perception; Constitution, Dexterity and Wisdom for Fortitude, Reflex and Will; the spellcasting attribute for spell attacks.

**DC**

> When someone attempts a check against you, you might need to defend with one of your statistics that's normally a modifier, such as your “Reflex DC.” Rather than rolling a check of your own, you need to generate a fixed DC based on your modifier. Your DC for a given statistic is 10 + the total modifier for that statistic. So if you have a +4 Reflex save, your Reflex DC is 14.
>
> — *Starfinder Player Core*, p. 393 (ORC; text as on Archives of Nethys, which matches the book)

> Spell DC = 10 + spellcasting attribute modifier + proficiency bonus + other bonuses + penalties
>
> — *Starfinder Player Core*, p. 395 (ORC; text as on Archives of Nethys, which matches the book)

A DC is 10 + the matching check modifier (spell DC = 10 + spell attack modifier, without attack-only modifiers).

**additional trained skills**

> You gain the trained proficiency rank in several skills. The exact number depends on your class, and some classes specify certain additional skills that you're trained in.
>
> — *Starfinder Player Core*, p. 100 (ORC; text as on Archives of Nethys, which matches the book)

> Trained in a number of additional skills equal to 3 plus your Intelligence modifier
>
> — *Starfinder Player Core*, p. 116 (ORC; book text, from a class entry)

The number is `ClassBody.additionalSkills` + Intelligence modifier, picked at level 1.

**key attribute**

> For instance, this is the attribute modifier you'll use to determine the Difficulty Class (DC) associated with your character's class features and feats. This is called your class DC. If your character is a member of a spellcasting class, this key attribute is used to calculate spell DCs and similar values.
>
> Most classes are associated with one key attribute modifier, but some allow you to choose from two options. For instance, if you're a witchwarper, you can choose either Intelligence or Charisma as your key attribute.
>
> Additionally, when you choose your character's class, they gain an attribute boost to their key attribute modifier, increasing that attribute modifier by 1.
>
> — *Starfinder Player Core*, p. 99 (ORC; text as on Archives of Nethys, which matches the book)

The class's `keyAttributes`. With more than one, the player picks one (the class carries an `attributeBoosts` effect whose `chooseOneOf` lists them), and the class boost goes to it. `REF_KIND_KEY_ATTRIBUTE_MODIFIER` and an unset `GrantSpellcasting.attribute` read it.

**class DC**

> A class DC sets the difficulty for certain abilities granted by your character’s class. This DC equals 10 plus their proficiency bonus for their class DC (+3 for most 1st-level characters) plus the modifier for the class’s key attribute modifier.
>
> — *Starfinder Player Core*, p. 25 (ORC; text as on Archives of Nethys, which matches the book)

Class DC = 10 + key attribute modifier + proficiency bonus for `SELECTOR_TARGET_CLASS_DC` (granted by the class) + modifiers.

**AC**

> Armor Class = 10 + Dexterity modifier (up to your armor's Dex Cap) + proficiency bonus + armor's item bonus to AC + other bonuses + penalties
>
> Use your proficiency bonus for the category (light, medium, or heavy) or the specific type of armor you're wearing.
>
> — *Starfinder Player Core*, p. 395 (ORC; text as on Archives of Nethys, which matches the book)

AC = 10 + Dexterity modifier (capped by the worn armor's `dexCap`) + proficiency bonus for the armor's `category` (`ARMOR_CATEGORY_UNARMORED` when none) + the armor's `acBonus` + modifiers.

## Validation layers

Validation has three layers, and each one catches things the others do not.

1. **Strict JSON Schema** (`gen/jsonschema/sf2e.v1.<Message>.jsonschema.strict.json`). It enforces field names, enum names, id patterns, and rejects `*_UNSPECIFIED`. `repeated.min_items` shows up as `minItems`, so it rejects an explicit `[]`; `string.min_len` shows up as `minLength`. Field-level required fields (`buf.validate.field.required`) are listed under `required`, by their JSON (lowerCamelCase) names. The same holds for the lenient schema (`*.jsonschema.json`): it accepts proto (snake_case) names for optional fields, but a required field must use its JSON name, so `{bonus_type: …}` fails `Modifier` there while `fromJson` accepts it. This tightened the lenient schema in v0.2.0.
2. **`fromJson`** (protobuf-es). It rejects a message that sets more than one member of a oneof, and unknown fields.
3. **protovalidate** annotations (`buf.validate`). Some of these constraints (id patterns, enum rules, `min_items`, `min_len`, field-level `required`) are carried into the strict JSON Schema; others (required oneofs, CEL rules) are not. A consumer or the S2 validator must either run protovalidate against the annotations or implement the protovalidate-only checks itself. Those checks are listed under "Required oneofs" and in the S2 duties below.

Rules for consumers:

- **Run both the strict JSON Schema and `fromJson`.** The JSON Schema does not enforce oneofs: members render as ordinary optional properties, so a double-set oneof passes the schema and only `fromJson` rejects it.
- **Required oneofs are enforced only by protovalidate.** `buf.validate.oneof.required` (on `Expr.value`, `Predicate.test`, `Effect.kind`, `GrantEntity.source`, `ChoiceSet.options` and `Immunity.target`) is not reflected in the strict JSON Schema or in `fromJson`, so both accept an empty oneof.
- **Required fields are enforced at one of two levels.** Under explicit presence an unset scalar or enum has no value, so pattern and enum rules alone never check presence; required fields say so explicitly (MODEL-031, MODEL-032).
  - **Field-level** (`buf.validate.field.required`): `Source` `id`, `title`, `kind`, `publisher`, `license`, `attribution`; `SourceRelease` and `ReleaseRef` `sourceId`, `releaseDate`; `Override` `targetId`, `op`; `Entity.id`; `TextBlock` `origin`, `markdown`; `Trait.name`; `Effect.activation`; `Modifier` `selector`, `bonusType`, `value`; `Note` `selector`, `markdown`; `GrantProficiency` `selector`, `rank`; `EntityIdList.ids`; `SetSpeed.value`; `GrantSense.senseId`; `DamageAdjustment` `damageTypeId`, `value`; `Resource` `max`, `recharge`; `GrantSpellcasting.kind`; `GrantFeatSlot.category`; `SubclassSlot.subclassKind`; `FeatSlot.category`; `MaxRankAtLevel.rank`; `ActionCost.kind`; `Bulk.kind`; `WeaponStats.category`; `ArmorStats.category`; `ItemVariant.grade`; `Selector.target`; `Term.kind`; `Compare` `lhs`, `op`, `rhs`; `Ref.kind`; `Op.operator`; `LevelTableEntry.value`; `ReleaseBundle` `schemaVersion`, `source`, `release`; `Manifest.schemaVersion`; `ManifestSource` `id`, `title`, `kind`, `license`; `ManifestRelease` `releaseDate`, `path`, `sha256`. protovalidate rejects them unset, and the strict JSON Schema lists them under `required`, so they fail there too; `fromJson` accepts them missing. Strings without a pattern also carry `min_len: 1`, so an explicit `""` fails as well.
  - **Container-only** (protovalidate CEL, not in the JSON Schema's `required`): a whole entity's `name`, `text`, `provenance` (with `sourceId` and `releaseDate`), body, and body fields `ancestry.size`, `class.keyAttributes`, `subclass.classId`, `subclass.subclassKind`, `feat.category` and `skill.attribute`. One rule per field checks every item of `ReleaseBundle.entities` (`release_bundle.entity_<field>`) and `Override.entity` when `op` is `OVERRIDE_OP_REPLACE` (`override.replace_entity_<field>`, next to `override.replace_entity_body`). They are not field rules because a PATCH override carries a partial entity with only what its `fieldMask` names: `feat: {level: 2}` under `feat.level`, or `provenance: {page: 3}` under `provenance.page`, is valid. Like the required oneofs, these are protovalidate-only.
  - **PATCH convention.** A PATCH partial needs only `id`. Deeper messages keep their field rules, so a PATCH that sets one of them (an `ActionCost`, `Bulk`, `WeaponStats`, `ArmorStats`, or a predicate, expr or selector message) carries it complete: under the mask `feat.actionCost.actions` the partial still sets `actionCost.kind`.
- **`FieldMask` is a plain string** in JSON, with no path check.

The sf2e-data validator (S2) must also check these rules, because no generated layer does:

- `fieldMask` paths exist on `Entity` and are lowerCamelCase in JSON, and a PATCH `fieldMask` path that names a body member (such as `feat.level`) names the target's body member, the same oneof case as the target; otherwise the patch would clear the target's body and switch its kind.
- A patched entity (the target after a PATCH is applied) is still whole: the container-only fields above hold for it, because protovalidate checks only the partial.
- The entity id prefix equals the body member name, with `_` changed to `-` (`class_feature` is `class-feature.<slug>`).
- REPLACE and PATCH carry `entity`, PATCH carries `fieldMask`, and REMOVE carries neither.
- `entity.id` equals `targetId`.
- An empty oneof is rejected (every required oneof above), and every required field above is set, if the validator does not run protovalidate itself.
- `Effect.id` and `ChoiceSet.id` are unique within an entity (otherwise `Ref.choiceId`, `Term.choiceId` and the other choice references are ambiguous).
- `supersedes` has no cycle.
- `toggleId` is set exactly when `activation` is `ACTIVATION_TOGGLED`.
- `Selector.key`, `Term.value` and `Ref.entityId` follow "Reference conventions" for their kind, and a `PROFICIENCY_AT_LEAST` term sets `selector` and `rank`.
- `SPELL_ATTACK` and `SPELL_DC` keys name a `GrantSpellcasting.id` granted anywhere in the character (or bundle), `GrantSpellcasting.id`s are unique across it, and every `GrantSpellcasting.choiceIds` entry names a `ChoiceSet` in the same entity.
- Every referenced entity id resolves within the available releases (the reference closure below), and `provenance.sourceId` equals the bundle's `source.id`.

### Reference closure

The closure is every entity id an entity or override refers to. The level-1 caster test checks exactly this list, and every item must resolve to an entity:

Entity-id keys: `entityId`, `targetId`, `ancestryId`, `classId`, `conditionId`, `featureIds`, `spellIds`, `traditions`, `traditionId`, `movementId`, `senseId`, `damageTypeId`, `groupId`, `overrides`, `explicit.ids`, `grantLanguage.fixed`

(`parent.key` means `key` directly inside `parent`; `overrides` is `ConditionBody.overrides`.) In addition:

- `Selector.key` when `target` is `SELECTOR_TARGET_SKILL`, `SELECTOR_TARGET_SPEED`, `SELECTOR_TARGET_STRIKE_ATTACK` or `SELECTOR_TARGET_STRIKE_DAMAGE`;
- `Term.value` when `kind` is `TERM_KIND_SELF_CONDITION`, `TERM_KIND_HAS_ENTITY`, `TERM_KIND_WEAPON_GROUP` or `TERM_KIND_CHOICE_EQUALS`;
- trait names, as `trait.<name>`: `Entity.traits[].name`, `ChoiceFilter.traits`, `Immunity.trait`, and `Term.value` for the `*_TRAIT` kinds.

`choiceId`, `choiceIds` and `toggleId` are local slugs and `GrantSpellcasting.id` is a character-scoped slug; none is an entity id, and `sourceId` names a source.

## Authoring examples

A full level-1 caster, with vocabulary, progression, a variant that grants extra archetype feat slots (`variant.example-extra-feats`), ancestry, heritage, background, class, subclass, spells, a feat, a weapon and a PATCH override, is in [`test/fixtures/valid/l1-caster/bundle.yaml`](../test/fixtures/valid/l1-caster/bundle.yaml). Every fixture's text is made up and marked `TEXT_ORIGIN_ORIGINAL`.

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
    key: reflex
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

### `immunity` (immunity)

From `test/fixtures/valid/effect/immunity.yaml`.

```yaml
activation: ACTIVATION_WHILE_INVESTED
immunity:
  damageTypeId: damage-type.example-fire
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
