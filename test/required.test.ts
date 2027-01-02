// Tests for docs/specs/data-model.md: required fields (MODEL-031) and
// whole-entity container rules (MODEL-032).
import { getOption, ScalarType } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { escapeRegExp } from "../scripts/cli.mjs";
import { field as fieldRules } from "../gen/ts/buf/validate/validate_pb.js";
import {
  checkBoth,
  messageSchema,
  protovalidateViolations,
} from "./helpers/model.js";

type Obj = Record<string, unknown>;

const without = (o: Obj, k: string): Obj =>
  Object.fromEntries(Object.entries(o).filter(([key]) => key !== k));

const source = {
  id: "example",
  title: "Example",
  kind: "SOURCE_KIND_RULEBOOK",
  publisher: "Example Press",
  license: "LICENSE_ORIGINAL",
  attribution: "Example attribution.",
};
const release = { sourceId: "example", releaseDate: "2026-01-01" };
const selector = { target: "SELECTOR_TARGET_AC" };
const expr = { constant: 1 };

/**
 * The required-fields table (MODEL-031), as `Message.jsonName`. `Entity(whole)` rows are the MODEL-032
 * whole-entity fields. Every entry is either a field-level rule (REQUIRED) or a container rule (CONTAINER).
 */
const TABLE = [
  "Source.id",
  "Source.title",
  "Source.kind",
  "Source.publisher",
  "Source.license",
  "Source.attribution",
  "Reprint.id",
  "Reprint.title",
  "Reprint.printing",
  "Reprint.attribution",
  "Reprint.trademarkNotice",
  "SourceRelease.sourceId",
  "SourceRelease.releaseDate",
  "ReleaseRef.sourceId",
  "ReleaseRef.releaseDate",
  "Override.targetId",
  "Override.op",
  "Entity.id",
  "Entity(whole).name",
  "Entity(whole).text",
  "Entity(whole).provenance",
  "Provenance.sourceId",
  "Provenance.releaseDate",
  "TextBlock.origin",
  "TextBlock.markdown",
  "Trait.name",
  "Effect.activation",
  "Modifier.selector",
  "Modifier.bonusType",
  "Modifier.value",
  "Note.selector",
  "Note.text",
  "GrantProficiency.selector",
  "GrantProficiency.rank",
  "EntityIdList.ids",
  "ChoiceOption.id",
  "ChoiceOption.label",
  "ChoicePreset.choiceId",
  "SetSpeed.value",
  "GrantSense.senseId",
  "DamageAdjustment.damageTypeId",
  "DamageAdjustment.value",
  "Resource.max",
  "Resource.recharge",
  "GrantSpellcasting.id",
  "GrantSpellcasting.kind",
  "SpellSlots.rank",
  "SpellSlots.count",
  "GrantSpells.entry",
  "ModifySpellcasting.match",
  "GrantFeatSlot.category",
  "AncestryBody.size",
  "ClassBody.keyAttributes",
  "ClassBody.classTrait",
  "SubclassBody.classId",
  "SubclassBody.subclassKind",
  "SubclassSlot.subclassKind",
  "FeatBody.category",
  "SkillBody.attribute",
  "DeityBody.divineAttributes",
  "DeityBody.divineSkillIds",
  "RitualBody.rank",
  "RitualBody.primaryCheck",
  "MaterialBody.grades",
  "MaterialStats.grade",
  "FeatSlot.category",
  "MaxRankAtLevel.rank",
  "ActionCost.kind",
  "Bulk.kind",
  "WeaponStats.category",
  "ArmorStats.category",
  "ItemVariant.grade",
  "Selector.target",
  "Slot.id",
  "Slot.kind",
  "AreaStats.shape",
  "WeaponMode.id",
  "WeaponMode.label",
  "BuiltIn.id",
  "BuiltIn.itemId",
  "GrantSlot.slot",
  "ModifyItem.items",
  "GrantAccess.items",
  "WeaponFamiliarity.weapon",
  "ArmorFamiliarity.armor",
  "MirrorProficiency.from",
  "MirrorProficiency.to",
  "Term.kind",
  "Compare.lhs",
  "Compare.op",
  "Compare.rhs",
  "Ref.kind",
  "Op.operator",
  "LevelTableEntry.value",
  "ReleaseBundle.schemaVersion",
  "ReleaseBundle.source",
  "ReleaseBundle.release",
  "Manifest.schemaVersion",
  "ManifestSource.id",
  "ManifestSource.title",
  "ManifestSource.kind",
  "ManifestSource.license",
  "ManifestRelease.releaseDate",
  "ManifestRelease.path",
  "ManifestRelease.sha256",
];

/**
 * MODEL-032 container rules: fields a whole entity must set, checked on `ReleaseBundle.entities` and on a
 * REPLACE `Override.entity`, but not on `Entity` or the nested message, so a PATCH partial stays minimal.
 * `rule` is the CEL rule id suffix; `drop` removes the field from a whole entity.
 */
const whole = {
  id: "feat.example",
  name: "Example",
  text: [{ origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Example." }],
  provenance: release,
};
const BODIES: Record<string, Obj> = {
  ancestry: { size: "SIZE_MEDIUM" },
  class: { keyAttributes: ["ATTRIBUTE_STRENGTH"], classTrait: "example" },
  subclass: { classId: "class.example", subclassKind: "style" },
  feat: { category: "FEAT_CATEGORY_GENERAL" },
  skill: { attribute: "ATTRIBUTE_DEXTERITY" },
  deity: {
    divineAttributes: ["ATTRIBUTE_CONSTITUTION", "ATTRIBUTE_CHARISMA"],
    divineSkillIds: ["skill.example"],
  },
  ritual: {
    rank: 2,
    primaryCheck: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Arcana" },
  },
  material: { grades: [{ grade: "MATERIAL_GRADE_LOW" }] },
};
const CONTAINER: Record<
  string,
  { rule: string; body: string; drop: (e: Obj) => Obj }
> = {
  "Entity(whole).name": {
    rule: "name",
    body: "feat",
    drop: (e) => without(e, "name"),
  },
  "Entity(whole).text": {
    rule: "text",
    body: "feat",
    drop: (e) => without(e, "text"),
  },
  "Entity(whole).provenance": {
    rule: "provenance",
    body: "feat",
    drop: (e) => without(e, "provenance"),
  },
  "Provenance.sourceId": {
    rule: "provenance_source_id",
    body: "feat",
    drop: (e) => ({ ...e, provenance: without(release, "sourceId") }),
  },
  "Provenance.releaseDate": {
    rule: "provenance_release_date",
    body: "feat",
    drop: (e) => ({ ...e, provenance: without(release, "releaseDate") }),
  },
  ...Object.fromEntries(
    Object.entries(BODIES).flatMap(([body, fields]) =>
      Object.keys(fields).map((k) => [
        `${{ ancestry: "AncestryBody", class: "ClassBody", subclass: "SubclassBody", feat: "FeatBody", skill: "SkillBody", deity: "DeityBody", ritual: "RitualBody", material: "MaterialBody" }[body]}.${k}`,
        {
          rule: `${body}_${k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`,
          body,
          drop: (e: Obj) => ({ ...e, [body]: without(e[body] as Obj, k) }),
        },
      ]),
    ),
  ),
};
/** Expects exactly one violation, from rule `id`, whose text starts as `prefix` says. */
function expectRule(violations: string[], prefix: RegExp, id: string): void {
  expect(violations).toHaveLength(1);
  expect(violations[0]).toMatch(prefix);
  expect(violations[0]).toMatch(new RegExp(` \\[${escapeRegExp(id)}\\]$`));
}
const wholeWith = (body: string): Obj => ({
  ...whole,
  id: `${body}.example`,
  [body]: BODIES[body],
});

/**
 * MODEL-031 field-level rules: for each message, a minimal valid sample (proto3 JSON) and its required fields.
 * The samples set every required field and nothing that is required only for some kinds.
 */
const REQUIRED: Record<string, { sample: Obj; required: string[] }> = {
  Slot: {
    sample: { id: "example-slot", kind: "SLOT_KIND_STORAGE" },
    required: ["id", "kind"],
  },
  AreaStats: { sample: { shape: "AREA_SHAPE_CONE" }, required: ["shape"] },
  WeaponMode: {
    sample: { id: "example-mode", label: "Example" },
    required: ["id", "label"],
  },
  BuiltIn: {
    sample: { id: "example-part", itemId: "item.example" },
    required: ["id", "itemId"],
  },
  GrantSlot: {
    sample: {
      slot: { id: "example-slot", kind: "SLOT_KIND_STORAGE" },
      body: true,
    },
    required: ["slot"],
  },
  ModifyItem: {
    sample: { items: { itemIds: ["item.example"] } },
    required: ["items"],
  },
  GrantAccess: {
    sample: { items: [{ itemIds: ["item.example"] }] },
    required: ["items"],
  },
  WeaponFamiliarity: {
    sample: { weapon: [{ itemIds: ["item.example"] }] },
    required: ["weapon"],
  },
  ArmorFamiliarity: {
    sample: { armor: [{ itemIds: ["item.example"] }] },
    required: ["armor"],
  },
  MirrorProficiency: {
    sample: { from: selector, to: selector },
    required: ["from", "to"],
  },
  Source: {
    sample: source,
    required: ["id", "title", "kind", "publisher", "license", "attribution"],
  },
  Reprint: {
    sample: {
      id: "example",
      title: "Example",
      printing: "1st",
      attribution: "Example attribution.",
      trademarkNotice: "Example trademark notice.",
    },
    required: ["id", "title", "printing", "attribution", "trademarkNotice"],
  },
  SourceRelease: { sample: release, required: ["sourceId", "releaseDate"] },
  ReleaseRef: { sample: release, required: ["sourceId", "releaseDate"] },
  Override: {
    sample: { targetId: "feat.example", op: "OVERRIDE_OP_REMOVE" },
    required: ["targetId", "op"],
  },
  Entity: { sample: { id: "feat.example" }, required: ["id"] },
  TextBlock: {
    sample: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Example." },
    required: ["origin", "markdown"],
  },
  Trait: { sample: { name: "example" }, required: ["name"] },
  Effect: {
    sample: {
      activation: "ACTIVATION_PASSIVE",
      grantSense: { senseId: "sense.example" },
    },
    required: ["activation"],
  },
  Modifier: {
    sample: { selector, bonusType: "BONUS_TYPE_ITEM", value: expr },
    required: ["selector", "bonusType", "value"],
  },
  Note: {
    sample: {
      selector,
      text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Example." },
    },
    required: ["selector", "text"],
  },
  GrantProficiency: {
    sample: { selector, rank: "PROFICIENCY_RANK_TRAINED" },
    required: ["selector", "rank"],
  },
  EntityIdList: { sample: { ids: ["feat.example"] }, required: ["ids"] },
  ChoiceOption: {
    sample: { id: "example", label: "Example" },
    required: ["id", "label"],
  },
  ChoicePreset: {
    sample: { choiceId: "example-choice", fromChoice: "example-other" },
    required: ["choiceId"],
  },
  SetSpeed: { sample: { value: { constant: 25 } }, required: ["value"] },
  GrantSense: { sample: { senseId: "sense.example" }, required: ["senseId"] },
  DamageAdjustment: {
    sample: { damageTypeId: "damage-type.example", value: { constant: 5 } },
    required: ["damageTypeId", "value"],
  },
  Resource: {
    sample: { max: expr, recharge: "RECHARGE_DAILY" },
    required: ["max", "recharge"],
  },
  GrantSpellcasting: {
    sample: { id: "example", kind: "SPELLCASTING_KIND_PREPARED" },
    required: ["id", "kind"],
  },
  SpellSlots: {
    sample: { rank: 0, count: { constant: 1 } },
    required: ["rank", "count"],
  },
  GrantSpells: {
    sample: { entry: { classEntry: true }, deitySpells: true },
    required: ["entry"],
  },
  ModifySpellcasting: {
    sample: { match: { entryIds: ["arcane"] }, classStatistics: true },
    required: ["match"],
  },
  GrantFeatSlot: {
    sample: { category: "FEAT_CATEGORY_GENERAL" },
    required: ["category"],
  },
  SubclassSlot: {
    sample: { subclassKind: "style" },
    required: ["subclassKind"],
  },
  FeatSlot: {
    sample: { category: "FEAT_CATEGORY_CLASS" },
    required: ["category"],
  },
  MaxRankAtLevel: {
    sample: { rank: "PROFICIENCY_RANK_TRAINED" },
    required: ["rank"],
  },
  ActionCost: { sample: { kind: "ACTION_KIND_REACTION" }, required: ["kind"] },
  Bulk: { sample: { kind: "BULK_KIND_LIGHT" }, required: ["kind"] },
  WeaponStats: {
    sample: { category: "WEAPON_CATEGORY_SIMPLE" },
    required: ["category"],
  },
  ArmorStats: {
    sample: { category: "ARMOR_CATEGORY_LIGHT" },
    required: ["category"],
  },
  MaterialStats: {
    sample: { grade: "MATERIAL_GRADE_LOW" },
    required: ["grade"],
  },
  ItemVariant: {
    sample: { grade: "ITEM_GRADE_COMMERCIAL" },
    required: ["grade"],
  },
  Selector: { sample: selector, required: ["target"] },
  Term: { sample: { kind: "TERM_KIND_SELF_TRAIT" }, required: ["kind"] },
  Compare: {
    sample: { lhs: expr, op: "COMPARE_OP_EQ", rhs: expr },
    required: ["lhs", "op", "rhs"],
  },
  Ref: { sample: { kind: "REF_KIND_LEVEL" }, required: ["kind"] },
  Op: {
    sample: { operator: "OPERATOR_ADD", args: [expr] },
    required: ["operator"],
  },
  LevelTableEntry: { sample: { value: expr }, required: ["value"] },
  ReleaseBundle: {
    sample: { schemaVersion: "0.2.0", source, release },
    required: ["schemaVersion", "source", "release"],
  },
  Manifest: { sample: { schemaVersion: "0.2.0" }, required: ["schemaVersion"] },
  ManifestSource: {
    sample: {
      id: "example",
      title: "Example",
      kind: "SOURCE_KIND_RULEBOOK",
      license: "LICENSE_ORIGINAL",
    },
    required: ["id", "title", "kind", "license"],
  },
  ManifestRelease: {
    sample: {
      releaseDate: "2026-01-01",
      path: "v1/example/2026-01-01.json",
      sha256: "a".repeat(64),
    },
    required: ["releaseDate", "path", "sha256"],
  },
};

describe("required fields (MODEL-031)", () => {
  it("[MODEL-031] field-level and container rules together cover the table exactly", () => {
    const fieldLevel = Object.entries(REQUIRED).flatMap(([m, { required }]) =>
      required.map((f) => `${m}.${f}`),
    );
    const container = Object.keys(CONTAINER);
    expect(
      fieldLevel.filter((f) => container.includes(f)),
      "no field is both",
    ).toEqual([]);
    expect([...fieldLevel, ...container].sort()).toEqual([...TABLE].sort());
  });

  it("[MODEL-031] exactly the field-level fields carry buf.validate required", async () => {
    const listed = Object.entries(REQUIRED).flatMap(([m, { required }]) =>
      required.map((f) => `${m}.${f}`),
    );
    const annotated: string[] = [];
    // Walk every message reachable from the roots, which together cover sf2e.v1.
    const seen = new Set<string>();
    const visit = async (name: string) => {
      if (seen.has(name)) return;
      seen.add(name);
      const m = await messageSchema(name);
      for (const f of m.fields) {
        if (getOption(f, fieldRules).required)
          annotated.push(`${m.name}.${f.jsonName}`);
        if (f.message?.typeName.startsWith("sf2e.v1."))
          await visit(f.message.name);
      }
    };
    for (const root of ["ReleaseBundle", "Manifest"]) await visit(root);
    for (const m of Object.keys(REQUIRED))
      expect(seen.has(m), `${m} reachable`).toBe(true);
    expect(annotated.sort()).toEqual(listed.sort());
  });

  it.each(Object.entries(REQUIRED))(
    "[MODEL-031] %s: the sample is valid",
    async (message, { sample }) => {
      const schema = await messageSchema(message);
      const ok = checkBoth(schema, message, sample);
      expect(ok.schemaOk, `${message} sample: ${ok.schemaErrors}`).toBe(true);
      expect(ok.fromJsonOk, `${message} sample: ${ok.fromJsonError}`).toBe(
        true,
      );
      expect(protovalidateViolations(schema, sample)).toEqual([]);
    },
  );

  it.each(
    Object.entries(REQUIRED).flatMap(([message, { sample, required }]) =>
      required.map((k) => [message, k, sample] as const),
    ),
  )("[MODEL-031] %s.%s: missing or empty fails", async (message, k, sample) => {
    const schema = await messageSchema(message);
    const field = schema.fields.find((f) => f.jsonName === k)!;
    const missing = without(sample, k);
    expect(
      protovalidateViolations(schema, missing),
      "missing (protovalidate)",
    ).toEqual([`${field.name}: value is required [required]`]);
    expect(
      checkBoth(schema, message, missing).schemaOk,
      "missing (strict JSON Schema)",
    ).toBe(false);

    // An explicit empty string or list is not "set" either, but an explicit 0 is. (Enums: MODEL-002 covers *_UNSPECIFIED.)
    const empty =
      field.fieldKind === "scalar" && field.scalar === ScalarType.STRING
        ? ""
        : field.fieldKind === "list"
          ? []
          : undefined;
    if (empty === undefined) return;
    const blank = { ...sample, [k]: empty };
    const violations = protovalidateViolations(schema, blank);
    expect(violations, "empty (protovalidate)").toHaveLength(1);
    expect(violations[0], "empty (protovalidate)").toMatch(
      new RegExp(
        `^${escapeRegExp(field.name)}: (must be at least 1 characters \\[string\\.min_len\\]|does not match regex pattern \`[^\`]+\` \\[string\\.pattern\\]|value is required \\[required\\])$`,
      ),
    );
    expect(
      checkBoth(schema, message, blank).schemaOk,
      "empty (strict JSON Schema)",
    ).toBe(false);
  });

  it("[MODEL-031] GrantProficiency.onRedundant stays optional (unset means ON_REDUNDANT_NONE)", async () => {
    const schema = await messageSchema("GrantProficiency");
    const f = schema.fields.find((x) => x.name === "on_redundant")!;
    expect(getOption(f, fieldRules).required).toBe(false);
    expect(
      protovalidateViolations(schema, REQUIRED.GrantProficiency.sample),
    ).toEqual([]);
  });
});

describe("whole entities in containers (MODEL-032)", () => {
  it.each(Object.keys(BODIES))(
    "[MODEL-032] a whole %s entity passes in a bundle and a REPLACE override",
    async (body) => {
      const bundle = await messageSchema("ReleaseBundle");
      const override = await messageSchema("Override");
      const e = wholeWith(body);
      expect(
        protovalidateViolations(bundle, {
          ...REQUIRED.ReleaseBundle.sample,
          entities: [e],
        }),
      ).toEqual([]);
      expect(
        protovalidateViolations(override, {
          targetId: e.id,
          op: "OVERRIDE_OP_REPLACE",
          entity: e,
        }),
      ).toEqual([]);
    },
  );

  it.each(Object.entries(CONTAINER))(
    "[MODEL-032] %s: required on bundle and REPLACE entities, not on a PATCH partial",
    async (_field, { rule, body, drop }) => {
      const bundle = await messageSchema("ReleaseBundle");
      const override = await messageSchema("Override");
      const e = drop(wholeWith(body));
      expectRule(
        protovalidateViolations(bundle, {
          ...REQUIRED.ReleaseBundle.sample,
          entities: [e],
        }),
        /^entities\[0\]: /,
        `release_bundle.entity_${rule}`,
      );
      expectRule(
        protovalidateViolations(override, {
          targetId: e.id as string,
          op: "OVERRIDE_OP_REPLACE",
          entity: e,
        }),
        /^a REPLACE override's entity /,
        `override.replace_entity_${rule}`,
      );
      const patch = {
        targetId: e.id,
        op: "OVERRIDE_OP_PATCH",
        fieldMask: "name",
        entity: e,
      };
      expect(
        protovalidateViolations(override, patch),
        "PATCH (protovalidate)",
      ).toEqual([]);
      const r = checkBoth(override, "Override", patch);
      expect(r.schemaOk, `PATCH (strict JSON Schema): ${r.schemaErrors}`).toBe(
        true,
      );
    },
  );

  it("[MODEL-032] a PATCH of another class field needs no classTrait; a malformed classTrait fails", async () => {
    const override = await messageSchema("Override");
    const patch = {
      targetId: "class.example",
      op: "OVERRIDE_OP_PATCH",
      fieldMask: "class.hpPerLevel",
      entity: { id: "class.example", class: { hpPerLevel: 8 } },
    };
    expect(protovalidateViolations(override, patch)).toEqual([]);
    expect(checkBoth(override, "Override", patch).schemaOk).toBe(true);
    const body = await messageSchema("ClassBody");
    expect(protovalidateViolations(body, { classTrait: "Soldier" })).toEqual([
      expect.stringMatching(
        /^class_trait: does not match regex pattern `[^`]+` \[string\.pattern\]$/,
      ),
    ]);
    expect(
      checkBoth(body, "ClassBody", { classTrait: "Soldier" }).schemaOk,
    ).toBe(false);
    expect(protovalidateViolations(body, { classTrait: "soldier" })).toEqual(
      [],
    );
  });

  it("[MODEL-032] an explicit empty sourceId fails", async () => {
    const provenance = await messageSchema("Provenance");
    expect(
      protovalidateViolations(provenance, { ...release, sourceId: "" }),
    ).toEqual(["source_id: must be at least 1 characters [string.min_len]"]);
    expect(
      checkBoth(provenance, "Provenance", { ...release, sourceId: "" })
        .schemaOk,
    ).toBe(false);
  });

  it.each([
    ["name", { ...wholeWith("feat"), name: "" }],
    ["text", { ...wholeWith("feat"), text: [] }],
  ] as [string, Obj][])(
    "[MODEL-032] an explicit empty %s fails a bundle and a REPLACE",
    async (rule, e) => {
      const bundle = await messageSchema("ReleaseBundle");
      const override = await messageSchema("Override");
      expectRule(
        protovalidateViolations(bundle, {
          ...REQUIRED.ReleaseBundle.sample,
          entities: [e],
        }),
        /^entities\[0\]: /,
        `release_bundle.entity_${rule}`,
      );
      expectRule(
        protovalidateViolations(override, {
          targetId: e.id as string,
          op: "OVERRIDE_OP_REPLACE",
          entity: e,
        }),
        /^a REPLACE override's entity /,
        `override.replace_entity_${rule}`,
      );
    },
  );

  it.each([
    [
      "a feat field",
      {
        targetId: "feat.example",
        op: "OVERRIDE_OP_PATCH",
        fieldMask: "feat.level",
        entity: { id: "feat.example", feat: { level: 2 } },
      },
    ],
    [
      "a provenance field",
      {
        targetId: "feat.example",
        op: "OVERRIDE_OP_PATCH",
        fieldMask: "provenance.page",
        entity: { id: "feat.example", provenance: { page: 3 } },
      },
    ],
    [
      "a deity field",
      {
        targetId: "deity.example",
        op: "OVERRIDE_OP_PATCH",
        fieldMask: "deity.sanctification",
        entity: {
          id: "deity.example",
          deity: { sanctification: "SANCTIFICATION_CAN_HOLY" },
        },
      },
    ],
    [
      "a repeated field",
      {
        targetId: "feat.example",
        op: "OVERRIDE_OP_PATCH",
        fieldMask: "traits",
        entity: { id: "feat.example" },
      },
    ],
    [
      "a REMOVE with no entity",
      { targetId: "feat.example", op: "OVERRIDE_OP_REMOVE" },
    ],
  ])(
    "[MODEL-032] a PATCH partial needs only id; REMOVE needs no entity (%s)",
    async (_what, c) => {
      const override = await messageSchema("Override");
      expect(protovalidateViolations(override, c)).toEqual([]);
      const r = checkBoth(override, "Override", c);
      expect(r.schemaOk, r.schemaErrors).toBe(true);
    },
  );

  it("[MODEL-032] a PATCH partial without an id fails; a deeper message keeps its field rules", async () => {
    const override = await messageSchema("Override");
    expect(
      protovalidateViolations(override, {
        targetId: "feat.example",
        op: "OVERRIDE_OP_PATCH",
        fieldMask: "name",
        entity: { name: "X" },
      }),
    ).toEqual(["entity.id: value is required [required]"]);
    // A deeper message keeps its field rules, so a PATCH that sets one carries it complete.
    const deep = {
      targetId: "feat.example",
      op: "OVERRIDE_OP_PATCH",
      fieldMask: "feat.actionCost.actions",
      entity: { id: "feat.example", feat: { actionCost: { actions: 2 } } },
    };
    expect(protovalidateViolations(override, deep)).toEqual([
      "entity.feat.action_cost.kind: value is required [required]",
    ]);
    expect(checkBoth(override, "Override", deep).schemaOk).toBe(false);
    const complete = {
      ...deep,
      entity: {
        id: "feat.example",
        feat: { actionCost: { kind: "ACTION_KIND_ACTIONS", actions: 2 } },
      },
    };
    expect(protovalidateViolations(override, complete)).toEqual([]);
  });
});
