// Tests for docs/specs/data-model.md.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  create,
  fromJson,
  getOption,
  ScalarType,
  type DescEnum,
  type DescFile,
  type DescMessage,
} from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { field as fieldRules } from "../gen/ts/buf/validate/validate_pb.js";
import {
  AnnotationSchema,
  enum_annotations,
  enum_value_annotations,
  field_annotations,
  message_annotations,
  type Annotation,
} from "../gen/ts/sf2e/v1/annotation_pb.js";
import {
  checkBoth,
  enumSchema,
  loadYaml,
  messageSchema,
  protovalidateViolations,
  schemaFiles,
  strictValidator,
} from "./helpers/model.js";

const fixturesRoot = join(import.meta.dirname, "fixtures");
const repoRoot = join(import.meta.dirname, "..");

/** The schema's proto files, sorted: `{ name: "common", path, text }`. */
function protoFiles(): { name: string; path: string; text: string }[] {
  const dir = join(repoRoot, "proto", "sf2e", "v1");
  return readdirSync(dir)
    .filter((n) => n.endsWith(".proto"))
    .sort()
    .map((n) => ({
      name: n.slice(0, -6),
      path: join(dir, n),
      text: readFileSync(join(dir, n), "utf8"),
    }));
}

function fixtureFiles(kind: "valid" | "invalid", area: string): string[] {
  return readdirSync(join(fixturesRoot, kind, area))
    .filter((n) => n.endsWith(".yaml"))
    .sort()
    .map((n) => `${kind}/${area}/${n}`);
}

// Text between `## X` and the next `## ` heading (heading line included).
function docSection(doc: string, heading: string): string {
  const i = doc.indexOf(`\n${heading}\n`);
  expect(i, heading).toBeGreaterThan(-1);
  const j = doc.indexOf("\n## ", i + heading.length + 1);
  return doc.slice(i, j === -1 ? undefined : j);
}

// Text between `### X` and the next `### ` or `## ` heading (heading line included).
function docSubsection(doc: string, heading: string): string {
  const i = doc.indexOf(`\n${heading}\n`);
  expect(i, heading).toBeGreaterThan(-1);
  const ends = ["\n### ", "\n## "]
    .map((h) => doc.indexOf(h, i + heading.length + 1))
    .filter((j) => j !== -1);
  return doc.slice(i, ends.length ? Math.min(...ends) : undefined);
}

function expectTokens(text: string, tokens: string[]): void {
  for (const t of tokens) expect(text, t).toContain(t);
}

/** Requires one line of `text` to hold every token, so the tokens can't be satisfied by unrelated lines. */
function expectLine(text: string, tokens: string[]): void {
  expect(
    text.split("\n").some((l) => tokens.every((t) => l.includes(t))),
    `one line holds ${tokens.join(" + ")}`,
  ).toBe(true);
}

/** The text of one requirement of the data model spec, its nested items included. */
function requirement(id: string): string {
  const [, text = ""] = readDoc("specs", "data-model.md").split(
    `\n- **[${id}]** `,
  );
  return text.split(/\n(?:- \*\*\[|#)/)[0];
}

async function runFixture(rel: string) {
  const { message, value } = loadYaml(rel) as {
    message: string;
    value: unknown;
  };
  return {
    message,
    ...checkBoth(await messageSchema(message), message, value),
  };
}

/** The message's protovalidate rules fail exactly once, on the rule named by `id`. */
async function expectOneViolation(message: string, value: unknown, id: string) {
  const v = protovalidateViolations(await messageSchema(message), value);
  expect(v.length, v.join()).toBe(1);
  expect(v[0]).toContain(id);
}

/** A valid effect fixture passes both layers and protovalidate; returns its value. */
async function validEffectFixture(name: string) {
  const f = `valid/effect/${name}.yaml`;
  const r = await runFixture(f);
  expect(
    r.schemaOk && r.fromJsonOk && r.roundTripOk,
    `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`,
  ).toBe(true);
  const { value } = loadYaml(f) as { value: Record<string, unknown> };
  expect(
    protovalidateViolations(await messageSchema("Effect"), value),
    f,
  ).toEqual([]);
  return value;
}

describe("common", () => {
  it("[MODEL-002] strict schema rejects *_UNSPECIFIED", () => {
    const v = strictValidator("ActionCost");
    expect(v({ kind: "ACTION_KIND_UNSPECIFIED" })).toBe(false);
    expect(v({ kind: "ACTION_KIND_ACTIONS", actions: 2 })).toBe(true);
  });

  it("[MODEL-005] rejects unknown enum names and unknown fields", () => {
    expect(strictValidator("Bulk")({ kind: "BULK_KIND_HEAVY" })).toBe(false);
    expect(strictValidator("Price")({ credits: 5, cost: 1 })).toBe(false);
    expect(
      strictValidator("ActionCost")({
        kind: "ACTION_KIND_ACTIONS",
        max_actions: 2,
      }),
    ).toBe(false);
    expect(
      strictValidator("ActionCost")({
        kind: "ACTION_KIND_RANGE",
        maxActions: 2,
      }),
    ).toBe(true);
  });

  it("[MODEL-004] valid common fixtures pass both layers and round-trip", async () => {
    const files = fixtureFiles("valid", "common");
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const r = await runFixture(f);
      const msg = `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`;
      expect(r.schemaOk, msg).toBe(true);
      expect(r.fromJsonOk, msg).toBe(true);
      expect(r.roundTripOk, msg).toBe(true);
    }
  });
});

describe("expr, predicate, selector", () => {
  it("[MODEL-006] deeply nested Predicate and Expr validate", async () => {
    const files = fixtureFiles("valid", "expr");
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const r = await runFixture(f);
      const msg = `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`;
      expect(r.schemaOk, msg).toBe(true);
      expect(r.fromJsonOk, msg).toBe(true);
      expect(r.roundTripOk, msg).toBe(true);
    }
  });

  it("[MODEL-003] fromJson rejects a double-set oneof", async () => {
    const r = checkBoth(await messageSchema("Expr"), "Expr", {
      constant: 1,
      op: { operator: "OPERATOR_ADD" },
    });
    expect(r.fromJsonOk).toBe(false);
    expect(r.schemaOk).toBe(true);
  });
});

describe("effect", () => {
  it("[MODEL-007] every effect kind validates", async () => {
    const files = fixtureFiles("valid", "effect");
    const effect = await messageSchema("Effect");
    const members = new Set(
      effect.oneofs
        .find((o) => o.name === "kind")!
        .fields.map((f) => f.jsonName),
    );
    const seen = new Set<string>();
    for (const f of files) {
      const r = await runFixture(f);
      const msg = `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`;
      expect(r.schemaOk, msg).toBe(true);
      expect(r.fromJsonOk, msg).toBe(true);
      expect(r.roundTripOk, msg).toBe(true);
      const { value } = loadYaml(f) as { value: Record<string, unknown> };
      for (const k of Object.keys(value)) if (members.has(k)) seen.add(k);
    }
    expect([...seen].sort()).toEqual([...members].sort());
  });

  it("[MODEL-001] bad entity id in grant_entity rejected", async () => {
    const r = checkBoth(await messageSchema("Effect"), "Effect", {
      activation: "ACTIVATION_PASSIVE",
      grantEntity: { entityId: "Feat.Bad" },
    });
    expect(r.schemaOk).toBe(false);
  });

  it("[MODEL-001] bad local slug in Effect.id rejected", async () => {
    const r = checkBoth(await messageSchema("Effect"), "Effect", {
      id: "Bad.Slug",
      activation: "ACTIVATION_PASSIVE",
      note: {},
    });
    expect(r.schemaOk).toBe(false);
  });
});

describe("min_items (R5)", () => {
  it("[MODEL-006] strict schema rejects explicitly empty Op.args, LevelTable.entries, PredicateList.items", () => {
    expect(strictValidator("Op")({ operator: "OPERATOR_ADD", args: [] })).toBe(
      false,
    );
    expect(
      strictValidator("Op")({
        operator: "OPERATOR_ADD",
        args: [{ constant: 1 }],
      }),
    ).toBe(true);
    expect(strictValidator("LevelTable")({ entries: [] })).toBe(false);
    expect(strictValidator("PredicateList")({ items: [] })).toBe(false);
  });
});

describe("entity", () => {
  it("[MODEL-008] one valid fixture per body kind", async () => {
    const entity = await messageSchema("Entity");
    const members = entity.oneofs.find((o) => o.name === "body")!.fields;
    const byFile = new Map(
      members.map((f) => [`valid/entity/${f.name}.yaml`, f.jsonName]),
    );
    const files = fixtureFiles("valid", "entity");
    expect([...files].sort()).toEqual([...byFile.keys()].sort());
    for (const f of files) {
      const r = await runFixture(f);
      const msg = `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`;
      expect(r.schemaOk, msg).toBe(true);
      expect(r.fromJsonOk, msg).toBe(true);
      expect(r.roundTripOk, msg).toBe(true);
      const { value } = loadYaml(f) as { value: Record<string, unknown> };
      expect(Object.keys(value), f).toContain(byFile.get(f));
    }
  });

  it("[MODEL-008] Phase-0 type and level fields are rejected", async () => {
    const schema = await messageSchema("Entity");
    const base = { id: "feat.a", name: "A", feat: {} };
    expect(checkBoth(schema, "Entity", base).schemaOk).toBe(true);
    for (const extra of [{ type: "feat" }, { level: 1 }]) {
      const r = checkBoth(schema, "Entity", { ...base, ...extra });
      expect(r.schemaOk).toBe(false);
      expect(r.fromJsonOk).toBe(false);
    }
  });

  it("[MODEL-008] versatile heritage (no ancestryId) validates", async () => {
    const schema = await messageSchema("Entity");
    const r = checkBoth(schema, "Entity", {
      id: "heritage.versatile-x",
      name: "X",
      heritage: {},
    });
    expect(r.schemaOk).toBe(true);
    expect(r.fromJsonOk).toBe(true);
    expect(
      checkBoth(schema, "Entity", {
        id: "heritage.x",
        name: "X",
        heritage: { ancestryId: "Bad" },
      }).schemaOk,
    ).toBe(false);
  });

  it("[MODEL-001] Entity.id pattern", () => {
    const v = strictValidator("Entity");
    for (const id of ["feat.a", "class-feature.x.y", "ancestry.a-b"])
      expect(v({ id, feat: {} }), id).toBe(true);
    for (const id of ["feat", "Feat.a", "feat.", "feat..a", "1feat.a"])
      expect(v({ id, feat: {} }), id).toBe(false);
  });

  it("[MODEL-001] every field with a pattern rule rejects a malformed value in the strict schema", async () => {
    const checked: string[] = [];
    for (const file of await schemaFiles()) {
      for (const m of file.messages) {
        for (const f of m.fields) {
          const rules = getOption(f, fieldRules);
          const rule =
            rules.type.case === "string"
              ? rules.type.value.pattern
              : rules.type.case === "repeated" &&
                  rules.type.value.items?.type.case === "string"
                ? rules.type.value.items.type.value.pattern
                : "";
          if (!rule || rule.startsWith("^\\d")) continue;
          const repeated = f.fieldKind === "list";
          const json = { [f.jsonName]: repeated ? ["Bad.Id"] : "Bad.Id" };
          const v = strictValidator(m.name);
          expect(v(json), `${m.name}.${f.jsonName}`).toBe(false);
          expect(
            v.errors?.some(
              (e) =>
                e.keyword === "pattern" &&
                e.instancePath.startsWith(`/${f.jsonName}`),
            ),
            `${m.name}.${f.jsonName}`,
          ).toBe(true);
          checked.push(`${m.name}.${f.jsonName}`);
        }
      }
    }
    for (const want of [
      "PresetPick.entityId",
      "PresetPick.option",
      "ChoicePreset.choiceId",
      "ChoicePreset.fromChoice",
      "GrantFeatPool.fromChoice",
      "GrantProficiency.choiceId",
      "ChoiceOption.id",
      "ChoiceFilter.matchesChoice",
      "Term.choiceId",
      "AncestryBody.featTraits",
      "DeityBody.divineSkillIds",
      "WeaponMatch.groupIds",
      "WeaponMatch.damageTypeIds",
      "WeaponMatch.itemIds",
      "WeaponMatch.fromChoice",
      "ArmorMatch.itemIds",
      "ItemMatch.itemIds",
      "ItemMatch.hasInstalledIds",
      "Slot.id",
      "WeaponConfig.damageTypeChoice",
      "WeaponConfig.groupChoice",
      "WeaponConfig.traitsChoice",
      "GrantPlace.itemId",
      "ModifyItem.damageTypeId",
      "ModifyItem.groupId",
      "ModifyItem.traitsChoice",
      "BuiltIn.itemId",
      "ItemBody.baseItemId",
      "ProgressionBody.unarmedAttackIds",
      "ArmorStats.groupId",
      "ChoiceFilter.prerequisiteSkillId",
      "ActionBody.skillIds",
      "Reprint.id",
      "Provenance.printedIn",
    ])
      expect(checked, want).toContain(want);
  });

  it("[MODEL-001] Ref.choice_id must be a local slug", () => {
    const v = strictValidator("Ref");
    expect(v({ kind: "REF_KIND_CHOICE", choiceId: "pick-one" })).toBe(true);
    expect(v({ kind: "REF_KIND_CHOICE", choiceId: "Bad.Id" })).toBe(false);
  });
});

describe("override and bundles", () => {
  // A whole entity (MODEL-032): name, text, provenance and a body with its required fields.
  const entity = {
    id: "feat.example",
    name: "Example",
    text: [{ origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Example." }],
    provenance: { sourceId: "example", releaseDate: "2026-01-01" },
    feat: { category: "FEAT_CATEGORY_GENERAL" },
  };

  it("[MODEL-009] override ops validate", async () => {
    const schema = await messageSchema("Override");
    const cases = [
      {
        targetId: "feat.example",
        op: "OVERRIDE_OP_REPLACE",
        entity,
        reason: "errata",
        errataRef: "errata-1",
      },
      {
        targetId: "feat.example",
        op: "OVERRIDE_OP_PATCH",
        fieldMask: "traits",
        entity: { id: "feat.example", traits: [{ name: "example" }] },
      },
      { targetId: "feat.example", op: "OVERRIDE_OP_REMOVE" },
    ];
    for (const c of cases) {
      const r = checkBoth(schema, "Override", c);
      expect(r.schemaOk, `${c.op}: ${r.schemaErrors}`).toBe(true);
      expect(r.fromJsonOk, `${c.op}: ${r.fromJsonError}`).toBe(true);
      expect(r.roundTripOk, c.op).toBe(true);
      expect(
        protovalidateViolations(schema, c),
        `${c.op}: protovalidate`,
      ).toEqual([]);
    }
    const v = strictValidator("Override");
    expect(v({ targetId: "Bad", op: "OVERRIDE_OP_REMOVE" })).toBe(false);
    expect(v({ targetId: "feat.a", op: "OVERRIDE_OP_UNSPECIFIED" })).toBe(
      false,
    );
  });

  it("[MODEL-009] a PATCH entity needs no body; a REPLACE entity does (protovalidate)", async () => {
    const schema = await messageSchema("Override");
    const bodiless = { id: "feat.example", traits: [{ name: "example" }] };
    expect(
      protovalidateViolations(schema, {
        targetId: "feat.example",
        op: "OVERRIDE_OP_PATCH",
        fieldMask: "traits",
        entity: bodiless,
      }),
    ).toEqual([]);
    expect(
      protovalidateViolations(schema, {
        targetId: "feat.example",
        op: "OVERRIDE_OP_REPLACE",
        entity: bodiless,
      }).join(),
    ).toMatch(/body/);
    expect(
      protovalidateViolations(schema, {
        targetId: "feat.example",
        op: "OVERRIDE_OP_REPLACE",
        entity,
      }),
    ).toEqual([]);
  });

  it("[MODEL-009] PATCH fieldMask is a JSON string", async () => {
    const schema = await messageSchema("Override");
    const r = checkBoth(schema, "Override", {
      targetId: "feat.a",
      op: "OVERRIDE_OP_PATCH",
      fieldMask: ["feat.level"],
    });
    expect(r.schemaOk).toBe(false);
  });

  it("[MODEL-010] manifest matches sf2e-data's grouped shape", async () => {
    const schema = await messageSchema("Manifest");
    const rel = (date: string) => ({
      releaseDate: date,
      label: "Release",
      path: `v1/example/${date}.json`,
      sha256: "a".repeat(64),
      entityCount: 3,
      overrideCount: 1,
    });
    const r = checkBoth(schema, "Manifest", {
      schemaVersion: "0.1.0",
      sources: [
        {
          id: "example",
          title: "Example",
          kind: "SOURCE_KIND_RULEBOOK",
          license: "LICENSE_ORC",
          releases: [rel("2026-01-01"), rel("2026-06-01")],
        },
      ],
    });
    expect(r.schemaOk, r.schemaErrors?.toString()).toBe(true);
    expect(r.fromJsonOk, r.fromJsonError).toBe(true);
    expect(r.roundTripOk).toBe(true);
  });

  it("[MODEL-010] empty manifest validates", async () => {
    const r = checkBoth(await messageSchema("Manifest"), "Manifest", {
      schemaVersion: "0.1.0",
      sources: [],
    });
    expect(r.schemaOk).toBe(true);
    expect(r.fromJsonOk).toBe(true);
  });

  it("[MODEL-010] release bundle validates", async () => {
    const r = checkBoth(await messageSchema("ReleaseBundle"), "ReleaseBundle", {
      schemaVersion: "0.1.0",
      source: {
        id: "example",
        title: "Example",
        kind: "SOURCE_KIND_RULEBOOK",
        publisher: "Example Press",
        license: "LICENSE_ORC",
        attribution: "Example attribution.",
      },
      release: { sourceId: "example", releaseDate: "2026-01-01" },
      entities: [entity],
      overrides: [{ targetId: "feat.example", op: "OVERRIDE_OP_REMOVE" }],
    });
    expect(r.schemaOk, r.schemaErrors?.toString()).toBe(true);
    expect(r.fromJsonOk, r.fromJsonError).toBe(true);
  });
});

function allYaml(kind: "valid" | "invalid", dir = ""): string[] {
  const base = join(fixturesRoot, kind, dir);
  return readdirSync(base, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) =>
      e.isDirectory()
        ? allYaml(kind, join(dir, e.name))
        : e.name.endsWith(".yaml")
          ? [join(kind, dir, e.name)]
          : [],
    );
}

/**
 * Entity-id keys in the reference closure (JSON names; `parent.key` means `key` directly under `parent`).
 * docs/model.md publishes this list under "Reference closure", and MODEL-018 checks they match.
 */
const CLOSURE_KEYS = [
  "entityId",
  "targetId",
  "ancestryId",
  "classId",
  "conditionId",
  "featureIds",
  "spellId",
  "spellIds",
  "traditions",
  "traditionId",
  "movementId",
  "senseId",
  "damageTypeId",
  "groupId",
  "overrides",
  "explicit.ids",
  "grantLanguage.fixed",
  "divineSkillIds",
  "groupIds",
  "damageTypeIds",
  "itemIds",
  "hasInstalledIds",
  "itemId",
  "baseItemId",
  "unarmedAttackIds",
  "prerequisiteSkillId",
  "skillIds",
];
const CLOSURE_KEY_SET = new Set(CLOSURE_KEYS);
// Id-shaped keys that name something local to an entity (or a source), not an entity.
const LOCAL_ID_KEYS = new Set([
  "choiceId",
  "choiceIds",
  "entryId",
  "entryIds",
  "toggleId",
  "sourceId",
]);
// Selector targets whose key is an entity id.
const ENTITY_KEY_TARGETS = new Set([
  "SELECTOR_TARGET_SKILL",
  "SELECTOR_TARGET_SPEED",
  "SELECTOR_TARGET_STRIKE_ATTACK",
  "SELECTOR_TARGET_STRIKE_DAMAGE",
]);
// Term kinds whose value is an entity id.
const ENTITY_VALUE_TERMS = new Set([
  "TERM_KIND_SELF_CONDITION",
  "TERM_KIND_HAS_ENTITY",
  "TERM_KIND_WEAPON_GROUP",
  "TERM_KIND_CHOICE_EQUALS",
]);
// Term kinds whose value is a trait name (`trait.<name>` must exist).
const TRAIT_VALUE_TERMS = new Set([
  "TERM_KIND_SELF_TRAIT",
  "TERM_KIND_EFFECT_TRAIT",
  "TERM_KIND_ACTION_TRAIT",
  "TERM_KIND_ITEM_TRAIT",
  "TERM_KIND_TARGET_TRAIT",
]);

function collectRefs(
  node: unknown,
  parent: string,
  out: Set<string>,
  stray: string[],
): void {
  const add = (v: unknown) => {
    if (typeof v === "string") out.add(v);
    else if (Array.isArray(v)) v.forEach(add);
  };
  const addTrait = (v: unknown) => {
    if (typeof v === "string") out.add(`trait.${v}`);
    else if (
      typeof v === "object" &&
      v !== null &&
      typeof (v as { name?: unknown }).name === "string"
    ) {
      out.add(`trait.${(v as { name: string }).name}`);
    }
  };
  if (Array.isArray(node)) {
    for (const n of node) collectRefs(n, parent, out, stray);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  const obj = node as Record<string, unknown>;
  if (typeof obj.kind === "string" && ENTITY_VALUE_TERMS.has(obj.kind))
    add(obj.value);
  if (typeof obj.kind === "string" && TRAIT_VALUE_TERMS.has(obj.kind))
    addTrait(obj.value);
  if (typeof obj.target === "string" && ENTITY_KEY_TARGETS.has(obj.target))
    add(obj.key);
  if ("grantSanctification" in obj)
    ["trait.holy", "trait.unholy"].forEach((r) => out.add(r));
  for (const [k, v] of Object.entries(obj)) {
    if (CLOSURE_KEY_SET.has(k) || CLOSURE_KEY_SET.has(`${parent}.${k}`)) add(v);
    else if (
      [
        "traits",
        "featTraits",
        "occupantTraits",
        "removeTraits",
        "addTraits",
      ].includes(k) &&
      Array.isArray(v)
    )
      v.forEach(addTrait);
    else if (k === "trait" || k === "lineageTrait" || k === "classTrait")
      addTrait(v);
    else if (/Ids?$/.test(k) && !LOCAL_ID_KEYS.has(k)) stray.push(k);
    collectRefs(v, k, out, stray);
  }
}

interface BundleValue {
  source: { id: string };
  release: { sourceId: string; releaseDate: string };
  entities: { id: string; provenance?: { sourceId: string } }[];
  overrides: { targetId: string; entity?: { id: string } }[];
}

/** Closure check: collects every entity reference in the bundle and returns the ones that do not resolve. */
function closureReport(value: BundleValue): {
  refs: Set<string>;
  stray: string[];
  unresolved: string[];
} {
  const ids = new Set(value.entities.map((e) => e.id));
  const refs = new Set<string>();
  const stray: string[] = [];
  collectRefs(value.entities, "", refs, stray);
  collectRefs(value.overrides, "", refs, stray);
  return { refs, stray, unresolved: [...refs].filter((r) => !ids.has(r)) };
}

/** Every object in `node` (depth first). */
function walkObjects(
  node: unknown,
  visit: (o: Record<string, unknown>) => void,
): void {
  if (Array.isArray(node)) node.forEach((n) => walkObjects(n, visit));
  else if (typeof node === "object" && node !== null) {
    visit(node as Record<string, unknown>);
    Object.values(node).forEach((n) => walkObjects(n, visit));
  }
}

type Sel = {
  target: string;
  key?: string;
  weapon?: unknown;
  armor?: unknown;
};

// Selector targets that take a weapon match, and those that take an armor match, in place of a key.
const WEAPON_TARGETS = [
  "SELECTOR_TARGET_WEAPON_PROFICIENCY",
  "SELECTOR_TARGET_STRIKE_ATTACK",
  "SELECTOR_TARGET_STRIKE_DAMAGE",
  "SELECTOR_TARGET_AREA_DC",
];
const ARMOR_TARGETS = ["SELECTOR_TARGET_ARMOR_PROFICIENCY"];

/** Checks every Selector against the key conventions in docs/model.md ("Reference conventions"). */
async function selectorProblems(value: unknown): Promise<string[]> {
  const names = async (e: string) =>
    new Set((await enumSchema(e)).values.map((v) => v.name));
  const weapon = await names("WeaponCategory");
  const armor = await names("ArmorCategory");
  const attrs = await names("Attribute");
  const casting = new Set<string>();
  walkObjects(value, (o) => {
    const g = o.grantSpellcasting as { id?: string } | undefined;
    if (g?.id) casting.add(g.id);
  });
  const problems: string[] = [];
  walkObjects(value, (o) => {
    if (
      typeof o.target !== "string" ||
      !o.target.startsWith("SELECTOR_TARGET_")
    )
      return;
    const { target, key, weapon: byWeapon, armor: byArmor } = o as Sel;
    const ok = (() => {
      if (byWeapon !== undefined || byArmor !== undefined)
        return (
          [key, byWeapon, byArmor].filter((x) => x !== undefined).length ===
            1 &&
          (byWeapon !== undefined ? WEAPON_TARGETS : ARMOR_TARGETS).includes(
            target,
          )
        );
      switch (target) {
        case "SELECTOR_TARGET_SAVE":
          return (
            key === undefined || ["fortitude", "reflex", "will"].includes(key)
          );
        case "SELECTOR_TARGET_SKILL":
          return key !== undefined && /^skill\./.test(key);
        case "SELECTOR_TARGET_SPEED":
          return key === undefined || /^movement\./.test(key);
        case "SELECTOR_TARGET_WEAPON_PROFICIENCY":
          return key !== undefined && weapon.has(key);
        case "SELECTOR_TARGET_ARMOR_PROFICIENCY":
          return key !== undefined && armor.has(key);
        case "SELECTOR_TARGET_BULK_LIMIT":
          return key === "encumbered" || key === "maximum";
        case "SELECTOR_TARGET_ATTRIBUTE_CHECK":
          return key === undefined || attrs.has(key);
        case "SELECTOR_TARGET_SPELL_ATTACK":
        case "SELECTOR_TARGET_SPELL_DC":
          return key === undefined || casting.has(key);
        case "SELECTOR_TARGET_STRIKE_ATTACK":
        case "SELECTOR_TARGET_STRIKE_DAMAGE":
          return key === undefined || /^item\./.test(key);
        default:
          return key === undefined;
      }
    })();
    if (!ok) problems.push(`${target} key=${key}`);
  });
  return problems;
}

/** Loads a ReleaseBundle fixture after checking that it validates and that every reference in it resolves. */
async function closedBundle(name: string): Promise<{
  value: BundleValue;
  byId: Map<string, Record<string, unknown>>;
}> {
  const { message, value } = loadYaml(`valid/${name}/bundle.yaml`) as {
    message: string;
    value: BundleValue;
  };
  expect(message).toBe("ReleaseBundle");
  const schema = await messageSchema(message);
  const r = checkBoth(schema, message, value);
  expect(r.schemaOk, r.schemaErrors).toBe(true);
  expect(r.fromJsonOk, r.fromJsonError).toBe(true);
  expect(r.roundTripOk).toBe(true);
  expect(protovalidateViolations(schema, value), "protovalidate").toEqual([]);

  const byId = new Map(
    value.entities.map((e) => [e.id, e as Record<string, unknown>]),
  );
  expect(byId.size, "unique ids").toBe(value.entities.length);
  for (const e of value.entities)
    expect(e.provenance?.sourceId, e.id).toBe(value.source.id);
  expect(value.release.sourceId).toBe(value.source.id);

  const { refs, stray, unresolved } = closureReport(value);
  expect(stray, "id-shaped keys missing from the allowlist").toEqual([]);
  expect(refs.size).toBeGreaterThan(10);
  expect(unresolved, "unresolved references").toEqual([]);
  expect(await selectorProblems(value), "selector key conventions").toEqual([]);
  return { value, byId };
}

describe("level-1 caster bundle", () => {
  it("[MODEL-011] l1 caster bundle validates and is closed", async () => {
    const { value, byId } = await closedBundle("l1-caster");
    for (const o of value.overrides)
      if (o.entity) expect(o.entity.id).toBe(o.targetId);
    expect(
      [...byId.keys()].filter((id) => id.includes("free-archetype")),
      "made-up names only",
    ).toEqual([]);
    const slots = (
      byId.get("variant.example-extra-feats")!.effects as {
        grantFeatSlot: { level: number; category: string };
      }[]
    ).map((e) => e.grantFeatSlot);
    expect(slots.map((s) => s.level)).toEqual([
      2, 4, 6, 8, 10, 12, 14, 16, 18, 20,
    ]);
    for (const s of slots) expect(s.category).toBe("FEAT_CATEGORY_ARCHETYPE");
    const prog = byId.get("progression.standard")!.progression as {
      maxRankByLevel: { level: number }[];
    };
    expect(prog.maxRankByLevel.map((m) => m.level)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1),
    );
  });
});

describe("level-1 gear bundle", () => {
  it("[MODEL-063] l1 gear bundle validates, is closed and has one item of each kind", async () => {
    const { byId } = await closedBundle("l1-gear");
    const item = (id: string) => byId.get(`item.example-${id}`)?.item;

    expect(item("fist")).toMatchObject({
      weapon: { category: "WEAPON_CATEGORY_UNARMED" },
    });
    expect(byId.get("progression.standard")).toMatchObject({
      progression: { unarmedAttackIds: ["item.example-fist"] },
    });
    expect(item("pistol")).toMatchObject({
      weapon: { magazine: 10, reload: 1, upgradeSlots: 1 },
    });
    expect(item("light-armor")).toMatchObject({
      armor: { category: "ARMOR_CATEGORY_LIGHT", upgradeSlots: 1 },
    });
    expect(item("pack")).toMatchObject({
      slots: [{ kind: "SLOT_KIND_STORAGE", ignoredBulk: { value: 2 } }],
    });
    expect(item("armor-upgrade")).toMatchObject({
      installsInto: ["SLOT_KIND_UPGRADE"],
      installHost: [{ kinds: ["ITEM_KIND_ARMOR"] }],
    });
    expect(item("shield")).toMatchObject({
      shield: { hardness: 5, hp: 20, brokenThreshold: 10 },
    });

    // The launcher fires what has its grenade trait, and the grenade has it.
    expect(item("grenade")).toMatchObject({
      weapon: { area: { shape: "AREA_SHAPE_BURST" } },
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL", level: 0, price: { credits: 10 } },
        { grade: "ITEM_GRADE_TACTICAL", level: 2, price: { credits: 80 } },
      ],
    });
    expect(item("launcher")).toMatchObject({
      weapon: { launches: { items: { traits: [{ name: "grenade" }] } } },
    });
    expect(byId.get("item.example-grenade")!.traits).toContainEqual({
      name: "grenade",
    });
  });

  it("[MODEL-063] it declares the schema version it needs", async () => {
    const { value } = await closedBundle("l1-gear");
    expect(value).toMatchObject({ schemaVersion: "0.10.0" });
  });

  it("[MODEL-063] each effect of the armor upgrade needs the upgrade worn at the effect's grade", async () => {
    const { byId } = await closedBundle("l1-gear");
    const id = "item.example-armor-upgrade";
    const { effects, item } = byId.get(id) as {
      effects: Obj[];
      item: { variants: { grade: string; effects?: Obj[] }[] };
    };
    // A grade without effects of its own has the item's.
    expect(item.variants.map((v) => [v.grade, v.effects?.length])).toEqual([
      ["ITEM_GRADE_COMMERCIAL", undefined],
      ["ITEM_GRADE_TACTICAL", 2],
    ]);
    expect(effects).toHaveLength(2);
    for (const { grade, effects: own = effects } of item.variants)
      for (const e of own)
        expect(e.when).toEqual({
          all: {
            items: [
              { term: { kind: "TERM_KIND_EFFECT_TRAIT", value: "radiation" } },
              {
                term: {
                  kind: "TERM_KIND_GEAR",
                  items: { itemIds: [id], grades: [grade] },
                  states: ["ITEM_STATE_WORN"],
                },
              },
            ],
          },
        });
  });

  it("[MODEL-063] its class feature configures a weapon and its heritage grants natural armor", async () => {
    const { byId } = await closedBundle("l1-gear");
    const effects = (id: string) =>
      byId.get(id)!.effects as Record<string, unknown>[];

    const feature = effects("class-feature.example-forged-weapon");
    const choices = feature.flatMap((e) =>
      e.choiceSet ? [(e.choiceSet as { id: string }).id] : [],
    );
    const grant = feature.find((e) => e.grantEntity)!.grantEntity as {
      entityId: string;
      weaponConfig: Record<string, string>;
    };
    expect(Object.keys(grant.weaponConfig).sort()).toEqual([
      "damageTypeChoice",
      "groupChoice",
      "traitsChoice",
    ]);
    expect(Object.values(grant.weaponConfig).sort()).toEqual(choices.sort());
    expect(byId.get(grant.entityId)).toMatchObject({
      item: { weapon: { category: "WEAPON_CATEGORY_MARTIAL" } },
    });

    expect(effects("heritage.example-plated")).toMatchObject([
      { grantEntity: { entityId: "item.example-plates" } },
    ]);
    expect(byId.get("item.example-plates")).toMatchObject({
      item: { armor: { category: "ARMOR_CATEGORY_MEDIUM", exclusive: true } },
    });
  });
});

describe("level-1 caster bundle closure (negative)", () => {
  it("[MODEL-011] a dangling reference is reported by the closure check", () => {
    const { value } = loadYaml("valid/l1-caster/bundle.yaml") as {
      value: BundleValue;
    };
    const broken = structuredClone(value) as unknown as {
      entities: Record<string, unknown>[];
    } & BundleValue;
    const heritage = broken.entities.find(
      (e) => e.id === "heritage.example-hearth",
    );
    expect(heritage, "fixture has a heritage").toBeDefined();
    (heritage!.heritage as { ancestryId: string }).ancestryId =
      "ancestry.does-not-exist";
    expect(closureReport(value).unresolved).toEqual([]);
    expect(closureReport(broken).unresolved).toEqual([
      "ancestry.does-not-exist",
    ]);
  });
});

describe("fixtures (all)", () => {
  it("[MODEL-004] every valid fixture passes both layers; every invalid fixture fails the named layer", async () => {
    const valid = allYaml("valid");
    const invalid = allYaml("invalid");
    expect(valid.length).toBeGreaterThan(40);
    for (const name of [
      "bad-id",
      "unknown-enum",
      "stray-field",
      "unspecified-enum",
      "double-oneof",
      "phase0-type-field",
      "text-origin-unspecified",
      "source-kind-unspecified",
      "source-license-unspecified",
    ]) {
      expect(invalid, name).toContain(`invalid/${name}.yaml`);
    }
    for (const f of valid) {
      const r = await runFixture(f);
      const msg = `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`;
      expect(r.schemaOk, msg).toBe(true);
      expect(r.fromJsonOk, msg).toBe(true);
      expect(r.roundTripOk, msg).toBe(true);
    }
    for (const f of invalid) {
      const { fails } = loadYaml(f) as { fails?: string };
      expect(
        ["schema", "fromJson"],
        `${f} needs fails: schema | fromJson`,
      ).toContain(fails);
      const r = await runFixture(f);
      const msg = `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`;
      expect(fails === "schema" ? r.schemaOk : r.fromJsonOk, msg).toBe(false);
    }
  });
});

describe("docs", () => {
  it("[MODEL-012] docs/model.md documents the semantics", () => {
    const doc = readFileSync(
      join(import.meta.dirname, "..", "docs", "model.md"),
      "utf8",
    );
    const headings = [
      "## Release order",
      "## Stacking",
      "## Overrides",
      "## Choice scope",
      "## Reference conventions",
      "## Core formulas",
      "## Validation layers",
    ];
    const at = headings.map((h) => {
      const i = doc.indexOf(`\n${h}\n`);
      expect(i, h).toBeGreaterThan(-1);
      return i;
    });
    expect(at, "sections appear in this order").toEqual(
      [...at].sort((a, b) => a - b),
    );
    expectTokens(docSection(doc, "## Validation layers"), [
      "fromJson",
      "fieldMask",
      "minItems",
      "oneof",
    ]);
  });

  it("[MODEL-012] the Stacking section names every BonusType value", async () => {
    const stacking = docSection(readDoc("model.md"), "## Stacking");
    const values = (await enumSchema("BonusType")).values
      .filter((v) => v.number !== 0)
      .map((v) => v.name);
    expect(values).toContain("BONUS_TYPE_POTENCY");
    expectTokens(stacking, values);
  });
});

describe("generated TypeScript", () => {
  it("[MODEL-014] imports resolve inside the package", () => {
    const genTs = join(import.meta.dirname, "..", "gen", "ts");
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name));
        else if (e.name.endsWith("_pb.js")) files.push(join(d, e.name));
      }
    };
    walk(genTs);
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/(?:from|import)\s*["']([^"']+)["']/g)) {
        const spec = m[1];
        if (spec.startsWith("@bufbuild/protobuf")) continue;
        expect(spec.startsWith("."), `${f}: ${spec}`).toBe(true);
        expect(
          () => readFileSync(join(dirname(f), spec)),
          `${f}: ${spec}`,
        ).not.toThrow();
      }
    }
  });
});

// --- Final-review wave (MODEL-015 … MODEL-026) ---

type Obj = Record<string, unknown>;
type L1 = Omit<BundleValue, "entities"> & {
  entities: (Obj & { id: string })[];
};
const l1 = () =>
  (loadYaml("valid/l1-caster/bundle.yaml") as { value: L1 }).value;
const effectsOf = (e: Obj) => (e.effects ?? []) as Obj[];
const readDoc = (...p: string[]) =>
  readFileSync(join(import.meta.dirname, "..", "docs", ...p), "utf8");

describe("source relations (MODEL-049)", () => {
  const source = (extra: Obj) => ({
    id: "example-errata",
    title: "Example Errata",
    kind: "SOURCE_KIND_ERRATA",
    publisher: "Example Press",
    license: "LICENSE_ORC",
    attribution: "Example attribution.",
    ...extra,
  });

  it("[MODEL-049] errata and FAQ need amends", async () => {
    const schema = await messageSchema("Source");
    for (const kind of ["SOURCE_KIND_ERRATA", "SOURCE_KIND_FAQ"]) {
      expect(
        protovalidateViolations(
          schema,
          source({ kind, amends: "player-core" }),
        ),
        kind,
      ).toEqual([]);
      await expectOneViolation(
        "Source",
        source({ kind }),
        "source.amends_iff_errata_or_faq",
      );
    }
    expect(
      protovalidateViolations(schema, source({ kind: "SOURCE_KIND_RULEBOOK" })),
    ).toEqual([]);
    await expectOneViolation(
      "Source",
      source({ kind: "SOURCE_KIND_RULEBOOK", amends: "player-core" }),
      "source.amends_iff_errata_or_faq",
    );
  });

  it("[MODEL-049] relation ids follow the source-id pattern and are unique", async () => {
    const schema = await messageSchema("Source");
    const book = (extra: Obj) =>
      source({ kind: "SOURCE_KIND_RULEBOOK", ...extra });
    expect(protovalidateViolations(schema, book({ core: true }))).toEqual([]);
    expect(
      protovalidateViolations(
        schema,
        book({ requires: ["player-core", "gm-core"], revises: ["tech-core"] }),
      ),
    ).toEqual([]);
    await expectOneViolation(
      "Source",
      book({ requires: ["a", "a"] }),
      "requires",
    );
    await expectOneViolation(
      "Source",
      book({ revises: ["b", "b"] }),
      "revises",
    );
    await expectOneViolation(
      "Source",
      book({ revises: ["Bad Id"] }),
      "revises",
    );
    await expectOneViolation(
      "Source",
      book({ requires: ["-lead"] }),
      "requires",
    );
    await expectOneViolation(
      "Source",
      source({ amends: "Player Core" }),
      "amends",
    );
  });
});

describe("required enums (MODEL-015)", () => {
  it("[MODEL-015] TextBlock.origin, Source.kind and Source.license reject *_UNSPECIFIED", () => {
    const text = strictValidator("TextBlock");
    expect(text({ origin: "TEXT_ORIGIN_ORIGINAL", markdown: "x" })).toBe(true);
    expect(text({ origin: "TEXT_ORIGIN_UNSPECIFIED", markdown: "x" })).toBe(
      false,
    );
    const src = strictValidator("Source");
    const ok = {
      id: "example",
      title: "Example",
      kind: "SOURCE_KIND_RULEBOOK",
      publisher: "Example Press",
      license: "LICENSE_ORC",
      attribution: "Example attribution.",
    };
    expect(src(ok)).toBe(true);
    expect(src({ ...ok, kind: "SOURCE_KIND_UNSPECIFIED" })).toBe(false);
    expect(src({ ...ok, license: "LICENSE_UNSPECIFIED" })).toBe(false);
  });

  it("[MODEL-015] TextBlock.origin is required", async () => {
    expect(strictValidator("TextBlock")({ markdown: "x" })).toBe(false);
    const origin = (await messageSchema("TextBlock")).fields.find(
      (f) => f.name === "origin",
    )!;
    expect(getOption(origin, fieldRules).required).toBe(true);
  });
});

describe("starting wealth and progression (MODEL-016)", () => {
  it("[MODEL-016] standard progression has 150 starting credits and the rank schedule", () => {
    expect(
      strictValidator("ProgressionBody")({ startingWealth: { credits: 150 } }),
    ).toBe(true);
    const prog = l1().entities.find((e) => e.id === "progression.standard")!
      .progression as {
      startingWealth: { credits: number };
      maxRankByLevel: { level: number; rank: string }[];
    };
    expect(prog.startingWealth).toEqual({ credits: 150 });
    const expected = (l: number) =>
      l <= 6 ? "EXPERT" : l <= 14 ? "MASTER" : "LEGENDARY";
    for (const m of prog.maxRankByLevel)
      expect(m.rank, `level ${m.level}`).toBe(
        `PROFICIENCY_RANK_${expected(m.level)}`,
      );
  });
});

describe("entity kinds (MODEL-017)", () => {
  it("[MODEL-017] EntityKind mirrors Entity.body", async () => {
    const members = (await messageSchema("Entity")).oneofs.find(
      (o) => o.name === "body",
    )!.fields;
    const kinds = (await enumSchema("EntityKind")).values.filter(
      (v) => v.number !== 0,
    );
    expect(kinds.map((v) => v.name)).toEqual(
      members.map((f) => `ENTITY_KIND_${f.name.toUpperCase()}`),
    );
    expect(kinds.map((v) => v.number)).toEqual(members.map((_, i) => i + 1));
  });

  it("[MODEL-017] ChoiceFilter.kind is a validated EntityKind; bodyKind is gone", async () => {
    const v = strictValidator("ChoiceFilter");
    expect(v({ kind: "ENTITY_KIND_SPELL" })).toBe(true);
    expect(v({ kind: "ENTITY_KIND_UNSPECIFIED" })).toBe(false);
    const r = checkBoth(await messageSchema("ChoiceFilter"), "ChoiceFilter", {
      bodyKind: "spell",
    });
    expect(r.schemaOk).toBe(false);
    expect(r.fromJsonOk).toBe(false);
  });
});

describe("reference closure (MODEL-018)", () => {
  it("[MODEL-018] every Trait-valued field is in the published lists of trait references", async () => {
    const fields = (await schemaFiles()).flatMap((f) =>
      f.messages.flatMap((m) =>
        m.fields
          .filter((x) => x.message?.typeName === "sf2e.v1.Trait")
          .map((x) =>
            m.name === "Entity"
              ? "Entity.traits[].name"
              : `${m.name}.${x.jsonName}`,
          ),
      ),
    );
    expect(fields).toContain("ItemVariant.traits");
    const lines = readDoc("model.md").split("\n");
    for (const start of ["Trait names elsewhere (", "- trait names, as "]) {
      const line = lines.find((l) => l.startsWith(start)) ?? "";
      expect(
        fields.filter((f) => !line.includes(`\`${f}\``)),
        start,
      ).toEqual([]);
    }
  });

  it("[MODEL-018] the published closure names every trait list the requirement names", () => {
    const [, traits = ""] = requirement("MODEL-018").split("and trait names (");
    const named = [...traits.matchAll(/`([A-Z]\w+\.\w+)`/g)].map((m) => m[1]);
    expect(named).toContain("SpellGrant.removeTraits");
    const line =
      readDoc("model.md")
        .split("\n")
        .find((l) => l.startsWith("- trait names, as ")) ?? "";
    expect(named.filter((n) => !line.includes(`\`${n}\``))).toEqual([]);
  });

  it("[MODEL-018] every field that names a choice is in the published lists of choice ids and local slugs", async () => {
    const fields = (await schemaFiles()).flatMap((f) =>
      f.messages.flatMap((m) =>
        m.fields
          .filter(
            (x) =>
              m.name !== "Annotation" &&
              (x.fieldKind === "scalar" || x.fieldKind === "list") &&
              /choice(Ids?)?$/i.test(x.jsonName),
          )
          .map((x) => ({ message: m.name, name: x.jsonName })),
      ),
    );
    expect(fields).toContainEqual({
      message: "GrantSpells",
      name: "replacesChoice",
    });
    const lines = readDoc("model.md").split("\n");
    const ids = lines.find((l) => l.startsWith("Choice ids (")) ?? "";
    const slugs = lines.find((l) => l.startsWith("`choiceId` (also on")) ?? "";
    expect(
      fields.filter((f) => !ids.includes(`\`${f.message}.${f.name}\``)),
    ).toEqual([]);
    expect(fields.filter((f) => !slugs.includes(`\`${f.name}\``))).toEqual([]);
    expectTokens(slugs, ["`entryId`", "`entryIds`"]);
  });

  it("[MODEL-018] the published closure list in docs/model.md equals the test's list", () => {
    const layers = docSection(readDoc("model.md"), "## Validation layers");
    const list = /Entity-id keys:([^\n]*)/.exec(layers);
    expect(
      list,
      "## Validation layers lists the Entity-id keys",
    ).not.toBeNull();
    const published = [...list![1].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    expect([...published].sort()).toEqual([...CLOSURE_KEYS].sort());
  });

  it("[MODEL-018] selector keys, term values and trait names are in the closure", () => {
    const { refs } = closureReport(l1());
    for (const r of [
      "skill.example-acrobatics",
      "skill.lore",
      "condition.example-condition",
      "trait.example-trait",
    ]) {
      expect(refs.has(r), r).toBe(true);
    }
  });

  it("[MODEL-018] a dangling selector key, term value or trait name is reported", () => {
    type Mut = (b: L1) => void;
    const feat = (b: L1) =>
      b.entities.find((e) => e.id === "feat.example-focus-training")!;
    const bg = (b: L1) =>
      b.entities.find((e) => e.id === "background.example-scholar")!;
    const cases: [string, Mut][] = [
      [
        "skill.missing",
        (b) => {
          const gp = effectsOf(bg(b)).find((e) => e.id === "skill-training")!
            .grantProficiency as { selector: Sel };
          gp.selector.key = "skill.missing";
        },
      ],
      [
        "condition.missing",
        (b) => {
          walkObjects(feat(b), (o) => {
            if (o.kind === "TERM_KIND_SELF_CONDITION")
              o.value = "condition.missing";
          });
        },
      ],
      [
        "spell.missing",
        (b) => {
          walkObjects(b.entities, (o) => {
            if (o.kind === "TERM_KIND_CHOICE_EQUALS") o.value = "spell.missing";
          });
        },
      ],
      [
        "trait.missing",
        (b) => {
          feat(b).traits = [{ name: "missing" }];
        },
      ],
      [
        "trait.missing-filter",
        (b) => {
          walkObjects(feat(b), (o) => {
            if (Array.isArray(o.traits) && typeof o.traits[0] === "string")
              o.traits = ["missing-filter"];
          });
        },
      ],
    ];
    for (const [ref, mutate] of cases) {
      const b = structuredClone(l1());
      mutate(b);
      expect(closureReport(b).unresolved, ref).toEqual([ref]);
    }
  });

  it("[MODEL-018] a dangling feat trait, lineage trait, divine skill, preset pick or redundant grant is reported once", () => {
    type Mut = (b: L1) => void;
    const entity = (b: L1, id: string) => b.entities.find((e) => e.id === id)!;
    const feat = (b: L1) => entity(b, "feat.example-focus-training");
    const cases: [string, Mut][] = [
      [
        "trait.missing-ancestry-feat",
        (b) => {
          (entity(b, "ancestry.example-folk").ancestry as Obj).featTraits = [
            "missing-ancestry-feat",
          ];
        },
      ],
      [
        "trait.missing-heritage-feat",
        (b) => {
          b.entities.push({
            id: "heritage.example-versatile",
            heritage: { featTraits: ["missing-heritage-feat"] },
          });
        },
      ],
      [
        "trait.missing-pool",
        (b) => {
          effectsOf(feat(b)).push({
            id: "example-pool",
            activation: "ACTIVATION_PASSIVE",
            grantFeatPool: { traits: ["missing-pool"] },
          });
        },
      ],
      [
        "trait.missing-lineage",
        (b) => {
          (entity(b, "progression.standard").progression as Obj).lineageTrait =
            "missing-lineage";
        },
      ],
      [
        "trait.missing-class",
        (b) => {
          (entity(b, "class.example-caster").class as Obj).classTrait =
            "missing-class";
        },
      ],
      [
        "skill.missing-divine",
        (b) => {
          b.entities.push({
            id: "deity.example",
            deity: { divineSkillIds: ["skill.missing-divine"] },
          });
        },
      ],
      [
        "skill.missing-preset",
        (b) => {
          effectsOf(feat(b)).push({
            activation: "ACTIVATION_PASSIVE",
            grantEntity: {
              entityId: "feat.example-focus-training",
              presets: [
                {
                  choiceId: "x",
                  picks: { picks: [{ entityId: "skill.missing-preset" }] },
                },
              ],
            },
          });
        },
      ],
      [
        "feat.missing-redundant",
        (b) => {
          effectsOf(feat(b)).push({
            activation: "ACTIVATION_PASSIVE",
            grantProficiency: {
              onRedundant: "ON_REDUNDANT_GRANT_ENTITY",
              redundantGrant: { entityId: "feat.missing-redundant" },
            },
          });
        },
      ],
    ];
    for (const [ref, mutate] of cases) {
      const b = structuredClone(l1());
      mutate(b);
      expect(closureReport(b).unresolved, ref).toEqual([ref]);
    }
  });
});

describe("gear references in the closure (MODEL-018)", () => {
  // One effect on a feat, or one item, holding the reference under test.
  const withEffect = (effect: Obj) => (b: L1) =>
    void b.entities.push({
      id: "feat.example-gear",
      feat: { level: 1 },
      effects: [{ activation: "ACTIVATION_PASSIVE", ...effect }],
    });
  const withItem = (item: Obj) => (b: L1) =>
    void b.entities.push({ id: "item.example-gear", item });
  const modifyItem = (m: Obj) => withEffect({ modifyItem: m });
  const grantItem = (g: Obj) =>
    withEffect({ grantEntity: { entityId: "item.example-blaster", ...g } });
  const report = (mutate: (b: L1) => void) => {
    const b = structuredClone(l1());
    mutate(b);
    const { stray, unresolved } = closureReport(b);
    return { stray, unresolved };
  };

  it("[MODEL-018] every field that holds an entity id is in the published list", async () => {
    const messages = (await schemaFiles()).flatMap((file) => file.messages);
    const holders: string[] = [];
    // The keys a field can be listed under: its own name, or `parent.name` for each field that holds its message.
    const missing: string[] = [];
    for (const m of messages) {
      const parents = messages.flatMap((p) =>
        p.fields.filter((f) => f.message?.typeName === m.typeName),
      );
      for (const f of m.fields) {
        const { type } = getOption(f, fieldRules);
        const rules = type.case === "repeated" ? type.value.items?.type : type;
        if (
          rules?.case !== "string" ||
          !rules.value.pattern.includes("(\\.") ||
          `${m.name}.${f.jsonName}` === "Entity.id"
        )
          continue;
        holders.push(`${m.name}.${f.jsonName}`);
        if (CLOSURE_KEY_SET.has(f.jsonName)) continue;
        const paths = parents.map((p) => `${p.jsonName}.${f.jsonName}`);
        if (paths.length === 0) paths.push(`${m.name}.${f.jsonName}`);
        missing.push(...paths.filter((k) => !CLOSURE_KEY_SET.has(k)));
      }
    }
    expect(holders).toContain("GrantPlace.itemId");
    expect(holders).toContain("EntityIdList.ids");
    expect(holders).toContain("GrantLanguage.fixed");
    expect(missing).toEqual([]);
  });

  const ids: [string, string, (b: L1) => void][] = [
    [
      "WeaponMatch.groupIds",
      "weapon-group.missing",
      modifyItem({
        items: { weapon: [{ groupIds: ["weapon-group.missing"] }] },
      }),
    ],
    [
      "WeaponMatch.damageTypeIds",
      "damage-type.missing",
      modifyItem({
        items: { weapon: [{ damageTypeIds: ["damage-type.missing"] }] },
      }),
    ],
    [
      "WeaponMatch.itemIds",
      "item.missing",
      modifyItem({ items: { weapon: [{ itemIds: ["item.missing"] }] } }),
    ],
    [
      "ArmorMatch.itemIds",
      "item.missing",
      modifyItem({ items: { armor: [{ itemIds: ["item.missing"] }] } }),
    ],
    [
      "ItemMatch.itemIds",
      "item.missing",
      modifyItem({ items: { itemIds: ["item.missing"] } }),
    ],
    [
      "ItemMatch.hasInstalledIds",
      "item.missing",
      modifyItem({ items: { hasInstalledIds: ["item.missing"] } }),
    ],
    [
      "ModifyItem.damageTypeId",
      "damage-type.missing",
      modifyItem({ items: {}, damageTypeId: "damage-type.missing" }),
    ],
    [
      "ModifyItem.groupId",
      "weapon-group.missing",
      modifyItem({ items: {}, groupId: "weapon-group.missing" }),
    ],
    [
      "ExtraDamage.damageTypeId",
      "damage-type.missing",
      modifyItem({
        items: {},
        extraDamage: [{ dice: 1, damageTypeId: "damage-type.missing" }],
      }),
    ],
    [
      "GrantPlace.itemId",
      "item.missing",
      grantItem({ place: { itemId: "item.missing", slot: "upgrade" } }),
    ],
    [
      "ItemBody.baseItemId",
      "item.missing",
      withItem({ baseItemId: "item.missing" }),
    ],
    [
      "BuiltIn.itemId",
      "item.missing",
      withItem({ builtIn: [{ id: "ram", itemId: "item.missing" }] }),
    ],
    [
      "WeaponMode.groupId",
      "weapon-group.missing",
      withItem({
        weapon: { modes: [{ id: "alt", groupId: "weapon-group.missing" }] },
      }),
    ],
    [
      "WeaponMode.damage",
      "damage-type.missing",
      withItem({
        weapon: {
          modes: [
            { id: "alt", damage: { damageTypeId: "damage-type.missing" } },
          ],
        },
      }),
    ],
    [
      "ProgressionBody.unarmedAttackIds",
      "item.missing",
      (b) => {
        const p = b.entities.find((e) => e.id === "progression.standard")!;
        (p.progression as Obj).unarmedAttackIds = ["item.missing"];
      },
    ],
    [
      "ArmorStats.groupId",
      "armor-group.missing",
      withItem({ armor: { groupId: "armor-group.missing" } }),
    ],
    [
      "ChoiceFilter.prerequisiteSkillId",
      "skill.missing",
      withEffect({
        choiceSet: { filter: { prerequisiteSkillId: "skill.missing" } },
      }),
    ],
    [
      "ActionBody.skillIds",
      "skill.missing",
      (b) => {
        b.entities.push({
          id: "action.example",
          action: { skillIds: ["skill.missing"] },
        });
      },
    ],
  ];
  it.each(ids)(
    "[MODEL-018] a dangling id in %s is reported once, by name",
    (_, ref, mutate) => {
      expect(report(mutate)).toEqual({ stray: [], unresolved: [ref] });
    },
  );

  const missing = [{ name: "missing" }];
  const traits: [string, (b: L1) => void][] = [
    [
      "WeaponMatch.traits",
      modifyItem({ items: { weapon: [{ traits: missing }] } }),
    ],
    [
      "ArmorMatch.traits",
      modifyItem({ items: { armor: [{ traits: missing }] } }),
    ],
    ["ItemMatch.traits", modifyItem({ items: { traits: missing } })],
    [
      "ModifyItem.removeTraits",
      modifyItem({ items: {}, removeTraits: missing }),
    ],
    ["ModifyItem.addTraits", modifyItem({ items: {}, addTraits: missing })],
    [
      "ChoiceOption.trait",
      withEffect({
        choiceSet: {
          id: "pick",
          optionList: { options: [{ id: "a", trait: missing[0] }] },
        },
      }),
    ],
    [
      "Slot.occupantTraits",
      withItem({ slots: [{ id: "upgrade", occupantTraits: missing }] }),
    ],
    [
      "WeaponMode.traits",
      withItem({ weapon: { modes: [{ id: "alt", traits: missing }] } }),
    ],
    ["ItemVariant.traits", withItem({ variants: [{ traits: missing }] })],
    [
      "SpellGrant.removeTraits",
      withEffect({
        grantSpells: {
          entry: { classEntry: true },
          spells: [
            { spellId: "spell.example-spark", removeTraits: ["missing"] },
          ],
        },
      }),
    ],
    [
      "SpellcastingMatch.featTraits",
      withEffect({
        modifySpellcasting: {
          match: { kind: "SPELLCASTING_KIND_INNATE", featTraits: ["missing"] },
          classStatistics: true,
        },
      }),
    ],
    [
      "ItemVariant.slots",
      withItem({
        variants: [{ slots: [{ id: "x", occupantTraits: missing }] }],
      }),
    ],
  ];
  it.each(traits)(
    "[MODEL-018] a trait without an entity in %s is reported once, by name",
    (_, mutate) => {
      expect(report(mutate)).toEqual({
        stray: [],
        unresolved: ["trait.missing"],
      });
    },
  );

  it("[MODEL-018] fromChoice, the weapon config's choices and slot ids are local, not entity ids", () => {
    const local = (b: L1) => {
      grantItem({
        place: { slot: "nowhere" },
        weaponConfig: {
          damageTypeChoice: "nowhere",
          groupChoice: "nowhere",
          traitsChoice: "nowhere",
        },
      })(b);
      effectsOf(b.entities.at(-1)!).push({
        modifyItem: {
          items: { weapon: [{ fromChoice: "nowhere" }] },
          traitsChoice: "nowhere",
        },
      });
    };
    expect(report(local)).toEqual({ stray: [], unresolved: [] });
  });
});

describe("class trait in the closure (MODEL-018)", () => {
  it("[MODEL-018] ClassBody.classTrait resolves when its trait entity exists and is reported when it does not", () => {
    const b = structuredClone(l1());
    const cls = b.entities.find(
      (e) => e.id === "class.example-caster",
    )! as unknown as { class: { classTrait: string } };
    expect(cls.class.classTrait).toBe("example-caster");
    expect(closureReport(b).refs.has("trait.example-caster")).toBe(true);
    expect(closureReport(b).unresolved).toEqual([]);
    b.entities = b.entities.filter((e) => e.id !== "trait.example-caster");
    expect(closureReport(b).unresolved).toEqual(["trait.example-caster"]);
  });
});

describe("sanctification traits in the closure (MODEL-018, MODEL-042)", () => {
  it("[MODEL-018] [MODEL-042] a GrantSanctification puts trait.holy and trait.unholy in the closure", () => {
    const b = structuredClone(l1());
    expect(closureReport(b).unresolved).toEqual([]);
    const feat = b.entities.find(
      (e) => e.id === "feat.example-focus-training",
    )! as unknown as { effects: unknown[] };
    feat.effects.push({
      id: "example-sanctification",
      activation: "ACTIVATION_PASSIVE",
      grantSanctification: {},
    });
    expect(closureReport(b).unresolved.sort()).toEqual([
      "trait.holy",
      "trait.unholy",
    ]);
    for (const id of ["trait.holy", "trait.unholy"]) b.entities.push({ id });
    expect(closureReport(b).unresolved).toEqual([]);
    const model = docSection(readDoc("model.md"), "## Validation layers");
    expectLine(model, [
      "`GrantSanctification`",
      "`trait.holy`",
      "`trait.unholy`",
    ]);
    expectLine(readDoc("specs", "data-model.md"), [
      "MODEL-018",
      "`GrantSanctification`",
      "`trait.holy`",
      "`trait.unholy`",
    ]);
  });
});

describe("immunity (MODEL-019)", () => {
  it("[MODEL-019] Immunity targets a damage type, condition or trait, with no value", async () => {
    const schema = await messageSchema("Effect");
    const eff = (immunity: unknown) => ({
      activation: "ACTIVATION_PASSIVE",
      immunity,
    });
    for (const t of [
      { damageTypeId: "damage-type.fire" },
      { conditionId: "condition.example" },
      { trait: "example" },
    ]) {
      const r = checkBoth(schema, "Effect", eff(t));
      expect(r.schemaOk, r.schemaErrors).toBe(true);
      expect(r.fromJsonOk, r.fromJsonError).toBe(true);
    }
    expect(
      checkBoth(
        schema,
        "Effect",
        eff({ damageTypeId: "damage-type.fire", value: { constant: 5 } }),
      ).schemaOk,
    ).toBe(false);
    expect(
      checkBoth(schema, "Effect", eff({ conditionId: "Bad" })).schemaOk,
    ).toBe(false);
    expect(
      checkBoth(
        schema,
        "Effect",
        eff({ conditionId: "condition.a", trait: "a" }),
      ).fromJsonOk,
    ).toBe(false);
    const msgOf = (name: string) => {
      const f = schema.fields.find((x) => x.name === name)!;
      return f.fieldKind === "message" ? f.message.name : undefined;
    };
    expect(msgOf("immunity")).toBe("Immunity");
    expect(msgOf("resistance")).toBe("DamageAdjustment");
    expect(msgOf("weakness")).toBe("DamageAdjustment");
  });
});

describe("ancestry (MODEL-020)", () => {
  it("[MODEL-020] AncestryBody keeps hp, size, featTraits and hands only; the rest are effects", async () => {
    const schema = await messageSchema("AncestryBody");
    expect(schema.fields.map((f) => f.name).sort()).toEqual([
      "feat_traits",
      "hands",
      "hp",
      "size",
    ]);
    for (const extra of [{ speed: 25 }, { boosts: {} }, { languages: {} }]) {
      const r = checkBoth(schema, "AncestryBody", { hp: 8, ...extra });
      expect(r.schemaOk).toBe(false);
      expect(r.fromJsonOk).toBe(false);
    }
    const anc = l1().entities.find((e) => e.id === "ancestry.example-folk")!;
    const kinds = effectsOf(anc).flatMap((e) => Object.keys(e));
    for (const k of ["setSpeed", "attributeBoosts", "grantLanguage"])
      expect(kinds, k).toContain(k);
  });
});

describe("item categories (MODEL-021)", () => {
  it("[MODEL-021] weapon and armor categories; strengthRequirement replaces strength", async () => {
    expect(
      strictValidator("WeaponStats")({ category: "WEAPON_CATEGORY_SIMPLE" }),
    ).toBe(true);
    expect(
      strictValidator("WeaponStats")({
        category: "WEAPON_CATEGORY_UNSPECIFIED",
      }),
    ).toBe(false);
    const armor = strictValidator("ArmorStats");
    expect(
      armor({ category: "ARMOR_CATEGORY_LIGHT", strengthRequirement: 1 }),
    ).toBe(true);
    expect(armor({ category: "ARMOR_CATEGORY_UNSPECIFIED" })).toBe(false);
    const r = checkBoth(await messageSchema("ArmorStats"), "ArmorStats", {
      strength: 1,
    });
    expect(r.schemaOk).toBe(false);
    expect(r.fromJsonOk).toBe(false);
    const names = async (e: string) =>
      (await enumSchema(e)).values.map((v) => v.name);
    expect(await names("WeaponCategory")).toEqual([
      "WEAPON_CATEGORY_UNSPECIFIED",
      "WEAPON_CATEGORY_UNARMED",
      "WEAPON_CATEGORY_SIMPLE",
      "WEAPON_CATEGORY_MARTIAL",
      "WEAPON_CATEGORY_ADVANCED",
    ]);
    expect(await names("ArmorCategory")).toEqual([
      "ARMOR_CATEGORY_UNSPECIFIED",
      "ARMOR_CATEGORY_UNARMORED",
      "ARMOR_CATEGORY_LIGHT",
      "ARMOR_CATEGORY_MEDIUM",
      "ARMOR_CATEGORY_HEAVY",
    ]);
  });
});

describe("ref and term (MODEL-022)", () => {
  it("[MODEL-022] Ref.entityId and REF_KIND_KEY_ATTRIBUTE_MODIFIER", () => {
    const v = strictValidator("Ref");
    expect(
      v({ kind: "REF_KIND_CONDITION_VALUE", entityId: "condition.example" }),
    ).toBe(true);
    expect(v({ kind: "REF_KIND_CONDITION_VALUE", entityId: "Bad" })).toBe(
      false,
    );
    expect(v({ kind: "REF_KIND_KEY_ATTRIBUTE_MODIFIER" })).toBe(true);
  });

  it("[MODEL-022] Term carries a selector and rank for PROFICIENCY_AT_LEAST", async () => {
    const r = checkBoth(await messageSchema("Term"), "Term", {
      kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
      selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.example" },
      rank: "PROFICIENCY_RANK_EXPERT",
    });
    expect(r.schemaOk, r.schemaErrors).toBe(true);
    expect(r.fromJsonOk, r.fromJsonError).toBe(true);
    expect(r.roundTripOk).toBe(true);
    expect(
      strictValidator("Term")({
        kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
        rank: "PROFICIENCY_RANK_UNSPECIFIED",
      }),
    ).toBe(false);
  });
});

describe("level-1 caster is computable (MODEL-023)", () => {
  it("[MODEL-023] GrantSpellcasting id, optional attribute, choiceIds; ChoiceFilter.traditionId", () => {
    const g = strictValidator("GrantSpellcasting");
    expect(
      g({
        id: "arcane",
        kind: "SPELLCASTING_KIND_PREPARED",
        choiceIds: ["cantrips"],
      }),
    ).toBe(true);
    expect(g({ id: "Bad.Id", kind: "SPELLCASTING_KIND_PREPARED" })).toBe(false);
    expect(
      g({ kind: "SPELLCASTING_KIND_PREPARED", choiceIds: ["Bad.Id"] }),
    ).toBe(false);
    expect(
      strictValidator("ChoiceFilter")({
        kind: "ENTITY_KIND_SPELL",
        traditionId: "tradition.example",
      }),
    ).toBe(true);
    expect(strictValidator("ChoiceFilter")({ traditionId: "Bad" })).toBe(false);
  });

  it("[MODEL-023] a class's spell proficiencies carry no key, and its entry has choices", () => {
    const b = l1();
    const byId = new Map(b.entities.map((e) => [e.id, e]));
    let classEntries = 0;
    for (const e of b.entities) {
      if (!e.class) continue;
      const spell = effectsOf(e).flatMap((x) => {
        const sel = (x.grantProficiency as { selector: Sel } | undefined)
          ?.selector;
        return sel?.target.startsWith("SELECTOR_TARGET_SPELL_") ? [sel] : [];
      });
      expect(spell, e.id).toEqual([
        { target: "SELECTOR_TARGET_SPELL_ATTACK" },
        { target: "SELECTOR_TARGET_SPELL_DC" },
      ]);
      const { advancement } = e.class as {
        advancement: { featureIds: string[] }[];
      };
      const features = advancement.flatMap((a) => a.featureIds);
      for (const x of [e.id, ...features].flatMap((id) =>
        effectsOf(byId.get(id)!),
      )) {
        const gs = x.grantSpellcasting as
          { kind: string; choiceIds?: string[] } | undefined;
        if (
          gs?.kind !== "SPELLCASTING_KIND_PREPARED" &&
          gs?.kind !== "SPELLCASTING_KIND_SPONTANEOUS"
        )
          continue;
        classEntries++;
        expect(gs.choiceIds?.length, e.id).toBeGreaterThan(0);
      }
    }
    expect(classEntries).toBe(2);
  });

  it("[MODEL-023] the fixture grants the class's initial proficiencies and wires spell choices", () => {
    const b = l1();
    const sels: Sel[] = [];
    let entries = 0;
    for (const e of b.entities) {
      const choiceIds = new Set(
        effectsOf(e).flatMap((x) =>
          x.choiceSet ? [(x.choiceSet as { id: string }).id] : [],
        ),
      );
      for (const x of effectsOf(e)) {
        if (x.grantProficiency)
          sels.push((x.grantProficiency as { selector: Sel }).selector);
        const gs = x.grantSpellcasting as
          { id?: string; choiceIds?: string[] } | undefined;
        if (!gs) continue;
        expect(gs.id, `${e.id} grantSpellcasting.id`).toBeDefined();
        entries++;
        for (const c of gs.choiceIds ?? [])
          expect(choiceIds.has(c), `${e.id}: choice ${c}`).toBe(true);
      }
    }
    const has = (target: string, key?: string) =>
      sels.some((s) => s.target === target && s.key === key);
    expect(has("SELECTOR_TARGET_PERCEPTION")).toBe(true);
    for (const save of ["fortitude", "reflex", "will"])
      expect(has("SELECTOR_TARGET_SAVE", save), save).toBe(true);
    expect(
      sels.some((s) => s.target === "SELECTOR_TARGET_ARMOR_PROFICIENCY"),
    ).toBe(true);
    expect(
      sels.some((s) => s.target === "SELECTOR_TARGET_WEAPON_PROFICIENCY"),
    ).toBe(true);
    expect(entries).toBeGreaterThan(0);
  });
});

describe("option lists, budgets and lore topics (MODEL-034, MODEL-035, MODEL-036)", () => {
  const optionChoice = (
    extra: Record<string, unknown>,
    options: unknown[] = [{ id: "sweep", label: "Sweep" }],
  ) => ({
    activation: "ACTIVATION_PASSIVE",
    choiceSet: { id: "example-choice", optionList: { options }, ...extra },
  });

  it("[MODEL-034] the budget option-list fixture passes both layers, with a conditional Reach-style option of cost 2", async () => {
    const f = "valid/effect/choice-set-option-list.yaml";
    const r = await runFixture(f);
    const msg = `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`;
    expect(r.schemaOk, msg).toBe(true);
    expect(r.fromJsonOk, msg).toBe(true);
    expect(r.roundTripOk, msg).toBe(true);
    const { value } = loadYaml(f) as {
      value: {
        choiceSet: {
          optionList: {
            options: { id: string; cost?: number; when?: unknown }[];
          };
        };
      };
    };
    const reach = value.choiceSet.optionList.options.find(
      (o) => o.id === "reach",
    );
    expect(reach?.cost).toBe(2);
    expect(reach?.when).toBeDefined();
    expect(
      protovalidateViolations(await messageSchema("Effect"), value),
    ).toEqual([]);
  });

  it("[MODEL-034] [MODEL-039] [MODEL-064] [MODEL-065] [MODEL-001] [MODEL-068] [MODEL-069] [MODEL-074] the invalid effect fixtures are exactly these, each failing the named layer with exactly one error", async () => {
    const names = [
      "grant-spells-bad-entry-id",
      "grant-spells-class-entry-false",
      "modify-spellcasting-class-statistics-false",
      "option-without-id",
      "option-bad-slug",
      "option-cost-zero",
      "option-list-with-explicit",
      "preset-without-choice-id",
      "preset-bad-entity-id",
      "temporary-unspecified",
      "grant-access-without-items",
      "filter-prerequisite-skill-bad-id",
      "barred-boost-unspecified",
    ];
    expect(
      fixtureFiles("invalid", "effect")
        .map((f) => f.replace(/^invalid\/effect\/|\.yaml$/g, ""))
        .sort(),
    ).toEqual([...names].sort());
    for (const n of names) {
      const f = `invalid/effect/${n}.yaml`;
      const { fails } = loadYaml(f) as { fails: string };
      const r = await runFixture(f);
      if (fails === "schema") {
        expect(r.schemaOk, f).toBe(false);
        expect(
          r.schemaErrors.split(", ").length,
          `${f}: ${r.schemaErrors}`,
        ).toBe(1);
      } else {
        expect(fails, f).toBe("fromJson");
        expect(r.fromJsonOk, f).toBe(false);
      }
    }
  });

  it("[MODEL-034] option ids are unique and the list is non-empty", async () => {
    const effect = await messageSchema("Effect");
    expect(protovalidateViolations(effect, optionChoice({}))).toEqual([]);
    const dup = protovalidateViolations(
      effect,
      optionChoice({}, [
        { id: "sweep", label: "A" },
        { id: "sweep", label: "B" },
      ]),
    );
    expect(dup.length, dup.join()).toBe(1);
    expect(dup[0]).toContain("option_list.unique_ids");
    expect(strictValidator("OptionList")({ options: [] })).toBe(false);
    expect(strictValidator("ChoiceOption")({ id: "sweep", label: "" })).toBe(
      false,
    );
    expect(
      strictValidator("ChoiceOption")({ id: "sweep", label: "Sweep", cost: 2 }),
    ).toBe(true);
  });

  it("[MODEL-034] TERM_KIND_CHOICE_OPTION carries a slug choiceId and an option slug, outside the entity-id closure", () => {
    const t = strictValidator("Term");
    expect(
      t({
        kind: "TERM_KIND_CHOICE_OPTION",
        choiceId: "example-form",
        value: "long",
      }),
    ).toBe(true);
    expect(
      t({ kind: "TERM_KIND_CHOICE_OPTION", choiceId: "Bad.Id", value: "long" }),
    ).toBe(false);
    expect(ENTITY_VALUE_TERMS.has("TERM_KIND_CHOICE_OPTION")).toBe(false);
    expect(TRAIT_VALUE_TERMS.has("TERM_KIND_CHOICE_OPTION")).toBe(false);
    const doc = readDoc("model.md");
    expectLine(docSection(doc, "## Reference conventions"), [
      "`TERM_KIND_CHOICE_OPTION`",
      "slug",
    ]);
    expect(docSection(doc, "## Choice scope")).toContain("optionList");
  });

  it("[MODEL-035] budget replaces count: both set fails protovalidate once; either alone passes", async () => {
    const effect = await messageSchema("Effect");
    const budget = { constant: 2 };
    expect(protovalidateViolations(effect, optionChoice({ budget }))).toEqual(
      [],
    );
    const noList = protovalidateViolations(effect, {
      activation: "ACTIVATION_PASSIVE",
      choiceSet: {
        id: "example-choice",
        budget,
        explicit: { ids: ["feat.example-one"] },
      },
    });
    expect(noList.length, noList.join()).toBe(1);
    expect(noList[0]).toContain("choice_set.budget_needs_option_list");
    expect(
      protovalidateViolations(effect, optionChoice({ count: { constant: 1 } })),
    ).toEqual([]);
    const both = protovalidateViolations(
      effect,
      optionChoice({ budget, count: { constant: 1 } }),
    );
    expect(both.length, both.join()).toBe(1);
    expect(both[0]).toContain("choice_set.count_or_budget");
  });

  it("[MODEL-035] optional needs a budget: optional without budget fails protovalidate once", async () => {
    const effect = await messageSchema("Effect");
    const budget = { constant: 2 };
    expect(
      protovalidateViolations(effect, optionChoice({ budget, optional: true })),
    ).toEqual([]);
    expect(
      protovalidateViolations(
        effect,
        optionChoice({ count: { constant: 1 }, optional: false }),
      ),
    ).toEqual([]);
    for (const extra of [
      { optional: true },
      { count: { constant: 1 }, optional: true },
    ]) {
      const v = protovalidateViolations(effect, optionChoice(extra));
      expect(v.length, v.join()).toBe(1);
      expect(v[0]).toContain("choice_set.optional_needs_budget");
    }
    const spec = readDoc("specs", "data-model.md");
    expectLine(spec, ["MODEL-035", "`optional`", "only with `budget`"]);
    expectTokens(docSection(readDoc("model.md"), "## Choice scope"), [
      "`optional` needs a `budget`",
    ]);
  });

  it("[MODEL-035] optional and distinctAcrossInstances are booleans on ChoiceSet; the doc defines completion", async () => {
    const choice = strictValidator("ChoiceSet");
    const base = {
      id: "example-choice",
      explicit: { ids: ["feat.example-one"] },
    };
    expect(
      choice({ ...base, optional: true, distinctAcrossInstances: true }),
    ).toBe(true);
    expect(choice({ ...base, optional: "yes" })).toBe(false);
    const scope = docSection(readDoc("model.md"), "## Choice scope");
    expectTokens(scope, [
      "budget",
      "optional",
      "distinctAcrossInstances",
      "complete when the sum equals the budget",
    ]);
    expectTokens(scope, ["final level-1 state", "fixed point", "feat"]);
    expectLine(readDoc("specs", "data-model.md"), [
      "MODEL-034",
      "`when`",
      "final level-1 state",
      "fixed point",
    ]);
  });

  it("[MODEL-036] loreTopics are non-empty bare topics and need allowLoreTopic; the doc says empty means free text", async () => {
    const choice = strictValidator("ChoiceSet");
    const schema = await messageSchema("ChoiceSet");
    const base = {
      id: "example-choice",
      allowLoreTopic: true,
      filter: { kind: "ENTITY_KIND_SKILL" },
    };
    expect(choice({ ...base, loreTopics: ["Spacefaring"] })).toBe(true);
    expect(choice({ ...base, loreTopics: [""] })).toBe(false);
    expect(
      protovalidateViolations(schema, { ...base, loreTopics: [] }),
    ).toEqual([]);
    expect(
      protovalidateViolations(schema, { ...base, loreTopics: ["Spacefaring"] }),
    ).toEqual([]);
    const without = protovalidateViolations(schema, {
      id: "example-choice",
      filter: { kind: "ENTITY_KIND_SKILL" },
      loreTopics: ["Spacefaring"],
    });
    expect(without.length, without.join()).toBe(1);
    expect(without[0]).toContain(
      "choice_set.lore_topics_need_allow_lore_topic",
    );
    const f = "valid/effect/choice-set-lore-topics.yaml";
    const r = await runFixture(f);
    expect(
      r.schemaOk && r.fromJsonOk && r.roundTripOk,
      `${f}: ${r.schemaErrors}`,
    ).toBe(true);
    const { value } = loadYaml(f) as { value: unknown };
    expect(
      protovalidateViolations(await messageSchema("Effect"), value),
    ).toEqual([]);
    const doc = docSection(readDoc("model.md"), "## Choice scope");
    expectTokens(doc, ["Empty means free text", 'no " Lore" suffix']);
  });
});

type Preset = {
  picks?: { picks: { entityId?: string; lore?: string }[] };
  fromChoice?: string;
};
type GrantEntityValue = { ignorePrerequisites?: boolean; presets: Preset[] };
type Fx = {
  grantEntity: GrantEntityValue;
  grantProficiency: {
    choiceId?: string;
    deityDivineSkill?: boolean;
    onRedundant?: string;
    selector: { target: string; key?: string };
    redundantGrant: GrantEntityValue;
  };
};
describe("choice-keyed proficiency, redundancy grants and presets (MODEL-037, MODEL-038, MODEL-039)", () => {
  const skill = { target: "SELECTOR_TARGET_SKILL" };
  const proficiency = (
    extra: Record<string, unknown>,
    selector: Record<string, unknown> = skill,
  ) => ({
    activation: "ACTIVATION_PASSIVE",
    grantProficiency: { selector, rank: "PROFICIENCY_RANK_TRAINED", ...extra },
  });
  const entityFixture = async (name: string) => {
    const f = `valid/effect/${name}.yaml`;
    const r = await runFixture(f);
    expect(
      r.schemaOk && r.fromJsonOk && r.roundTripOk,
      `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`,
    ).toBe(true);
    const { value } = loadYaml(f) as { value: unknown };
    expect(
      protovalidateViolations(await messageSchema("Effect"), value),
      f,
    ).toEqual([]);
    return value as Fx;
  };
  const oneViolation = async (value: unknown, id: string) => {
    const v = protovalidateViolations(await messageSchema("Effect"), value);
    expect(v.length, v.join()).toBe(1);
    expect(v[0]).toContain(id);
  };

  it("[MODEL-037] the choiceId and deityDivineSkill fixtures pass both layers and use a keyless skill selector", async () => {
    const choice = await entityFixture("grant-proficiency-choice");
    expect(choice.grantProficiency.choiceId).toBe("example-leadership-skill");
    expect(choice.grantProficiency.selector).toEqual(skill);
    const deity = await entityFixture("grant-proficiency-deity-skill");
    expect(deity.grantProficiency.deityDivineSkill).toBe(true);
    expect(deity.grantProficiency.selector).toEqual(skill);
  });

  it("[MODEL-037] skill_source with a keyed or non-skill selector fails protovalidate once; choiceId is a slug; deityDivineSkill only true", async () => {
    await oneViolation(
      proficiency(
        { choiceId: "example-leadership-skill" },
        { ...skill, key: "skill.example-acrobatics" },
      ),
      "grant_proficiency.skill_source_selector",
    );
    await oneViolation(
      proficiency(
        { deityDivineSkill: true },
        { target: "SELECTOR_TARGET_SAVE", key: "reflex" },
      ),
      "grant_proficiency.skill_source_selector",
    );
    await oneViolation(
      proficiency(
        { choiceId: "example-leadership-skill" },
        { target: "SELECTOR_TARGET_PERCEPTION" },
      ),
      "grant_proficiency.skill_source_selector",
    );
    const effect = await messageSchema("Effect");
    expect(
      protovalidateViolations(
        effect,
        proficiency({}, { ...skill, key: "skill.example-acrobatics" }),
      ),
    ).toEqual([]);
    const gp = strictValidator("GrantProficiency");
    const base = { selector: skill, rank: "PROFICIENCY_RANK_TRAINED" };
    expect(gp({ ...base, choiceId: "Bad.Id" })).toBe(false);
    expect(gp({ ...base, deityDivineSkill: false })).toBe(false);
    const r = checkBoth(
      await messageSchema("GrantProficiency"),
      "GrantProficiency",
      { ...base, choiceId: "x", deityDivineSkill: true },
    );
    expect(r.fromJsonOk).toBe(false);
    const doc = docSection(readDoc("model.md"), "## Choice scope");
    expectLine(doc, [
      "`GrantProficiency.choiceId`",
      "every skill picked",
      "`SELECTOR_TARGET_SKILL` with no key",
    ]);
  });

  it("[MODEL-038] the redundant-grant fixture passes; redundantGrant is set exactly with ON_REDUNDANT_GRANT_ENTITY", async () => {
    const value = await entityFixture("grant-proficiency-redundant-grant");
    const gp = value.grantProficiency;
    expect(gp.onRedundant).toBe("ON_REDUNDANT_GRANT_ENTITY");
    expect(gp.redundantGrant.presets[0].picks!.picks[0].entityId).toBe(
      gp.selector.key,
    );
    const key = { ...skill, key: "skill.example-performance" };
    const grant = { entityId: "feat.example-assurance" };
    await oneViolation(
      proficiency({ onRedundant: "ON_REDUNDANT_GRANT_ENTITY" }, key),
      "grant_proficiency.redundant_grant_matches",
    );
    await oneViolation(
      proficiency(
        { onRedundant: "ON_REDUNDANT_CHOOSE_SKILL", redundantGrant: grant },
        key,
      ),
      "grant_proficiency.redundant_grant_matches",
    );
    await oneViolation(
      proficiency({ redundantGrant: grant }, key),
      "grant_proficiency.redundant_grant_matches",
    );
    const effect = await messageSchema("Effect");
    expect(
      protovalidateViolations(
        effect,
        proficiency({ onRedundant: "ON_REDUNDANT_NONE" }, key),
      ),
    ).toEqual([]);
    expect(protovalidateViolations(effect, proficiency({}, key))).toEqual([]);
    expect(
      strictValidator("GrantProficiency")({
        selector: key,
        rank: "PROFICIENCY_RANK_TRAINED",
        redundantGrant: { entityId: "Feat.Bad" },
      }),
    ).toBe(false);
  });

  it("[MODEL-038] the any-skill fixture passes and takes no redundantGrant", async () => {
    const value = await entityFixture("grant-proficiency-choose-any-skill");
    expect(value.grantProficiency.onRedundant).toBe(
      "ON_REDUNDANT_CHOOSE_ANY_SKILL",
    );
    await oneViolation(
      proficiency({
        choiceId: "example-order-lore",
        onRedundant: "ON_REDUNDANT_CHOOSE_ANY_SKILL",
        redundantGrant: { entityId: "feat.example-assurance" },
      }),
      "grant_proficiency.redundant_grant_matches",
    );
    expectLine(readDoc("model.md"), [
      "With `ON_REDUNDANT_CHOOSE_ANY_SKILL`",
      "any skill or Lore they aren't trained in, whatever the redundant skill is",
      "With `ON_REDUNDANT_CHOOSE_SKILL`, the replacement is a skill other than a Lore that they aren't trained in, or a Lore when the redundant skill is a Lore",
    ]);
  });

  it("[MODEL-039] preset fixtures pass; each invalid preset fixture fails the schema with exactly one error", async () => {
    const lore = await entityFixture("grant-entity-preset-lore");
    expect(lore.grantEntity.presets[0].picks!.picks[0].lore).toBe(
      "Spacefaring",
    );
    const from = await entityFixture("grant-entity-preset-from-choice");
    expect(from.grantEntity.ignorePrerequisites).toBe(true);
    expect(from.grantEntity.presets[0].fromChoice).toBe("example-deity-skill");
    for (const n of ["preset-without-choice-id", "preset-bad-entity-id"]) {
      const f = `invalid/effect/${n}.yaml`;
      expect((loadYaml(f) as { fails: string }).fails).toBe("schema");
      const r = await runFixture(f);
      expect(r.schemaOk, f).toBe(false);
      expect(r.schemaErrors.split(", ").length, `${f}: ${r.schemaErrors}`).toBe(
        1,
      );
    }
  });

  it("[MODEL-039] a preset has exactly one value, and a pick exactly one kind; protovalidate-only rules", async () => {
    const preset = await messageSchema("ChoicePreset");
    const ok = { choiceId: "assured-skill", fromChoice: "example-deity-skill" };
    expect(protovalidateViolations(preset, ok)).toEqual([]);
    expect(
      protovalidateViolations(preset, {
        choiceId: "assured-skill",
        deityDivineSkill: true,
      }),
    ).toEqual([]);
    const none = protovalidateViolations(preset, { choiceId: "assured-skill" });
    expect(none.length, none.join()).toBe(1);
    expect(
      checkBoth(preset, "ChoicePreset", { ...ok, deityDivineSkill: true })
        .fromJsonOk,
    ).toBe(false);
    const presetOk = strictValidator("ChoicePreset");
    expect(presetOk({ ...ok, fromChoice: "Bad.Id" })).toBe(false);
    expect(
      presetOk({ choiceId: "assured-skill", deityDivineSkill: false }),
    ).toBe(false);
    expect(presetOk({ choiceId: "assured-skill", picks: { picks: [] } })).toBe(
      false,
    );
    const pick = await messageSchema("PresetPick");
    for (const p of [
      { entityId: "skill.example-athletics" },
      { lore: "Spacefaring" },
      { option: "underground" },
    ]) {
      expect(protovalidateViolations(pick, p), JSON.stringify(p)).toEqual([]);
    }
    expect(protovalidateViolations(pick, {}).length).toBe(1);
    expect(protovalidateViolations(pick, { lore: "" }).length).toBeGreaterThan(
      0,
    );
    const pp = strictValidator("PresetPick");
    expect(pp({ attribute: "ATTRIBUTE_WISDOM" })).toBe(false);
    expect(pp({ option: "Bad Slug" })).toBe(false);
    expect(pp({ lore: "" })).toBe(false);
    expect(
      checkBoth(pick, "PresetPick", {
        lore: "Spacefaring",
        option: "underground",
      }).fromJsonOk,
    ).toBe(false);
  });

  it("[MODEL-039] preset and redundant-grant entity ids are in the closure; slugs are not; the doc defines completion", async () => {
    const refs = new Set<string>();
    const stray: string[] = [];
    for (const n of [
      "grant-proficiency-redundant-grant",
      "grant-entity-preset-lore",
      "grant-entity-preset-from-choice",
    ]) {
      collectRefs(
        (loadYaml(`valid/effect/${n}.yaml`) as { value: unknown }).value,
        "",
        refs,
        stray,
      );
    }
    // A preset pick id that appears nowhere else, so only `PresetPick.entityId` can put it in the closure.
    collectRefs(
      {
        grantEntity: {
          entityId: "feat.example-assurance",
          presets: [
            {
              choiceId: "assured-skill",
              picks: { picks: [{ entityId: "skill.example-unrelated" }] },
            },
          ],
        },
      },
      "",
      refs,
      stray,
    );
    expect([...refs].sort()).toEqual([
      "feat.example-assurance",
      "skill.example-performance",
      "skill.example-unrelated",
    ]);
    expect(stray).toEqual([]);
    const model = readDoc("model.md");
    expectLine(docSection(model, "## Choice scope"), [
      "`GrantEntity.presets`",
      "`fromChoice`",
      "player makes no pick",
    ]);
    expectLine(docSection(model, "## Validation layers"), [
      "`PresetPick`",
      "redundantGrant",
    ]);
    expectLine(docSection(model, "## Validation layers"), [
      "`fromChoice`",
      "local slugs",
    ]);
  });
});

describe("philosophies (MODEL-048)", () => {
  const block = { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Made-up text." };
  const release = { sourceId: "example", releaseDate: "2026-01-01" };
  const wholePhilosophy = {
    id: "philosophy.example",
    name: "Example",
    text: [block],
    provenance: release,
  };
  const bundleBase = {
    schemaVersion: "0.5.0",
    source: {
      id: "example",
      title: "Example",
      kind: "SOURCE_KIND_RULEBOOK",
      publisher: "Example Press",
      license: "LICENSE_ORIGINAL",
      attribution: "Example attribution.",
    },
    release,
  };

  it("[MODEL-048] the philosophy fixture passes both layers; the body has only edicts and anathema, each text block declaring its origin", async () => {
    const f = "valid/entity/philosophy.yaml";
    const r = await runFixture(f);
    expect(
      r.schemaOk && r.fromJsonOk && r.roundTripOk,
      `${r.schemaErrors} ${r.fromJsonError ?? ""}`,
    ).toBe(true);
    const { value } = loadYaml(f) as {
      value: {
        id: string;
        philosophy: {
          edicts: { origin: string }[];
          anathema: { origin: string }[];
        };
      };
    };
    expect(value.id).toMatch(/^philosophy\./);
    expect(value.philosophy.edicts.length).toBeGreaterThan(0);
    expect(value.philosophy.anathema.length).toBeGreaterThan(0);
    for (const b of [...value.philosophy.edicts, ...value.philosophy.anathema])
      expect(b.origin).toBe("TEXT_ORIGIN_ORIGINAL");
    expect(
      (await messageSchema("PhilosophyBody")).fields.map((x) => x.name),
    ).toEqual(["edicts", "anathema"]);
    expect(
      (await enumSchema("EntityKind")).values.find(
        (v) => v.name === "ENTITY_KIND_PHILOSOPHY",
      )?.number,
    ).toBe(22);
    expect(
      protovalidateViolations(
        await messageSchema("PhilosophyBody"),
        value.philosophy,
      ),
    ).toEqual([]);
  });

  it("[MODEL-048] a text block without an origin is one violation and fails the strict schema", async () => {
    const strict = strictValidator("PhilosophyBody");
    expect(strict({ edicts: [block], anathema: [block] })).toBe(true);
    for (const k of ["edicts", "anathema"]) {
      const value = { [k]: [{ markdown: "Made-up text." }] };
      await expectOneViolation("PhilosophyBody", value, `${k}[0].origin`);
      expect(strict(value), k).toBe(false);
    }
    expect(strict({ divineAttributes: ["ATTRIBUTE_WISDOM"] })).toBe(false);
  });

  it("[MODEL-048] the invalid philosophy fixture fails the schema once", async () => {
    const f = "invalid/entity/philosophy-text-origin-unspecified.yaml";
    expect((loadYaml(f) as { fails: string }).fails).toBe("schema");
    const r = await runFixture(f);
    expect(r.schemaOk).toBe(false);
    expect(r.schemaErrors.split(", ").length, r.schemaErrors).toBe(1);
  });

  it("[MODEL-048] a philosophy needs no body field: a bundle, a REPLACE override and a PATCH accept it empty", async () => {
    const e = { ...wholePhilosophy, philosophy: {} };
    expect(
      protovalidateViolations(await messageSchema("ReleaseBundle"), {
        ...bundleBase,
        entities: [e],
      }),
    ).toEqual([]);
    expect(
      protovalidateViolations(await messageSchema("Override"), {
        targetId: e.id,
        op: "OVERRIDE_OP_REPLACE",
        entity: e,
      }),
    ).toEqual([]);
    expect(
      protovalidateViolations(await messageSchema("Override"), {
        targetId: e.id,
        op: "OVERRIDE_OP_PATCH",
        fieldMask: "philosophy.edicts",
        entity: { id: e.id, philosophy: { edicts: [block] } },
      }),
    ).toEqual([]);
    const noBody = { ...wholePhilosophy };
    await expectOneViolation(
      "ReleaseBundle",
      { ...bundleBase, entities: [noBody] },
      "release_bundle.entity_body",
    );
  });

  it("[MODEL-048] a philosophy is a kind of its own: ENTITY_KIND_PHILOSOPHY follows the deity kind and the docs say it is not a deity", () => {
    const spec = readDoc("specs", "data-model.md");
    expectLine(spec, [
      "MODEL-048",
      "PhilosophyBody",
      "ENTITY_KIND_PHILOSOPHY",
      "edicts",
      "anathema",
      "TERM_KIND_HAS_KIND",
      "not a deity",
      "RULING-024",
    ]);
    const model = docSection(readDoc("model.md"), "## Deities");
    expectTokens(model, [
      "`PhilosophyBody`",
      "`ENTITY_KIND_PHILOSOPHY`",
      "not a deity",
      "several deities",
    ]);
  });
});

describe("deities, sanctification and has-kind terms (MODEL-040, MODEL-041, MODEL-042, MODEL-043)", () => {
  const deity = (extra: Record<string, unknown> = {}) => ({
    divineAttributes: ["ATTRIBUTE_CONSTITUTION", "ATTRIBUTE_CHARISMA"],
    divineSkillIds: ["skill.example-crafting"],
    ...extra,
  });
  const block = { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Made-up text." };
  const release = { sourceId: "example", releaseDate: "2026-01-01" };
  const wholeDeity = {
    id: "deity.example",
    name: "Example",
    text: [block],
    provenance: release,
  };
  const bundleBase = {
    schemaVersion: "0.5.0",
    source: {
      id: "example",
      title: "Example",
      kind: "SOURCE_KIND_RULEBOOK",
      publisher: "Example Press",
      license: "LICENSE_ORIGINAL",
      attribution: "Example attribution.",
    },
    release,
  };

  it("[MODEL-007] [MODEL-040] [MODEL-041] [MODEL-042] [MODEL-043] [MODEL-045] [MODEL-047] [MODEL-057] [MODEL-058] [MODEL-059] [MODEL-060] [MODEL-064] [MODEL-065] [MODEL-066] the valid effect fixtures are exactly these", () => {
    const names = [
      "attribute-boosts",
      "attribute-boosts-from-deity",
      "choice-set",
      "choice-set-explicit",
      "choice-set-lore-topics",
      "choice-set-option-list",
      "grant-entity",
      "grant-entity-preset-from-choice",
      "grant-entity-preset-lore",
      "grant-feat-pool",
      "grant-feat-pool-traits",
      "grant-feat-slot",
      "grant-language",
      "grant-proficiency",
      "grant-proficiency-choice",
      "grant-proficiency-choose-any-skill",
      "grant-proficiency-deity-skill",
      "grant-proficiency-redundant-grant",
      "grant-sanctification",
      "grant-sense",
      "grant-spellcasting",
      "grant-spellcasting-tradition-choice",
      "grant-spells",
      "grant-spells-deity",
      "grant-spells-replace",
      "modify-spellcasting-ids",
      "modify-spellcasting-kind",
      "choice-set-spell-filter",
      "choice-set-any-of",
      "choice-set-not-tradition-of",
      "immunity",
      "modifier",
      "modifier-all-checks-and-dcs",
      "note",
      "note-when-has-kind",
      "resistance",
      "resource",
      "set-speed",
      "grant-entity-item",
      "choice-set-item-filter",
      "grant-slot",
      "modify-item-traits",
      "modify-item-damage",
      "modify-item-extra-damage",
      "modify-item-armor",
      "modify-item-shield",
      "modify-item-bulk-grade",
      "modify-item-kickback",
      "modify-item-firing",
      "modify-item-area",
      "modify-item-strike-when",
      "weapon-familiarity",
      "armor-familiarity",
      "mirror-proficiency",
      "grant-hands",
      "set-size",
      "armor-strength",
      "toggled",
      "weakness",
      "attribute-boosts-barred",
      "choice-set-prerequisite-skill",
      "choice-set-remade-daily",
      "choice-set-skill-min-rank",
      "grant-language-uncommon",
      "grant-access",
      "grant-entity-temporary",
      "grant-feat-slot-temporary",
      "grant-proficiency-temporary",
    ];
    expect(
      fixtureFiles("valid", "effect")
        .map((f) => f.replace(/^valid\/effect\/|\.yaml$/g, ""))
        .sort(),
    ).toEqual([...names].sort());
  });

  it("[MODEL-040] the deity fixture has two divine attributes and two divine skills, passes both layers, and is a ENTITY_KIND_DEITY body", async () => {
    const f = "valid/entity/deity.yaml";
    const r = await runFixture(f);
    expect(
      r.schemaOk && r.fromJsonOk && r.roundTripOk,
      `${r.schemaErrors} ${r.fromJsonError ?? ""}`,
    ).toBe(true);
    const { value } = loadYaml(f) as {
      value: {
        id: string;
        text: { origin: string }[];
        deity: Record<string, unknown[]> & { sanctification: string };
      };
    };
    expect(value.id).toMatch(/^deity\./);
    expect(value.deity.divineAttributes).toHaveLength(2);
    expect(value.deity.divineSkillIds).toHaveLength(2);
    expect(value.deity.sanctification).toBe("SANCTIFICATION_CAN_EITHER");
    for (const b of [
      ...value.deity.edicts,
      ...value.deity.anathema,
      ...value.text,
    ] as { origin: string }[])
      expect(b.origin).toBe("TEXT_ORIGIN_ORIGINAL");
    expect(
      (await enumSchema("EntityKind")).values.find(
        (v) => v.name === "ENTITY_KIND_DEITY",
      ),
    ).toBeDefined();
    expect(
      protovalidateViolations(await messageSchema("DeityBody"), value.deity),
    ).toEqual([]);
    const model = docSection(readDoc("model.md"), "## Deities");
    expectTokens(model, [
      "`DeityBody`",
      "`divineSkillIds`",
      "`character/divine-skill`",
      "Areas of Concern",
    ]);
  });

  it("[MODEL-040] a deity lists exactly two distinct divine attributes", async () => {
    const attrs = [
      "ATTRIBUTE_STRENGTH",
      "ATTRIBUTE_DEXTERITY",
      "ATTRIBUTE_WISDOM",
    ];
    for (const bad of [attrs, [attrs[0], attrs[0]]]) {
      await expectOneViolation(
        "DeityBody",
        deity({ divineAttributes: bad }),
        "divine_attributes",
      );
    }
    // Fewer than two is a container rule (MODEL-032), so a PATCH partial can leave the list out.
    for (const few of [[], [attrs[0]]]) {
      expect(
        protovalidateViolations(
          await messageSchema("DeityBody"),
          deity({ divineAttributes: few }),
        ),
      ).toEqual([]);
      const e = { ...wholeDeity, deity: deity({ divineAttributes: few }) };
      await expectOneViolation(
        "ReleaseBundle",
        { ...bundleBase, entities: [e] },
        "release_bundle.entity_deity_divine_attributes",
      );
      await expectOneViolation(
        "Override",
        { targetId: e.id, op: "OVERRIDE_OP_REPLACE", entity: e },
        "override.replace_entity_deity_divine_attributes",
      );
    }
    const strict = strictValidator("DeityBody");
    expect(strict(deity())).toBe(true);
    expect(strict(deity({ divineAttributes: attrs }))).toBe(false);
    expect(
      strict(deity({ divineAttributes: ["ATTRIBUTE_UNSPECIFIED", attrs[0]] })),
    ).toBe(false);
    await expectOneViolation(
      "DeityBody",
      deity({ divineAttributes: ["ATTRIBUTE_UNSPECIFIED", attrs[0]] }),
      "divine_attributes",
    );
  });

  it("[MODEL-040] a deity lists one or two distinct divine skills, each an entity id", async () => {
    const [a, b, c] = [
      "skill.example-crafting",
      "skill.example-performance",
      "skill.example-piloting",
    ];
    expect(
      protovalidateViolations(
        await messageSchema("DeityBody"),
        deity({ divineSkillIds: [a, b] }),
      ),
    ).toEqual([]);
    for (const bad of [
      [a, b, c],
      [a, a],
    ]) {
      await expectOneViolation(
        "DeityBody",
        deity({ divineSkillIds: bad }),
        "divine_skill_ids",
      );
    }
    expect(
      protovalidateViolations(
        await messageSchema("DeityBody"),
        deity({ divineSkillIds: [] }),
      ),
    ).toEqual([]);
    const none = { ...wholeDeity, deity: deity({ divineSkillIds: [] }) };
    await expectOneViolation(
      "ReleaseBundle",
      { ...bundleBase, entities: [none] },
      "release_bundle.entity_deity_divine_skill_ids",
    );
    await expectOneViolation(
      "Override",
      { targetId: none.id, op: "OVERRIDE_OP_REPLACE", entity: none },
      "override.replace_entity_deity_divine_skill_ids",
    );
    await expectOneViolation(
      "DeityBody",
      deity({ divineSkillIds: ["Skill.Bad"] }),
      "divine_skill_ids",
    );
    const strict = strictValidator("DeityBody");
    expect(strict(deity({ divineSkillIds: [a, b] }))).toBe(true);
    for (const bad of [[a, b, c], ["Skill.Bad"]])
      expect(strict(deity({ divineSkillIds: bad })), JSON.stringify(bad)).toBe(
        false,
      );
  });

  it("[MODEL-040] sanctification and the text blocks: every value of the enum, no unspecified, origin required", async () => {
    const values = (await enumSchema("Sanctification")).values.map(
      (v) => v.name,
    );
    expect(values).toEqual([
      "SANCTIFICATION_UNSPECIFIED",
      "SANCTIFICATION_NONE",
      "SANCTIFICATION_CAN_HOLY",
      "SANCTIFICATION_CAN_UNHOLY",
      "SANCTIFICATION_CAN_EITHER",
      "SANCTIFICATION_MUST_HOLY",
      "SANCTIFICATION_MUST_UNHOLY",
    ]);
    const strict = strictValidator("DeityBody");
    for (const v of values.slice(1))
      expect(strict(deity({ sanctification: v })), v).toBe(true);
    expect(
      strict(deity({ sanctification: "SANCTIFICATION_UNSPECIFIED" })),
    ).toBe(false);
    await expectOneViolation(
      "DeityBody",
      deity({ sanctification: "SANCTIFICATION_UNSPECIFIED" }),
      "sanctification",
    );
    expect(
      protovalidateViolations(
        await messageSchema("DeityBody"),
        deity({ edicts: [block], anathema: [block] }),
      ),
    ).toEqual([]);
    for (const k of ["edicts", "anathema"]) {
      const value = deity({ [k]: [{ markdown: "Made-up text." }] });
      await expectOneViolation("DeityBody", value, `${k}[0].origin`);
      expect(strict(value), k).toBe(false);
      expect(
        checkBoth(await messageSchema("DeityBody"), "DeityBody", value)
          .schemaOk,
        k,
      ).toBe(false);
    }
  });

  it("[MODEL-067] the deity fixture lists its spells by rank, one by a note alone, and passes both layers and protovalidate", async () => {
    const f = "valid/entity/deity.yaml";
    const r = await runFixture(f);
    expect(
      r.schemaOk && r.fromJsonOk && r.roundTripOk,
      `${r.schemaErrors} ${r.fromJsonError ?? ""}`,
    ).toBe(true);
    const { value } = loadYaml(f) as {
      value: { deity: { spells: Record<string, unknown>[] } };
    };
    expect(value.deity.spells.map((s) => [s.rank, "spellId" in s])).toEqual([
      [1, true],
      [3, false],
    ]);
    expect(value.deity.spells[1].note).toBeDefined();
    expect(
      protovalidateViolations(await messageSchema("DeityBody"), value.deity),
    ).toEqual([]);
  });

  it("[MODEL-067] a deity's spell without a rank fails protovalidate once", async () => {
    await expectOneViolation(
      "DeityBody",
      deity({ spells: [{ spellId: "spell.example" }] }),
      "deity_body.spell_rank",
    );
  });

  it("[MODEL-040] divineSkillIds is in the reference closure and the lore fields are documented as not modelled", () => {
    const refs = new Set<string>();
    const stray: string[] = [];
    collectRefs(
      (loadYaml("valid/entity/deity.yaml") as { value: unknown }).value,
      "",
      refs,
      stray,
    );
    expect([...refs].sort()).toEqual([
      "skill.example-crafting",
      "skill.example-performance",
      "spell.example",
      "trait.example",
    ]);
    expect(stray).toEqual([]);
    expect(CLOSURE_KEYS).toContain("divineSkillIds");
    const spec = readDoc("specs", "data-model.md");
    expectLine(spec, [
      "MODEL-040",
      "title",
      "description",
      "Areas of Concern",
      "not modelled",
      "legal-check rule 3",
    ]);
  });

  it("[MODEL-041] AttributeChoice.fromDeity: the fixture passes; it excludes listed attributes; only true", async () => {
    const value = (await validEffectFixture("attribute-boosts-from-deity")) as {
      attributeBoosts: { chooseOneOf: { fromDeity: boolean }[] };
    };
    expect(value.attributeBoosts.chooseOneOf[0].fromDeity).toBe(true);
    await expectOneViolation(
      "AttributeChoice",
      { fromDeity: true, attributes: ["ATTRIBUTE_WISDOM"] },
      "attribute_choice.from_deity_excludes_attributes",
    );
    expect(
      protovalidateViolations(await messageSchema("AttributeChoice"), {
        attributes: ["ATTRIBUTE_WISDOM", "ATTRIBUTE_CHARISMA"],
      }),
    ).toEqual([]);
    expect(strictValidator("AttributeChoice")({ fromDeity: false })).toBe(
      false,
    );
    await expectOneViolation(
      "AttributeChoice",
      { fromDeity: false },
      "from_deity",
    );
    expectLine(readDoc("specs", "data-model.md"), [
      "MODEL-041",
      "fromDeity",
      "attributes",
    ]);
  });

  it("[MODEL-042] GrantSanctification: the fixture passes, has no fields and is keyed by Effect.id; it is an Effect.kind member", async () => {
    const value = (await validEffectFixture("grant-sanctification")) as {
      id: string;
      grantSanctification: object;
    };
    expect(value.id).toBe("example-sanctification");
    expect(value.grantSanctification).toEqual({});
    expect((await messageSchema("GrantSanctification")).fields).toEqual([]);
    expect(strictValidator("GrantSanctification")({ id: "example" })).toBe(
      false,
    );
    const members = (await messageSchema("Effect")).oneofs
      .find((o) => o.name === "kind")!
      .fields.map((f) => f.name);
    expect(members).toContain("grant_sanctification");
    const spec = readDoc("specs", "data-model.md");
    expectLine(spec, ["MODEL-042", "trait.holy", "trait.unholy", "never both"]);
    expectLine(docSection(readDoc("model.md"), "## Deities"), [
      "`GrantSanctification`",
      "`trait.holy`",
      "`trait.unholy`",
    ]);
  });

  it("[MODEL-043] TERM_KIND_HAS_KIND: the fixture passes; entity_kind is set exactly with that kind; value is unused", async () => {
    const value = (await validEffectFixture("note-when-has-kind")) as {
      when: { term: { kind: string; entityKind: string; value?: string } };
    };
    expect(value.when.term).toEqual({
      kind: "TERM_KIND_HAS_KIND",
      entityKind: "ENTITY_KIND_DEITY",
    });
    const term = (extra: Record<string, unknown>) => ({
      kind: "TERM_KIND_HAS_KIND",
      entityKind: "ENTITY_KIND_DEITY",
      ...extra,
    });
    await expectOneViolation(
      "Term",
      { kind: "TERM_KIND_HAS_KIND" },
      "term.entity_kind_matches",
    );
    await expectOneViolation(
      "Term",
      {
        kind: "TERM_KIND_HAS_ENTITY",
        value: "feat.example",
        entityKind: "ENTITY_KIND_DEITY",
      },
      "term.entity_kind_matches",
    );
    await expectOneViolation(
      "Term",
      term({ entityKind: "ENTITY_KIND_UNSPECIFIED" }),
      "entity_kind",
    );
    expect(
      protovalidateViolations(await messageSchema("Term"), term({})),
    ).toEqual([]);
    const strict = strictValidator("Term");
    expect(strict(term({}))).toBe(true);
    expect(strict(term({ entityKind: "ENTITY_KIND_DEITIES" }))).toBe(false);
    expect(strict(term({ entityKind: "ENTITY_KIND_UNSPECIFIED" }))).toBe(false);
    expect(ENTITY_VALUE_TERMS.has("TERM_KIND_HAS_KIND")).toBe(false);
    expect(TRAIT_VALUE_TERMS.has("TERM_KIND_HAS_KIND")).toBe(false);
    expectLine(docSection(readDoc("model.md"), "## Reference conventions"), [
      "`TERM_KIND_HAS_KIND`",
      "`entityKind`",
    ]);
  });
});

describe("feat pools, lineage trait and the checks-and-DCs selector (MODEL-044, MODEL-045, MODEL-046, MODEL-047)", () => {
  const entityBody = (name: string, member: string) => {
    const { value } = loadYaml(`valid/entity/${name}.yaml`) as {
      value: Record<string, Record<string, unknown>>;
    };
    return value[member];
  };

  it("[MODEL-044] AncestryBody and HeritageBody list feat traits as trait-name slugs; the fixtures set them", async () => {
    expect(entityBody("ancestry", "ancestry").featTraits).toEqual(["example"]);
    const versatile = (
      loadYaml("valid/heritage/versatile.yaml") as {
        value: { heritage: Record<string, unknown> };
      }
    ).value.heritage;
    expect(versatile).toEqual({ featTraits: ["example-versatile"] });
    expect(fixtureFiles("valid", "heritage")).toEqual([
      "valid/heritage/versatile.yaml",
    ]);
    const r = await runFixture("valid/heritage/versatile.yaml");
    expect(
      r.schemaOk && r.fromJsonOk && r.roundTripOk,
      `${r.schemaErrors} ${r.fromJsonError ?? ""}`,
    ).toBe(true);
    const ancestry = (featTraits: unknown) => ({
      hp: 8,
      size: "SIZE_MEDIUM",
      featTraits,
    });
    expect(
      protovalidateViolations(
        await messageSchema("AncestryBody"),
        ancestry(["example", "other"]),
      ),
    ).toEqual([]);
    expect(
      protovalidateViolations(await messageSchema("HeritageBody"), {
        featTraits: ["example"],
      }),
    ).toEqual([]);
    await expectOneViolation(
      "AncestryBody",
      ancestry(["Bad Trait"]),
      "feat_traits",
    );
    await expectOneViolation(
      "HeritageBody",
      { featTraits: ["example", ""] },
      "feat_traits",
    );
    expect(strictValidator("AncestryBody")(ancestry(["example"]))).toBe(true);
    expect(strictValidator("AncestryBody")(ancestry(["Bad Trait"]))).toBe(
      false,
    );
    expect(strictValidator("HeritageBody")({ featTraits: ["example"] })).toBe(
      true,
    );
    expect(strictValidator("HeritageBody")({ featTraits: [""] })).toBe(false);
    const spec = readDoc("specs", "data-model.md");
    expectLine(spec, [
      "MODEL-044",
      "`AncestryBody.featTraits`",
      "`HeritageBody.featTraits`",
      "`trait.<name>`",
    ]);
    expectLine(docSection(readDoc("model.md"), "## Ancestry feat pools"), [
      "`AncestryBody.featTraits`",
      "`HeritageBody.featTraits`",
      "`GrantFeatPool`",
    ]);
  });

  it("[MODEL-018] [MODEL-044] [MODEL-045] feat traits join the reference closure as trait.<name>", () => {
    const refs = new Set<string>();
    const stray: string[] = [];
    collectRefs(
      [
        { ancestry: { featTraits: ["example"] } },
        { heritage: { featTraits: ["example-versatile"] } },
        { grantFeatPool: { traits: ["other"] } },
        { progression: { lineageTrait: "example-lineage" } },
        { class: { classTrait: "example-class" } },
      ],
      "",
      refs,
      stray,
    );
    expect([...refs].sort()).toEqual([
      "trait.example",
      "trait.example-class",
      "trait.example-lineage",
      "trait.example-versatile",
      "trait.other",
    ]);
    expect(stray).toEqual([]);
    expectLine(docSection(readDoc("model.md"), "### Reference closure"), [
      "`AncestryBody.featTraits`",
      "`HeritageBody.featTraits`",
      "`GrantFeatPool.traits`",
      "`ProgressionBody.lineageTrait`",
      "`ClassBody.classTrait`",
    ]);
    expectLine(readDoc("specs", "data-model.md"), [
      "MODEL-018",
      "`AncestryBody.featTraits`",
      "`GrantFeatPool.traits`",
      "`ProgressionBody.lineageTrait`",
      "`ClassBody.classTrait`",
    ]);
  });

  it("[MODEL-045] GrantFeatPool is an Effect.kind member; the fixtures set traits or fromChoice", async () => {
    const members = (await messageSchema("Effect")).oneofs
      .find((o) => o.name === "kind")!
      .fields.map((f) => f.name);
    expect(members).toContain("grant_feat_pool");
    const byChoice = (await validEffectFixture("grant-feat-pool")) as {
      grantFeatPool: { fromChoice: string; traits?: string[] };
    };
    expect(byChoice.grantFeatPool).toEqual({ fromChoice: "adopted-ancestry" });
    const byTraits = (await validEffectFixture("grant-feat-pool-traits")) as {
      grantFeatPool: { traits: string[]; fromChoice?: string };
    };
    expect(byTraits.grantFeatPool).toEqual({ traits: ["example-ancestry"] });
    expectLine(readDoc("specs", "data-model.md"), [
      "MODEL-045",
      "`GrantFeatPool`",
      "`traits`",
      "`fromChoice`",
      "Exactly one",
    ]);
  });

  it("[MODEL-045] GrantFeatPool needs exactly one of traits and fromChoice; each is a slug", async () => {
    await expectOneViolation(
      "GrantFeatPool",
      {},
      "grant_feat_pool.exactly_one_source",
    );
    await expectOneViolation(
      "GrantFeatPool",
      { traits: ["example"], fromChoice: "adopted-ancestry" },
      "grant_feat_pool.exactly_one_source",
    );
    await expectOneViolation(
      "GrantFeatPool",
      { traits: ["Bad Trait"] },
      "traits",
    );
    await expectOneViolation(
      "GrantFeatPool",
      { fromChoice: "Bad.Id" },
      "from_choice",
    );
    expect(
      protovalidateViolations(await messageSchema("GrantFeatPool"), {
        traits: ["a", "b"],
      }),
    ).toEqual([]);
    const strict = strictValidator("GrantFeatPool");
    expect(strict({ fromChoice: "adopted-ancestry" })).toBe(true);
    expect(strict({ traits: ["example"] })).toBe(true);
    expect(strict({ fromChoice: "Bad.Id" })).toBe(false);
    expect(strict({ traits: ["Bad Trait"] })).toBe(false);
    expect(strict({ stray: 1 })).toBe(false);
  });

  it("[MODEL-046] ProgressionBody.lineageTrait is a trait-name slug; the fixture sets it", async () => {
    expect(entityBody("progression", "progression").lineageTrait).toBe(
      "example-lineage",
    );
    const schema = await messageSchema("ProgressionBody");
    expect(
      protovalidateViolations(schema, { lineageTrait: "example-lineage" }),
    ).toEqual([]);
    expect(protovalidateViolations(schema, {})).toEqual([]);
    await expectOneViolation(
      "ProgressionBody",
      { lineageTrait: "Bad Trait" },
      "lineage_trait",
    );
    await expectOneViolation(
      "ProgressionBody",
      { lineageTrait: "" },
      "lineage_trait",
    );
    const strict = strictValidator("ProgressionBody");
    expect(strict({ lineageTrait: "example-lineage" })).toBe(true);
    expect(strict({ lineageTrait: "Bad Trait" })).toBe(false);
    expectLine(readDoc("specs", "data-model.md"), [
      "MODEL-046",
      "`ProgressionBody.lineageTrait`",
      "at most one",
      "level 1",
    ]);
  });

  it("[MODEL-047] SELECTOR_TARGET_ALL_CHECKS_AND_DCS: a modifier selects it with no key; it is a defined SelectorTarget", async () => {
    const value = (await validEffectFixture("modifier-all-checks-and-dcs")) as {
      modifier: {
        selector: { target: string; key?: string };
        bonusType: string;
      };
    };
    expect(value.modifier.selector).toEqual({
      target: "SELECTOR_TARGET_ALL_CHECKS_AND_DCS",
    });
    expect(value.modifier.bonusType).toBe("BONUS_TYPE_STATUS");
    expect(
      (await enumSchema("SelectorTarget")).values.map((v) => v.name),
    ).toContain("SELECTOR_TARGET_ALL_CHECKS_AND_DCS");
    expect(await selectorProblems(value)).toEqual([]);
    expect(
      await selectorProblems({
        selector: { target: "SELECTOR_TARGET_ALL_CHECKS_AND_DCS", key: "will" },
      }),
    ).toHaveLength(1);
    expectLine(docSection(readDoc("model.md"), "## Reference conventions"), [
      "`SELECTOR_TARGET_ALL_CHECKS_AND_DCS`",
      "class DC",
      "AC",
      "spell DC",
    ]);
    expectLine(readDoc("specs", "data-model.md"), [
      "MODEL-047",
      "`SELECTOR_TARGET_ALL_CHECKS_AND_DCS`",
      "`SELECTOR_TARGET_ALL_CHECKS`",
    ]);
  });
});

describe("choice-equals terms (MODEL-027)", () => {
  it("[MODEL-027] Term carries a local-slug choiceId; value is the picked entity id", () => {
    const t = strictValidator("Term");
    expect(
      t({
        kind: "TERM_KIND_CHOICE_EQUALS",
        choiceId: "chosen-spell",
        value: "spell.example-spark",
      }),
    ).toBe(true);
    expect(
      t({
        kind: "TERM_KIND_CHOICE_EQUALS",
        choiceId: "Bad.Id",
        value: "spell.example-spark",
      }),
    ).toBe(false);
  });

  it("[MODEL-027] the fixture's choice-equals term names a ChoiceSet in its entity and its value is in the closure", () => {
    const b = l1();
    let found = 0;
    for (const e of b.entities) {
      const choiceIds = new Set(
        effectsOf(e).flatMap((x) =>
          x.choiceSet ? [(x.choiceSet as { id: string }).id] : [],
        ),
      );
      walkObjects(e, (o) => {
        if (o.kind !== "TERM_KIND_CHOICE_EQUALS") return;
        found++;
        expect(
          choiceIds.has(o.choiceId as string),
          `${e.id}: choiceId ${String(o.choiceId)}`,
        ).toBe(true);
        expect(
          o.value,
          `${e.id}: value is an entity id, not a compound string`,
        ).toMatch(/^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/);
      });
    }
    expect(found, "fixture has a CHOICE_EQUALS term").toBeGreaterThan(0);
    const { refs } = closureReport(b);
    expect(refs.has("spell.example-spark")).toBe(true);
    const broken = structuredClone<typeof b>(b);
    walkObjects(broken, (o) => {
      if (o.kind === "TERM_KIND_CHOICE_EQUALS")
        o.value = "spell.does-not-exist";
    });
    expect(closureReport(broken).unresolved).toEqual(["spell.does-not-exist"]);
  });
});

describe("spellcasting id scope (MODEL-028)", () => {
  it("[MODEL-028] GrantSpellcasting ids are unique across the bundle and SPELL_* keys resolve across entities", () => {
    const b = l1();
    const owner = new Map<string, string>();
    for (const e of b.entities) {
      for (const x of effectsOf(e)) {
        const gs = x.grantSpellcasting as { id?: string } | undefined;
        if (!gs?.id) continue;
        expect(
          owner.has(gs.id),
          `duplicate GrantSpellcasting.id ${gs.id}`,
        ).toBe(false);
        owner.set(gs.id, e.id);
      }
    }
    let crossEntity = 0;
    for (const e of b.entities) {
      walkObjects(e, (o) => {
        if (
          o.target !== "SELECTOR_TARGET_SPELL_ATTACK" &&
          o.target !== "SELECTOR_TARGET_SPELL_DC"
        )
          return;
        if (o.key === undefined) return;
        expect(
          owner.has(o.key as string),
          `${e.id}: ${String(o.target)} key ${JSON.stringify(o.key)}`,
        ).toBe(true);
        if (owner.get(o.key as string) !== e.id) crossEntity++;
      });
    }
    expect(
      crossEntity,
      "a SPELL_* key resolves to an entry granted by another entity",
    ).toBeGreaterThan(0);
  });

  it("[MODEL-028] entry ids and choice slugs of spellcasting effects resolve", () => {
    const b = l1();
    const entries = new Set<unknown>();
    walkObjects(b.entities, (o) => {
      if (o.grantSpellcasting) entries.add((o.grantSpellcasting as Obj).id);
    });
    const named: unknown[] = [];
    const seen = new Set<string>();
    for (const e of b.entities) {
      const choices = effectsOf(e).flatMap((x) =>
        x.choiceSet ? [(x.choiceSet as Obj).id] : [],
      );
      walkObjects(effectsOf(e), (o) => {
        if (o.entryId !== undefined) named.push(o.entryId);
        if (o.entryIds !== undefined) named.push(...(o.entryIds as unknown[]));
        for (const key of ["choiceIds", "replacesChoice", "traditionChoice"])
          if (o[key] !== undefined) seen.add(key);
        for (const c of [
          ...((o.choiceIds ?? []) as unknown[]),
          o.replacesChoice,
          o.traditionChoice,
        ])
          if (c !== undefined) expect(choices, e.id).toContain(c);
      });
    }
    expect([...seen].sort()).toEqual([
      "choiceIds",
      "replacesChoice",
      "traditionChoice",
    ]);
    expect(new Set(named).size).toBeGreaterThan(2);
    for (const id of named) expect(entries, String(id)).toContain(id);
  });

  it("[MODEL-064] [MODEL-065] [MODEL-067] the caster fixture adds to entries, changes them and has deity spells", () => {
    const kinds = l1().entities.flatMap((e) =>
      effectsOf(e).flatMap((x) => {
        if (x.grantSpells)
          return (x.grantSpells as Obj).deitySpells ? "deity" : "spells";
        return x.modifySpellcasting ? "modify" : [];
      }),
    );
    expect(new Set(kinds)).toEqual(new Set(["deity", "spells", "modify"]));
    const deity = l1().entities.find((e) => e.deity)!.deity as Obj;
    expect(deity.spells).toHaveLength(2);
  });

  it("[MODEL-064] no caster entity grants a spell with `grantEntity`", () => {
    const b = l1();
    const spellChoices = new Set<unknown>();
    walkObjects(b.entities, (o) => {
      if ((o.filter as Obj | undefined)?.kind === "ENTITY_KIND_SPELL")
        spellChoices.add(o.id);
    });
    expect(spellChoices.size).toBeGreaterThan(0);
    walkObjects(b.entities, (o) => {
      const grant = o.grantEntity as Obj | undefined;
      if (!grant) return;
      expect(String(grant.entityId)).not.toMatch(/^spell\./);
      expect(spellChoices).not.toContain(grant.choiceId);
    });
  });

  it("[MODEL-023] the caster fixture's focus pool is not a resource", () => {
    const b = l1();
    let focusEntries = 0;
    walkObjects(b.entities, (o) => {
      const casting = o.grantSpellcasting as Obj | undefined;
      if (casting?.kind === "SPELLCASTING_KIND_FOCUS") focusEntries++;
      const resource = o.resource as Obj | undefined;
      if (resource) expect(String(resource.id)).not.toContain("focus");
    });
    expect(focusEntries).toBeGreaterThan(0);
  });

  it("[MODEL-066] [MODEL-067] the caster fixture's cantrips are rank 1 and its choices ask for them with `spell.cantrip`", () => {
    const b = l1();
    const cantrips = b.entities.filter((e) => (e.spell as Obj)?.cantrip);
    expect(cantrips.length).toBeGreaterThan(0);
    for (const c of cantrips) expect((c.spell as Obj).rank, c.id).toBe(1);
    let filters = 0;
    walkObjects(b.entities, (o) => {
      if (o.kind !== "ENTITY_KIND_SPELL") return;
      filters++;
      expect((o.spell as Obj | undefined)?.cantrip).toBeTypeOf("boolean");
    });
    expect(filters).toBeGreaterThan(0);
  });

  it("[MODEL-028] the docs scope GrantSpellcasting.id to the character", () => {
    const model = readDoc("model.md");
    expectLine(docSection(model, "## Reference conventions"), [
      "`GrantSpellcasting.id`",
      "unique across the character",
    ]);
    const migration = readDoc("migration", "s2-sf2e-data.md");
    const duties = docSection(migration, "## S2 validator duties");
    expectLine(duties, [
      "`GrantSpellcasting.id`",
      "unique across the bundle",
      "character-scoped",
    ]);
    expectLine(duties, ["SPELL_ATTACK", "SPELL_DC"]);
    for (const line of duties
      .split("\n")
      .filter((l) => l.includes("SPELL_ATTACK") || l.includes("SPELL_DC"))) {
      expect(line, "spell keys are not entity-local").not.toMatch(
        /resolves? within/,
      );
    }
  });

  it("[MODEL-068] the S2 duties leave temporary unset on an item's own effects", () => {
    const duties = docSection(
      readDoc("migration", "s2-sf2e-data.md"),
      "## S2 validator duties",
    );
    expectLine(duties, [
      "an item's own effects",
      "leave `Effect.temporary` unset",
    ]);
  });
});

describe("model.md conventions (MODEL-024)", () => {
  it("[MODEL-024] release order, reference conventions, toggles and core formulas are documented", () => {
    const doc = readDoc("model.md");
    const section = (h: string) => docSection(doc, h);
    const order = section("## Release order");
    for (const w of [
      "SOURCE_KIND_RULEBOOK",
      "SOURCE_KIND_ADVENTURE",
      "SOURCE_KIND_SCENARIO",
      "SOURCE_KIND_GUIDE",
      "SOURCE_KIND_ERRATA",
      "SOURCE_KIND_FAQ",
      "supersedes",
      "source.id",
    ])
      expect(order, w).toContain(w);
    const refs = section("## Reference conventions");
    for (const w of [
      "Selector.key",
      "fortitude",
      "movement.",
      "WEAPON_CATEGORY_",
      "ARMOR_CATEGORY_",
      "{lore}",
      "Term.value",
      "TERM_KIND_SELF_CONDITION",
      "TERM_KIND_HAS_ENTITY",
      "trait.<name>",
      "REF_KIND_CHOICE",
      "REF_KIND_CONDITION_VALUE",
      "ACTIVATION_TOGGLED",
      "toggleId",
    ])
      expect(refs, w).toContain(w);
    const f = section("## Core formulas");
    for (const w of [
      "**max HP**",
      "**proficiency bonus**",
      "**check modifier**",
      "DC",
      "additionalSkills",
      "**key attribute**",
      "**class DC**",
    ])
      expect(f, w).toContain(w);
  });
});

describe("file layout (MODEL-025)", () => {
  it("[MODEL-025] types live in their frozen files and gen/ has no stale output", async () => {
    const file = async (m: string) => (await messageSchema(m)).file.name;
    for (const m of [
      "ItemBody",
      "ItemVariant",
      "WeaponMode",
      "Launches",
      "BuiltIn",
      "ImplantExemption",
    ])
      expect(await file(m), m).toBe("sf2e/v1/item");
    expect(await file("AncestryBody")).toBe("sf2e/v1/bodies");
    for (const m of [
      "WeaponMatch",
      "ArmorMatch",
      "ItemMatch",
      "Slot",
      "AreaStats",
    ])
      expect(await file(m), m).toBe("sf2e/v1/match");
    for (const e of [
      "FeatCategory",
      "EntityKind",
      "WeaponCategory",
      "ArmorCategory",
    ]) {
      expect((await enumSchema(e)).file.name, e).toBe("sf2e/v1/common");
    }
    expect((await enumSchema("ItemState")).file.name).toBe("sf2e/v1/match");
    const protos = protoFiles().map((f) => f.name);
    const gen = readdirSync(join(repoRoot, "gen", "ts", "sf2e", "v1"))
      .filter((n) => n.endsWith("_pb.js"))
      .map((n) => n.slice(0, -6));
    expect(gen.sort()).toEqual(protos.sort());
  });
});

describe("versioning policy (MODEL-026)", () => {
  it("[MODEL-026] docs/versioning.md describes the breaking gate and the 0.x break procedure", () => {
    const doc = readDoc("versioning.md");
    expectTokens(docSection(doc, "## The breaking gate"), [
      "v0.1.0",
      "BUF_BREAKING_AGAINST",
      "In that PR only",
      "its own commit",
      "break commit's SHA",
      "merge commit",
      "fetch-depth: 0",
      "MINOR",
      "CHANGELOG.md",
      "release notes",
      "rewrite",
      "reset the override",
      "squash",
    ]);
  });
});

describe("entity bodies in containers (MODEL-008)", () => {
  it("[MODEL-008] every body kind satisfies the bundle and REPLACE body rules (protovalidate)", async () => {
    const members = (await messageSchema("Entity")).oneofs.find(
      (o) => o.name === "body",
    )!.fields;
    const files = fixtureFiles("valid", "entity");
    expect(files.length, "one fixture per body member (MODEL-008)").toBe(
      members.length,
    );
    const bundle = await messageSchema("ReleaseBundle");
    const override = await messageSchema("Override");
    const { schemaVersion, source, release } = l1() as L1 & {
      schemaVersion: string;
    };
    for (const f of files) {
      const { value: standalone } = loadYaml(f) as {
        value: { id: string; provenance?: unknown };
      };
      // The standalone fixtures omit provenance, which a whole entity needs (MODEL-032).
      const value = {
        provenance: { sourceId: source.id, releaseDate: release.releaseDate },
        ...standalone,
      };
      expect(
        protovalidateViolations(bundle, {
          schemaVersion,
          source,
          release,
          entities: [value],
        }),
        `${f} in a ReleaseBundle`,
      ).toEqual([]);
      expect(
        protovalidateViolations(override, {
          targetId: value.id,
          op: "OVERRIDE_OP_REPLACE",
          entity: value,
        }),
        `${f} in a REPLACE override`,
      ).toEqual([]);
    }
  });

  it("[MODEL-008] Entity.body is not required on its own; every ReleaseBundle entity needs one (protovalidate)", async () => {
    const entitySchema = await messageSchema("Entity");
    expect(
      protovalidateViolations(entitySchema, {
        id: "feat.example",
        traits: [{ name: "example" }],
      }),
    ).toEqual([]);
    const bundle = await messageSchema("ReleaseBundle");
    const good = l1();
    expect(protovalidateViolations(bundle, good)).toEqual([]);
    const broken = structuredClone<typeof good>(good);
    const first = broken.entities[0] as Record<string, unknown>;
    for (const k of Object.keys(first)) {
      if (
        ![
          "id",
          "name",
          "rarity",
          "traits",
          "text",
          "effects",
          "provenance",
          "automation",
        ].includes(k)
      )
        delete first[k];
    }
    expect(protovalidateViolations(bundle, broken).join()).toMatch(/body/);
  });
});

describe("dates (MODEL-029)", () => {
  const cases: [string, (d: string) => unknown][] = [
    [
      "SourceRelease.releaseDate",
      (d) => ({ sourceId: "example", releaseDate: d }),
    ],
    [
      "SourceRelease.retrievedOn",
      (d) => ({
        sourceId: "example",
        releaseDate: "2026-01-15",
        retrievedOn: d,
      }),
    ],
    [
      "ReleaseRef.releaseDate",
      (d) => ({ sourceId: "example", releaseDate: d }),
    ],
    [
      "Provenance.releaseDate",
      (d) => ({ sourceId: "example", releaseDate: d }),
    ],
    [
      "ManifestRelease.releaseDate",
      (d) => ({ releaseDate: d, path: "v1/x.json", sha256: "a".repeat(64) }),
    ],
  ];
  it.each(cases)(
    "[MODEL-029] every date field accepts YYYY-MM-DD and rejects other forms (%s)",
    (field, make) => {
      const message = field.split(".")[0];
      const v = strictValidator(message);
      expect(v(make("2026-01-15")), `${field} 2026-01-15`).toBe(true);
      for (const bad of ["2026-1-15", "2026-01-5", "20260115", "15/01/2026"]) {
        expect(v(make(bad)), `${field} ${bad}`).toBe(false);
      }
    },
  );
});

describe("review fixes: documented rules", () => {
  it("[MODEL-024] the feat slots subsection says which feats each slot takes", () => {
    const slots = docSubsection(readDoc("model.md"), "### Feat slots");
    expectTokens(slots, [
      "class slot",
      "skill slot",
      "general slot",
      "ancestry slot",
      "archetype slot",
      "FEAT_CATEGORY_ARCHETYPE",
      "skill trait",
      "dedication feat",
      "Free Archetype",
      "GrantFeatSlot",
    ]);
  });

  it("[MODEL-024] release order makes supersedes a hard constraint", () => {
    const doc = readDoc("model.md");
    expect(
      doc.indexOf("\n## Release order\n"),
      "Release order precedes Stacking",
    ).toBeLessThan(doc.indexOf("\n## Stacking\n"));
    expectTokens(docSection(doc, "## Release order"), [
      "after every release it supersedes",
      "ReleaseRef",
      "cycle",
      "releaseDate",
      "Kind rank",
      "source.id",
    ]);
  });

  it("[MODEL-024] release order follows source relations and sources compose additively", () => {
    const order = docSection(readDoc("model.md"), "## Release order");
    expectTokens(order, [
      "`core`",
      "`requires`",
      "`amends`",
      "`revises`",
      "rulings.md#ruling-026",
      "collision",
    ]);
    expectLine(order, [
      "dated on or before it",
      "requires",
      "amends",
      "revises",
      "directly or transitively",
    ]);
    expectLine(order, ["`supersedes` wins", "relation edge is dropped"]);
    expectLine(order, [
      "`supersedes` names releases of the same source",
      "errata and FAQs that amend it",
    ]);
    expectLine(order, ["owner's source", "revises the owner's source"]);
    expectLine(order, [
      "override",
      "its own source",
      "the source it amends",
      "a source it revises",
    ]);
    expect(order.toLowerCase()).not.toContain("same id replaces");
  });

  it("[MODEL-009] model.md states override scope as a convention the consumers check", () => {
    expectLine(docSection(readDoc("model.md"), "## Overrides"), [
      "scope",
      "the source it amends",
      "sf2e-data and the consumers check it",
    ]);
  });

  it.each<[string, string]>([
    ["model.md", readDoc("model.md")],
    [
      "s2-sf2e-data.md",
      readFileSync(
        join(import.meta.dirname, "..", "docs", "migration", "s2-sf2e-data.md"),
        "utf8",
      ),
    ],
  ])(
    "[MODEL-012] the S2 duties in %s cover PATCH body members and unique local ids",
    (name, doc) => {
      const duties = docSection(
        doc,
        name === "model.md" ? "## Validation layers" : "## S2 validator duties",
      );
      expectLine(duties, [
        "fieldMask",
        "PATCH",
        "feat.level",
        "names the target's body member",
      ]);
      expectLine(duties, [
        "`Effect.id`",
        "`ChoiceSet.id`",
        "unique within an `effects` list",
      ]);
      expectLine(duties, [
        name === "model.md" ? "`Effect.toggleId`" : "`toggleId`",
        "unique within an `effects` list",
        "in two of an item's and its variants' lists is the same toggle",
      ]);
      const listed = [
        "`ChoicePreset.fromChoice`",
        "`GrantFeatPool.fromChoice`",
        "`GrantProficiency.choiceId`",
        "`WeaponMatch.fromChoice`",
        "`WeaponConfig.damageTypeChoice`",
        "`WeaponConfig.groupChoice`",
        "`WeaponConfig.traitsChoice`",
        "`ModifyItem.traitsChoice`",
      ];
      const spells = [
        "`GrantSpells.choiceIds`",
        "`GrantSpells.replacesChoice`",
      ];
      const own = ["`ChoicePreset.choiceId`", "`AttributeChoice.fromDeity`"];
      if (name === "model.md") {
        expectLine(duties, ["(#choice-scope)", "`Term.value`", ...own]);
        expectLine(docSection(doc, "## Choice scope"), [
          "Choice ids",
          ...listed,
          ...spells,
          "`GrantSpellcasting.choiceIds`",
          "`GrantSpellcasting.traditionChoice`",
          "`ModifySpellcasting.traditionChoice`",
          "`SpellFilter.traditionChoice`",
        ]);
      } else {
        expectLine(duties, [...own, ...listed]);
        expectLine(duties, [
          "`GrantSpellcasting.choiceIds`",
          "`GrantEntity.choiceId`",
          "`ChoiceFilter.matchesChoice`",
          "`Ref.choiceId`",
          "`Term.choiceId`",
        ]);
        expectLine(duties, [
          ...spells,
          "`traditionChoice` of `GrantSpellcasting`, `ModifySpellcasting` and `SpellFilter`",
        ]);
      }
      for (const duty of [
        ["`installsInto`", "`SLOT_KIND_STORAGE`", "mount"],
        ["`GrantSlot`", "`SLOT_KIND_UPGRADE`", "shield"],
        ["`GrantPlace.itemId`", "granted"],
        ["`GrantPlace.slot`", "names a slot of"],
      ])
        expectLine(duties, duty);
    },
  );

  it("[MODEL-012] the requirement lists the choice references and gear duties of S2", () => {
    const line = readDoc("specs", "data-model.md")
      .split("\n")
      .find((l) => l.includes("**[MODEL-012]**"));
    expectTokens(line ?? "", [
      "`Effect.id`, `ChoiceSet.id` and `Effect.toggleId` are each unique within an `effects` list",
      "`WeaponMatch.fromChoice`",
      "`WeaponConfig`",
      "`ModifyItem.traitsChoice`",
      "`installsInto`",
      "`GrantSlot`",
      "`GrantPlace`",
    ]);
  });

  it("[MODEL-014] the package ships buf.yaml and buf.lock and documents the protovalidate dependency", () => {
    const root = join(import.meta.dirname, "..");
    const pkg = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    ) as { files: string[] };
    for (const f of ["proto", "gen", "buf.yaml", "buf.lock"])
      expect(pkg.files, f).toContain(f);
    const readme = readFileSync(join(root, "README.md"), "utf8");
    for (const w of [
      "buf.build/bufbuild/protovalidate",
      "buf/validate/validate.proto",
      "buf export",
    ]) {
      expect(readme, w).toContain(w);
    }
  });

  it("[MODEL-026] the 0.x break procedure keeps the override until the new tag exists", () => {
    const gate = docSection(readDoc("versioning.md"), "## The breaking gate");
    expectTokens(gate, ["BUF_BREAKING_AGAINST", "follow-up"]);
    expectLine(gate, ["follow-up PR removes the override", "new tag exists"]);
    expect(
      gate.indexOf("BUF_BREAKING_AGAINST"),
      "override is set before it is removed",
    ).toBeLessThan(gate.indexOf("follow-up"));
  });
});

describe("official rules text (MODEL-030)", () => {
  const quoteBlocks = (section: string) =>
    section
      .split(/\n\s*\n/)
      .map((b) => b.trim())
      .filter((b) => b.startsWith(">"));
  const sectionOf = (doc: string, h: string) => {
    const i = doc.indexOf(`\n${h}\n`);
    const j = doc.indexOf("\n## ", i + h.length + 1);
    return doc.slice(i, j === -1 ? undefined : j);
  };

  it("[MODEL-030] Stacking and Core formulas quote Starfinder Player Core with page citations", () => {
    const doc = readDoc("model.md");
    for (const [h, min] of [
      ["## Stacking", 2],
      ["## Core formulas", 8],
    ] as const) {
      const blocks = quoteBlocks(sectionOf(doc, h));
      expect(blocks.length, `${h}: quotes`).toBeGreaterThanOrEqual(min);
      for (const b of blocks) {
        const last = b.split("\n").at(-1)!;
        expect(last, `${h}: citation for "${b.slice(0, 60)}…"`).toMatch(
          /^> — _Starfinder Player Core_, p\. \d+/,
        );
      }
    }
  });

  it("[MODEL-030] progression.standard matches the Player Core advancement schedule", () => {
    const prog = l1().entities.find((e) => e.id === "progression.standard")!
      .progression as {
      level1FreeBoosts: number;
      alternateAncestryFreeBoosts: number;
      boostLevels: number[];
      boostsPerLevel: number;
      featSlots: { level: number; category: string }[];
      skillIncreaseLevels: number[];
      startingWealth: { credits: number };
    };
    const levels = (c: string) =>
      prog.featSlots
        .filter((s) => s.category === `FEAT_CATEGORY_${c}`)
        .map((s) => s.level);
    const range = (from: number, step: number) =>
      Array.from({ length: 20 }, (_, i) => i + 1).filter(
        (l) => l >= from && (l - from) % step === 0,
      );
    expect(prog.level1FreeBoosts).toBe(4);
    expect(prog.alternateAncestryFreeBoosts).toBe(2);
    expect(prog.boostLevels).toEqual([5, 10, 15, 20]);
    expect(prog.boostsPerLevel).toBe(4);
    expect(levels("ANCESTRY")).toEqual([1, 5, 9, 13, 17]);
    // Class feats start at 1st or 2nd level depending on the class, so the shared schedule starts at 2nd;
    // a class with a 1st-level class feat grants it itself.
    expect(levels("CLASS")).toEqual(range(2, 2));
    expect(levels("SKILL")).toEqual(range(2, 2));
    expect(levels("GENERAL")).toEqual(range(3, 4));
    expect(prog.skillIncreaseLevels).toEqual(range(3, 2));
    expect(prog.startingWealth.credits).toBe(150);
  });
});

// Top-level declarations that encode no rule: data-model structure only (MODEL-033).
const PLUMBING = [
  "Annotation",
  "RulesCitation", // the annotation types themselves
  "EntityKind",
  "Provenance",
  "Effect",
  "Note",
  "GrantEntity",
  "EntityIdList",
  "ChoiceSet",
  "RefKind",
  "Operator",
  "Expr",
  "Ref",
  "Op",
  "LevelTable",
  "LevelTableEntry",
  "Selector",
  "OverrideOp",
  "Override",
  "TermKind",
  "CompareOp",
  "Predicate",
  "PredicateList",
  "Term",
  "Compare",
  "Automation",
  "Entity",
  "SourceKind",
  "License",
  "Source",
  "Reprint",
  "SourceRelease",
  "ReleaseRef",
  "TextOrigin",
  "TextBlock",
  "ReleaseBundle",
  "Manifest",
  "ManifestSource",
  "ManifestRelease",
  "SubclassBody",
];

const PAGE_REF = /\b(pp?\.?\s*\d|pg\.?\s*\d|pages?\s+\d|lines?\s+\d)/i;
const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
const CITATION = /Rules:|Modelling choice:/;

type Annotated = {
  where: string;
  kind: "message" | "enum" | "field" | "enum value";
  annotations: Annotation[];
};

/** Every annotation option in a file, by declaration, field and enum value; and its top-level declarations. */
function fileAnnotations(file: DescFile): {
  top: Annotated[];
  all: Annotated[];
} {
  const all: Annotated[] = [];
  const top: Annotated[] = [];
  const add = (
    where: string,
    kind: Annotated["kind"],
    annotations: Annotation[],
  ) => {
    const a = { where: `${file.name}.proto ${where}`, kind, annotations };
    all.push(a);
    return a;
  };
  const walkEnum = (e: DescEnum) => {
    const a = add(e.typeName, "enum", getOption(e, enum_annotations));
    for (const v of e.values)
      add(
        `${e.typeName}.${v.name}`,
        "enum value",
        getOption(v, enum_value_annotations),
      );
    return a;
  };
  const walkMessage = (m: DescMessage): Annotated => {
    const a = add(m.typeName, "message", getOption(m, message_annotations));
    for (const f of m.fields)
      add(`${m.typeName}.${f.name}`, "field", getOption(f, field_annotations));
    m.nestedEnums.forEach(walkEnum);
    m.nestedMessages.forEach(walkMessage);
    return a;
  };
  for (const m of file.messages) top.push(walkMessage(m));
  for (const e of file.enums) top.push(walkEnum(e));
  return { top, all };
}

/** What is wrong with one annotation; empty when it is well-formed. */
function annotationProblems(a: Annotation): string[] {
  switch (a.kind.case) {
    case "rules": {
      const { book, headings } = a.kind.value;
      const problems: string[] = [];
      if (!book.startsWith("Starfinder "))
        problems.push(
          `book does not start with "Starfinder ": ${JSON.stringify(book)}`,
        );
      if (headings.length === 0) problems.push("no headings");
      for (const h of headings) {
        if (h.trim() === "") problems.push("empty heading");
        else if (h.includes("›")) problems.push(`heading contains ›: ${h}`);
        else if (PAGE_REF.test(h))
          problems.push(`page or line reference: ${h}`);
      }
      return problems;
    }
    case "modellingChoice":
      return a.kind.value.trim() === "" ? ["empty modelling choice"] : [];
    default:
      return ["neither rules nor modelling_choice"];
  }
}

/** The lines of a proto source that cite rules in a comment. */
function citationComments(text: string): string[] {
  return [...text.matchAll(COMMENT)]
    .map((m) => m[0])
    .filter((c) => CITATION.test(c));
}

/** Enum values whose exact annotations MODEL-033 names: each rules citation as book then headings, a modelling choice as its kind. */
const VALUE_ANNOTATIONS: Record<string, string[][]> = {
  "FeatCategory.FEAT_CATEGORY_ARCHETYPE": [
    ["Starfinder Player Core", "Classes", "Archetypes"],
    ["Starfinder Player Core", "Classes", "Archetypes", "Special Archetypes"],
    ["Starfinder GM Core", "Building Games", "Variant Rules", "Free Archetype"],
    ["modellingChoice"],
  ],
  "Recharge.RECHARGE_SESSION": [
    [
      "Starfinder GM Core",
      "Running the Game",
      "Special Considerations",
      "Narrative Collaboration",
      "Story Points",
    ],
  ],
  "BonusType.BONUS_TYPE_POTENCY": [
    [
      "Starfinder GM Core",
      "Building Games",
      "Variant Rules",
      "Automatic Bonus Progression",
    ],
    [
      "Starfinder Player Core",
      "Introduction",
      "Playing the Game",
      "Key Terms",
      "Bonuses and Penalties",
    ],
  ],
};

const AREA_FIRE =
  "Player Core › Playing the Game › Actions › Basic Actions › Specialty Basic Actions › Area Fire";

const PLATED_VESK =
  "Player Core › Ancestries & Backgrounds › Vesk › Vesk Heritages › Plated Vesk";

/** Declarations whose exact citations are pinned, in order, each without the leading "Starfinder ". */
const MATCH_RULES: Record<string, string[]> = {
  "SlotKind.SLOT_KIND_WEAPON_MOUNT": [
    "Tech Core › Tech Ancestries › SRO › SRO Ancestry Feats › 1st Level › Weapon Mount",
    "Tech Core › Tech Gear › Armor › Armor Traits",
    "Absalom Station: Center of the Galaxy › Factions › Aspis Consortium › Corporate Tech Gear › Armor and Accessories › Assault Briefcase",
  ],
  "ItemMatch.grade_at_most_host": [
    "Absalom Station: Center of the Galaxy › Factions › Aspis Consortium › Corporate Tech Gear › Armor and Accessories › Assault Briefcase",
  ],
  "Slot.bulk_included": [
    "Absalom Station: Center of the Galaxy › Factions › Aspis Consortium › Corporate Tech Gear › Armor and Accessories › Assault Briefcase",
  ],
  "Slot.wield_hands": [
    "Tech Core › Tech Ancestries › SRO › SRO Ancestry Feats › 1st Level › Weapon Mount",
    "Absalom Station: Center of the Galaxy › Factions › Aspis Consortium › Corporate Tech Gear › Armor and Accessories › Assault Briefcase",
  ],
  WeaponRange: [
    "Player Core › Equipment › Weapons › Weapon Statistics",
    "Player Core › Equipment › Weapons › Weapon Statistics › Range",
  ],
  "WeaponMatch.range": [
    "Player Core › Equipment › Weapons › Weapon Statistics › Range",
    "Player Core › Equipment › Weapons › Weapon Traits",
  ],
  "ArmorMatch.removable": [
    "Player Core › Ancestries & Backgrounds › Vesk › Vesk Ancestry Feats › 1st Level › Armor Ace",
  ],
  "ItemMatch.has_installed_ids": [
    "Player Core › Equipment › Armor Upgrades › Armor Upgrades › Adaptive Energy Shielding",
  ],
  "SlotKind.SLOT_KIND_UPGRADE": [
    "Player Core › Equipment › Armor Upgrades",
    "Player Core › Equipment › Weapon Upgrades",
    "Player Core › Equipment › Shields › Attacking with a Shield",
    "Player Core › Equipment › Shields › Attacking with a Shield › Shield Traits",
    "Tech Core › Tech Gear › Weapon Upgrades › Installed Weapons",
  ],
  "AreaSave.AREA_SAVE_FORTITUDE": [
    "Player Core › Equipment › Grenades › Grenades › Flash Grenade",
  ],
  "AreaSave.AREA_SAVE_NONE": [
    "Player Core › Equipment › Grenades › Grenades › Smoke Grenade",
  ],
  "AreaStats.size": ["Player Core › Playing the Game › Area", AREA_FIRE],
  "AreaStats.actions": [
    AREA_FIRE,
    "Player Core › Equipment › Grenades",
    "Player Core › Equipment › Grenades › Grenade Launchers",
  ],
  WeaponMode: [
    "Player Core › Equipment › Weapons › Weapon Traits",
    "Player Core › Classes › Solarian › Class Features › Solar Manifestations › Solar Flare",
    "Tech Core › Tech Classes › Mechanic › Class Features › Exocortex › Turret",
  ],
  "WeaponMode.area": [
    "Tech Core › Tech Gear › Weapons › Advanced Ranged Weapons › Frostmaw",
  ],
  "WeaponMode.when": [
    "Tech Core › Tech Gear › Weapons › Martial Ranged Weapons › Subliminator",
  ],
  "WeaponStats.area": [AREA_FIRE, "Player Core › Equipment › Grenades"],
  Launches: ["Player Core › Equipment › Grenades › Grenade Launchers"],
  "Launches.items": ["Player Core › Equipment › Grenades"],
  "Launches.actions": [
    AREA_FIRE,
    "Player Core › Equipment › Weapon Upgrades › Weapon Upgrades › Undermounted Grenade Launcher",
  ],
  "ArmorStats.allowed_beside": [PLATED_VESK],
  "ArmorStats.exclusive": [
    PLATED_VESK,
    "Galactic Ancestries › New Ancestries › Copaxi › Copaxi Ancestry Feats › 1st Level › Armored Shell",
  ],
  "ShieldStats.speed_penalty": [
    "Player Core › Equipment › Shields",
    "Player Core › Equipment › Shields › Shield Statistics",
  ],
  "ShieldStats.cover_ac_bonus": ["Player Core › Equipment › Shields"],
  "Price.not_for_sale": ["Player Core › Equipment › Price"],
  "ItemBody.installs_into": [
    "Player Core › Equipment › Weapon Upgrades",
    "Player Core › Equipment › Armor Upgrades › Install Upgrade",
  ],
  "ItemBody.install_host": [
    "Player Core › Equipment › Armor Upgrades › Environmental Protection Upgrades › Basic Environmental Protection",
  ],
  "ItemBody.exclusive_groups": [
    "Player Core › Equipment › Weapon Upgrades › Weapon Upgrade Limitations",
    "Player Core › Equipment › Weapon Upgrades › Weapon Upgrades › Loudener",
    "Tech Core › Tech Gear › Weapon Upgrades › Installed Weapons",
  ],
  "ItemBody.upgrades_apply_to": [
    "Player Core › Equipment › Magic Items › Specific Magic Items › Hardlight Handwraps",
    "Tech Core › Tech Gear › Weapons › Advanced Melee Weapons › Supercharged Dynafan",
    "Tech Core › Tech Classes › Mechanic › Class Features › Exocortex › Turret",
    "Player Core › Equipment › Magic Items › Investing Magic Items",
  ],
  "ItemBody.augmentation": ["Player Core › Equipment › Augmentations"],
  "ItemBody.light_when_not_worn": [
    "Player Core › Equipment › Tech Gear › Adventuring Gear",
  ],
  "ItemBody.unit_size": ["Player Core › Equipment › Tech Gear"],
  "ItemBody.base_item_id": [
    "Tech Core › Tech Gear › Weapons",
    "Absalom Station: Center of the Galaxy › Ancestries › Gnarefuroid (Rare) › Gnarefuroid Ancestry Feats › 1st Level › Scrap Shield",
  ],
  "ItemBody.base_grade": ["Tech Core › Tech Gear › Weapons"],
  "ItemBody.strike_when": [
    "Galaxy Guide › Ancestries › Sarcesian › Ancestry Feats › 1st Level › Coronal Flare",
  ],
  BuiltIn: [
    "Tech Core › Tech Gear › Armor › High-Grade Armor",
    "Tech Core › Tech Gear › Shields › Shield Traits",
  ],
  "BuiltIn.grade": [
    "Player Core › Equipment › Improving Equipment › Grades of Equipment",
  ],
  "BuiltIn.presets": ["Tech Core › Tech Gear › Armor › Armor Descriptions"],
  ImplantExemption: [
    "Player Core › Equipment › Augmentations › Implantation › Implant Limit",
    "Tech Core › Tech Gear › Augmentations › Cybernetics › Memory Expansion",
    "Tech Core › Tech Gear › Augmentations › Necrografts › Necrolung",
  ],
  "AncestryBody.hands": [
    "Player Core › Ancestries & Backgrounds › Skittermander › Six-Armed",
    "Player Core › Equipment › Carrying and Using Items",
  ],
  "ProgressionBody.implant_limit": [
    "Player Core › Equipment › Augmentations › Implantation › Implant Limit",
  ],
  "ProgressionBody.invested_limit": [
    "Player Core › Equipment › Magic Items › Investing Magic Items",
  ],
  "ProgressionBody.unarmed_attack_ids": [
    "Player Core › Equipment › Weapons › Weapon Descriptions › Unarmed Attacks",
  ],
  "VariantBody.removes_item_bonuses": [
    "GM Core › Building Games › Variant Rules › Automatic Bonus Progression",
    "GM Core › Building Games › Variant Rules › Automatic Bonus Progression › Adjusting Items and Treasure",
  ],
  "GrantEntity.state": [
    "Player Core › Equipment › Carrying and Using Items",
    "Player Core › Classes › Solarian › Class Features › Solar Manifestations › Solar Weapon",
  ],
  "GrantEntity.grade": [
    "Absalom Station: Center of the Galaxy › Ancestries › Gnarefuroid (Rare) › Gnarefuroid Ancestry Feats › 5th Level › Sturdy Scrap",
    "Player Core › Equipment › Improving Equipment › Grades of Equipment",
  ],
  "GrantEntity.invested": [
    "Player Core › Equipment › Magic Items › Investing Magic Items",
    "Player Core › Equipment › Magic Items › Specific Magic Items › Aeon Stone",
    "Tech Core › Tech Ancestries › Living Hologram › Traits",
  ],
  "GrantEntity.separate": [
    "Player Core › Classes › Solarian › Solarian Feats › 1st Level › Twin Weapons",
  ],
  "GrantEntity.implant_exempt": [
    "Galaxy Guide › Ancestries › Kalo › Kalo Ancestry Feats › 1st Level › Body Art",
    "Player Core › Feats › Augmented Body",
  ],
  "GrantEntity.charge": ["Player Core › Feats › Augmented Body"],
  "GrantEntity.ignore_prerequisites": [
    "Player Core › Ancestries & Backgrounds › Backgrounds › Disciple Background",
    "Player Core › Classes › Archetypes › Feats that Grant Feats",
  ],
  "GrantEntity.weapon_config": [
    "Player Core › Classes › Solarian › Class Features › Solar Manifestations › Solar Weapon",
  ],
  WeaponConfig: [
    "Player Core › Classes › Solarian › Class Features › Solar Manifestations › Solar Weapon",
    "Player Core › Classes › Solarian › Class Features › Solar Manifestations › Re-Forge Solar Weapon",
  ],
  "ChoiceOption.trait": [
    "Player Core › Classes › Solarian › Class Features › Solar Manifestations › Solar Weapon",
  ],
  "ChoiceFilter.item": [
    "Galactic Ancestries › Legacy Ancestries › Dwarf › Heritages › Salvation’s End Dwarf",
  ],
  "ChoiceFilter.owned": [
    "Galaxy Guide › Ancestries › Kalo › Kalo Ancestry Feats › 1st Level › Check It Out!",
  ],
  "ChoiceFilter.min_rank": [
    "Absalom Station: Center of the Galaxy › Factions › Stewards › Peacekeeper › Peacekeeper’s Armory",
    "Player Core › Feats › Assurance",
    "Player Core › Classes › Witchwarper › Anchors › Core Memories",
  ],
  "GrantLanguage.allows_uncommon": ["Player Core › Feats › Multilingual"],
  RitualBody: [
    "Player Core › Spells › Rituals",
    "Player Core › Spells › Rituals › Casting Rituals",
  ],
  "RitualBody.cost": [
    "Player Core › Spells › Rituals › Casting Rituals › Cost",
  ],
  "RitualBody.secondary_casters": [
    "Player Core › Spells › Rituals › Casting Rituals › Secondary Casters",
  ],
  "RitualBody.primary_check": [
    "Player Core › Spells › Rituals › Casting Rituals › Checks",
  ],
  "RitualBody.secondary_checks": [
    "Player Core › Spells › Rituals › Casting Rituals › Checks › Secondary Checks",
  ],
  ActionBody: [
    "Player Core › Playing the Game › Actions › Basic Actions",
    "Player Core › Skills › Skill Actions",
    "Player Core › Playing the Game › Exploration Mode › Exploration Activities",
  ],
  "ActionBody.trained_only": ["Player Core › Skills › Skill Actions"],
  MaterialGrade: ["Player Core › Equipment › Precious Ammunition & Weapons"],
  MaterialStats: ["Player Core › Equipment › Precious Ammunition & Weapons"],
  MaterialBody: [
    "Player Core › Equipment › Precious Ammunition & Weapons",
    "Player Core › Playing the Game › Damage Types › Precious Materials",
  ],
  GrantSlot: [
    "GM Core › Building Games › Variant Rules › Automatic Bonus Progression › Special Class Features › Upgrade Slots",
    "Galaxy Guide › Factions in the Galaxy › Hellknights › Hellknight › Hellknight Dedication",
    "Player Core › Ancestries & Backgrounds › Ysoki › Ysoki Ancestry Feats › 9th Level › Big Mouth",
  ],
  "GrantSlot.body": [
    "Player Core › Ancestries & Backgrounds › Ysoki › Ysoki Ancestry Feats › 9th Level › Big Mouth",
  ],
  "GrantSlot.worn_armor": [
    "Galaxy Guide › Factions in the Galaxy › Hellknights › Hellknight › Hellknight Dedication",
  ],
  "GrantSlot.items": [
    "GM Core › Building Games › Variant Rules › Automatic Bonus Progression › Special Class Features › Upgrade Slots",
  ],
  "ModifyItem.remove_traits": [
    "Galaxy Guide › Ancestries › Vlaka › Ancestry Feats › 1st Level › Natural Hunter",
    "Player Core › Classes › Operative › Class Features › Operative’s Specialization › Sniper",
  ],
  "ModifyItem.add_traits": [
    "Player Core › Ancestries & Backgrounds › Vesk › Vesk Ancestry Feats › 1st Level › Armor Ace",
    "Galaxy Guide › Factions in the Galaxy › Hellknights › Hellknight › Infernal Bulwark",
  ],
  "ModifyItem.traits_choice": [
    "Galaxy Guide › Ancestries › Contemplative › Ancestry Feats › 9th Level › Intensified Psychic Shock",
  ],
  "ModifyItem.die": [
    "Galactic Ancestries › Core Ancestries › Ysoki › Ysoki Heritages › Fierce Ysoki",
  ],
  "ModifyItem.die_steps": [
    "Tech Core › Tech Classes › Archetype › Pharmacologist › Medical Weapon Familiarity",
    "Player Core › Equipment › Weapons › Damage Dice › Increasing Die Size",
  ],
  "ModifyItem.dice": [
    "GM Core › Building Games › Variant Rules › Automatic Bonus Progression › Special Class Features › Devastating Attacks",
  ],
  "ModifyItem.damage_type_id": [
    "Galaxy Guide › Ancestries › Contemplative › Ancestry Feats › 9th Level › Intensified Psychic Shock",
  ],
  "ModifyItem.group_id": [
    "Galactic Ancestries › Core Ancestries › Ysoki › Ysoki Heritages › Fierce Ysoki",
  ],
  "ModifyItem.range_bonus": [
    "Galactic Ancestries › New Ancestries › Novian › Novian Ancestry Feats › 9th Level › Fire Fighter",
  ],
  "ModifyItem.bulk": [
    "Player Core › Equipment › Carrying and Using Items › Bulk › Bulk Values",
  ],
  "ModifyItem.grade": [
    "Absalom Station: Center of the Galaxy › Ancestries › Gnarefuroid (Rare) › Gnarefuroid Ancestry Feats › 5th Level › Sturdy Scrap",
  ],
  "ModifyItem.ignore_kickback_penalty": [
    "Player Core › Equipment › Weapon Upgrades › Weapon Upgrades › Bipod",
    "Absalom Station: Center of the Galaxy › Ancestries › Nuar (Uncommon) › Nuar Ancestry Feats › 5th Level › Broad Shoulders",
  ],
  "ModifyItem.allow_area_strike": [
    "Player Core › Classes › Soldier › Class Features › Primary Target",
  ],
  "ModifyItem.full_range_auto_fire": [
    "Player Core › Classes › Soldier › Class Features › Soldier Fighting Style › Action Hero",
  ],
  "ModifyItem.area": [
    "Player Core › Classes › Soldier › Soldier Feats › 1st Level › Whirling Swipe",
    "Player Core › Equipment › Weapon Upgrades › Weapon Upgrades › Fireburst Chamber",
  ],
  "ModifyItem.strike_when": [
    "Galaxy Guide › Ancestries › Astrazoan › Astrazoan Ancestry Feats › 1st Level › Ancestral Physiology",
  ],
  ExtraDamage: [
    "Player Core › Equipment › Weapon Upgrades › Weapon Upgrades › Shock Module",
  ],
  "ExtraDamage.value": [
    "Player Core › Classes › Solarian › Class Features › Solar Manifestations › Solar Weapon",
  ],
  "ExtraDamage.persistent": [
    "Galactic Ancestries › New Ancestries › Formian › Formian Ancestry Feats › 5th Level › Formian Biotoxin",
  ],
  ArmorChange: [
    "Galactic Ancestries › Core Ancestries › Android › Android Ancestry Feats › 1st Level › Hardened Plates",
    "Galactic Ancestries › New Ancestries › Trox › Trox Ancestry Feats › 9th Level › Heavy Exoskeleton",
  ],
  "ArmorChange.category": [
    "Galactic Ancestries › New Ancestries › Trox › Trox Ancestry Feats › 9th Level › Heavy Exoskeleton",
  ],
  "ArmorChange.ac_bonus_increase": [
    "Galactic Ancestries › Core Ancestries › Android › Android Ancestry Feats › 1st Level › Hardened Plates",
    "Player Core › Ancestries & Backgrounds › Vesk › Vesk Heritages › Plated Vesk",
    "Player Core › Equipment › Armor › Armor Statistics › AC Bonus",
  ],
  "ArmorChange.dex_cap": [
    "Player Core › Equipment › Armor › Armor Statistics › Dexterity Modifier Cap (Dex Cap)",
  ],
  "ArmorChange.check_penalty": [
    "Player Core › Equipment › Armor › Armor Statistics › Check Penalty",
  ],
  "ArmorChange.speed_penalty": [
    "Player Core › Equipment › Armor › Armor Statistics › Speed Penalty",
  ],
  "ArmorChange.strength_requirement": [
    "Player Core › Equipment › Armor › Armor Statistics › Strength",
  ],
  ShieldChange: [
    "Galactic Ancestries › New Ancestries › Osharu › Osharu Ancestry Feats › 5th Level › Bulky Armplates",
  ],
  WeaponFamiliarity: [
    "Player Core › Ancestries & Backgrounds › Shirren › Shirren Ancestry Feats › 1st Level › Unconventional Weaponry",
    "Absalom Station: Center of the Galaxy › Factions › Stewards › Peacekeeper › Peacekeeper Dedication",
  ],
  ArmorFamiliarity: [
    "Absalom Station: Center of the Galaxy › Factions › Stewards › Peacekeeper › Peacekeeper Adornments",
  ],
  MirrorProficiency: [
    "Galactic Ancestries › New Ancestries › Worlanisi › Worlanisi Ancestry Feats › 5th Level › Vault Guard",
    "Galactic Ancestries › New Ancestries › Trox › Trox Ancestry Feats › 9th Level › Heavy Exoskeleton",
  ],
  "MirrorProficiency.min_rank": [
    "Galactic Ancestries › New Ancestries › Worlanisi › Worlanisi Ancestry Feats › 5th Level › Vault Guard",
  ],
  "MirrorProficiency.class_features_only": [
    "Galactic Ancestries › New Ancestries › Worlanisi › Worlanisi Ancestry Feats › 5th Level › Vault Guard",
  ],
  GrantHands: [
    "Player Core › Ancestries & Backgrounds › Skittermander › Six-Armed",
  ],
  "FeatBody.max_times": [
    "Player Core › Ancestries & Backgrounds › Borai › Borai Ancestry Feats › 1st Level › Death-Touched Caster",
    "Player Core › Ancestries & Backgrounds › Borai › Borai Ancestry Feats › 9th Level › Unleash Pneuma",
    "Player Core › Ancestries & Backgrounds › Vesk › Vesk Ancestry Feats › 1st Level › Brutal Anatomy",
  ],
  "GrantHands.add": [
    "Player Core › Ancestries & Backgrounds › Barathu › Barathu Ancestry Feats › 1st Level › Grasping Tendrils",
  ],
  "GrantHands.set": [
    "Galaxy Guide › Ancestries › Astrazoan › Astrazoan Ancestry Feats › 5th Level › Ambidextrous Shifter",
  ],
  "GrantHands.max_bulk": [
    "Galaxy Guide › Ancestries › Contemplative › Ancestry Feats › 5th Level › Mind Over Matter",
  ],
  "GrantHands.hold_only": [
    "Galactic Ancestries › New Ancestries › Trox › Traits",
  ],
  SetSize: [
    "Galactic Ancestries › Core Ancestries › Pahtra › Heritages › Proudhome Pahtra",
  ],
  "SetSize.steps": [
    "Galactic Ancestries › Versatile Heritages › Xenometric Android › Xenometric Android Feats › Lineages › Homebrewed Core",
  ],
  "SetSize.limit": [
    "Galactic Ancestries › Versatile Heritages › Xenometric Android › Xenometric Android Feats › Lineages › Homebrewed Core",
  ],
  ArmorStrength: [
    "Player Core › Classes › Soldier › Class Features › Walking Armory",
  ],
  "ArmorStrength.penalty_alternatives": [
    "Player Core › Classes › Soldier › Class Features › Walking Armory",
  ],
  "ArmorStrength.bonus": [
    "Tech Core › Tech Ancestries › Cyborg › Cyborg Feats › Lineages › Thresher Ko-1 Frame",
  ],
  "ArmorStrength.reduce_worn_bulk": [
    "Player Core › Classes › Soldier › Class Features › Walking Armory",
  ],
  "Activation.ACTIVATION_WHILE_HELD": [
    "Player Core › Equipment › Carrying and Using Items",
    "Galactic Ancestries › New Ancestries › Brenneri › Brenneri Ancestry Feats › 1st Level › Personal Trinket",
  ],
  ItemCharge: ["Player Core › Feats › Augmented Body"],
  "ItemCharge.ITEM_CHARGE_FREE_FIRST_INSTANCE": [
    "Player Core › Feats › Augmented Body",
  ],
  "RefKind.REF_KIND_FREE_HANDS": [
    "Galactic Ancestries › New Ancestries › Orocoran › Orocoran Ancestry Feats › 1st Level › Quadrupedal Speed",
  ],
  "RefKind.REF_KIND_HANDS": [
    "Galactic Ancestries › Standardized Ancestry Feats › Standardized Ancestry Feats › 5th Level › Double Draw",
  ],
  "RefKind.REF_KIND_WEAPON_DICE": [
    "Galactic Ancestries › Legacy Ancestries › Dwarf › Dwarf Ancestry Feats › 9th Level › Spacewyrm Slayer",
  ],
  "RefKind.REF_KIND_TRACKING": [
    "Player Core › Equipment › Improving Equipment › Grades of Equipment",
  ],
  "RefKind.REF_KIND_RESILIENCE": [
    "Player Core › Equipment › Improving Equipment › Grades of Equipment",
  ],
  ItemState: ["Player Core › Equipment › Carrying and Using Items"],
  "ItemState.ITEM_STATE_WORN": [
    "Player Core › Equipment › Carrying and Using Items",
  ],
  "ItemState.ITEM_STATE_HELD": [
    "Player Core › Equipment › Carrying and Using Items",
  ],
  "ItemState.ITEM_STATE_WIELDED": [
    "Player Core › Equipment › Carrying and Using Items",
    "Player Core › Equipment › Items and Sizes › Wielding Items",
  ],
  "ItemState.ITEM_STATE_CARRIED": [
    "Player Core › Equipment › Carrying and Using Items",
  ],
  "ItemState.ITEM_STATE_ELSEWHERE": [
    "Player Core › Equipment › Magic Items › Investing Magic Items › Invest an Item",
  ],
  "ItemState.ITEM_STATE_IMPLANTED": [
    "Player Core › Equipment › Augmentations › Implantation",
  ],
  "Term.states": ["Player Core › Equipment › Carrying and Using Items"],
  "Term.size": [
    "Galaxy Guide › Ancestries › Astrazoan › Astrazoan Ancestry Feats › 1st Level › Shifting Smuggler",
  ],
  "TermKind.TERM_KIND_GEAR": [
    "Galaxy Guide › Ancestries › Kalo › Kalo Ancestry Feats › 1st Level › Check It Out!",
  ],
  "TermKind.TERM_KIND_SIZE": [
    "Galaxy Guide › Ancestries › Astrazoan › Astrazoan Ancestry Feats › 1st Level › Shifting Smuggler",
  ],
};

/** The rulings that requirements link. */
const REQUIREMENT_RULINGS: Record<string, string[]> = {
  "MODEL-038": ["001", "025", "078"],
  "MODEL-039": ["066"],
  "MODEL-051": ["029", "030", "041", "042", "047"],
  "MODEL-052": ["033", "036"],
  "MODEL-053": ["035"],
  "MODEL-054": ["040", "059"],
  "MODEL-055": ["021"],
  "MODEL-056": ["043", "046", "050", "054", "059"],
  "MODEL-057": ["012", "021", "039", "056"],
  "MODEL-059": ["041", "042"],
  "MODEL-060": ["032", "036", "038", "047", "052", "053"],
  "MODEL-062": ["021", "042", "057", "060"],
  "MODEL-068": ["085", "086"],
  "MODEL-069": ["012"],
  "MODEL-070": ["021"],
  "MODEL-072": ["072", "081"],
  "MODEL-073": ["087"],
  "MODEL-074": ["082"],
  "MODEL-081": ["012"],
};

describe("rules citations (MODEL-033)", async () => {
  const files = (await schemaFiles()).map((f) => fileAnnotations(f));
  const top = files.flatMap((f) => f.top);
  const all = files.flatMap((f) => f.all);

  it("[MODEL-033] every top-level declaration carries an annotation or is named plumbing", () => {
    const allow = new Set(PLUMBING);
    const unclassified = top
      .filter(
        (d) => !allow.has(d.where.split(" ")[1].replace(/^sf2e\.v1\./, "")),
      )
      .filter((d) => d.annotations.length === 0)
      .map((d) => d.where);
    expect(
      unclassified,
      "add a (message_annotations) or (enum_annotations) option, or allowlist plumbing",
    ).toEqual([]);
  });

  it("[MODEL-033] every plumbing name exists", () => {
    const names = new Set(
      top.map((d) => d.where.split(" ")[1].replace(/^sf2e\.v1\./, "")),
    );
    expect(PLUMBING.filter((n) => !names.has(n))).toEqual([]);
    expect(new Set(PLUMBING).size, "no duplicate allowlist names").toBe(
      PLUMBING.length,
    );
  });

  it("[MODEL-033] every annotation names a Starfinder book and printed headings without a page or line, or a non-empty modelling choice", () => {
    const bad = all.flatMap((d) =>
      d.annotations.flatMap((a) =>
        annotationProblems(a).map((p) => `${d.where}: ${p}`),
      ),
    );
    expect(bad).toEqual([]);
  });

  it("[MODEL-033] the walker reads annotations on messages, enums, fields and enum values", () => {
    const kinds = new Set(
      all.filter((d) => d.annotations.length > 0).map((d) => d.kind),
    );
    expect([...kinds].sort()).toEqual([
      "enum",
      "enum value",
      "field",
      "message",
    ]);
    const price = top.find(
      (d) => d.where === "sf2e/v1/common.proto sf2e.v1.Price",
    );
    expect(
      price?.annotations.map((a) =>
        a.kind.case === "rules"
          ? [a.kind.value.book, ...a.kind.value.headings]
          : a.kind.value,
      ),
    ).toEqual([
      ["Starfinder Player Core", "Equipment", "Price"],
      ["Starfinder Player Core", "Equipment", "Credits and Currency"],
    ]);
  });

  it("[MODEL-033] the annotation check rejects malformed annotations", () => {
    const rules = (book: string, headings: string[]) =>
      create(AnnotationSchema, {
        kind: { case: "rules", value: { book, headings } },
      });
    const choice = (value: string) =>
      create(AnnotationSchema, { kind: { case: "modellingChoice", value } });
    expect(
      annotationProblems(
        rules("Starfinder Player Core", ["Conditions Appendix", "Off-Guard"]),
      ),
    ).toEqual([]);
    expect(
      annotationProblems(
        rules("Starfinder Player Core", ["Skills", "Step 3", "Help"]),
      ),
      "no false positive inside a word",
    ).toEqual([]);
    expect(annotationProblems(choice("one list per kind"))).toEqual([]);
    const malformed: [string, Annotation][] = [
      ["book without Starfinder", rules("Player Core", ["Spells"])],
      ["no headings", rules("Starfinder Player Core", [])],
      ["empty heading", rules("Starfinder Player Core", ["Spells", " "])],
      ["joined headings", rules("Starfinder Player Core", ["Spells › Range"])],
      ["empty modelling choice", choice("")],
      ["blank modelling choice", choice("   ")],
      ["unset kind", create(AnnotationSchema)],
    ];
    for (const page of [
      "p. 12",
      "pp. 12-13",
      "p 12",
      "pg. 12",
      "pg 12",
      "page 7",
      "line 3",
      "Spells (p. 295)",
    ]) {
      malformed.push([page, rules("Starfinder Player Core", ["Spells", page])]);
    }
    for (const [label, a] of malformed)
      expect(annotationProblems(a), label).not.toEqual([]);
  });

  it("[MODEL-033] the named enum values carry exactly their annotations", () => {
    const got = (name: string) =>
      all
        .find((d) => d.where.endsWith(` sf2e.v1.${name}`))
        ?.annotations.map((a) =>
          a.kind.case === "rules"
            ? [a.kind.value.book, ...a.kind.value.headings]
            : [a.kind.case],
        );
    for (const [name, want] of Object.entries(VALUE_ANNOTATIONS))
      expect(got(name), name).toEqual(want);
  });

  it("[MODEL-062] the generated comment of Activation defines stowed", () => {
    const source = readFileSync(
      join(import.meta.dirname, "..", "gen/ts/sf2e/v1/effect_pb.d.ts"),
      "utf8",
    );
    const before = source.split("export enum Activation {")[0];
    const comment = before
      .slice(before.lastIndexOf("/**"))
      .replaceAll(/\s+\*\s+/g, " ");
    expect(comment).toContain(
      "An item is stowed when it is in a slot of kind SLOT_KIND_STORAGE, of an item or of the body, or in, installed in or built into a stowed item.",
    );
    expect(comment).toContain(
      "What is in, installed in or built into an item at ITEM_STATE_ELSEWHERE is elsewhere too and not stowed",
    );
  });

  it.each<[string, string[], string[]]>([
    [
      "ACTIVATION_PASSIVE",
      [
        "still applies while the item is stowed",
        "but not at any depth in an extradimensional space of an item",
        "on an item with the invested trait it is for a benefit that doesn't need the item invested; see `ACTIVATION_WHILE_INVESTED`",
      ],
      ["Null Space Chamber", "Null-Space Holster", "Extradimensional Cavity"],
    ],
    [
      "ACTIVATION_TOGGLED",
      [
        "but not while the item is stowed or at `ITEM_STATE_ELSEWHERE`",
        "for an item with the invested trait, only while the item is also invested and is worn, held, wielded or implanted",
        "such an item whose printed usage is worn or held has a gear term for that usage in the effect's `when`, except in an effect whose `when` can't read gear (model.md, Effects that can't read gear)",
        "the player judges whether the character can make the activation",
      ],
      [
        "Magnetic Sweeper",
        "Activating Invested Items",
        "Manipulate Activations",
      ],
    ],
    [
      "ACTIVATION_WHILE_EQUIPPED",
      [
        "not while the item is stowed",
        "carried with no container still counts",
      ],
      [],
    ],
    [
      "ACTIVATION_WHILE_INVESTED",
      [
        "worn, held, wielded or implanted",
        "not while the item is stowed or only carried",
        "an item whose printed usage is worn or held has a gear term for that usage in the effect's `when`, except in an effect whose `when` can't read gear, of which only a `GrantSlot` or a `GrantHands` can have this value (model.md, Effects that can't read gear)",
        "the book's general rule says only worn, and this schema reads held, wielded and implanted the same way",
        "data uses this value for each benefit that needs the item invested, except a toggled one",
        "a mundane benefit needs no investiture and has `ACTIVATION_PASSIVE` or another `ACTIVATION_WHILE_*` value",
        "counts toward the limit on invested items in any state, also stowed or at `ITEM_STATE_ELSEWHERE`",
      ],
      ["Aeon Stone", "Invest an Item"],
    ],
  ])(
    "[MODEL-062] the annotations of %s say what holds for a stowed item",
    (name, tokens, cited) => {
      const annotations =
        all.find((d) => d.where.endsWith(` sf2e.v1.Activation.${name}`))
          ?.annotations ?? [];
      const choices = annotations.flatMap((a) =>
        a.kind.case === "modellingChoice" ? [a.kind.value] : [],
      );
      expect(choices.filter((c) => /\(RULING-021\)\.$/.test(c))).toHaveLength(
        1,
      );
      expectTokens(choices.join("\n"), tokens);
      const entries = annotations.flatMap((a) =>
        a.kind.case === "rules" ? a.kind.value.headings.slice(-1) : [],
      );
      for (const entry of [...cited, "Carrying and Using Items"])
        expect(entries).toContain(entry);
    },
  );

  it.each<[string, string, string, string[], string[]]>([
    [
      "MODEL-056",
      "Slot.ignored_bulk",
      "050",
      [
        "a space inside another extradimensional space, one in the body included, counts as if it worked",
        "the book says that it stops working",
      ],
      ["Null-Space Holster", "Extradimensional Cavity", "Glossary & Index"],
    ],
    [
      "MODEL-057",
      "GrantEntity.invested",
      "021",
      [
        "stays set until the player clears it",
        "by the book an item loses its investiture when it is removed, except where its rules say otherwise, as for an aeon stone or an item in virtual storage",
      ],
      ["Investing Magic Items", "Aeon Stone", "Traits"],
    ],
    [
      "MODEL-062",
      "ItemState.ITEM_STATE_CARRIED",
      "021",
      [
        "the book's rules for carrying items know only held, worn and stowed ones",
        "carried with no container is this schema's own state",
      ],
      ["Carrying and Using Items"],
    ],
    [
      "MODEL-062",
      "ItemState.ITEM_STATE_ELSEWHERE",
      "021",
      [
        "the book gives no general rules for the effects or the Bulk of an item left behind",
        "while it is still marked `invested`, it counts toward the limit on invested items, and so does an invested item in, installed in or built into it",
      ],
      ["Invest an Item"],
    ],
    [
      "MODEL-077",
      "FeatBody.max_times",
      "013",
      [
        "the character can have at most this many permanent copies of the feat, picked or granted",
      ],
      ["Death-Touched Caster", "Unleash Pneuma", "Brutal Anatomy"],
    ],
    [
      "MODEL-073",
      "ChoiceFilter.prerequisite_skill_id",
      "087",
      [
        "a skill feat for a skill is one whose prerequisites name that skill and no other skill",
        "a feat that names several skills, or is for any skill, counts for none of them",
      ],
      ["Operative’s Specialization"],
    ],
  ])(
    "[%s] the annotations of %s say where it departs from the book",
    (_id, name, ruling, tokens, cited) => {
      const annotations =
        all.find((d) => d.where.endsWith(` sf2e.v1.${name}`))?.annotations ??
        [];
      const choices = annotations.flatMap((a) =>
        a.kind.case === "modellingChoice" &&
        a.kind.value.endsWith(`(RULING-${ruling}).`)
          ? [a.kind.value]
          : [],
      );
      expectTokens(choices.at(-1) ?? "", tokens);
      const entries = annotations.flatMap((a) =>
        a.kind.case === "rules" ? a.kind.value.headings.slice(-1) : [],
      );
      expect(entries).toEqual(expect.arrayContaining(cited));
    },
  );

  it.each<[string, string, string, string[]]>([
    [
      "MODEL-055",
      "item_pb.d.ts",
      "upgradesApplyTo",
      [
        "An item with the invested trait lends its upgrades only while it is invested and worn, held, wielded or implanted.",
      ],
    ],
    [
      "MODEL-039",
      "effect_pb.d.ts",
      "ignorePrerequisites",
      [
        "a grant of a named feat whose entry prints no waiver",
        "a feat picked from a granted choice, or gained through an archetype feat, only when the entry waives it",
      ],
    ],
    [
      "MODEL-059",
      "effect_pb.d.ts",
      "grade",
      ["The effect is passive or toggled."],
    ],
    [
      "MODEL-073",
      "effect_pb.d.ts",
      "prerequisiteSkillId",
      [
        "Keeps only feats whose prerequisites name this skill and no other skill.",
      ],
    ],
  ])(
    "[%s] the comment in %s of %s says when it applies",
    (_id, file, field, tokens) => {
      const source = readFileSync(
        join(import.meta.dirname, "..", "gen/ts/sf2e/v1", file),
        "utf8",
      ).replaceAll(/\s+\*\s+/g, " ");
      const comments = source
        .split(` ${field}: `)
        .slice(0, -1)
        .map((before) => before.slice(before.lastIndexOf("/**")));
      expectTokens(comments.join("\n"), tokens);
    },
  );

  it.each(["item_pb.d.ts", "effect_pb.d.ts"])(
    "[MODEL-054] the comment of strengthRequirement in %s says what meeting it does",
    (file) => {
      const source = readFileSync(
        join(import.meta.dirname, "..", "gen/ts/sf2e/v1", file),
        "utf8",
      ).replaceAll(/\s+\*\s+/g, " ");
      const comment = source.split("strengthRequirement: ")[0].slice(-400);
      expect(comment).toContain(
        "at which the armor gives no check penalty and its Speed penalty is 5 feet less",
      );
    },
  );

  it.each<[string, string, string, string, string[]]>([
    [
      "MODEL-054",
      "ArmorStats.checkPenalty",
      "item_pb.d.ts",
      "checkPenalty: ",
      ["positive number"],
    ],
    [
      "MODEL-054",
      "ArmorStats.speedPenalty and ShieldStats.speedPenalty",
      "item_pb.d.ts",
      "speedPenalty: ",
      ["positive number"],
    ],
    [
      "MODEL-054",
      "Effect.toggleId",
      "effect_pb.d.ts",
      "toggleId: ",
      [
        "unique within one `effects` list",
        "in two of an item's and its variants' lists is the same toggle",
      ],
    ],
    [
      "MODEL-062",
      "TERM_KIND_TOGGLE_ACTIVE",
      "predicate_pb.d.ts",
      "  TOGGLE_ACTIVE = ",
      ["the toggle itself is on, whether or not its toggled effect applies"],
    ],
  ])(
    "[%s] the generated comment of %s says how to read it",
    (_id, _name, file, declaration, tokens) => {
      const parts = readFileSync(
        join(import.meta.dirname, "..", "gen/ts/sf2e/v1", file),
        "utf8",
      )
        .replaceAll(/\s+\*\s+/g, " ")
        .split(declaration)
        .slice(0, -1);
      expect(parts).not.toHaveLength(0);
      for (const part of parts)
        expectTokens(part.slice(part.lastIndexOf("/**")), tokens);
    },
  );

  it("[MODEL-033] ChoiceSet.lore_topics cites a background's Lore list and the Lore subcategories list", () => {
    const rules = all
      .find((d) => d.where.endsWith(" sf2e.v1.ChoiceSet.lore_topics"))
      ?.annotations.flatMap((a) =>
        a.kind.case === "rules" ? [a.kind.value.headings] : [],
      );
    expect(rules).toEqual([
      ["Ancestries & Backgrounds", "Backgrounds", "Gene Splicer Background"],
      [
        "Skills",
        "Skills",
        "Medicine (Wis)",
        "Medicine Trained Actions",
        "Treat Disease",
        "Common Starfinder Lore Subcategories",
      ],
    ]);
  });

  it("[MODEL-033] exactly these modelling choices end with a ruling suffix", () => {
    const suffixed = all.flatMap((d) =>
      d.annotations.flatMap((a) => {
        const id =
          a.kind.case === "modellingChoice"
            ? /\(RULING-(\d{3})\)\.?$/.exec(a.kind.value)?.[1]
            : undefined;
        return id
          ? [[d.where.split(" ")[1].replace(/^sf2e\.v1\./, ""), id]]
          : [];
      }),
    );
    expect(
      suffixed.sort((a, b) => (a.join(" ") < b.join(" ") ? -1 : 1)),
    ).toEqual([
      ["Activation.ACTIVATION_PASSIVE", "021"],
      ["Activation.ACTIVATION_PASSIVE", "057"],
      ["Activation.ACTIVATION_TOGGLED", "021"],
      ["Activation.ACTIVATION_WHILE_EQUIPPED", "021"],
      ["Activation.ACTIVATION_WHILE_HELD", "021"],
      ["Activation.ACTIVATION_WHILE_INVESTED", "021"],
      ["AreaStats.actions", "035"],
      ["ArmorMatch.removable", "041"],
      ["ArmorStats.allowed_beside", "040"],
      ["ArmorStrength.penalty_alternatives", "038"],
      ["ArmorStrength.reduce_worn_bulk", "038"],
      ["ArmorStrength.reduce_worn_bulk", "053"],
      ["AttributeBoosts.barred_ancestry_boosts", "082"],
      ["BonusType.BONUS_TYPE_UNTYPED", "004"],
      ["ChoiceFilter.item", "012"],
      ["ChoiceFilter.prerequisite_skill_id", "087"],
      ["ChoiceOption.when", "007"],
      ["ConditionBody.max_value", "022"],
      ["DeityBody.divine_skill_ids", "023"],
      ["Effect.temporary", "086"],
      ["Effect.while_stowed", "021"],
      ["FeatBody.max_times", "013"],
      ["FeatBody.repeatable", "013"],
      ["GrantAccess", "012"],
      ["GrantEntity.charge", "056"],
      ["GrantEntity.ignore_prerequisites", "066"],
      ["GrantEntity.invested", "021"],
      ["GrantHands.max_bulk", "047"],
      ["GrantSpells", "067"],
      ["GrantSpells.replaces_choice", "069"],
      ["HeritageBody", "020"],
      ["ItemBody.upgrades_apply_to", "021"],
      ["ItemMatch.max_bulk", "047"],
      ["ItemMatch.min_bulk", "047"],
      ["ItemState.ITEM_STATE_CARRIED", "021"],
      ["ItemState.ITEM_STATE_CARRIED", "039"],
      ["ItemState.ITEM_STATE_ELSEWHERE", "021"],
      ["ModifyItem.add_traits", "041"],
      ["ModifyItem.add_traits", "042"],
      ["OnRedundant", "025"],
      ["OnRedundant.ON_REDUNDANT_CHOOSE_ANY_SKILL", "078"],
      ["OnRedundant.ON_REDUNDANT_CHOOSE_SKILL", "001"],
      ["OnRedundant.ON_REDUNDANT_NONE", "019"],
      ["PhilosophyBody", "024"],
      ["Provenance.printed_in", "072"],
      ["Provenance.printed_in", "081"],
      ["RefKind.REF_KIND_FREE_HANDS", "060"],
      ["SelectorTarget.SELECTOR_TARGET_ATTRIBUTE_CHECK", "018"],
      ["SelectorTarget.SELECTOR_TARGET_INITIATIVE", "017"],
      ["SelectorTarget.SELECTOR_TARGET_STRIKE_DAMAGE", "033"],
      ["SelectorTarget.SELECTOR_TARGET_UNARMORED", "042"],
      ["SelectorTarget.SELECTOR_TARGET_WEAPON_PROFICIENCY", "036"],
      ["SetSize.limit", "052"],
      ["ShieldStats", "059"],
      ["Slot.bulk_included", "054"],
      ["Slot.capacity_bulk", "046"],
      ["Slot.capacity_bulk", "050"],
      ["Slot.contents_work", "021"],
      ["Slot.ignored_bulk", "046"],
      ["Slot.ignored_bulk", "050"],
      ["Slot.ignored_bulk", "050"],
      ["Slot.wield_hands", "043"],
      ["SlotKind.SLOT_KIND_UPGRADE", "059"],
      ["SpellBody.cantrip", "073"],
      ["SpellBody.traditions", "074"],
      ["SpellGrant", "072"],
      ["TemporaryLimit.TEMPORARY_LIMIT_PERMANENT_OPTIONS", "085"],
      ["TermKind.TERM_KIND_ARMOR_CATEGORY", "060"],
      ["TermKind.TERM_KIND_GEAR", "060"],
      ["WeaponFamiliarity", "032"],
      ["WeaponMatch.categories", "029"],
      ["WeaponMatch.range", "030"],
    ]);
  });

  it("[MODEL-033] the named match, slot, area, selector, item and gear effect declarations cite exactly these rules", () => {
    for (const [name, want] of Object.entries(MATCH_RULES)) {
      const got = all
        .find((d) => d.where.endsWith(` sf2e.v1.${name}`))
        ?.annotations.flatMap((a) =>
          a.kind.case === "rules"
            ? [[a.kind.value.book, ...a.kind.value.headings].join(" › ")]
            : [],
        );
      expect(got, name).toEqual(want.map((c) => `Starfinder ${c}`));
    }
  });

  it("[MODEL-033] exactly these match, slot, area, item part and gear effect fields carry no annotation", async () => {
    const bare: string[] = [];
    for (const m of [
      "WeaponMatch",
      "ArmorMatch",
      "ItemMatch",
      "Slot",
      "AreaStats",
      "WeaponMode",
      "Launches",
      "BuiltIn",
      "ImplantExemption",
      "GrantPlace",
      "WeaponConfig",
      "GrantSlot",
      "ModifyItem",
      "ExtraDamage",
      "ArmorChange",
      "ShieldChange",
      "WeaponFamiliarity",
      "ArmorFamiliarity",
      "MirrorProficiency",
      "GrantHands",
      "SetSize",
      "ArmorStrength",
    ])
      for (const f of (await messageSchema(m)).fields) {
        const d = all.find((x) => x.where.endsWith(` sf2e.v1.${m}.${f.name}`));
        if (!d?.annotations.length) bare.push(`${m}.${f.name}`);
      }
    expect(bare, "cite the rule the field states").toEqual([
      "WeaponMatch.traits_match",
      "WeaponMatch.item_ids",
      "WeaponMatch.from_choice",
      "ArmorMatch.traits_match",
      "ItemMatch.kinds",
      "ItemMatch.weapon",
      "ItemMatch.armor",
      "ItemMatch.traits",
      "ItemMatch.traits_match",
      "ItemMatch.item_ids",
      "Slot.id",
      "Slot.kind",
      "Slot.count",
      "Slot.accepts",
      "AreaStats.shape",
      "AreaStats.save",
      "WeaponMode.id",
      "WeaponMode.label",
      "WeaponMode.damage",
      "WeaponMode.group_id",
      "WeaponMode.range",
      "WeaponMode.traits",
      "WeaponMode.magazine",
      "WeaponMode.expend",
      "BuiltIn.id",
      "BuiltIn.item_id",
      "ImplantExemption.when",
      "ImplantExemption.copies",
      "ImplantExemption.grades",
      "GrantPlace.body",
      "GrantPlace.item_id",
      "GrantPlace.slot",
      "WeaponConfig.damage_type_choice",
      "WeaponConfig.group_choice",
      "WeaponConfig.traits_choice",
      "GrantSlot.slot",
      "ModifyItem.items",
      "ModifyItem.extra_damage",
      "ModifyItem.armor",
      "ModifyItem.shield",
      "ExtraDamage.dice",
      "ExtraDamage.die",
      "ExtraDamage.damage_type_id",
      "ShieldChange.cover_ac_bonus",
      "WeaponFamiliarity.weapon",
      "ArmorFamiliarity.armor",
      "MirrorProficiency.from",
      "MirrorProficiency.to",
      "SetSize.size",
    ]);
  });

  it.each(Object.entries(REQUIREMENT_RULINGS))(
    "[MODEL-033] %s links exactly its rulings, and docs/model.md links them too",
    (id, want) => {
      const links = (text: string) =>
        new Set(
          [...text.matchAll(/\[RULING-(\d{3})\]\([^)]*#ruling-(\d{3})\)/g)].map(
            (m) => (m[1] === m[2] ? m[1] : m[0]),
          ),
        );
      expect([...links(requirement(id))].sort()).toEqual(want);
      const doc = links(readDoc("model.md"));
      expect(want.filter((r) => !doc.has(r))).toEqual([]);
    },
  );

  it("[MODEL-033] no proto comment cites a rule", () => {
    const bad = protoFiles().flatMap((f) =>
      citationComments(f.text).map((l) => `${f.name}.proto: ${l.trim()}`),
    );
    expect(bad, "move the citation into an annotation option").toEqual([]);
  });

  it("[MODEL-033] the comment check finds citations in line, trailing and block comments", () => {
    const fixture = [
      "// Rules: Starfinder Player Core › Conditions Appendix › List of Conditions › Off-Guard",
      "message A {",
      "  int32 range = 1; // Modelling choice: kinds are listed once",
      "  /* Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Range */",
      "  /* A block comment",
      "     Rules: Starfinder Player Core › Playing the Game › Area */",
      '  int32 b = 2 [(field_annotations) = {modelling_choice: "no book source"}];',
      "  // A prose comment.",
      "}",
    ].join("\n");
    expect(citationComments(fixture)).toEqual([
      "// Rules: Starfinder Player Core › Conditions Appendix › List of Conditions › Off-Guard",
      "// Modelling choice: kinds are listed once",
      "/* Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Range */",
      "/* A block comment\n     Rules: Starfinder Player Core › Playing the Game › Area */",
    ]);
  });
});

describe("book text carries its origin (MODEL-050)", () => {
  const feat = (extra: unknown) => ({ level: 1, ...(extra as object) });

  it("[MODEL-050] FeatBody text fields are TextBlocks", async () => {
    const ok = { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "x" };
    for (const [k, proto] of [
      ["prerequisitesText", "prerequisites_text"],
      ["frequency", "frequency"],
      ["trigger", "trigger"],
      ["requirements", "requirements"],
    ]) {
      expect(
        protovalidateViolations(
          await messageSchema("FeatBody"),
          feat({ [k]: ok }),
        ),
        k,
      ).toEqual([]);
      await expectOneViolation(
        "FeatBody",
        feat({ [k]: { markdown: "x" } }),
        `${proto}.origin`,
      );
    }
  });

  it.each([
    ["RitualBody", "cost", "cost"],
    ["RitualBody", "requirements", "requirements"],
    ["RitualBody", "secondaryCasters", "secondary_casters"],
    ["RitualBody", "primaryCheck", "primary_check"],
    ["RitualBody", "secondaryChecks", "secondary_checks"],
    ["ActionBody", "prerequisitesText", "prerequisites_text"],
    ["ActionBody", "trigger", "trigger"],
    ["ActionBody", "requirements", "requirements"],
  ])(
    "[MODEL-050] %s.%s is a TextBlock that needs an origin",
    async (message, field, proto) => {
      const text = { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "x" };
      expect(
        protovalidateViolations(await messageSchema(message), {
          [field]: text,
        }),
      ).toEqual([]);
      await expectOneViolation(
        message,
        { [field]: { markdown: "x" } },
        `${proto}.origin`,
      );
    },
  );

  it("[MODEL-050] Note.text is a TextBlock that needs an origin", async () => {
    const ok = { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "x" };
    const selector = { target: "SELECTOR_TARGET_ALL_CHECKS" };
    expect(
      protovalidateViolations(await messageSchema("Note"), {
        selector,
        text: ok,
      }),
    ).toEqual([]);
    await expectOneViolation(
      "Note",
      { selector, text: { markdown: "x" } },
      "text.origin",
    );
  });

  it.each([
    ["FeatBody", "prerequisitesText"],
    ["FeatBody", "frequency"],
    ["FeatBody", "trigger"],
    ["FeatBody", "requirements"],
    ["Note", "text"],
  ])(
    "[MODEL-050] %s.%s given as a string fails JSON decoding",
    async (message, field) => {
      const schema = await messageSchema(message);
      expect(() => fromJson(schema, { [field]: "x" })).toThrow(
        /cannot decode message sf2e\.v1\.TextBlock/,
      );
    },
  );

  it("[MODEL-050] Note.markdown is reserved", async () => {
    const note = await messageSchema("Note");
    expect(note.fields.map((f) => f.name)).not.toContain("markdown");
    expect(
      note.proto.reservedRange.some((r) => r.start <= 2 && 2 < r.end),
    ).toBe(true);
    expect(note.proto.reservedName).toContain("markdown");
  });

  it.each([
    ["Effect", "label"],
    ["Modifier", "label"],
    ["SubclassSlot", "label"],
    ["WeaponMode", "label"],
    ["ChoiceSet", "prompt"],
    ["ChoiceOption", "label"],
    ["ItemBody", "usage"],
    ["ActionCost", "activity_text"],
    ["Trait", "value"],
    ["Override", "reason"],
    ["Override", "errata_ref"],
    ["SourceRelease", "label"],
  ])(
    "[MODEL-050] the author-written UI field %s.%s stays a string",
    async (message, name) => {
      const f = (await messageSchema(message)).fields.find(
        (x) => x.name === name,
      );
      expect(f, `${message}.${name}`).toBeDefined();
      expect(f?.fieldKind).toBe("scalar");
      expect(f?.scalar).toBe(ScalarType.STRING);
    },
  );
});

describe("matches, slots and areas (MODEL-051, MODEL-052, MODEL-053, MODEL-056)", () => {
  /** A valid match fixture passes both layers and protovalidate. */
  const expectValid = async (name: string) => {
    const f = `valid/match/${name}.yaml`;
    const r = await runFixture(f);
    expect(
      r.schemaOk && r.fromJsonOk && r.roundTripOk,
      `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`,
    ).toBe(true);
    const { message, value } = loadYaml(f) as { message: string; value: Obj };
    expect(
      protovalidateViolations(await messageSchema(message), value),
      f,
    ).toEqual([]);
    expect(await selectorProblems(value), f).toEqual([]);
  };
  const valueNames = async (e: string) =>
    (await enumSchema(e)).values.slice(1).map((v) => v.name);
  const violations = async (message: string, value: Obj) =>
    protovalidateViolations(await messageSchema(message), value);

  it.each(["weapon-match", "armor-match", "item-match"])(
    "[MODEL-051] %s: every field is accepted",
    async (name) => {
      await expectValid(name);
      const { message, value } = loadYaml(`valid/match/${name}.yaml`) as {
        message: string;
        value: Obj;
      };
      const fields = (await messageSchema(message)).fields
        .map((f) => f.jsonName)
        .filter((f) => message !== "WeaponMatch" || f !== "categories");
      expect(Object.keys(value).sort()).toEqual(fields.sort());
    },
  );

  it("[MODEL-051] include_unarmed is legal only without categories", async () => {
    const categories = ["WEAPON_CATEGORY_SIMPLE"];
    await expectOneViolation(
      "WeaponMatch",
      { includeUnarmed: true, categories },
      "weapon_match.include_unarmed_needs_no_categories",
    );
    expect(await violations("WeaponMatch", { includeUnarmed: true })).toEqual(
      [],
    );
    expect(
      await violations("WeaponMatch", { includeUnarmed: false, categories }),
    ).toEqual([]);
  });

  it("[MODEL-051] enum fields reject the unspecified value", async () => {
    for (const [message, value] of [
      ["WeaponMatch", { categories: ["WEAPON_CATEGORY_UNSPECIFIED"] }],
      ["WeaponMatch", { range: "WEAPON_RANGE_UNSPECIFIED" }],
      ["WeaponMatch", { traitsMatch: "TRAIT_MODE_UNSPECIFIED" }],
      ["ArmorMatch", { categories: ["ARMOR_CATEGORY_UNSPECIFIED"] }],
      ["ArmorMatch", { traitsMatch: "TRAIT_MODE_UNSPECIFIED" }],
      ["ItemMatch", { kinds: ["ITEM_KIND_UNSPECIFIED"] }],
      ["ItemMatch", { installsOn: ["ITEM_KIND_UNSPECIFIED"] }],
      ["ItemMatch", { grades: ["ITEM_GRADE_UNSPECIFIED"] }],
      ["ItemMatch", { traitsMatch: "TRAIT_MODE_UNSPECIFIED" }],
    ] as [string, Obj][]) {
      const label = `${message} ${JSON.stringify(value)}`;
      expect(await violations(message, value), label).toHaveLength(1);
      expect(strictValidator(message)(value), label).toBe(false);
    }
  });

  it("[MODEL-051] docs/model.md defines the match fields and the item kinds", async () => {
    const doc = docSection(readDoc("model.md"), "## Matches, slots and areas");
    const names = new Set<string>();
    for (const m of ["WeaponMatch", "ArmorMatch", "ItemMatch"])
      for (const f of (await messageSchema(m)).fields) names.add(f.jsonName);
    expectTokens(
      doc,
      [...names, ...(await valueNames("ItemKind"))].map((n) => `\`${n}\``),
    );
  });

  it.each([
    "proficiency-ranged-analog",
    "proficiency-armor-by-item",
    "modifier-bulk-limit",
    "modifier-area-dc",
  ])("[MODEL-052] the selector in %s is valid", expectValid);

  it.each([
    "STARTING_WEALTH",
    "CONTAINER_IGNORED_BULK",
    "AUGMENTATION_LIMIT",
    "AREA_DC",
  ])("[MODEL-052] SELECTOR_TARGET_%s needs no key", async (name) => {
    const selector = { target: `SELECTOR_TARGET_${name}` };
    expect(strictValidator("Selector")(selector)).toBe(true);
    expect(await violations("Selector", selector)).toEqual([]);
  });

  it("[MODEL-052] weapon and armor each narrow only their targets", async () => {
    for (const target of await valueNames("SelectorTarget")) {
      // BULK_LIMIT without its key breaks a rule of its own, which a match must not add to.
      for (const [field, targets] of [
        ["weapon", WEAPON_TARGETS],
        ["armor", ARMOR_TARGETS],
      ] as const) {
        const got = await violations("Selector", { target, [field]: {} });
        if (targets.includes(target)) expect(got, target).toEqual([]);
        else {
          expect(got, `${field} on ${target}`).toHaveLength(1);
          expect(got[0]).toContain(`selector.${field}_target`);
        }
      }
    }
  });

  it("[MODEL-052] at most one of key, weapon and armor", async () => {
    for (const [target, rest] of [
      ["WEAPON_PROFICIENCY", { key: "WEAPON_CATEGORY_SIMPLE", weapon: {} }],
      ["ARMOR_PROFICIENCY", { key: "ARMOR_CATEGORY_LIGHT", armor: {} }],
      ["WEAPON_PROFICIENCY", { weapon: {}, armor: {} }],
      ["SKILL", { key: "skill.example", weapon: {}, armor: {} }],
      ["BULK_LIMIT", { key: "heavy", weapon: {} }],
    ] as [string, Obj][])
      await expectOneViolation(
        "Selector",
        { target: `SELECTOR_TARGET_${target}`, ...rest },
        "selector.one_narrowing",
      );
  });

  it("[MODEL-052] BULK_LIMIT needs the key encumbered or maximum", async () => {
    const target = "SELECTOR_TARGET_BULK_LIMIT";
    expect(await violations("Selector", { target, key: "maximum" })).toEqual(
      [],
    );
    for (const key of [{ key: "heavy" }, {}])
      await expectOneViolation(
        "Selector",
        { target, ...key },
        "selector.bulk_limit_key",
      );
  });

  it("[MODEL-052] docs/model.md lists the matches and the bulk keys", () => {
    const keys = docSubsection(readDoc("model.md"), "### `Selector.key`");
    expectTokens(keys, [
      "`SELECTOR_TARGET_BULK_LIMIT`",
      "`encumbered` or `maximum`",
      "`weapon`",
      "`armor`",
      "`SELECTOR_TARGET_AREA_DC`",
      "both the attack and the damage",
    ]);
    expectLine(keys, ["weapon specialization", "isn't decided", "#ruling-033"]);
  });

  it.each(["area-burst", "area-burst-reach", "area-cone", "area-line"])(
    "[MODEL-053] %s is valid",
    expectValid,
  );

  it("[MODEL-053] an area needs only its shape, and any save or none", async () => {
    const shape = "AREA_SHAPE_CONE";
    expect(await violations("AreaStats", { shape })).toEqual([]);
    expect(await valueNames("AreaShape")).toEqual([
      "AREA_SHAPE_BURST",
      "AREA_SHAPE_CONE",
      "AREA_SHAPE_LINE",
    ]);
    expect(await valueNames("AreaSave")).toEqual([
      "AREA_SAVE_REFLEX",
      "AREA_SAVE_FORTITUDE",
      "AREA_SAVE_WILL",
      "AREA_SAVE_NONE",
    ]);
    await expectOneViolation("AreaStats", { size: 10 }, "shape");
    await expectOneViolation(
      "AreaStats",
      { shape, save: "AREA_SAVE_UNSPECIFIED" },
      "save",
    );
  });

  it("[MODEL-053] a burst needs a radius or the weapon's reach", async () => {
    const shape = "AREA_SHAPE_BURST";
    for (const size of [{}, { sizeFromReach: false }])
      await expectOneViolation(
        "AreaStats",
        { shape, ...size },
        "area_stats.burst_size",
      );
    for (const size of [{ size: 10 }, { sizeFromReach: true }])
      expect(await violations("AreaStats", { shape, ...size })).toEqual([]);
    for (const other of ["AREA_SHAPE_CONE", "AREA_SHAPE_LINE"])
      expect(await violations("AreaStats", { shape: other })).toEqual([]);
  });

  it("[MODEL-053] an area sets a size or takes the weapon's reach, not both", async () => {
    for (const shape of [
      "AREA_SHAPE_BURST",
      "AREA_SHAPE_CONE",
      "AREA_SHAPE_LINE",
    ]) {
      await expectOneViolation(
        "AreaStats",
        { shape, size: 10, sizeFromReach: true },
        "area_stats.one_size",
      );
      for (const size of [
        { size: 10 },
        { size: 10, sizeFromReach: false },
        { sizeFromReach: true },
      ])
        expect(await violations("AreaStats", { shape, ...size })).toEqual([]);
    }
  });

  it("[MODEL-053] docs/model.md defines the area defaults", async () => {
    const doc = docSubsection(readDoc("model.md"), "### Areas");
    const fields = (await messageSchema("AreaStats")).fields;
    expectTokens(doc, [
      ...fields.map((f) => `\`${f.jsonName}\``),
      "range increment",
      "A burst must set `size` or `sizeFromReach`",
      "Reflex",
      "10 feet",
      "5 feet",
    ]);
  });

  it("[MODEL-056] every SlotKind has a valid fixture and a row in docs/model.md", async () => {
    const slots = fixtureFiles("valid", "match").filter((f) =>
      /\/slot-/.test(f),
    );
    const kinds = new Set<string>();
    for (const f of slots) {
      await expectValid(f.replace(/^.*\/|\.yaml$/g, ""));
      kinds.add((loadYaml(f) as { value: { kind: string } }).value.kind);
    }
    const all = await valueNames("SlotKind");
    expect([...kinds].sort()).toEqual([...all].sort());
    const doc = docSubsection(readDoc("model.md"), "### Slots");
    const fields = (await messageSchema("Slot")).fields;
    expectTokens(
      doc,
      [...all, ...fields.map((f) => f.jsonName)].map((n) => `\`${n}\``),
    );
  });

  it("[MODEL-056] a slot needs a slug id and a kind", async () => {
    const kind = "SLOT_KIND_STORAGE";
    await expectOneViolation("Slot", { id: "example-slot" }, "kind");
    await expectOneViolation("Slot", { kind }, "id");
    await expectOneViolation("Slot", { id: "Bad.Slug", kind }, "id");
    await expectOneViolation(
      "Slot",
      { id: "example-slot", kind, standsFor: "ITEM_KIND_UNSPECIFIED" },
      "stands_for",
    );
  });

  it("[MODEL-018] the closure covers the ids and traits of matches and slots", () => {
    const refs = new Set<string>();
    const stray: string[] = [];
    for (const name of ["weapon-match", "item-match", "slot-full"])
      collectRefs(
        (loadYaml(`valid/match/${name}.yaml`) as { value: Obj }).value,
        "",
        refs,
        stray,
      );
    expect(stray).toEqual([]);
    expect([...refs].sort()).toEqual([
      "damage-type.example",
      "item.example-blade",
      "item.example-mount",
      "item.example-scope",
      "trait.example",
      "trait.free-hand",
      "trait.installed",
      "trait.professional",
      "weapon-group.example",
    ]);
  });
});

describe("items (MODEL-053, MODEL-054, MODEL-055)", () => {
  const ITEM_FIXTURES: [string, string][] = [
    ["MODEL-053", "weapon-two-modes"],
    ["MODEL-053", "weapon-area-mode"],
    ["MODEL-053", "weapon-trained-modes"],
    ["MODEL-053", "launcher"],
    ["MODEL-054", "grenade"],
    ["MODEL-054", "natural-armor"],
    ["MODEL-054", "variant-slots"],
    ["MODEL-055", "container"],
    ["MODEL-055", "briefcase-mount"],
    ["MODEL-055", "shield-built-in-weapon"],
    ["MODEL-055", "item-fields"],
    ["MODEL-071", "armor-group"],
  ];
  const itemBody = (name: string) =>
    loadYaml(`valid/item/${name}.yaml`) as { message: string; value: Obj };
  const violations = async (message: string, value: Obj) =>
    protovalidateViolations(await messageSchema(message), value);
  const jsonNames = async (message: string) =>
    (await messageSchema(message)).fields.map((f) => `\`${f.jsonName}\``);

  it.each(ITEM_FIXTURES)("[%s] %s is valid", async (_id, name) => {
    const f = `valid/item/${name}.yaml`;
    const r = await runFixture(f);
    expect(
      r.schemaOk && r.fromJsonOk && r.roundTripOk,
      `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`,
    ).toBe(true);
    const { message, value } = itemBody(name);
    expect(await violations(message, value), f).toEqual([]);
    expect(await selectorProblems(value), f).toEqual([]);
  });

  it("[MODEL-055] the fixtures here cover every file and every item field", async () => {
    expect(
      fixtureFiles("valid", "item").map((f) => f.replace(/^.*\/|\.yaml$/g, "")),
    ).toEqual(ITEM_FIXTURES.map(([, n]) => n).sort());
    const set = new Set(
      [
        ...ITEM_FIXTURES.map(([, n]) => itemBody(n).value),
        (loadYaml("valid/entity/item.yaml") as { value: { item: Obj } }).value
          .item,
      ].flatMap((v) => Object.keys(v)),
    );
    const fields = (await messageSchema("ItemBody")).fields;
    expect(fields.map((f) => f.jsonName).filter((n) => !set.has(n))).toEqual(
      [],
    );
  });

  it("[MODEL-053] [MODEL-054] [MODEL-055] the item fields have their published names and numbers", async () => {
    const numbers = async (message: string, from = 1) =>
      (await messageSchema(message)).fields
        .filter((f) => f.number >= from)
        .map((f) => `${f.name} = ${f.number}`);
    expect(await numbers("WeaponStats", 9)).toEqual([
      "modes = 9",
      "area = 10",
      "launches = 11",
    ]);
    expect(await numbers("WeaponMode")).toEqual([
      "id = 1",
      "label = 2",
      "damage = 3",
      "group_id = 4",
      "range = 5",
      "traits = 6",
      "area = 7",
      "when = 8",
      "magazine = 9",
      "expend = 10",
    ]);
    expect(await numbers("Launches")).toEqual(["items = 1", "actions = 2"]);
    expect(await numbers("ItemVariant", 4)).toEqual([
      "weapon = 4",
      "armor = 5",
      "shield = 6",
      "bulk = 7",
      "effects = 8",
      "slots = 9",
      "built_in = 10",
      "traits = 11",
    ]);
    expect(await numbers("ArmorStats", 9)).toEqual([
      "allowed_beside = 9",
      "exclusive = 10",
      "group_id = 11",
    ]);
    expect(await numbers("ShieldStats", 5)).toEqual([
      "speed_penalty = 5",
      "cover_ac_bonus = 6",
    ]);
    expect(await numbers("Price", 3)).toEqual(["not_for_sale = 3"]);
    expect(await numbers("ItemBody", 10)).toEqual([
      "slots = 10",
      "installs_into = 11",
      "install_host = 12",
      "exclusive_groups = 13",
      "upgrades_apply_to = 14",
      "built_in = 15",
      "augmentation = 16",
      "implant_exemption = 17",
      "light_when_not_worn = 18",
      "unit_size = 19",
      "base_item_id = 20",
      "base_grade = 21",
      "strike_when = 22",
    ]);
    expect(await numbers("BuiltIn")).toEqual([
      "id = 1",
      "item_id = 2",
      "grade = 3",
      "presets = 4",
    ]);
    expect(await numbers("ImplantExemption")).toEqual([
      "when = 1",
      "copies = 2",
      "grades = 3",
    ]);
  });

  it("[MODEL-053] two modes of a weapon can't share an id", async () => {
    const weapon = (...ids: string[]) => ({
      category: "WEAPON_CATEGORY_SIMPLE",
      modes: ids.map((id) => ({ id, label: "Example" })),
    });
    await expectOneViolation(
      "WeaponStats",
      weapon("example-mode", "example-mode"),
      "weapon_stats.mode_ids_unique",
    );
    expect(await violations("WeaponStats", weapon("first", "second"))).toEqual(
      [],
    );
    await expectOneViolation(
      "WeaponMode",
      { id: "Bad.Slug", label: "Example" },
      "id",
    );
  });

  it("[MODEL-054] an item that isn't for sale has no amount", async () => {
    for (const amount of [{ credits: 10 }, { credits: 0 }, { upb: 1 }]) {
      await expectOneViolation(
        "Price",
        { notForSale: true, ...amount },
        "price.not_for_sale",
      );
      expect(
        await violations("Price", { notForSale: false, ...amount }),
      ).toEqual([]);
      expect(await violations("Price", amount)).toEqual([]);
    }
    expect(await violations("Price", { notForSale: true })).toEqual([]);
  });

  it("[MODEL-054] only exclusive armor lists what can be worn beside it", async () => {
    const category = "ARMOR_CATEGORY_MEDIUM";
    const allowedBeside = { itemIds: ["item.example-suit"] };
    for (const exclusive of [{}, { exclusive: false }])
      await expectOneViolation(
        "ArmorStats",
        { category, allowedBeside, ...exclusive },
        "armor_stats.allowed_beside_needs_exclusive",
      );
    expect(
      await violations("ArmorStats", { category, exclusive: true }),
    ).toEqual([]);
  });

  it("[MODEL-053] a weapon only a trained character can configure has `when` on every mode", () => {
    const { weapon } = itemBody("weapon-trained-modes").value as {
      weapon: { area?: Obj; modes: { area?: Obj; when?: Obj }[] };
    };
    expect(weapon.area).toBeUndefined();
    expect(weapon.modes.map((m) => m.area !== undefined)).toEqual([
      true,
      false,
    ]);
    for (const { when } of weapon.modes)
      expect(when).toEqual(weapon.modes[0]?.when);
    expect(weapon.modes[0]?.when).toBeDefined();
  });

  it("[MODEL-054] an item lists each grade once", async () => {
    const tactical = { grade: "ITEM_GRADE_TACTICAL" };
    await expectOneViolation(
      "ItemBody",
      { variants: [tactical, { ...tactical, level: 2 }] },
      "item_body.variant_grades_unique",
    );
    expect(
      await violations("ItemBody", {
        variants: [tactical, { grade: "ITEM_GRADE_ADVANCED" }],
      }),
    ).toEqual([]);
  });

  it("[MODEL-054] a variant has its own slots, built-in parts and traits", async () => {
    const variant = { grade: "ITEM_GRADE_TACTICAL" };
    const slot = (id: string) => ({ id, kind: "SLOT_KIND_UPGRADE" });
    const part = (id: string) => ({ id, itemId: "item.example" });
    await expectOneViolation(
      "ItemVariant",
      { ...variant, slots: [slot("same"), slot("same")] },
      "item_variant.slot_ids_unique",
    );
    await expectOneViolation(
      "ItemVariant",
      { ...variant, builtIn: [part("same"), part("same")] },
      "item_variant.built_in_ids_unique",
    );
    const own = {
      slots: [slot("first"), slot("second")],
      builtIn: [part("first"), part("second")],
    };
    const grade = { ...own, traits: [{ name: "example" }] };
    expect(
      await violations("ItemBody", {
        ...own,
        variants: [
          { ...variant, ...grade },
          { grade: "ITEM_GRADE_ADVANCED", ...grade },
        ],
      }),
    ).toEqual([]);
  });

  it("[MODEL-055] slots and built-in parts have unique ids", async () => {
    const slots = (...ids: string[]) => ({
      slots: ids.map((id) => ({ id, kind: "SLOT_KIND_STORAGE" })),
    });
    const parts = (...ids: string[]) => ({
      builtIn: ids.map((id) => ({ id, itemId: "item.example" })),
    });
    await expectOneViolation(
      "ItemBody",
      slots("same", "same"),
      "item_body.slot_ids_unique",
    );
    await expectOneViolation(
      "ItemBody",
      parts("same", "same"),
      "item_body.built_in_ids_unique",
    );
    expect(
      await violations("ItemBody", {
        ...slots("first", "second"),
        ...parts("first", "second"),
      }),
    ).toEqual([]);
  });

  it("[MODEL-056] a shield has no upgrade slot of its own at any grade", async () => {
    const upgrade = [{ id: "upgrade", kind: "SLOT_KIND_UPGRADE" }];
    const shield = { hardness: 5, hp: 20 };
    const grade = "ITEM_GRADE_TACTICAL";
    const weapon = { category: "WEAPON_CATEGORY_SIMPLE", upgradeSlots: 1 };
    const armor = { category: "ARMOR_CATEGORY_MEDIUM", upgradeSlots: 1 };
    for (const body of [
      { shield, slots: upgrade },
      { shield, variants: [{ grade, slots: upgrade }] },
      { slots: upgrade, variants: [{ grade, shield }] },
      { shield, weapon },
      { shield, armor },
      { shield, variants: [{ grade, weapon }] },
      { shield, variants: [{ grade, armor }] },
      { weapon, variants: [{ grade, shield }] },
      { variants: [{ grade, armor, shield }] },
    ])
      await expectOneViolation(
        "ItemBody",
        body,
        "item_body.shield_upgrade_slot",
      );
    for (const body of [
      { slots: upgrade },
      { shield, slots: [{ id: "pocket", kind: "SLOT_KIND_STORAGE" }] },
      { shield, installsInto: ["SLOT_KIND_UPGRADE"] },
      { shield, builtIn: [{ id: "blade", itemId: "item.example" }] },
      { shield, weapon: { ...weapon, upgradeSlots: 0 } },
      { shield, armor: { category: armor.category } },
      { weapon, variants: [{ grade, armor }] },
    ])
      expect(await violations("ItemBody", body)).toEqual([]);
  });

  const area = { shape: "AREA_SHAPE_CONE" };
  const slot = { id: "example-slot", kind: "SLOT_KIND_STORAGE" };
  const mode = { id: "example-mode", label: "Example mode" };
  it.each<[string, string, Obj, string, number]>([
    ["[MODEL-051]", "WeaponMatch", {}, "hands", 0],
    ["[MODEL-051]", "ItemMatch", {}, "max_level", 0],
    ["[MODEL-051]", "ItemMatch", {}, "max_price", 0],
    ["[MODEL-053]", "WeaponMode", mode, "range", 0],
    ["[MODEL-053]", "WeaponMode", mode, "magazine", 0],
    ["[MODEL-053]", "WeaponMode", mode, "expend", 0],
    ["[MODEL-053]", "AreaStats", area, "size", 1],
    ["[MODEL-053]", "AreaStats", area, "actions", 1],
    ["[MODEL-053]", "Launches", {}, "actions", 1],
    ["[MODEL-054]", "ShieldStats", {}, "speed_penalty", 0],
    ["[MODEL-054]", "ShieldStats", {}, "cover_ac_bonus", 0],
    ["[MODEL-055]", "ItemBody", {}, "unit_size", 1],
    ["[MODEL-055]", "ImplantExemption", {}, "copies", 1],
    ["[MODEL-056]", "Slot", slot, "count", 1],
    ["[MODEL-056]", "Slot", slot, "max_items", 1],
    ["[MODEL-056]", "Slot", slot, "wield_hands", 0],
    ["[MODEL-059]", "ModifyItem", { items: {} }, "die", 1],
    ["[MODEL-059]", "ModifyItem", { items: {} }, "die_steps", 1],
    ["[MODEL-059]", "ModifyItem", { items: {} }, "dice", 1],
    ["[MODEL-059]", "ExtraDamage", { die: 6 }, "dice", 1],
    ["[MODEL-059]", "ExtraDamage", { dice: 1 }, "die", 1],
    ["[MODEL-059]", "ArmorChange", {}, "dex_cap", 0],
    ["[MODEL-059]", "ArmorChange", {}, "check_penalty", 0],
    ["[MODEL-059]", "ArmorChange", {}, "speed_penalty", 0],
    ["[MODEL-059]", "ShieldChange", {}, "cover_ac_bonus", 0],
    ["[MODEL-060]", "ArmorStrength", {}, "reduce_worn_bulk", 0],
  ])(
    "%s %s with %j: the least %s is %i",
    async (_id, message, value, field, least) => {
      await expectOneViolation(
        message,
        { ...value, [field]: least - 1 },
        field,
      );
      expect(await violations(message, { ...value, [field]: least })).toEqual(
        [],
      );
    },
  );

  it("[MODEL-055] a built-in part names its item, and ids and enums are checked", async () => {
    await expectOneViolation("BuiltIn", { id: "example-part" }, "item_id");
    for (const [message, value, at] of [
      ["BuiltIn", { id: "example-part", itemId: "Bad" }, "item_id"],
      ["BuiltIn", { id: "Bad.Slug", itemId: "item.example" }, "id"],
      [
        "BuiltIn",
        {
          id: "example-part",
          itemId: "item.example",
          grade: "ITEM_GRADE_UNSPECIFIED",
        },
        "grade",
      ],
      ["ImplantExemption", { grades: ["ITEM_GRADE_UNSPECIFIED"] }, "grades[0]"],
      ["ItemBody", { baseItemId: "Bad" }, "base_item_id"],
      ["ItemBody", { baseGrade: "ITEM_GRADE_UNSPECIFIED" }, "base_grade"],
      [
        "ItemBody",
        { installsInto: ["SLOT_KIND_UNSPECIFIED"] },
        "installs_into[0]",
      ],
      ["ItemBody", { exclusiveGroups: ["Bad Group"] }, "exclusive_groups[0]"],
    ] as [string, Obj, string][])
      await expectOneViolation(message, value, at);
  });

  it("[MODEL-018] the closure covers the ids and traits of items", () => {
    const refs = new Set<string>();
    const stray: string[] = [];
    for (const [, name] of ITEM_FIXTURES)
      collectRefs(itemBody(name).value, "", refs, stray);
    expect(stray).toEqual([]);
    const got = [...refs];
    for (const ref of [
      "item.example-ram",
      "item.example-base",
      "item.example-suit",
      "weapon-group.example-other",
      "damage-type.example-other",
      "trait.example",
      "trait.example-grenade",
    ])
      expect(got).toContain(ref);
  });

  it("[MODEL-053] docs/model.md defines weapon modes and launchers", async () => {
    const doc = docSubsection(
      readDoc("model.md"),
      "### Weapon modes and launchers",
    );
    expectTokens(doc, [
      ...(await jsonNames("WeaponMode")),
      ...(await jsonNames("Launches")),
      "base statistics apply",
      "both with the same `when`",
      "Unset means two",
    ]);
  });

  it("[MODEL-054] docs/model.md defines variants, armor, shields and prices", async () => {
    const doc = readDoc("model.md");
    expectTokens(docSubsection(doc, "### Variants"), [
      "`weapon`",
      "`armor`",
      "`shield`",
      "`bulk`",
      "`effects`",
      "`slots`",
      "`builtIn`",
      "`traits`",
      "null space chamber",
      "handwraps",
      "the same slot or part",
      "separate scopes",
      "means the same choice",
      "every grade the item's entry prints, the lowest included",
    ]);
    expectTokens(docSubsection(doc, "### Armor and shields"), [
      "`ArmorStats.exclusive`",
      "`ArmorStats.allowedBeside`",
      "`ShieldStats.speedPenalty`",
      "`ShieldStats.coverAcBonus`",
      "`Price.notForSale`",
    ]);
  });

  it("[MODEL-055] docs/model.md defines the item fields, built-in parts and exemptions", async () => {
    const doc = readDoc("model.md");
    const added = (await messageSchema("ItemBody")).fields
      .filter((f) => f.number >= 10)
      .map((f) => `\`${f.jsonName}\``);
    expectTokens(docSubsection(doc, "### Item fields"), added);
    expectTokens(
      docSubsection(doc, "### Built-in parts"),
      await jsonNames("BuiltIn"),
    );
    expectTokens(
      docSubsection(doc, "### Implant exemption"),
      await jsonNames("ImplantExemption"),
    );
  });

  it("[MODEL-055] docs/model.md lists the trait value forms", () => {
    const doc = docSubsection(readDoc("model.md"), "### Trait values");
    expectLine(doc, ["`thrown`", "`volley`", "`reach`", "whole feet"]);
    expectLine(doc, ["`two-hand`", "`deadly`", "`fatal`", "`d10`"]);
    expectLine(doc, [
      "`bulwark`",
      "`hefty`",
      "`tracking`",
      "`resilient`",
      "A number, without a sign",
    ]);
    expectLine(doc, ["`professional`", "skill"]);
    expectTokens(doc, ["display text"]);
  });
});

describe("gear effects (MODEL-057 to MODEL-062)", () => {
  const GEAR_FIXTURES: [string, string][] = [
    ["MODEL-057", "configured-weapon"],
    ["MODEL-057", "separate-weapon"],
    ["MODEL-057", "flare"],
    ["MODEL-057", "free-implant"],
    ["MODEL-057", "own-shield"],
    ["MODEL-057", "owned-item-choice"],
    ["MODEL-057", "turret-in-rig"],
    ["MODEL-057", "weapon-kind-choice"],
    ["MODEL-057", "weapon-mount"],
    ["MODEL-058", "worn-armor-slot"],
    ["MODEL-058", "every-item-slot"],
    ["MODEL-058", "larger-pouch"],
    ["MODEL-059", "die-step"],
    ["MODEL-059", "launcher-second-attack"],
    ["MODEL-059", "armor-trait-upgrade"],
    ["MODEL-060", "armor-mirror"],
    ["MODEL-060", "fewer-hands"],
    ["MODEL-060", "hand-count"],
    ["MODEL-060", "size-step"],
    ["MODEL-060", "starting-wealth"],
    ["MODEL-060", "bulk-maximum"],
    ["MODEL-060", "container-ignored-bulk"],
    ["MODEL-060", "augmentation-limit"],
    ["MODEL-062", "wielding-heavy"],
    ["MODEL-062", "implant-present"],
    ["MODEL-062", "free-hands"],
    ["MODEL-062", "three-hands"],
    ["MODEL-062", "no-heavy-armor"],
    ["MODEL-062", "size-storage"],
    ["MODEL-062", "while-held"],
    ["MODEL-062", "weapon-dice-damage"],
    ["MODEL-062", "resilience"],
    ["MODEL-069", "access-to-chosen-weapon"],
    ["MODEL-070", "while-stowed"],
  ];
  /** The messages these effects use: each field is set in some fixture. */
  const GEAR_MESSAGES = [
    "GrantEntity",
    "GrantPlace",
    "WeaponConfig",
    "ChoiceFilter",
    "GrantSlot",
    "ModifyItem",
    "ExtraDamage",
    "ArmorChange",
    "ShieldChange",
    "WeaponFamiliarity",
    "ArmorFamiliarity",
    "MirrorProficiency",
    "GrantHands",
    "SetSize",
    "ArmorStrength",
  ];
  const gear = (name: string) =>
    loadYaml(`valid/gear/${name}.yaml`) as { message: string; value: Obj };
  const violations = async (message: string, value: Obj) =>
    protovalidateViolations(await messageSchema(message), value);
  const jsonNames = async (message: string, from = 1) =>
    (await messageSchema(message)).fields
      .filter((f) => f.number >= from)
      .map((f) => `\`${f.jsonName}\``);
  const numbers = async (message: string, from = 1) =>
    (await messageSchema(message)).fields
      .filter((f) => f.number >= from)
      .map((f) => `${f.name} = ${f.number}`);
  const values = async (name: string, from = 0) =>
    (await enumSchema(name)).values
      .filter((v) => v.number >= from)
      .map((v) => `${v.name} = ${v.number}`);
  const items = { itemIds: ["item.example"] };

  it("[MODEL-070] the while-stowed fixture has a gear term that a stowed item meets", () => {
    expect(gear("while-stowed").value).toMatchObject({
      whileStowed: true,
      when: {
        term: {
          kind: "TERM_KIND_GEAR",
          states: [
            "ITEM_STATE_HELD",
            "ITEM_STATE_WIELDED",
            "ITEM_STATE_CARRIED",
          ],
        },
      },
    });
  });

  it.each(GEAR_FIXTURES)("[%s] %s is valid", async (_id, name) => {
    const f = `valid/gear/${name}.yaml`;
    const r = await runFixture(f);
    expect(
      r.schemaOk && r.fromJsonOk && r.roundTripOk,
      `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`,
    ).toBe(true);
    const { message, value } = gear(name);
    expect(await violations(message, value), f).toEqual([]);
    expect(await selectorProblems(value), f).toEqual([]);
  });

  it("[MODEL-057] [MODEL-058] [MODEL-059] [MODEL-060] the fixtures cover every file and every field", async () => {
    expect(
      fixtureFiles("valid", "gear").map((f) => f.replace(/^.*\/|\.yaml$/g, "")),
    ).toEqual(GEAR_FIXTURES.map(([, n]) => n).sort());
    const set = new Set<string>();
    const visit = (schema: DescMessage, value: Obj) => {
      for (const f of schema.fields) {
        const v = value[f.jsonName];
        if (v === undefined) continue;
        set.add(`${schema.name}.${f.name}`);
        if (f.message)
          for (const x of Array.isArray(v) ? v : [v])
            if (typeof x === "object") visit(f.message, x as Obj);
      }
    };
    for (const f of [
      ...fixtureFiles("valid", "gear"),
      ...fixtureFiles("valid", "effect"),
    ]) {
      const { message, value } = loadYaml(f) as ReturnType<typeof gear>;
      visit(await messageSchema(message), value);
    }
    const unset: string[] = [];
    for (const m of GEAR_MESSAGES)
      for (const f of (await messageSchema(m)).fields)
        if (!set.has(`${m}.${f.name}`) && f.name !== "tradition_id")
          unset.push(`${m}.${f.name}`);
    expect(unset).toEqual([]);
  });

  it("[MODEL-059] the armor feat reaches only light, medium and heavy armor, and gives the trait only to removable armor", () => {
    const categories = [
      "ARMOR_CATEGORY_LIGHT",
      "ARMOR_CATEGORY_MEDIUM",
      "ARMOR_CATEGORY_HEAVY",
    ];
    const effects = gear("armor-trait-upgrade").value.effects as {
      modifyItem: { items: Obj };
    }[];
    expect(effects.map((e) => e.modifyItem.items)).toEqual([
      { armor: [{ categories, traits: [{ name: "bulwark" }] }] },
      { armor: [{ categories, removable: true }] },
    ]);
  });

  it("[MODEL-057] item grants and item choices have their published names and numbers", async () => {
    expect(await numbers("GrantEntity", 5)).toEqual([
      "state = 5",
      "grade = 6",
      "invested = 7",
      "place = 8",
      "separate = 9",
      "implant_exempt = 10",
      "charge = 11",
      "weapon_config = 12",
    ]);
    expect(await numbers("GrantPlace")).toEqual([
      "body = 1",
      "item_id = 2",
      "slot = 3",
    ]);
    expect(await numbers("WeaponConfig")).toEqual([
      "damage_type_choice = 1",
      "group_choice = 2",
      "traits_choice = 3",
    ]);
    expect(await numbers("ChoiceFilter", 9)).toEqual([
      "item = 9",
      "owned = 10",
      "min_rank = 11",
      "spell = 12",
      "any_of = 13",
      "not_tradition_of = 14",
      "prerequisite_skill_id = 15",
    ]);
    expect(await numbers("ChoiceOption", 5)).toEqual(["trait = 5"]);
    expect(await values("ItemState")).toEqual([
      "ITEM_STATE_UNSPECIFIED = 0",
      "ITEM_STATE_WORN = 1",
      "ITEM_STATE_HELD = 2",
      "ITEM_STATE_WIELDED = 3",
      "ITEM_STATE_CARRIED = 4",
      "ITEM_STATE_IMPLANTED = 5",
      "ITEM_STATE_ELSEWHERE = 6",
    ]);
    expect(await values("ItemCharge")).toEqual([
      "ITEM_CHARGE_UNSPECIFIED = 0",
      "ITEM_CHARGE_FREE = 1",
      "ITEM_CHARGE_FREE_FIRST_INSTANCE = 2",
    ]);
  });

  it("[MODEL-058] [MODEL-059] [MODEL-060] the gear effects have their published names and numbers", async () => {
    expect(await numbers("Effect", 27)).toEqual([
      "grant_slot = 27",
      "modify_item = 28",
      "weapon_familiarity = 29",
      "armor_familiarity = 30",
      "mirror_proficiency = 31",
      "grant_hands = 32",
      "set_size = 33",
      "armor_strength = 34",
      "grant_spells = 35",
      "modify_spellcasting = 36",
      "grant_access = 37",
    ]);
    const published: Record<string, string[]> = {
      GrantSlot: ["slot = 1", "body = 2", "worn_armor = 3", "items = 4"],
      ModifyItem: [
        "items = 1",
        "remove_traits = 2",
        "add_traits = 3",
        "traits_choice = 4",
        "die = 5",
        "die_steps = 6",
        "dice = 7",
        "damage_type_id = 8",
        "group_id = 9",
        "range_bonus = 10",
        "extra_damage = 11",
        "armor = 12",
        "shield = 13",
        "bulk = 14",
        "grade = 15",
        "ignore_kickback_penalty = 16",
        "allow_area_strike = 17",
        "full_range_auto_fire = 18",
        "area = 19",
        "strike_when = 20",
      ],
      ExtraDamage: [
        "dice = 1",
        "die = 2",
        "value = 3",
        "damage_type_id = 4",
        "persistent = 5",
      ],
      ArmorChange: [
        "category = 1",
        "ac_bonus_increase = 2",
        "dex_cap = 3",
        "check_penalty = 4",
        "speed_penalty = 5",
        "strength_requirement = 6",
      ],
      ShieldChange: ["cover_ac_bonus = 1"],
      WeaponFamiliarity: ["weapon = 1"],
      ArmorFamiliarity: ["armor = 1"],
      MirrorProficiency: [
        "from = 1",
        "to = 2",
        "min_rank = 3",
        "class_features_only = 4",
      ],
      GrantHands: ["add = 1", "set = 2", "max_bulk = 3", "hold_only = 4"],
      SetSize: ["size = 1", "steps = 2", "limit = 3"],
      ArmorStrength: [
        "penalty_alternatives = 1",
        "bonus = 2",
        "reduce_worn_bulk = 3",
      ],
    };
    for (const [m, want] of Object.entries(published))
      expect(await numbers(m), m).toEqual(want);
  });

  it("[MODEL-061] [MODEL-062] the body fields, terms, refs and activation have their published names and numbers", async () => {
    expect(await numbers("AncestryBody", 7)).toEqual(["hands = 7"]);
    expect(await numbers("ProgressionBody", 10)).toEqual([
      "implant_limit = 10",
      "invested_limit = 11",
      "unarmed_attack_ids = 12",
    ]);
    expect(await numbers("VariantBody")).toEqual(["removes_item_bonuses = 1"]);
    expect(await numbers("Term", 7)).toEqual([
      "items = 7",
      "states = 8",
      "size = 9",
      "lore_topic = 10",
    ]);
    expect(await values("TermKind", 16)).toEqual([
      "TERM_KIND_GEAR = 16",
      "TERM_KIND_SIZE = 17",
    ]);
    expect(await values("RefKind", 8)).toEqual([
      "REF_KIND_FREE_HANDS = 8",
      "REF_KIND_HANDS = 9",
      "REF_KIND_WEAPON_DICE = 10",
      "REF_KIND_TRACKING = 11",
      "REF_KIND_RESILIENCE = 12",
    ]);
    expect(await values("Activation", 6)).toEqual([
      "ACTIVATION_WHILE_HELD = 6",
    ]);
  });

  it("[MODEL-057] a filter's item fields need the kind item, and its item match reads no choice", async () => {
    for (const set of [
      { owned: true },
      { item: { kinds: ["ITEM_KIND_WEAPON"] } },
      { minRank: "PROFICIENCY_RANK_TRAINED" },
    ]) {
      for (const kind of [{ kind: "ENTITY_KIND_FEAT" }, {}])
        await expectOneViolation(
          "ChoiceFilter",
          { ...kind, ...set },
          "choice_filter.item_fields_need_item_kind",
        );
      expect(
        await violations("ChoiceFilter", { kind: "ENTITY_KIND_ITEM", ...set }),
      ).toEqual([]);
    }
    expect(
      await violations("ChoiceFilter", {
        kind: "ENTITY_KIND_FEAT",
        owned: false,
      }),
    ).toEqual([]);
    await expectOneViolation(
      "ChoiceFilter",
      {
        kind: "ENTITY_KIND_ITEM",
        item: { weapon: [{ fromChoice: "example-choice" }] },
      },
      "choice_filter.item_from_choice",
    );
  });

  it("[MODEL-057] a grant's place names one host", async () => {
    await expectOneViolation("GrantPlace", { slot: "example-slot" }, "host");
    await expectOneViolation("GrantPlace", { body: false }, "body");
    await expectOneViolation("GrantPlace", { itemId: "Bad" }, "item_id");
    await expectOneViolation(
      "GrantPlace",
      { body: true, slot: "Bad.Slug" },
      "slot",
    );
    expect(await violations("GrantPlace", { body: true })).toEqual([]);
  });

  it("[MODEL-057] beside a place, a grant's state is only wielded or carried", async () => {
    const entityId = "item.example-blaster";
    const places = [
      { body: true },
      { itemId: "item.example-rig", slot: "example-slot" },
    ];
    for (const place of places) {
      for (const state of ["WORN", "HELD", "IMPLANTED", "ELSEWHERE"])
        await expectOneViolation(
          "GrantEntity",
          { entityId, state: `ITEM_STATE_${state}`, place },
          "grant_entity.state_in_place",
        );
      for (const state of ["WIELDED", "CARRIED"])
        expect(
          await violations("GrantEntity", {
            entityId,
            state: `ITEM_STATE_${state}`,
            place,
          }),
        ).toEqual([]);
      expect(await violations("GrantEntity", { entityId, place })).toEqual([]);
    }
    for (const state of ["WORN", "HELD", "IMPLANTED", "ELSEWHERE"])
      expect(
        await violations("GrantEntity", {
          entityId,
          state: `ITEM_STATE_${state}`,
        }),
      ).toEqual([]);
  });

  it("[MODEL-058] GrantSlot names exactly one target", async () => {
    const slot = { id: "example-slot", kind: "SLOT_KIND_UPGRADE" };
    await expectOneViolation("GrantSlot", { slot }, "target");
    await expectOneViolation("GrantSlot", { slot, body: false }, "body");
    await expectOneViolation(
      "GrantSlot",
      { slot, wornArmor: false },
      "worn_armor",
    );
    const both = checkBoth(await messageSchema("GrantSlot"), "GrantSlot", {
      slot,
      body: true,
      wornArmor: true,
    });
    expect(both.fromJsonOk).toBe(false);
  });

  it("[MODEL-059] ModifyItem needs a match", async () => {
    await expectOneViolation("ModifyItem", { die: 8 }, "items");
  });

  it("[MODEL-059] ModifyItem sets the die or raises it, not both", async () => {
    await expectOneViolation(
      "ModifyItem",
      { items, die: 8, dieSteps: 1 },
      "modify_item.die_or_steps",
    );
    expect(await violations("ModifyItem", { items, die: 8 })).toEqual([]);
    expect(await violations("ModifyItem", { items, dieSteps: 1 })).toEqual([]);
  });

  it("[MODEL-059] a grade change doesn't match by host or installed items", async () => {
    const grade = "ITEM_GRADE_TACTICAL";
    for (const match of [
      { host: true },
      { levelAtMostHost: true },
      { gradeAtMostHost: true },
      { hasInstalledIds: ["item.example"] },
      { weapon: [{ range: "WEAPON_RANGE_MELEE" }, { host: true }] },
    ]) {
      await expectOneViolation(
        "ModifyItem",
        { items: match, grade },
        "modify_item.grade_match",
      );
      expect(await violations("ModifyItem", { items: match, die: 8 })).toEqual(
        [],
      );
    }
    expect(
      await violations("ModifyItem", {
        items: { host: false, weapon: [{ range: "WEAPON_RANGE_MELEE" }] },
        grade,
      }),
    ).toEqual([]);
  });

  it("[MODEL-059] extra damage has dice of one size, a value, or both", async () => {
    const value = { constant: 1 };
    for (const bad of [
      {},
      { persistent: true },
      { dice: 1 },
      { die: 6 },
      { dice: 1, value },
      { die: 6, value },
    ])
      await expectOneViolation("ExtraDamage", bad, "extra_damage.amount");
    for (const good of [
      { dice: 1, die: 6 },
      { value },
      { dice: 1, die: 6, value },
    ])
      expect(await violations("ExtraDamage", good)).toEqual([]);
  });

  it("[MODEL-060] GrantHands names an amount, and can't set less than none", async () => {
    await expectOneViolation("GrantHands", { holdOnly: true }, "amount");
    await expectOneViolation("GrantHands", { set: -1 }, "set");
    expect(await violations("GrantHands", { set: 0 })).toEqual([]);
    expect(await violations("GrantHands", { add: -1 })).toEqual([]);
  });

  it("[MODEL-060] SetSize names a size, or steps with their limit", async () => {
    const limit = "SIZE_SMALL";
    await expectOneViolation("SetSize", {}, "to");
    await expectOneViolation(
      "SetSize",
      { steps: -1 },
      "set_size.steps_need_limit",
    );
    await expectOneViolation(
      "SetSize",
      { size: "SIZE_TINY", limit },
      "set_size.steps_need_limit",
    );
    expect(await violations("SetSize", { steps: -1, limit })).toEqual([]);
  });

  it("[MODEL-061] an ancestry can have no hands", async () => {
    expect(await violations("AncestryBody", { hands: 0 })).toEqual([]);
    await expectOneViolation("AncestryBody", { hands: -1 }, "hands");
    await expectOneViolation(
      "ProgressionBody",
      { unarmedAttackIds: ["Bad"] },
      "unarmed_attack_ids[0]",
    );
  });

  it("[MODEL-062] gear and size terms carry their own fields and no others do", async () => {
    const term = "Term";
    await expectOneViolation(
      term,
      { kind: "TERM_KIND_GEAR" },
      "term.items_matches",
    );
    await expectOneViolation(
      term,
      { kind: "TERM_KIND_SELF_TRAIT", value: "example", items },
      "term.items_matches",
    );
    await expectOneViolation(
      term,
      { kind: "TERM_KIND_SIZE" },
      "term.size_matches",
    );
    await expectOneViolation(
      term,
      { kind: "TERM_KIND_GEAR", items, size: "SIZE_SMALL" },
      "term.size_matches",
    );
    await expectOneViolation(
      term,
      {
        kind: "TERM_KIND_SIZE",
        size: "SIZE_SMALL",
        states: ["ITEM_STATE_WORN"],
      },
      "term.states_need_gear",
    );
    await expectOneViolation(
      term,
      { kind: "TERM_KIND_GEAR", items, states: ["ITEM_STATE_UNSPECIFIED"] },
      "states[0]",
    );
    expect(await violations(term, { kind: "TERM_KIND_GEAR", items })).toEqual(
      [],
    );
  });

  it("[MODEL-002] the gear effects reject *_UNSPECIFIED and malformed ids", async () => {
    const slot = { id: "example-slot", kind: "SLOT_KIND_UPGRADE" };
    const entityId = "item.example";
    for (const [message, value, at] of [
      ["GrantEntity", { entityId, state: "ITEM_STATE_UNSPECIFIED" }, "state"],
      ["GrantEntity", { entityId, grade: "ITEM_GRADE_UNSPECIFIED" }, "grade"],
      [
        "GrantEntity",
        { entityId, charge: "ITEM_CHARGE_UNSPECIFIED" },
        "charge",
      ],
      ["WeaponConfig", { damageTypeChoice: "Bad.Slug" }, "damage_type_choice"],
      ["WeaponConfig", { groupChoice: "Bad.Slug" }, "group_choice"],
      ["WeaponConfig", { traitsChoice: "Bad.Slug" }, "traits_choice"],
      [
        "ChoiceFilter",
        { kind: "ENTITY_KIND_ITEM", minRank: "PROFICIENCY_RANK_UNSPECIFIED" },
        "min_rank",
      ],
      ["GrantSlot", { slot: { ...slot, id: "Bad" }, body: true }, "slot.id"],
      ["ModifyItem", { items, traitsChoice: "Bad.Slug" }, "traits_choice"],
      ["ModifyItem", { items, damageTypeId: "Bad" }, "damage_type_id"],
      ["ModifyItem", { items, groupId: "Bad" }, "group_id"],
      ["ModifyItem", { items, grade: "ITEM_GRADE_UNSPECIFIED" }, "grade"],
      [
        "ExtraDamage",
        { value: { constant: 1 }, damageTypeId: "Bad" },
        "damage_type_id",
      ],
      ["ArmorChange", { category: "ARMOR_CATEGORY_UNSPECIFIED" }, "category"],
      [
        "MirrorProficiency",
        {
          from: { target: "SELECTOR_TARGET_PERCEPTION" },
          to: { target: "SELECTOR_TARGET_AC" },
          minRank: "PROFICIENCY_RANK_UNSPECIFIED",
        },
        "min_rank",
      ],
      ["SetSize", { size: "SIZE_UNSPECIFIED" }, "size"],
      ["SetSize", { steps: 1, limit: "SIZE_UNSPECIFIED" }, "limit"],
      [
        "ArmorStrength",
        { penaltyAlternatives: ["ATTRIBUTE_UNSPECIFIED"] },
        "penalty_alternatives[0]",
      ],
    ] as [string, Obj, string][])
      await expectOneViolation(message, value, at);
  });

  it("[MODEL-018] the closure covers the ids and traits of the gear effects", () => {
    const refs = new Set<string>();
    const stray: string[] = [];
    for (const f of [
      ...fixtureFiles("valid", "gear"),
      ...fixtureFiles("valid", "effect"),
      "valid/entity/progression.yaml",
    ])
      collectRefs((loadYaml(f) as { value: Obj }).value, "", refs, stray);
    expect(stray).toEqual([]);
    const got = [...refs];
    for (const ref of [
      "item.example-forged-weapon",
      "item.example-shield",
      "item.example-rig",
      "item.example-jaws",
      "item.example-fist",
      "damage-type.example-other",
      "weapon-group.example",
      "trait.sweep",
      "trait.reach",
      "trait.two-hand",
      "trait.bulwark",
    ])
      expect(got).toContain(ref);
  });

  it("[MODEL-057] [MODEL-058] docs/model.md defines item grants, item choices and granted slots", async () => {
    const doc = readDoc("model.md");
    const grants = docSubsection(doc, "### Item grants");
    expectTokens(grants, [
      ...(await jsonNames("GrantEntity", 5)),
      ...(await jsonNames("GrantPlace")),
      ...(await jsonNames("WeaponConfig")),
      "`ChoiceOption.trait`",
    ]);
    const { values: charges } = await enumSchema("ItemCharge");
    expectTokens(
      grants,
      charges.slice(1).map((v) => `\`${v.name}\``),
    );
    const { values: states } = await enumSchema("ItemState");
    for (const v of states.slice(1)) expectLine(grants, ["|", `\`${v.name}\``]);
    expectLine(grants, [
      "In any other slot of the body",
      "`ITEM_STATE_IMPLANTED`",
      "`ITEM_STATE_WIELDED`",
      "`ITEM_STATE_WORN`",
    ]);
    expectTokens(
      docSubsection(doc, "### Item choices") +
        docSubsection(doc, "### Choices and spellcasting") +
        docSubsection(doc, "### Spell and tradition choices"),
      await jsonNames("ChoiceFilter", 9),
    );
    expectTokens(
      docSubsection(doc, "### Granted slots"),
      await jsonNames("GrantSlot"),
    );
  });

  it("[MODEL-059] docs/model.md defines ModifyItem and the order it applies in", async () => {
    const doc = docSubsection(readDoc("model.md"), "### Changes to items");
    for (const m of [
      "ModifyItem",
      "ExtraDamage",
      "ArmorChange",
      "ShieldChange",
    ])
      expectTokens(doc, await jsonNames(m));
    expectLine(doc, [
      "`removeTraits`",
      "`addTraits`",
      "`traitsChoice`",
      "then",
    ]);
    expectLine(doc, ["one step", "d12"]);
  });

  it("[MODEL-060] [MODEL-061] docs/model.md defines what changes a character's use of gear", async () => {
    const doc = docSubsection(
      readDoc("model.md"),
      "### What a character can do with gear",
    );
    for (const m of [
      "WeaponFamiliarity",
      "ArmorFamiliarity",
      "MirrorProficiency",
      "GrantHands",
      "SetSize",
      "ArmorStrength",
    ])
      expectTokens(doc, [`\`${m}\``, ...(await jsonNames(m))]);
    expectTokens(doc, [
      "`AncestryBody.hands`",
      "`ProgressionBody.implantLimit`",
      "`ProgressionBody.investedLimit`",
      "`ProgressionBody.unarmedAttackIds`",
      "`VariantBody.removesItemBonuses`",
    ]);
  });

  it("[MODEL-062] docs/model.md defines the activations, gear terms and gear refs", async () => {
    const doc = readDoc("model.md");
    const activations = docSubsection(doc, "### Activations");
    for (const v of (await enumSchema("Activation")).values.slice(1))
      expectLine(activations, ["|", `\`${v.name}\``]);
    expectLine(activations, [
      "`ACTIVATION_WHILE_EQUIPPED`",
      "implanted",
      "`ITEM_STATE_ELSEWHERE`",
    ]);
    expectLine(activations, [
      "prerequisite",
      "`ACTIVATION_WHILE_EQUIPPED`",
      "not `ACTIVATION_PASSIVE`",
    ]);
    expect(activations).toContain("#ruling-057");
    const terms = docSubsection(doc, "### `Term.value`");
    expectLine(terms, ["`TERM_KIND_GEAR`", "`items`"]);
    expectLine(terms, ["`TERM_KIND_SIZE`", "`size`"]);
    const refs = docSubsection(doc, "### `Ref`");
    for (const v of (await enumSchema("RefKind")).values.slice(8))
      expectLine(refs, ["|", `\`${v.name}\``]);
    expectTokens(docSubsection(doc, "### Gear terms"), [
      "`items`",
      "`states`",
      "`choiceId`",
      "`TERM_KIND_GEAR`",
      "`TERM_KIND_SIZE`",
      "unverified",
    ]);
  });

  it.each<[string, string, string[]]>([
    [
      "[MODEL-051]",
      "## Matches, slots and areas",
      [
        'The lists inside a match are any-of, the fields of one match combine as "and", and an unset field matches anything',
      ],
    ],
    [
      "[MODEL-051]",
      "### Fields shared by the matches",
      ["one whose `baseItemId` is listed"],
    ],
    [
      "[MODEL-051]",
      "### `WeaponMatch`",
      ["Empty means every weapon and no unarmed attack"],
    ],
    [
      "[MODEL-051]",
      "### `WeaponMatch`",
      ["judged for each Strike: a thrown Strike is ranged"],
    ],
    [
      "[MODEL-051]",
      "### `WeaponMatch`",
      ["`range` then reads the weapon's printed type"],
    ],
    [
      "[MODEL-051]",
      "### `WeaponMatch`",
      [
        "Damage types, groups and traits match the weapon's base statistics or any of its modes",
      ],
    ],
    ["[MODEL-051]", "### `ArmorMatch`", ["only armor that can be taken off"]],
    [
      "[MODEL-051]",
      "### `ArmorMatch`",
      [
        "| `categories`",
        "Empty matches armor of every category, a flight suit included",
        "an effect that needs armor worn lists light, medium and heavy",
        "[names the worn state](#gear-terms)",
        "#ruling-042",
      ],
    ],
    [
      "[MODEL-051]",
      "### `ArmorMatch`",
      [
        "| `removable`",
        "A flight suit can be taken off, so it matches unless `categories` leaves it out",
        "#ruling-041",
      ],
    ],
    [
      "[MODEL-059]",
      "### Changes to items",
      [
        "Armor Ace needs light, medium or heavy armor, so both matches list those categories",
        "A flight suit is none of these, worn alone or over a Plated Vesk's scales, so it never gains bulwark",
        "The second match also asks for `removable` armor",
        "#ruling-041",
        "#ruling-042",
      ],
    ],
    [
      "[MODEL-062]",
      "### `Selector.key`",
      [
        "Wearing armor means light, medium or heavy armor",
        "decides only whether other effects and rules that ask for it apply",
        "own statistics (check penalty, Speed penalty), traits and installed upgrades always apply while it is worn, whatever its category",
        "a rescue suit",
      ],
    ],
    [
      "[MODEL-052]",
      "### `Selector.key`",
      [
        "A character is unarmored when no armor counts for AC, or when the armor that counts for AC is in the unarmored category, such as a flight suit",
        "`SELECTOR_TARGET_UNARMORED` modifiers apply in both cases",
        "A flight suit worn over armor that counts for AC, such as a Plated Vesk's scales, leaves the character armored",
        "#ruling-042",
      ],
    ],
    [
      "[MODEL-062]",
      "### `Term.value`",
      [
        "| `TERM_KIND_ARMOR_CATEGORY`",
        "the category of the armor that counts for AC, and `ARMOR_CATEGORY_UNARMORED` when none does",
      ],
    ],
    [
      "[MODEL-062]",
      "### Gear terms",
      [
        "An effect that needs the character to be wearing armor",
        "`ARMOR_CATEGORY_LIGHT`, `ARMOR_CATEGORY_MEDIUM` and `ARMOR_CATEGORY_HEAVY`",
        "and names `states: [ITEM_STATE_WORN]`",
        "Without `categories` a flight suit matches too",
        "without `states` so does armor that is only carried",
      ],
    ],
    [
      "[MODEL-058]",
      "### Granted slots",
      [
        "the armor that counts for AC, a flight suit included when it is that armor",
      ],
    ],
    [
      "[MODEL-058]",
      "### Granted slots",
      [
        "The `when` of a `GrantSlot` can't read gear, whatever its activation",
        "(#effects-that-cant-read-gear)",
      ],
    ],
    [
      "[MODEL-060]",
      "### Effects that can't read gear",
      [
        "settled before it is known what the character wears, wields or holds.",
        "it has no `TERM_KIND_GEAR` or `TERM_KIND_ARMOR_CATEGORY` term and no `REF_KIND_FREE_HANDS`",
        "These effects are a `GrantEntity`, a `GrantFeatSlot`, a `GrantFeatPool`, `AttributeBoosts`, a `GrantSanctification`, a `MirrorProficiency`, a `SetSize`, a `WeaponFamiliarity`, an `ArmorFamiliarity`, a `GrantSlot`, a `GrantHands`, a `ModifyItem` with `grade`, a `ChoiceSet` and a `GrantLanguage` with `choiceCount`",
        "a limit of the model, not of the rules",
      ],
    ],
    [
      "[MODEL-060]",
      "### Effects that can't read gear",
      [
        "Of these only a `GrantSlot` and a `GrantHands` can have an `ACTIVATION_WHILE_*` value",
        "Telescope skips any other that has one ([T BUILD-037](https://github.com/goodmustache/telescope/blob/main/docs/specs/builder.md)), except a choice on an item the character buys or finds, which opens anyway ([T BUILD-035](https://github.com/goodmustache/telescope/blob/main/docs/specs/builder.md))",
        "Skipping a `ModifyItem` with `grade` is [T BUILD-048](https://github.com/goodmustache/telescope/blob/main/docs/specs/builder.md) instead",
        "On an item the character buys or finds, Telescope also skips a `GrantEntity`, a `GrantFeatSlot`, a `GrantFeatPool`, `AttributeBoosts`, a `GrantSanctification`, a `MirrorProficiency`, a `SetSize`, a `WeaponFamiliarity` and an `ArmorFamiliarity`, whatever their activation",
        "an item's `GrantEntity`, `GrantFeatSlot` or `ChoiceSet` whose text calls what it gives temporary is text only until Telescope supports it",
      ],
    ],
    [
      "[MODEL-059]",
      "### Changes to items",
      [
        "The effect is passive or toggled",
        "Telescope skips one that applies only while its item is in some state ([T BUILD-048](https://github.com/goodmustache/telescope/blob/main/docs/specs/builder.md))",
        "the schema doesn't check it",
        "Duo-Enhancers",
        "for damage dice and tracking only",
        "a limit of the model, not of the rules",
      ],
    ],
    [
      "[MODEL-055]",
      "### Item fields",
      [
        "`upgradesApplyTo`",
        "An item with the invested trait lends its upgrades only while it is invested and worn, held, wielded or implanted",
        "https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-021",
      ],
    ],
    [
      "[MODEL-039]",
      "## Choice scope",
      [
        "`GrantEntity.ignorePrerequisites`",
        "a grant of a named feat that prints no waiver",
        "a feat picked from a granted choice, or gained through an archetype feat",
        "only when the entry waives it",
        "https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-066",
      ],
    ],
    [
      "[MODEL-062]",
      "## Core formulas",
      [
        "capped by the `dexCap` of the armor that counts for AC",
        "`ARMOR_CATEGORY_UNARMORED` when no armor counts",
        "`SELECTOR_TARGET_UNARMORED` modifiers count only while the character is unarmored",
      ],
    ],
    [
      "[MODEL-051]",
      "### `ItemMatch`",
      [
        "A Bulk bound compares the Bulk the item prints",
        "whatever size it is made for and without the 1 Bulk armor adds when carried",
      ],
    ],
    [
      "[MODEL-052]",
      "### `Selector.key`",
      ["`SELECTOR_TARGET_STRIKE_DAMAGE` doesn't reach area attacks"],
    ],
    [
      "[MODEL-052]",
      "### `Selector.key`",
      [
        "An operative is expert in martial guns, but a Striker is only trained in them and stays expert in simple guns",
      ],
    ],
    [
      "[MODEL-052]",
      "### `Selector.key`",
      [
        "A modifier on `SELECTOR_TARGET_UNARMED` applies to both the attack and the damage of unarmed Strikes",
      ],
    ],
    [
      "[MODEL-053]",
      "### Weapon modes and launchers",
      ["When a weapon has no mode left, its base statistics apply."],
    ],
    [
      "[MODEL-053]",
      "### Weapon modes and launchers",
      ["A weapon or mode with `area` makes only that area attack"],
    ],
    [
      "[MODEL-053]",
      "### Weapon modes and launchers",
      [
        "adds none when another mode already gives a Strike with the same damage",
      ],
    ],
    [
      "[MODEL-053]",
      "### Weapon modes and launchers",
      [
        "A grenade is a simple weapon with `area`",
        "An item is a grenade when it has the `grenade` trait.",
      ],
    ],
    [
      "[MODEL-053]",
      "### Weapon modes and launchers",
      ["makes no Strike and no area attack without a grenade"],
    ],
    [
      "[MODEL-053]",
      "### Areas",
      [
        "A grenade fired from a launcher uses the launcher's range, tracking bonus and number of actions. Its area, damage, traits and other effects are the grenade's",
      ],
    ],
    [
      "[MODEL-054]",
      "### Variants",
      ["each replace the item's own when set, whole and not field by field"],
    ],
    [
      "[MODEL-054]",
      "### Variants",
      ["Unset, or an empty list, keeps the item's"],
    ],
    [
      "[MODEL-054]",
      "### Variants",
      [
        "The same id in two grades, or in a grade and the item, means the same slot or part, so what is installed there stays",
      ],
    ],
    [
      "[MODEL-054]",
      "### Armor and shields",
      ["a shield has no upgrade slots at any grade"],
    ],
    [
      "[MODEL-056]",
      "### Slots",
      [
        "A shield has no such slot at any grade; a weapon built into a shield has its own",
      ],
    ],
    [
      "[MODEL-056]",
      "### Slots",
      [
        "`capacityBulk` with the size the container is made for, `ignoredBulk` with the character's. A slot in the body isn't made for a size and keeps both printed numbers",
      ],
    ],
    [
      "[MODEL-056]",
      "### Slots",
      [
        "A slot whose printed `ignoredBulk` equals its whole printed `capacityBulk` is an extradimensional space",
        "its content counts only toward its own capacity",
        "its slot sets neither `ignoredBulk` nor `bulkIncluded`",
      ],
    ],
    [
      "[MODEL-056]",
      "### Slots",
      ["it takes what a host of this `ItemKind` takes"],
    ],
    [
      "[MODEL-057]",
      "### Item grants",
      ["it is the first one in application order"],
    ],
    [
      "[MODEL-057]",
      "### Item grants",
      [
        "granted copies with the same item, grade and configured choices are one item",
      ],
    ],
    [
      "[MODEL-057]",
      "### Item grants",
      [
        "only the first instance of a repeatable feat gives its item for free, and only an item of level 1 or lower",
      ],
    ],
    [
      "[MODEL-057]",
      "### Item grants",
      ["`state`", "wielded for an unarmed attack, which takes no hand"],
    ],
    [
      "[MODEL-057]",
      "### Item grants",
      ["`ITEM_STATE_WIELDED`", "An unarmed attack takes no hand"],
    ],
    [
      "[MODEL-057]",
      "### Item choices",
      ["a pick of one stands and is flagged as unverified"],
    ],
    [
      "[MODEL-057]",
      "### Item choices",
      ["A filter that names a `rarity` still limits the picks to it"],
    ],
    [
      "[MODEL-058]",
      "### Granted slots",
      [
        "A granted slot replaces an earlier slot of the same target with the same `Slot.id`, and what is in that slot stays there.",
      ],
    ],
    [
      "[MODEL-058]",
      "### Granted slots",
      [
        "An item that fits only one slot kind goes into a granted slot of that kind as into any other",
      ],
    ],
    [
      "[MODEL-059]",
      "### Changes to items",
      [
        "what they add is added up, and of several that replace the same value the last one wins",
      ],
    ],
    [
      "[MODEL-059]",
      "### Changes to items",
      [
        "matched for each Strike and each mode",
        "reaches a thrown analog weapon only when it is thrown",
        "changes only that mode",
      ],
    ],
    [
      "[MODEL-059]",
      "### Changes to items",
      [
        "`when` reads play state is situational",
        "lines that name the condition",
        "as a note",
      ],
    ],
    [
      "[MODEL-059]",
      "### Changes to items",
      [
        "On a granted item it changes the statistics, never which `effects`, `slots`, `builtIn` or `traits` the item has",
        "A bought item takes everything from the new grade.",
        "a grade recorded there for it wins over the change",
      ],
    ],
    [
      "[MODEL-059]",
      "### Changes to items",
      [
        "Its name is the effect's `label`, or the entity's name when that is unset",
      ],
    ],
    [
      "[MODEL-060]",
      "### What a character can do with gear",
      ["A weapon moves one category at most"],
    ],
    [
      "[MODEL-060]",
      "### What a character can do with gear",
      ["so a Tiny ancestry stays Tiny"],
    ],
    [
      "[MODEL-060]",
      "### What a character can do with gear",
      ["for the check penalty, the Speed penalty and the ponderous trait"],
    ],
    [
      "[MODEL-060]",
      "### What a character can do with gear",
      ["to a minimum of 1"],
    ],
    [
      "[MODEL-060]",
      "### What a character can do with gear",
      [
        "The Striker operative is expert in simple guns and trained in martial guns",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "`ACTIVATION_PASSIVE`",
        "An item's passive effects apply in every state but `ITEM_STATE_ELSEWHERE`.",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      ["only a passive effect can meet a prerequisite"],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      ["`ACTIVATION_WHILE_HELD`", "While the item is held or wielded."],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "`ACTIVATION_WHILE_EQUIPPED`",
        "While the item is worn, held, wielded, carried or implanted.",
      ],
    ],
    ["[MODEL-062]", "### Activations", ["`invested` is a flag, not a state"]],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "| `ACTIVATION_PASSIVE`",
        "A stowed item's apply too, except in an extradimensional space of an item.",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "| `ACTIVATION_TOGGLED`",
        "An item's not while it is stowed or at `ITEM_STATE_ELSEWHERE`",
        "one of an item with the invested trait only while the item is also invested and is worn, held, wielded or implanted",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "| `ACTIVATION_PASSIVE`",
        "On an item with the invested trait, only for a benefit that needs no investiture (below).",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "Data uses `ACTIVATION_WHILE_INVESTED` for each benefit that needs the item invested, except a toggled one, which uses `ACTIVATION_TOGGLED`",
        "The mundane benefits of such an item need no investiture",
        "their effects have `ACTIVATION_PASSIVE` or another `ACTIVATION_WHILE_*` value, and apply as the table says, whether or not the item is invested",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "The book's general rule asks for the item to be worn",
        "this project reads held, wielded and implanted the same way",
        "#ruling-021",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "whose printed usage is worn or held has a [gear term](#gear-terms) for that usage in the `when` of its `ACTIVATION_WHILE_INVESTED` and `ACTIVATION_TOGGLED` effects, except in an [effect whose `when` can't read gear](#effects-that-cant-read-gear), of which only a `GrantSlot` or a `GrantHands` can have an `ACTIVATION_WHILE_*` value",
        "For a printed usage of held in 1 hand, or of held without a number of hands, the term lists `ITEM_STATE_HELD` and `ITEM_STATE_WIELDED`",
        "For held in 2 hands, it lists `ITEM_STATE_WIELDED` alone",
        "the player judges",
        "the manipulate trait",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "Only its passive effects apply, and not even those at any depth in an [extradimensional space](#slots) of an item",
      ],
    ],
    [
      "[MODEL-054]",
      "### Toggles",
      [
        "unique within one `effects` list",
        "the same toggle id in two of them is the same toggle",
      ],
    ],
    [
      "[MODEL-062]",
      "### `Term.value`",
      [
        "| `TERM_KIND_TOGGLE_ACTIVE`",
        "true while that toggle is on, whether or not the toggled effect applies",
      ],
    ],
    [
      "[MODEL-057]",
      "### Item grants",
      [
        "| `invested`",
        "Stays set until the player clears it",
        "by the book an item loses its investiture when it is removed, except where its rules say otherwise, as for an aeon stone or an item in virtual storage",
      ],
    ],
    [
      "[MODEL-056]",
      "### Slots",
      [
        "a null space chamber, a null-space holster or an extradimensional cavity",
        "although other holsters have no `SLOT_KIND_STORAGE` slot",
      ],
    ],
    [
      "[MODEL-056]",
      "### Slots",
      [
        "By the book, an extradimensional space inside another one stops working",
        "the builder doesn't check this",
        "in an extradimensional space of the body",
        "#ruling-050",
        "#ruling-021",
      ],
    ],
    [
      "[MODEL-054]",
      "### Armor and shields",
      [
        "| `ArmorStats.strengthRequirement`",
        "gives no check penalty and its Speed penalty is 5 feet less",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      ["| `ACTIVATION_WHILE_EQUIPPED`", "Not while it is stowed."],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "one that is only carried, with no container",
        "The book's rules for carrying items know only held, worn and stowed ones, so carried with no container is this schema's own state",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "| `ACTIVATION_WHILE_INVESTED`",
        "is worn, held, wielded or implanted. Not while it is only carried or stowed.",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "in a slot of kind `SLOT_KIND_STORAGE`, of an item or of the body, or in, installed in or built into a stowed item",
        "stays `ITEM_STATE_CARRIED`",
        "What is in, installed in or built into an item at `ITEM_STATE_ELSEWHERE`, at any depth, is elsewhere too and not stowed, so none of its effects apply.",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "An item that is still marked `invested` counts toward `ProgressionBody.investedLimit` in any state, so while it is stowed or elsewhere too.",
      ],
    ],
    [
      "[MODEL-062]",
      "### Item grants",
      [
        "| `ITEM_STATE_CARRIED`",
        "On the character, but not worn, held, wielded or implanted, whether or not it is stowed in a storage slot",
        "or a granted weapon that isn't manifested. It takes no hand and makes no Strike.",
      ],
    ],
    [
      "[MODEL-054]",
      "### Toggles",
      [
        "A toggle's id is `Effect.toggleId`",
        "set exactly when `activation` is `ACTIVATION_TOGGLED`",
        "unique within one `effects` list",
        "the same toggle id in two of them is the same toggle",
      ],
    ],
    ...["ArmorStats.checkPenalty", "ArmorStats.speedPenalty"].map(
      (field): [string, string, string[]] => [
        "[MODEL-054]",
        "### Armor and shields",
        [
          `| \`${field}\``,
          "as a positive number, before the Strength threshold and other changes",
        ],
      ],
    ),
    [
      "[MODEL-054]",
      "### Armor and shields",
      [
        "| `ShieldStats.speedPenalty`",
        "the printed penalty as a positive number, before other changes.",
      ],
    ],
    [
      "[MODEL-062]",
      "### Gear terms",
      ["With `states` empty, every state but `ITEM_STATE_ELSEWHERE` counts."],
    ],
    [
      "[MODEL-062]",
      "### Gear terms",
      [
        "a gear term or `TERM_KIND_ARMOR_CATEGORY`, or reads `REF_KIND_FREE_HANDS`",
        "unless another part of the prerequisite is enough to fail it",
        "#ruling-060",
      ],
    ],
    [
      "[MODEL-062]",
      "### Gear terms",
      [
        "A passive effect reads the size and hands",
        "from before its own place in the order",
        "prerequisites and later stages read the final ones",
      ],
    ],
    [
      "[MODEL-051]",
      "### `ItemMatch`",
      [
        "| `gradeAtMostHost`",
        "It doesn't match when the item or its host has no grade",
      ],
    ],
    [
      "[MODEL-054]",
      "### Variants",
      [
        "An item whose grade isn't given has the lowest its `variants` list",
        "else its `baseGrade`, when set",
        "else `ITEM_GRADE_COMMERCIAL` for a weapon, armor or shield, and none for any other item",
      ],
    ],
    [
      "[MODEL-055]",
      "### Built-in parts",
      ["| `id`", "unique within its `builtIn` list"],
    ],
    [
      "[MODEL-055]",
      "### Built-in parts",
      ["| `grade`", "Unset means the item's default grade"],
    ],
    ["[MODEL-056]", "### Slots", ["| `id`", "unique within its `slots` list"]],
    [
      "[MODEL-057]",
      "### Item grants",
      ["| `grade`", "Unset means the item's default grade"],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "one that depends on the character's gear",
        "an item the character file replaces",
        "a grade variant with its own effects",
        "an item that is `ITEM_STATE_ELSEWHERE` or on a companion",
        "behind a gear term, `TERM_KIND_ARMOR_CATEGORY` or `REF_KIND_FREE_HANDS`",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "one whose own text says it can't be used to meet a prerequisite, or calls what it gives temporary",
        "which is entered with `ACTIVATION_WHILE_EQUIPPED`, not `ACTIVATION_PASSIVE`, and without `temporary`, when its kind [can have that value](#effects-that-cant-read-gear)",
        "No `ACTIVATION_WHILE_*` effect meets a prerequisite",
      ],
    ],
    [
      "[MODEL-062]",
      "### Activations",
      [
        "An effect of anything but an item can have [`temporary`](#temporary-gains-and-daily-choices), and then meets a prerequisite only as its limit allows",
        "What an item gives meets one only as that limit allows too when a temporary gain grants the item",
      ],
    ],
    [
      "[MODEL-062]",
      "### `Ref`",
      [
        "| `REF_KIND_TRACKING`",
        "`choiceId` names a `ChoiceSet` of the same entity",
        "the weapon picked there",
        "Unset, it reads the attack's weapon",
      ],
    ],
    [
      "[MODEL-062]",
      "### `Ref`",
      ["| `REF_KIND_RESILIENCE`", "the armor that counts for AC"],
    ],
    [
      "[MODEL-053]",
      "### Areas",
      ["| `size`", "It excludes `sizeFromReach`, for every shape"],
    ],
    [
      "[MODEL-054]",
      "### Variants",
      ["lists every grade", "the lowest included, each grade once"],
    ],
    [
      "[MODEL-054]",
      "### Armor and shields",
      [
        "| `ShieldStats.hp`",
        "Unset when the shield's entry prints no Hit Points",
        "whether or not it is implanted",
      ],
    ],
    [
      "[MODEL-054]",
      "### Armor and shields",
      ["A shield implanted in the body can be raised and takes no hand"],
    ],
    ["[MODEL-054]", "### Armor and shields", ["A price of 0 is normally free"]],
    [
      "[MODEL-056]",
      "### Armor and shields",
      [
        "a shield has no upgrade slots at any grade",
        "`upgradeSlots` above 0 in the item's `weapon` or `armor`",
      ],
    ],
    [
      "[MODEL-055]",
      "### Item fields",
      [
        "`installHost` and a slot's `accepts`",
        "before any `ModifyItem`",
        "still fits after removing the trait its host needs",
      ],
    ],
    [
      "[MODEL-055]",
      "### Item fields",
      [
        "among the items `upgradesApplyTo` matches",
        "an unarmed attack counts as a melee weapon in the brawling group with light Bulk",
      ],
    ],
    ["[MODEL-055]", "### Item fields", ["any other item counts as itself"]],
    [
      "[MODEL-055]",
      "### Item fields",
      ["needs neither a category nor `includeUnarmed` to match the attack"],
    ],
    [
      "[MODEL-055]",
      "### Item fields",
      [
        "a match for ranged weapons never matches it",
        "even when the attack itself is ranged",
      ],
    ],
    [
      "[MODEL-055]",
      "### Item fields",
      ["Its damage types and traits are its own"],
    ],
    [
      "[MODEL-055]",
      "### Item fields",
      [
        "`WeaponMatch.hands` reads the hands the attack itself prints",
        "although wielding it takes no hand",
      ],
    ],
    [
      "[MODEL-057]",
      "### Item grants",
      [
        "What is in or installed in an item at `ITEM_STATE_ELSEWHERE` is elsewhere too, whatever the slot.",
        "it has the state of that host",
        "A weapon installed in an item can attack while that item is worn or wielded, but not while it is only held",
        "One in a slot with `wieldHands` can attack only while it is deployed and so wielded itself, even when its host is only held",
      ],
    ],
    [
      "[MODEL-059]",
      "### Changes to items",
      ["| `area`", "only its `shape` and `size` are read on a launcher"],
    ],
    [
      "[MODEL-059]",
      "### Changes to items",
      [
        "| `area`",
        "A cone or line starts from the character, and its `size` replaces the launcher's range",
        "a burst is placed within that range",
      ],
    ],
  ])("%s docs/model.md states, in %s, %j", (_id, heading, tokens) => {
    const section = heading.startsWith("### ") ? docSubsection : docSection;
    expectLine(section(readDoc("model.md"), heading), tokens);
  });

  it.each<[string, string[]]>([
    [
      "[MODEL-051]",
      ["damage types, groups and traits match the base statistics or any mode"],
    ],
    [
      "[MODEL-051]",
      [
        "`grade_at_most_host` doesn't match when the item or its host has no grade",
      ],
    ],
    [
      "[MODEL-054]",
      [
        "an item whose grade isn't given has the lowest one listed",
        "else its `base_grade`, when set",
        "else commercial for a weapon, armor or shield, and none for any other item",
      ],
    ],
    [
      "[MODEL-054]",
      [
        "A toggle's id is `Effect.toggle_id`",
        "unique within one `effects` list",
        "is the same toggle, so it stays on when the grade changes",
        "`ArmorStats.check_penalty` and `ArmorStats.speed_penalty` hold the printed penalty as a positive number, before the Strength threshold and other changes",
        "`ShieldStats.speed_penalty` holds it before other changes",
      ],
    ],
    [
      "[MODEL-054]",
      [
        "`ArmorStats.strength_requirement` is the Strength modifier at which armor gives no check penalty and its Speed penalty is 5 feet less",
      ],
    ],
    [
      "[MODEL-056]",
      [
        "a null-space holster has such a slot, although other holsters have no `SLOT_KIND_STORAGE` slot",
        "By the book, an extradimensional space inside another one stops working; the builder doesn't check this",
      ],
    ],
    [
      "[MODEL-057]",
      [
        "`invested` says it is invested, and stays set until the player clears it",
        "except where its rules say otherwise, as for an aeon stone or an item in virtual storage",
      ],
    ],
    [
      "[MODEL-070]",
      [
        "The effect has the `TERM_KIND_GEAR` term for its item's printed usage like any other (MODEL-062), and the term's `states` include `ITEM_STATE_CARRIED`",
      ],
    ],
    [
      "[MODEL-072]",
      [
        "No open language pick, and no choice with a `filter`, whatever its kind, offers or accepts a language with `printedIn`",
      ],
    ],
    [
      "[MODEL-062]",
      [
        "`ACTIVATION_TOGGLED` effects apply while the toggle is on, but an item's not while it is stowed or at `ITEM_STATE_ELSEWHERE`",
        "Those of an item with the invested trait also need it invested and worn, held, wielded or implanted",
        "whose printed usage is worn or held has a `TERM_KIND_GEAR` term for that usage in the `when` of its `ACTIVATION_WHILE_INVESTED` and `ACTIVATION_TOGGLED` effects, except in an effect whose `when` can't read gear (MODEL-060)",
        "For held in 1 hand, or held without a number, the term lists `ITEM_STATE_HELD` and `ITEM_STATE_WIELDED`",
        "For held in 2 hands, it lists `ITEM_STATE_WIELDED` alone",
        "What a bought or found item gives meets no prerequisite",
        "an effect whose own text says it can't, or calls what it gives temporary: `ACTIVATION_WHILE_EQUIPPED` without `temporary`, if its kind can have that value (MODEL-060)",
        "What a temporary gain gives, a granted item's effects included, meets a prerequisite only as its limit allows (MODEL-068)",
        "the book's general rule says only worn",
        "Each benefit that needs the item invested is `ACTIVATION_WHILE_INVESTED`, or `ACTIVATION_TOGGLED` when it has a toggle",
        "`TERM_KIND_TOGGLE_ACTIVE` holds while the toggle it names is on, whether or not the toggled effect applies",
        "Its state stays `ITEM_STATE_CARRIED`, and gear terms read it as such",
      ],
    ],
    [
      "[MODEL-062]",
      [
        "an invested item that is only carried gives no such effect",
        "or in, installed in or built into a stowed item",
        "only its `ACTIVATION_PASSIVE` effects apply, and at any depth in an extradimensional space of an item (MODEL-056) not even those",
        "What is in, installed in or built into an item at `ITEM_STATE_ELSEWHERE`, at any depth, is elsewhere too and not stowed, so none of its effects apply.",
        "An item that is still marked `invested` counts toward `invested_limit` in any state, so while it is stowed or elsewhere too.",
      ],
    ],
    ["[MODEL-055]", ["each with ids unique within its list"]],
    ["[MODEL-056]", ["`item_body.shield_upgrade_slot`"]],
    ["[MODEL-056]", ["an `id` unique within its list"]],
    ["[MODEL-057]", ["`grade` is its grade (unset, the default of MODEL-054)"]],
    [
      "[MODEL-057]",
      [
        "`ITEM_STATE_ELSEWHERE` means it is owned but not on the character",
        "In or installed in an item at `ITEM_STATE_ELSEWHERE`, whatever the slot: elsewhere too.",
      ],
    ],
    [
      "[MODEL-062]",
      [
        "an effect that depends on the character's gear",
        "an item the character file replaces",
        "a grade variant with its own effects",
        "an item that is `ITEM_STATE_ELSEWHERE` or on a companion",
        "an effect whose own text says it can't",
        "no `ACTIVATION_WHILE_*` effect meets one",
      ],
    ],
    ["[MODEL-057]", ["wielded for an unarmed attack, which takes no hand"]],
    [
      "[MODEL-051]",
      [
        "An `ArmorMatch` without `categories` matches armor of every category, a flight suit included",
        "an effect that needs armor worn lists light, medium and heavy",
        "its gear term names `states: [ITEM_STATE_WORN]`",
      ],
    ],
    [
      "[MODEL-059]",
      [
        "needs light, medium or heavy armor, so both of its matches list those categories",
        "A flight suit is none of these, worn alone or over a Plated Vesk's scales, so it never gains bulwark",
        "the match that gives the trait also asks for `removable` armor",
      ],
    ],
    [
      "[MODEL-062]",
      [
        "decides only whether other effects and rules that ask for it apply",
        "own statistics (check penalty, Speed penalty), traits and installed upgrades always apply while it is worn, whatever its category",
      ],
    ],
    [
      "[MODEL-052]",
      [
        "A modifier on `UNARMORED` applies to AC while the character is unarmored",
      ],
    ],
    [
      "[MODEL-058]",
      [
        "the armor that counts for AC, a flight suit included when it is that armor",
      ],
    ],
    [
      "[MODEL-062]",
      [
        "reads the category of the armor that counts for AC, and unarmored when none does",
        "A character is unarmored when no armor counts for AC, or when the armor that counts for AC is in the unarmored category, such as a flight suit",
        "leaves the character armored",
      ],
    ],
    [
      "[MODEL-059]",
      [
        "matched for each Strike and each mode",
        "reads play state is situational",
      ],
    ],
    [
      "[MODEL-062]",
      [
        "`ACTIVATION_PASSIVE`",
        "`invested` is a flag",
        "from before its own place in the order",
      ],
    ],
    [
      "[MODEL-051]",
      ["a negative `hands`, `max_level` or `max_price` is rejected"],
    ],
    [
      "[MODEL-053]",
      [
        "`area_stats.one_size`",
        "an area's `size` and `actions` and a launcher's `actions` are at least 1",
        "a mode's `range`, `magazine` and `expend` aren't negative",
      ],
    ],
    [
      "[MODEL-054]",
      [
        "each grade once (`item_body.variant_grades_unique`)",
        "unlike 0, which is normally free",
        "neither of them negative",
        "an unset `hp` means its entry prints no Hit Points",
        "whether or not it is implanted",
      ],
    ],
    [
      "[MODEL-055]",
      [
        "`tracking`, `resilient`",
        "read the base item, before any `ModifyItem`",
        "an unarmed attack among them as a melee weapon in the brawling group with light Bulk",
        "and any other item as itself",
        "needs neither a category nor `include_unarmed` to match such an attack",
        "a match for ranged weapons never matches it, even when the attack itself is ranged",
        "its damage types and traits are its own",
        "`hands` reads the hands the attack itself prints, although wielding it takes no hand",
        "`unit_size` and an exemption's `copies` are at least 1",
      ],
    ],
    [
      "[MODEL-056]",
      [
        "`upgrade_slots` above 0 in its weapon or armor statistics",
        "`count` and `max_items` are at least 1",
        "`wield_hands` isn't negative",
      ],
    ],
    [
      "[MODEL-057]",
      [
        "A weapon installed in an item can attack while that item is worn or wielded, but not while it is only held",
        "One in a slot with `wield_hands` can attack only while it is deployed and so wielded itself, even when its host is only held",
      ],
    ],
    [
      "[MODEL-059]",
      [
        "only the `shape` and `size` are read",
        "a cone or line starts from the character, and its `size` replaces the launcher's range",
        "a burst is placed within that range",
        "`die`, `die_steps` and `dice` are at least 1",
        "`dex_cap`, `check_penalty`, `speed_penalty` and `cover_ac_bonus` aren't negative",
      ],
    ],
    ["[MODEL-060]", ["`reduce_worn_bulk`, never negative,"]],
    [
      "[MODEL-055]",
      [
        "an item with the invested trait lends its upgrades only while it is invested and worn, held, wielded or implanted",
      ],
    ],
    [
      "[MODEL-059]",
      [
        "The effect is passive or toggled: Telescope skips one that applies only while its item is in some state",
      ],
    ],
    [
      "[MODEL-039]",
      [
        "It is set where the entry waives them, and for a grant of a named feat that prints no waiver",
        "a feat picked from a granted choice, or gained through an archetype feat, has it only when the entry waives it",
      ],
    ],
    ["[MODEL-053]", ["An item is a grenade when it has the `grenade` trait."]],
    [
      "[MODEL-058]",
      [
        "An effect whose `when` can't read gear has no `TERM_KIND_GEAR` or `TERM_KIND_ARMOR_CATEGORY` term and no `REF_KIND_FREE_HANDS`",
      ],
    ],
    [
      "[MODEL-060]",
      [
        "The `when` of the effects listed in docs/model.md, \"Effects that can't read gear\", can't read gear, whatever its activation (MODEL-058)",
        "Of them only `GrantSlot` and `GrantHands` can have an `ACTIVATION_WHILE_*` value",
      ],
    ],
    [
      "[MODEL-062]",
      [
        "the weapon picked in the choice `choice_id` names",
        "the armor that counts for AC",
      ],
    ],
    [
      "[MODEL-023]",
      [
        "Unset means Charisma on an innate entry",
        "unset means daily",
        "It is not a `Resource`",
      ],
    ],
    ["[MODEL-064]", ["A `GrantEntity` of a spell puts it in no entry"]],
    [
      "[MODEL-063]",
      [
        "the traits and the progression keep their rules names",
        "the other entities have made-up names",
      ],
    ],
  ])("%s the requirement states %j", (id, tokens) => {
    expectTokens(requirement(id.slice(1, -1)), tokens);
  });
});

describe("spell grants, spellcasting changes and spell filters (MODEL-023, MODEL-064 to MODEL-066)", () => {
  const fields = async (message: string, from = 1) =>
    (await messageSchema(message)).fields
      .filter((f) => f.number >= from)
      .map((f) => `${f.name} = ${f.number}`);
  const spellId = "spell.example-spark";
  const note = { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Example Chant." };
  const entry = { classEntry: true };
  const constant = (value: number) => ({ constant: value });
  const spells = (extra: Obj): Obj => ({ kind: "ENTITY_KIND_SPELL", ...extra });
  const feats = (extra: Obj): Obj => ({ kind: "ENTITY_KIND_FEAT", ...extra });
  const innate = { kind: "SPELLCASTING_KIND_INNATE" };
  const ids = { entryIds: ["example-casting"] };

  it.each([
    ["MODEL-064", "grant-spells"],
    ["MODEL-064", "grant-spells-deity"],
    ["MODEL-064", "grant-spells-replace"],
    ["MODEL-023", "grant-spellcasting-tradition-choice"],
    ["MODEL-065", "modify-spellcasting-ids"],
    ["MODEL-065", "modify-spellcasting-kind"],
    ["MODEL-066", "choice-set-spell-filter"],
    ["MODEL-066", "choice-set-any-of"],
    ["MODEL-066", "choice-set-not-tradition-of"],
  ])("[%s] %s is valid", async (_id, name) => {
    await validEffectFixture(name);
  });

  it("[MODEL-064] [MODEL-065] [MODEL-066] the messages have their published names and numbers", async () => {
    const published: Record<string, string[]> = {
      SpellcastingRef: ["entry_id = 1", "class_entry = 2"],
      SpellGrant: ["spell_id = 1", "rank = 2", "remove_traits = 3", "note = 4"],
      GrantSpells: [
        "entry = 1",
        "spells = 2",
        "choice_ids = 3",
        "deity_spells = 4",
        "slots = 5",
        "signature = 6",
        "on_spell_list = 7",
        "cached = 8",
        "replaces_choice = 9",
      ],
      SpellcastingMatch: [
        "entry_ids = 1",
        "kind = 2",
        "feat_category = 3",
        "feat_traits = 4",
      ],
      ModifySpellcasting: [
        "match = 1",
        "tradition_id = 2",
        "tradition_choice = 3",
        "class_statistics = 4",
      ],
      SpellFilter: [
        "cantrip = 1",
        "tradition_of = 2",
        "tradition_choice = 3",
        "picked_in = 4",
        "pick_rank = 5",
      ],
    };
    for (const [message, want] of Object.entries(published))
      expect(await fields(message), message).toEqual(want);
    expect(await fields("GrantSpellcasting", 8)).toEqual([
      "tradition_choice = 8",
      "recharge = 9",
    ]);
    expect(await fields("Effect", 35)).toEqual([
      "grant_spells = 35",
      "modify_spellcasting = 36",
      "grant_access = 37",
    ]);
    expect(await fields("ChoiceFilter", 12)).toEqual([
      "spell = 12",
      "any_of = 13",
      "not_tradition_of = 14",
      "prerequisite_skill_id = 15",
    ]);
  });

  it.each([
    ["SpellcastingRef", {}, "ref"],
    ["SpellcastingRef", { entryId: "Bad.Slug" }, "entry_id"],
    ["SpellcastingRef", { classEntry: false }, "class_entry"],
    ["SpellGrant", { spellId: "spark" }, "spell_id"],
    ["SpellGrant", { spellId, removeTraits: ["Bad"] }, "remove_traits[0]"],
    ["SpellGrant", {}, "spell_grant.unnamed_needs_note_and_rank"],
    ["SpellGrant", { note }, "spell_grant.unnamed_needs_note_and_rank"],
    ["SpellGrant", { rank: 1 }, "spell_grant.unnamed_needs_note_and_rank"],
    ["SpellGrant", { spellId, rank: 0 }, "rank"],
    ["SpellGrant", { spellId, rank: 11 }, "rank"],
    ["SpellGrant", { rank: 0, note }, "rank"],
    ["GrantSpells", { deitySpells: true }, "entry"],
    ["GrantSpells", { entry }, "grant_spells.adds_something"],
    [
      "GrantSpells",
      { entry, deitySpells: false, signature: true, replacesChoice: "old" },
      "grant_spells.adds_something",
    ],
    ["GrantSpells", { entry, choiceIds: ["Bad.Slug"] }, "choice_ids[0]"],
    [
      "GrantSpells",
      { entry, deitySpells: true, replacesChoice: "Bad.Slug" },
      "replaces_choice",
    ],
  ] as [string, Obj, string][])(
    "[MODEL-064] %s %j fails on %s",
    expectOneViolation,
  );

  const slots = (rank: number) => [{ rank, count: constant(1) }];
  const rankZero = "grant_spellcasting.rank_zero_needs_prepared";
  it.each([
    ["SpellSlots", { count: constant(1) }, "rank"],
    ["SpellSlots", { rank: -1, count: constant(1) }, "rank"],
    ["SpellSlots", { rank: 11, count: constant(1) }, "rank"],
    ["SpellSlots", { rank: 1 }, "count"],
    ["GrantSpellcasting", innate, "id"],
    ["GrantSpellcasting", { id: "example", slots: slots(0) }, "kind"],
    [
      "GrantSpellcasting",
      { id: "example", ...innate, slots: slots(0) },
      rankZero,
    ],
    [
      "GrantSpellcasting",
      {
        id: "example",
        kind: "SPELLCASTING_KIND_SPONTANEOUS",
        slots: [...slots(1), ...slots(0)],
      },
      rankZero,
    ],
    [
      "GrantSpellcasting",
      { id: "example", kind: "SPELLCASTING_KIND_FOCUS", slots: slots(0) },
      rankZero,
    ],
    [
      "GrantSpellcasting",
      { id: "example", ...innate, slots: [{ count: constant(1) }] },
      "rank",
    ],
    [
      "GrantSpellcasting",
      {
        id: "example",
        ...innate,
        traditionId: "tradition.example-arcane",
        traditionChoice: "example-tradition",
      },
      "grant_spellcasting.one_tradition",
    ],
    [
      "GrantSpellcasting",
      { id: "example", ...innate, traditionChoice: "Bad.Slug" },
      "tradition_choice",
    ],
    [
      "GrantSpellcasting",
      { id: "example", ...innate, recharge: "RECHARGE_UNSPECIFIED" },
      "recharge",
    ],
  ] as [string, Obj, string][])(
    "[MODEL-023] %s %j fails on %s",
    expectOneViolation,
  );

  it.each([
    ["SpellcastingMatch", {}, "spellcasting_match.ids_or_kind"],
    [
      "SpellcastingMatch",
      { ...ids, ...innate },
      "spellcasting_match.ids_or_kind",
    ],
    [
      "SpellcastingMatch",
      { ...ids, featCategory: "FEAT_CATEGORY_ANCESTRY" },
      "spellcasting_match.feat_fields_need_kind",
    ],
    [
      "SpellcastingMatch",
      { ...ids, featTraits: ["example-folk"] },
      "spellcasting_match.feat_fields_need_kind",
    ],
    [
      "SpellcastingMatch",
      { featCategory: "FEAT_CATEGORY_ANCESTRY" },
      "spellcasting_match.ids_or_kind",
    ],
    [
      "SpellcastingMatch",
      { featTraits: ["example-folk"] },
      "spellcasting_match.ids_or_kind",
    ],
    ["SpellcastingMatch", { entryIds: ["Bad.Slug"] }, "entry_ids[0]"],
    ["SpellcastingMatch", { ...innate, featTraits: ["Bad"] }, "feat_traits[0]"],
    ["SpellcastingMatch", { kind: "SPELLCASTING_KIND_UNSPECIFIED" }, "kind"],
    [
      "SpellcastingMatch",
      { ...innate, featCategory: "FEAT_CATEGORY_UNSPECIFIED" },
      "feat_category",
    ],
    ["ModifySpellcasting", { classStatistics: true }, "match"],
    ["ModifySpellcasting", { match: innate }, "change"],
    [
      "ModifySpellcasting",
      { match: innate, classStatistics: false },
      "class_statistics",
    ],
    [
      "ModifySpellcasting",
      { match: innate, traditionId: "arcane" },
      "tradition_id",
    ],
    [
      "ModifySpellcasting",
      { match: innate, traditionChoice: "Bad.Slug" },
      "tradition_choice",
    ],
  ] as [string, Obj, string][])(
    "[MODEL-065] %s %j fails on %s",
    expectOneViolation,
  );

  it.each([
    ["SpellFilter", { traditionChoice: "Bad.Slug" }, "tradition_choice"],
    [
      "ChoiceFilter",
      { spell: { cantrip: true } },
      "choice_filter.spell_needs_spell_kind",
    ],
    [
      "ChoiceFilter",
      feats({ spell: { cantrip: true } }),
      "choice_filter.spell_needs_spell_kind",
    ],
    [
      "ChoiceFilter",
      { notTraditionOf: entry },
      "choice_filter.not_tradition_of_needs_tradition_kind",
    ],
    [
      "ChoiceFilter",
      spells({ notTraditionOf: entry }),
      "choice_filter.not_tradition_of_needs_tradition_kind",
    ],
    [
      "ChoiceFilter",
      spells({ spell: { pickRank: true } }),
      "choice_filter.pick_rank_needs_max_level",
    ],
    [
      "ChoiceFilter",
      spells({ anyOf: [spells({ anyOf: [spells({})] })] }),
      "choice_filter.any_of_child",
    ],
    [
      "ChoiceFilter",
      spells({ anyOf: [spells({}), spells({ maxLevel: constant(2) })] }),
      "choice_filter.any_of_child",
    ],
    [
      "ChoiceFilter",
      spells({ anyOf: [spells({ matchesChoice: "example-spell" })] }),
      "choice_filter.any_of_child",
    ],
    [
      "ChoiceFilter",
      spells({
        anyOf: [spells({ maxLevel: constant(2), spell: { pickRank: true } })],
      }),
      "choice_filter.any_of_child",
    ],
    [
      "ChoiceFilter",
      spells({ anyOf: [spells({ spell: { pickedIn: entry } })] }),
      "choice_filter.any_of_child",
    ],
    [
      "ChoiceFilter",
      {
        kind: "ENTITY_KIND_ITEM",
        anyOf: [{ kind: "ENTITY_KIND_ITEM", owned: true }],
      },
      "choice_filter.any_of_child",
    ],
  ] as [string, Obj, string][])(
    "[MODEL-066] %s %j fails on %s",
    expectOneViolation,
  );

  it.each([
    ["MODEL-064", "SpellGrant", { spellId }],
    ["MODEL-064", "SpellGrant", { spellId, rank: 1 }],
    ["MODEL-064", "SpellGrant", { spellId, rank: 10 }],
    ["MODEL-064", "SpellGrant", { rank: 3, note }],
    ["MODEL-064", "GrantSpells", { entry, spells: [{ spellId }] }],
    ["MODEL-064", "GrantSpells", { entry, choiceIds: ["example-spell"] }],
    ["MODEL-064", "GrantSpells", { entry, deitySpells: true }],
    ["MODEL-064", "GrantSpells", { entry, slots: slots(0) }],
    ["MODEL-023", "SpellSlots", { rank: 10, count: constant(1) }],
    ["MODEL-023", "GrantSpellcasting", { id: "example", ...innate }],
    [
      "MODEL-023",
      "GrantSpellcasting",
      { id: "example", ...innate, slots: slots(1) },
    ],
    [
      "MODEL-023",
      "GrantSpellcasting",
      { id: "example", kind: "SPELLCASTING_KIND_PREPARED", slots: slots(0) },
    ],
    ["MODEL-065", "SpellcastingMatch", innate],
    [
      "MODEL-066",
      "ChoiceFilter",
      spells({
        anyOf: [spells({ spell: { cantrip: true, pickRank: false } })],
      }),
    ],
  ] as [string, string, Obj][])(
    "[%s] %s %j is valid",
    async (_id, message, value) => {
      expect(
        protovalidateViolations(await messageSchema(message), value),
      ).toEqual([]);
    },
  );
});

describe("temporary gains, access, stowed exceptions, armor groups, reprints, daily choices and repeatable feats (MODEL-068 to MODEL-077)", () => {
  const kinds: Record<string, Obj> = {
    grantEntity: { entityId: "feat.example-knack" },
    grantProficiency: {
      selector: {
        target: "SELECTOR_TARGET_SKILL",
        key: "skill.example-acrobatics",
      },
      rank: "PROFICIENCY_RANK_TRAINED",
    },
    choiceSet: {
      id: "example-choice",
      count: { constant: 1 },
      filter: { kind: "ENTITY_KIND_FEAT" },
    },
    grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_SKILL" },
    grantLanguage: { choiceCount: { constant: 1 } },
    modifier: {
      selector: { target: "SELECTOR_TARGET_AC" },
      bonusType: "BONUS_TYPE_STATUS",
      value: { constant: 1 },
    },
    grantAccess: { items: [{ itemIds: ["item.example-blaster"] }] },
  };
  const effect = (kind: string, extra: Obj) => ({
    activation: "ACTIVATION_PASSIVE",
    ...extra,
    [kind]: kinds[kind],
  });
  const violations = async (message: string, value: unknown) =>
    protovalidateViolations(await messageSchema(message), value);
  const numbers = async (name: string) =>
    Object.fromEntries(
      (await enumSchema(name)).values.map((v) => [v.name, v.number]),
    );
  const fieldNumber = async (message: string, name: string) =>
    (await messageSchema(message)).fields.find((f) => f.name === name)?.number;

  it.each([
    ["MODEL-068", "Effect", "temporary", 6],
    ["MODEL-069", "Effect", "grant_access", 37],
    ["MODEL-069", "GrantAccess", "items", 1],
    ["MODEL-070", "Effect", "while_stowed", 7],
    ["MODEL-070", "Slot", "contents_work", 12],
    ["MODEL-071", "Entity", "armor_group", 42],
    ["MODEL-071", "ArmorStats", "group_id", 11],
    ["MODEL-072", "Source", "reprints", 15],
    ["MODEL-072", "Provenance", "printed_in", 4],
    ["MODEL-073", "ChoiceFilter", "prerequisite_skill_id", 15],
    ["MODEL-074", "AttributeBoosts", "barred_ancestry_boosts", 5],
    ["MODEL-075", "Term", "lore_topic", 10],
    ["MODEL-076", "Effect", "remade_daily", 8],
    ["MODEL-077", "FeatBody", "max_times", 14],
  ] as const)("[%s] %s.%s is field %i", async (_id, message, name, number) => {
    expect(await fieldNumber(message, name)).toBe(number);
  });

  it("[MODEL-068] [MODEL-070] the two enums have exactly these values", async () => {
    expect(await numbers("TemporaryLimit")).toEqual({
      TEMPORARY_LIMIT_UNSPECIFIED: 0,
      TEMPORARY_LIMIT_PERMANENT_OPTIONS: 1,
      TEMPORARY_LIMIT_ANY_OPTION: 2,
    });
    expect(await numbers("SlotContents")).toEqual({
      SLOT_CONTENTS_UNSPECIFIED: 0,
      SLOT_CONTENTS_NOTHING: 1,
      SLOT_CONTENTS_CONSTANT_EFFECTS: 2,
      SLOT_CONTENTS_EVERYTHING: 3,
    });
  });

  it.each([
    [
      "MODEL-068",
      { temporary: "TEMPORARY_LIMIT_PERMANENT_OPTIONS" },
      "effect.temporary_kind",
      ["grantEntity", "grantProficiency", "choiceSet", "grantFeatSlot"],
    ],
    [
      "MODEL-076",
      { remadeDaily: true },
      "effect.remade_daily_kind",
      ["choiceSet", "grantFeatSlot", "grantLanguage"],
    ],
  ] as [string, Obj, string, string[]][])(
    "[%s] %j is allowed only on its kinds of effect",
    async (_id, extra, rule, allowed) => {
      for (const kind of Object.keys(kinds)) {
        expect(await violations("Effect", effect(kind, {})), kind).toEqual([]);
        if (allowed.includes(kind))
          expect(await violations("Effect", effect(kind, extra)), kind).toEqual(
            [],
          );
        else await expectOneViolation("Effect", effect(kind, extra), rule);
      }
    },
  );

  it("[MODEL-069] an access effect needs at least one item match", async () => {
    const grant = (items: Obj[]) => ({ items });
    expect(
      await violations("GrantAccess", kinds.grantAccess),
      "one match",
    ).toEqual([]);
    await expectOneViolation("GrantAccess", grant([]), "items");
  });

  it("[MODEL-077] a feat's limit is 2 or more and needs repeatable", async () => {
    const rule = "feat_body.max_times_needs_repeatable";
    for (const valid of [
      {},
      { repeatable: true },
      { repeatable: true, maxTimes: 2 },
      { repeatable: true, maxTimes: 4 },
    ])
      expect(
        await violations("FeatBody", valid),
        JSON.stringify(valid),
      ).toEqual([]);
    for (const maxTimes of [0, 1])
      await expectOneViolation(
        "FeatBody",
        { repeatable: true, maxTimes },
        "max_times",
      );
    await expectOneViolation("FeatBody", { maxTimes: 2 }, rule);
    await expectOneViolation(
      "FeatBody",
      { repeatable: false, maxTimes: 2 },
      rule,
    );
  });

  it("[MODEL-076] a choice made again daily can also be temporary", async () => {
    for (const kind of ["choiceSet", "grantFeatSlot"])
      expect(
        await violations(
          "Effect",
          effect(kind, {
            remadeDaily: true,
            temporary: "TEMPORARY_LIMIT_ANY_OPTION",
          }),
        ),
        kind,
      ).toEqual([]);
  });

  it.each([
    [
      "MODEL-068",
      "Effect",
      effect("grantEntity", { temporary: "TEMPORARY_LIMIT_UNSPECIFIED" }),
      "temporary",
    ],
    [
      "MODEL-070",
      "Slot",
      {
        id: "example-slot",
        kind: "SLOT_KIND_STORAGE",
        contentsWork: "SLOT_CONTENTS_UNSPECIFIED",
      },
      "contents_work",
    ],
    [
      "MODEL-074",
      "AttributeBoosts",
      { barredAncestryBoosts: ["ATTRIBUTE_UNSPECIFIED"] },
      "barred_ancestry_boosts",
    ],
  ] as [string, string, Obj, string][])(
    "[%s] %s: protovalidate rejects the zero value %j",
    async (_id, message, value, field) => {
      await expectOneViolation(message, value, field);
    },
  );

  it("[MODEL-074] an attribute is barred once and is a defined value", async () => {
    const barred = (list: (string | number)[]) => ({
      barredAncestryBoosts: list,
    });
    await expectOneViolation(
      "AttributeBoosts",
      barred([99]),
      "barred_ancestry_boosts",
    );
    expect(
      await violations(
        "AttributeBoosts",
        barred(["ATTRIBUTE_CHARISMA", "ATTRIBUTE_WISDOM"]),
      ),
    ).toEqual([]);
    await expectOneViolation(
      "AttributeBoosts",
      barred(["ATTRIBUTE_CHARISMA", "ATTRIBUTE_CHARISMA"]),
      "barred_ancestry_boosts",
    );
  });

  it.each([
    ["MODEL-070", "match", "slot-contents-work-unspecified"],
    ["MODEL-071", "common", "armor-group-bad-id"],
    ["MODEL-072", "common", "provenance-printed-in-bad-id"],
    ["MODEL-072", "common", "reprint-bad-id"],
    ["MODEL-077", "entity", "feat-max-times-one"],
  ])(
    "[%s] invalid/%s/%s fails the schema and protovalidate once each",
    async (_id, dir, name) => {
      const f = `invalid/${dir}/${name}.yaml`;
      const r = await runFixture(f);
      expect(r.schemaOk).toBe(false);
      expect(r.schemaErrors.split(", ").length, r.schemaErrors).toBe(1);
      const { value } = loadYaml(f) as { value: unknown };
      expect(await violations(r.message, value)).toHaveLength(1);
    },
  );

  const entity = {
    id: "armor-group.example",
    name: "Example",
    text: [{ origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Made-up text." }],
    provenance: { sourceId: "example", releaseDate: "2026-01-01" },
  };
  const bundle = (e: Obj) => ({
    schemaVersion: "0.14.0",
    source: {
      id: "example",
      title: "Example",
      kind: "SOURCE_KIND_RULEBOOK",
      publisher: "Example Press",
      license: "LICENSE_ORIGINAL",
      attribution: "Example attribution.",
    },
    release: entity.provenance,
    entities: [e],
  });
  const replace = (e: Obj) => ({
    targetId: e.id,
    op: "OVERRIDE_OP_REPLACE",
    entity: e,
  });

  it("[MODEL-071] an armor group is the kind after philosophy and a whole entity in a bundle and a REPLACE override", async () => {
    const group = { ...entity, armorGroup: {} };
    expect((await numbers("EntityKind")).ENTITY_KIND_ARMOR_GROUP).toBe(23);
    expect((await messageSchema("ArmorGroupBody")).fields).toEqual([]);
    expect(await violations("ReleaseBundle", bundle(group))).toEqual([]);
    expect(await violations("Override", replace(group))).toEqual([]);
    await expectOneViolation(
      "ReleaseBundle",
      bundle(entity),
      "release_bundle.entity_body",
    );
    await expectOneViolation(
      "Override",
      replace(entity),
      "override.replace_entity_body",
    );
  });

  it("[MODEL-072] a source lists each reprint once", async () => {
    const { value } = loadYaml("valid/common/source-reprints.yaml") as {
      value: Obj;
    };
    const [first, second] = value.reprints as Obj[];
    expect(await violations("Source", value)).toEqual([]);
    await expectOneViolation(
      "Source",
      { ...value, reprints: [first, { ...second, id: first.id }] },
      "source.reprint_ids_unique",
    );
  });

  it("[MODEL-073] a prerequisite skill needs the feat kind, in any_of too", async () => {
    const id = "choice_filter.prerequisite_skill_needs_feat_kind";
    const skill = { prerequisiteSkillId: "skill.example-acrobatics" };
    const feat = { kind: "ENTITY_KIND_FEAT", ...skill };
    const spell = { kind: "ENTITY_KIND_SPELL", ...skill };
    expect(await violations("ChoiceFilter", feat)).toEqual([]);
    expect(await violations("ChoiceFilter", { anyOf: [feat] })).toEqual([]);
    await expectOneViolation("ChoiceFilter", spell, id);
    await expectOneViolation("ChoiceFilter", skill, id);
    await expectOneViolation("ChoiceFilter", { anyOf: [skill] }, id);
  });

  it("[MODEL-075] a Lore topic is not empty and needs a skill proficiency term", async () => {
    const id = "term.lore_topic_needs_skill_proficiency";
    const { value } = loadYaml("valid/common/term-lore-topic.yaml") as {
      value: Obj;
    };
    expect(await violations("Term", value)).toEqual([]);
    await expectOneViolation("Term", { ...value, loreTopic: "" }, "lore_topic");
    await expectOneViolation(
      "Term",
      { ...value, selector: { target: "SELECTOR_TARGET_PERCEPTION" } },
      id,
    );
    await expectOneViolation(
      "Term",
      { ...value, kind: "TERM_KIND_HAS_ENTITY", value: "feat.example-knack" },
      id,
    );
    const bare: Obj = { ...value };
    delete bare.selector;
    await expectOneViolation("Term", bare, id);
  });

  it.each([
    [
      "MODEL-068",
      "### Temporary gains and daily choices",
      [
        "`temporary`",
        "`TEMPORARY_LIMIT_PERMANENT_OPTIONS`",
        "`TEMPORARY_LIMIT_ANY_OPTION`",
        "An item's own effects don't set it",
        "A prerequisite of a permanent option, or anything else permanent, a skill increase included",
        "It can support another temporary option",
        "Any option, temporary ones included",
        "An entry whose text gives no limit has the first",
        "Everything a granted or picked entity gives is temporary too, and so is the feat in a temporary slot",
        "the stricter of the two holds",
        "never blocks or replaces the same permanent one",
        "a feat held both ways applies once, as the permanent one",
      ],
    ],
    [
      "MODEL-076",
      "### Temporary gains and daily choices",
      ["`remadeDaily`", "daily preparations", "`grantLanguage`"],
    ],
    [
      "MODEL-069",
      "### Item choices",
      [
        "`grantAccess`",
        "bought or found",
        "rare or unique one stays unverified",
        "unless the option that gives the access is itself unverified",
        "a weapon match with `fromChoice` gives access to the weapon picked in that choice of the same entity",
      ],
    ],
    [
      "MODEL-070",
      "### Activations",
      [
        "`whileStowed`",
        "extradimensional space",
        "`contentsWork`",
        "has the gear term for its item's printed usage like any other",
        "`states` include `ITEM_STATE_CARRIED`, which is how a stowed item reads",
        "An item used while held in 1 hand or stowed has `ITEM_STATE_HELD`, `ITEM_STATE_WIELDED` and `ITEM_STATE_CARRIED`",
        "one that needs 2 hands has `ITEM_STATE_WIELDED` and `ITEM_STATE_CARRIED`",
        "applies while its item is stowed or only carried too, whatever state its activation asks for",
        "still needs the item invested when its activation does",
        "at any depth, it has no effect, unless that slot's `contentsWork` says otherwise",
        "within reach",
      ],
    ],
    [
      "MODEL-070",
      "### Slots",
      [
        "`SLOT_CONTENTS_NOTHING`",
        "`SLOT_CONTENTS_CONSTANT_EFFECTS`",
        "`SLOT_CONTENTS_EVERYTHING`",
        "only passive effects and those with `whileStowed` in a storage slot, and none in an extradimensional space",
        "None, passive effects and those with `whileStowed` included",
        "Those of an item that is invested or an augmentation, without its toggled ones, which aren't constant. No other item has an effect",
        "All, also while the item with the slot is itself stowed or only carried. An item that must be invested still must be",
        "judged first by the slot it is in. Each slot further out only takes effects away, at any depth",
        "an extradimensional space of an item with `contentsWork` unset, take all of them",
        "`SLOT_CONTENTS_CONSTANT_EFFECTS` takes all but those it keeps",
        "any other slot with `contentsWork` unset, take none",
        "counts as used the way its activation asks, and a gear term that matches the item itself is met whichever state it lists",
        "Any other effect's gear term still reads the item's state",
      ],
    ],
    [
      "MODEL-071",
      "### Armor and shields",
      [
        "`ENTITY_KIND_ARMOR_GROUP`",
        "`ArmorGroupBody`",
        "`ArmorStats.groupId`",
        "Hardness",
      ],
    ],
    [
      "MODEL-072",
      "### Entries another book prints",
      [
        "`reprints`",
        "`printedIn`",
        "`trademarkNotice`",
        "ENTITY_KIND_LANGUAGE",
        "`explicit`",
        "is granted by the effects that name it, and a choice whose `explicit` list names it offers it",
        "No open language pick, and no choice with a `filter`, offers or accepts it",
      ],
    ],
    [
      "MODEL-073",
      "### Choices and spellcasting",
      [
        "`prerequisiteSkillId` keeps only the feats whose prerequisites name that skill and no other skill",
        "A feat that names several skills, or is for any skill, counts for none of them",
        "`ENTITY_KIND_FEAT`",
      ],
    ],
    [
      "MODEL-077",
      "### Repeatable feats",
      [
        "`repeatable`",
        "at most `maxTimes` permanent copies of the feat, picked or granted",
        "A temporary copy doesn't count against a permanent one",
        "Unset means the data states no limit",
        "the feat prints none, or prints one without a fixed number",
        "2 or more",
        "a PATCH that sets it sets `repeatable` too",
      ],
    ],
    [
      "MODEL-067",
      "### Choices and spellcasting",
      [
        "has its printed traditions only when a Starfinder book makes the spell generally available",
        "it has none, and its text keeps the printed line",
      ],
    ],
    [
      "MODEL-074",
      "### `attributeBoosts` (attribute-boosts-barred)",
      ["`barredAncestryBoosts`", "both free boosts"],
    ],
    [
      "MODEL-075",
      "### `Term.value`",
      ["`loreTopic`", "any Lore topic", "bare topic"],
    ],
  ] as [string, string, string[]][])(
    "[%s] docs/model.md explains it under %s",
    (_id, heading, tokens) => {
      expectTokens(docSubsection(readDoc("model.md"), heading), tokens);
    },
  );

  it.each([
    [
      "MODEL-049",
      [
        "`homepageUrl` is the publisher's product page, or the document's own page",
      ],
    ],
    [
      "MODEL-067",
      [
        "has its printed traditions only when a Starfinder book makes the spell generally available",
        "it has none, and its text keeps the printed line",
      ],
    ],
    [
      "MODEL-068",
      [
        "can't meet a prerequisite of a permanent option or support anything else permanent, a skill increase included",
        "It can support another temporary option",
        "An entry whose text gives no limit has this one",
        "can't support any option, temporary ones included",
        "An item's own effects don't set it",
        "An item that a temporary gain grants is temporary, and so is what it gives",
        "everything that entity gives is temporary too",
        "The same holds for the picks of a temporary choice and for the feat in a temporary slot",
        "the stricter of the two holds",
        "never blocks or replaces the same permanent one",
        "a feat held both ways applies once, as the permanent one",
      ],
    ],
    [
      "MODEL-069",
      [
        "An uncommon item it covers is verified, whether picked, bought or found, unless the option that gives the access is itself unverified",
        "a weapon match with `fromChoice` covers the weapon picked in that choice of the same entity",
      ],
    ],
    [
      "MODEL-070",
      [
        "also applies while its item is stowed or only carried, whatever state its activation asks for",
        "Where it needs the item invested, it still does",
        "at any depth, it has no effect, unless that slot's `contentsWork` says otherwise",
        "the item counts as used the way its activation asks, and a `TERM_KIND_GEAR` term that matches the item itself is met whichever state it lists",
        "Any other effect's gear term still reads the item's state",
        "none, `ACTIVATION_PASSIVE` effects and those with `whileStowed` included",
        "the effects of an item that is invested or an augmentation, without its `ACTIVATION_TOGGLED` ones",
        "No other item in the slot has an effect",
        "also while the item with the slot is itself stowed or only carried",
        "Unset: the rules for stowed items and extradimensional spaces apply",
        "Each slot further out only takes effects away, at any depth",
        "an extradimensional space of an item with the field unset, take all of them",
        "`SLOT_CONTENTS_CONSTANT_EFFECTS` takes all but those it keeps",
        "any other slot with the field unset, take none",
      ],
    ],
    [
      "MODEL-072",
      [
        "An effect that names the language still grants it, and a choice whose `explicit` list names it offers it",
      ],
    ],
    [
      "MODEL-073",
      [
        "keeps only feats whose prerequisites name that skill and no other skill",
      ],
    ],
    [
      "MODEL-077",
      [
        "the character can have at most this many permanent copies of the feat, picked or granted",
        "A temporary copy doesn't count against a permanent one",
        "Unset means the data states no limit",
        "the feat prints none, or prints one without a fixed number",
        "allowed only with `repeatable` (`feat_body.max_times_needs_repeatable`)",
        "at least 2",
        "a PATCH partial that sets it sets `repeatable` too",
      ],
    ],
  ] as [string, string[]][])("[%s] the requirement says it", (id, tokens) => {
    expectTokens(requirement(id), tokens);
  });
});

describe("rituals [MODEL-078], actions [MODEL-079], precious materials [MODEL-080] and uncommon languages [MODEL-081]", () => {
  const violations = async (message: string, value: unknown) =>
    protovalidateViolations(await messageSchema(message), value);
  const values = async (name: string) =>
    Object.fromEntries(
      (await enumSchema(name)).values.map((v) => [v.name, v.number]),
    );

  it.each([
    [
      "MODEL-078",
      "RitualBody",
      {
        rank: 1,
        cast: 2,
        cost: 3,
        requirements: 4,
        secondary_casters: 5,
        primary_check: 6,
        secondary_checks: 7,
      },
    ],
    [
      "MODEL-079",
      "ActionBody",
      {
        action_cost: 1,
        skill_ids: 2,
        trained_only: 3,
        prerequisites_text: 4,
        trigger: 5,
        requirements: 6,
      },
    ],
    [
      "MODEL-080",
      "MaterialStats",
      {
        grade: 1,
        level: 2,
        ammunition_price: 3,
        weapon_price: 4,
        weapon_price_per_bulk: 5,
      },
    ],
    ["MODEL-080", "MaterialBody", { grades: 1 }],
    [
      "MODEL-081",
      "GrantLanguage",
      { fixed: 1, choice_count: 2, allows_uncommon: 3 },
    ],
  ] as [string, string, Record<string, number>][])(
    "[%s] %s has exactly its published fields",
    async (_id, message, want) => {
      const { fields } = await messageSchema(message);
      expect(Object.fromEntries(fields.map((f) => [f.name, f.number]))).toEqual(
        want,
      );
    },
  );

  it.each([
    ["MODEL-078", "ritual", 43, "ENTITY_KIND_RITUAL", 24],
    ["MODEL-079", "action", 44, "ENTITY_KIND_ACTION", 25],
    ["MODEL-080", "material", 45, "ENTITY_KIND_MATERIAL", 26],
  ] as const)(
    "[%s] Entity.%s is field %i and %s is %i",
    async (_id, field, number, kind, value) => {
      const { fields } = await messageSchema("Entity");
      const member = fields.find((f) => f.name === field);
      expect([member?.number, member?.oneof?.name]).toEqual([number, "body"]);
      expect((await values("EntityKind"))[kind]).toBe(value);
    },
  );

  it("[MODEL-080] MaterialGrade has exactly these values", async () => {
    expect(await values("MaterialGrade")).toEqual({
      MATERIAL_GRADE_UNSPECIFIED: 0,
      MATERIAL_GRADE_LOW: 1,
      MATERIAL_GRADE_STANDARD: 2,
      MATERIAL_GRADE_HIGH: 3,
    });
  });

  const low = { grade: "MATERIAL_GRADE_LOW" };
  const skill = "skill.example-acrobatics";
  it.each([
    ["MODEL-078", "RitualBody", { rank: 1 }],
    ["MODEL-078", "RitualBody", { rank: 10 }],
    ["MODEL-079", "ActionBody", {}],
    ["MODEL-079", "ActionBody", { trainedOnly: false }],
    ["MODEL-079", "ActionBody", { skillIds: [skill] }],
    ["MODEL-079", "ActionBody", { skillIds: [skill], trainedOnly: true }],
    ["MODEL-080", "MaterialStats", { ...low, level: 1 }],
    [
      "MODEL-080",
      "MaterialBody",
      { grades: [low, { grade: "MATERIAL_GRADE_HIGH" }] },
    ],
  ] as [string, string, Obj][])(
    "[%s] %s %j is valid",
    async (_id, message, value) => {
      expect(await violations(message, value)).toEqual([]);
    },
  );

  it.each([
    ["MODEL-078", "RitualBody", { rank: 0 }, "rank"],
    ["MODEL-078", "RitualBody", { rank: 11 }, "rank"],
    [
      "MODEL-079",
      "ActionBody",
      { trainedOnly: true },
      "action_body.trained_only_needs_skill",
    ],
    ["MODEL-079", "ActionBody", { skillIds: [skill, skill] }, "skill_ids"],
    ["MODEL-079", "ActionBody", { skillIds: ["Acrobatics"] }, "skill_ids"],
    ["MODEL-080", "MaterialStats", { ...low, level: 0 }, "level"],
    [
      "MODEL-080",
      "MaterialStats",
      { grade: "MATERIAL_GRADE_UNSPECIFIED" },
      "grade",
    ],
    ["MODEL-080", "MaterialStats", { grade: 99 }, "grade"],
    [
      "MODEL-080",
      "MaterialBody",
      {
        grades: [
          { ...low, level: 1 },
          { ...low, level: 2 },
        ],
      },
      "material_body.grades_unique",
    ],
  ] as [string, string, Obj, string][])(
    "[%s] %s %j breaks one rule",
    async (_id, message, value, rule) => {
      await expectOneViolation(message, value, rule);
    },
  );

  it("[MODEL-057] minRank works with the skill kind, item and owned don't", async () => {
    const id = "choice_filter.item_fields_need_item_kind";
    const kind = "ENTITY_KIND_SKILL";
    const minRank = "PROFICIENCY_RANK_TRAINED";
    expect(await violations("ChoiceFilter", { kind, minRank })).toEqual([]);
    for (const extra of [{ owned: true }, { item: {} }])
      for (const rank of [{}, { minRank }])
        await expectOneViolation(
          "ChoiceFilter",
          { kind, ...extra, ...rank },
          id,
        );
  });

  it.each([
    [
      "MODEL-078",
      "### Rituals",
      [
        "`ENTITY_KIND_RITUAL`",
        "`RitualBody`",
        "`rank` and `primaryCheck` are required",
        "no traditions",
      ],
    ],
    [
      "MODEL-079",
      "### Actions",
      [
        "`ENTITY_KIND_ACTION`",
        "`ActionBody`",
        "Unset when the entry prints no icon",
        "never a complete list",
        "`trainedOnly`",
        "a PATCH that sets it sets `skillIds` too",
      ],
    ],
    [
      "MODEL-080",
      "### Precious materials",
      [
        "`ENTITY_KIND_MATERIAL`",
        "`MaterialBody`",
        "`weaponPricePerBulk`",
        "not an `ItemGrade`",
        "each grade once",
      ],
    ],
    [
      "MODEL-081",
      "### `grantLanguage` (grant-language-uncommon)",
      [
        "`allowsUncommon`",
        "allowed and verified, unless the option that gives the languages is itself unverified",
        "flagged as unverified",
        "says nothing about rare languages",
      ],
    ],
    [
      "MODEL-057",
      "### Item choices",
      ["`ENTITY_KIND_SKILL`", "Lore topics included"],
    ],
  ] as [string, string, string[]][])(
    "[%s] docs/model.md explains it under %s",
    (_id, heading, tokens) => {
      expectTokens(docSubsection(readDoc("model.md"), heading), tokens);
    },
  );

  it.each([
    ["MODEL-078", "`RitualBody.cast` has the kind `ACTION_KIND_ACTIVITY`"],
    ["MODEL-079", "id in `ActionBody.skillIds` names a skill"],
  ])("[%s] the validator duties say that %s", (_id, duty) => {
    const migration = readDoc("migration", "s2-sf2e-data.md");
    expectTokens(docSection(migration, "## S2 validator duties"), [duty]);
    expectTokens(docSection(readDoc("model.md"), "## Validation layers"), [
      duty,
    ]);
  });
});
