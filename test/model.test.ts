// Tests for docs/specs/data-model.md.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { create, getOption, type DescEnum, type DescFile, type DescMessage } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { field as fieldRules } from "../gen/ts/buf/validate/validate_pb.js";
import {
  AnnotationSchema, enum_annotations, enum_value_annotations, field_annotations, message_annotations, type Annotation,
} from "../gen/ts/sf2e/v1/annotation_pb.js";
import {
  checkBoth, enumSchema, loadYaml, messageSchema, protovalidateViolations, schemaFiles, strictValidator,
} from "./helpers/model.js";

const fixturesRoot = join(import.meta.dirname, "fixtures");
const repoRoot = join(import.meta.dirname, "..");

/** The schema's proto files, sorted: `{ name: "common", path, text }`. */
function protoFiles(): { name: string; path: string; text: string }[] {
  const dir = join(repoRoot, "proto", "sf2e", "v1");
  return readdirSync(dir)
    .filter((n) => n.endsWith(".proto"))
    .sort()
    .map((n) => ({ name: n.slice(0, -6), path: join(dir, n), text: readFileSync(join(dir, n), "utf8") }));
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
  const ends = ["\n### ", "\n## "].map((h) => doc.indexOf(h, i + heading.length + 1)).filter((j) => j !== -1);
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

async function runFixture(rel: string) {
  const { message, value } = loadYaml(rel) as { message: string; value: unknown };
  return { message, ...checkBoth(await messageSchema(message), message, value) };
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
    expect(strictValidator("ActionCost")({ kind: "ACTION_KIND_ACTIONS", max_actions: 2 })).toBe(false);
    expect(strictValidator("ActionCost")({ kind: "ACTION_KIND_RANGE", maxActions: 2 })).toBe(true);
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
    const members = new Set(effect.oneofs.find((o) => o.name === "kind")!.fields.map((f) => f.jsonName));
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
    expect(strictValidator("Op")({ operator: "OPERATOR_ADD", args: [] })).toBe(false);
    expect(strictValidator("Op")({ operator: "OPERATOR_ADD", args: [{ constant: 1 }] })).toBe(true);
    expect(strictValidator("LevelTable")({ entries: [] })).toBe(false);
    expect(strictValidator("PredicateList")({ items: [] })).toBe(false);
  });
});

describe("entity", () => {
  it("[MODEL-008] one valid fixture per body kind", async () => {
    const entity = await messageSchema("Entity");
    const members = entity.oneofs.find((o) => o.name === "body")!.fields;
    const byFile = new Map(members.map((f) => [`valid/entity/${f.name}.yaml`, f.jsonName]));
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
    const r = checkBoth(schema, "Entity", { id: "heritage.versatile-x", name: "X", heritage: {} });
    expect(r.schemaOk).toBe(true);
    expect(r.fromJsonOk).toBe(true);
    expect(checkBoth(schema, "Entity", { id: "heritage.x", name: "X", heritage: { ancestryId: "Bad" } }).schemaOk).toBe(false);
  });

  it("[MODEL-001] Entity.id pattern", () => {
    const v = strictValidator("Entity");
    for (const id of ["feat.a", "class-feature.x.y", "ancestry.a-b"]) expect(v({ id, feat: {} }), id).toBe(true);
    for (const id of ["feat", "Feat.a", "feat.", "feat..a", "1feat.a"]) expect(v({ id, feat: {} }), id).toBe(false);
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
      { targetId: "feat.example", op: "OVERRIDE_OP_REPLACE", entity, reason: "errata", errataRef: "errata-1" },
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
      expect(protovalidateViolations(schema, c), `${c.op}: protovalidate`).toEqual([]);
    }
    const v = strictValidator("Override");
    expect(v({ targetId: "Bad", op: "OVERRIDE_OP_REMOVE" })).toBe(false);
    expect(v({ targetId: "feat.a", op: "OVERRIDE_OP_UNSPECIFIED" })).toBe(false);
  });

  it("[MODEL-009] a PATCH entity needs no body; a REPLACE entity does (protovalidate)", async () => {
    const schema = await messageSchema("Override");
    const bodiless = { id: "feat.example", traits: [{ name: "example" }] };
    expect(protovalidateViolations(schema, { targetId: "feat.example", op: "OVERRIDE_OP_PATCH", fieldMask: "traits", entity: bodiless })).toEqual([]);
    expect(
      protovalidateViolations(schema, { targetId: "feat.example", op: "OVERRIDE_OP_REPLACE", entity: bodiless }).join(),
    ).toMatch(/body/);
    expect(protovalidateViolations(schema, { targetId: "feat.example", op: "OVERRIDE_OP_REPLACE", entity })).toEqual([]);
  });

  it("[MODEL-009] PATCH fieldMask is a JSON string", async () => {
    const schema = await messageSchema("Override");
    const r = checkBoth(schema, "Override", { targetId: "feat.a", op: "OVERRIDE_OP_PATCH", fieldMask: ["feat.level"] });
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
    const r = checkBoth(await messageSchema("Manifest"), "Manifest", { schemaVersion: "0.1.0", sources: [] });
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
      e.isDirectory() ? allYaml(kind, join(dir, e.name)) : e.name.endsWith(".yaml") ? [join(kind, dir, e.name)] : [],
    );
}

/**
 * Entity-id keys in the reference closure (JSON names; `parent.key` means `key` directly under `parent`).
 * docs/model.md publishes this list under "Reference closure", and MODEL-018 checks they match.
 */
const CLOSURE_KEYS = [
  "entityId", "targetId", "ancestryId", "classId", "conditionId", "featureIds", "spellIds", "traditions",
  "traditionId", "movementId", "senseId", "damageTypeId", "groupId", "overrides", "explicit.ids",
  "grantLanguage.fixed",
];
const CLOSURE_KEY_SET = new Set(CLOSURE_KEYS);
// Id-shaped keys that name something local to an entity (or a source), not an entity.
const LOCAL_ID_KEYS = new Set(["choiceId", "choiceIds", "toggleId", "sourceId"]);
// Selector targets whose key is an entity id.
const ENTITY_KEY_TARGETS = new Set([
  "SELECTOR_TARGET_SKILL", "SELECTOR_TARGET_SPEED", "SELECTOR_TARGET_STRIKE_ATTACK", "SELECTOR_TARGET_STRIKE_DAMAGE",
]);
// Term kinds whose value is an entity id.
const ENTITY_VALUE_TERMS = new Set([
  "TERM_KIND_SELF_CONDITION", "TERM_KIND_HAS_ENTITY", "TERM_KIND_WEAPON_GROUP", "TERM_KIND_CHOICE_EQUALS",
]);
// Term kinds whose value is a trait name (`trait.<name>` must exist).
const TRAIT_VALUE_TERMS = new Set([
  "TERM_KIND_SELF_TRAIT", "TERM_KIND_EFFECT_TRAIT", "TERM_KIND_ACTION_TRAIT", "TERM_KIND_ITEM_TRAIT",
  "TERM_KIND_TARGET_TRAIT",
]);

function collectRefs(node: unknown, parent: string, out: Set<string>, stray: string[]): void {
  const add = (v: unknown) => {
    if (typeof v === "string") out.add(v);
    else if (Array.isArray(v)) v.forEach(add);
  };
  const addTrait = (v: unknown) => {
    if (typeof v === "string") out.add(`trait.${v}`);
    else if (typeof v === "object" && v !== null && typeof (v as { name?: unknown }).name === "string") {
      out.add(`trait.${(v as { name: string }).name}`);
    }
  };
  if (Array.isArray(node)) {
    for (const n of node) collectRefs(n, parent, out, stray);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  const obj = node as Record<string, unknown>;
  if (typeof obj.kind === "string" && ENTITY_VALUE_TERMS.has(obj.kind)) add(obj.value);
  if (typeof obj.kind === "string" && TRAIT_VALUE_TERMS.has(obj.kind)) addTrait(obj.value);
  if (typeof obj.target === "string" && ENTITY_KEY_TARGETS.has(obj.target)) add(obj.key);
  for (const [k, v] of Object.entries(obj)) {
    if (CLOSURE_KEY_SET.has(k) || CLOSURE_KEY_SET.has(`${parent}.${k}`)) add(v);
    else if (k === "traits" && Array.isArray(v)) v.forEach(addTrait);
    else if (k === "trait" && typeof v === "string") addTrait(v);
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
function closureReport(value: BundleValue): { refs: Set<string>; stray: string[]; unresolved: string[] } {
  const ids = new Set(value.entities.map((e) => e.id));
  const refs = new Set<string>();
  const stray: string[] = [];
  collectRefs(value.entities, "", refs, stray);
  collectRefs(value.overrides, "", refs, stray);
  return { refs, stray, unresolved: [...refs].filter((r) => !ids.has(r)) };
}

/** Every object in `node` (depth first). */
function walkObjects(node: unknown, visit: (o: Record<string, unknown>) => void): void {
  if (Array.isArray(node)) node.forEach((n) => walkObjects(n, visit));
  else if (typeof node === "object" && node !== null) {
    visit(node as Record<string, unknown>);
    Object.values(node).forEach((n) => walkObjects(n, visit));
  }
}

type Sel = { target: string; key?: string };

/** Checks every Selector against the key conventions in docs/model.md ("Reference conventions"). */
async function selectorProblems(value: unknown): Promise<string[]> {
  const names = async (e: string) => new Set((await enumSchema(e)).values.map((v) => v.name));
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
    if (typeof o.target !== "string" || !o.target.startsWith("SELECTOR_TARGET_")) return;
    const { target, key } = o as Sel;
    const ok = (() => {
      switch (target) {
        case "SELECTOR_TARGET_SAVE":
          return key === undefined || ["fortitude", "reflex", "will"].includes(key);
        case "SELECTOR_TARGET_SKILL":
          return key !== undefined && /^skill\./.test(key);
        case "SELECTOR_TARGET_SPEED":
          return key === undefined || /^movement\./.test(key);
        case "SELECTOR_TARGET_WEAPON_PROFICIENCY":
          return key !== undefined && weapon.has(key);
        case "SELECTOR_TARGET_ARMOR_PROFICIENCY":
          return key !== undefined && armor.has(key);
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

describe("level-1 caster bundle", () => {
  it("[MODEL-011] l1 caster bundle validates and is closed", async () => {
    const { message, value } = loadYaml("valid/l1-caster/bundle.yaml") as {
      message: string;
      value: BundleValue;
    };
    expect(message).toBe("ReleaseBundle");
    const r = checkBoth(await messageSchema(message), message, value);
    expect(r.schemaOk, r.schemaErrors).toBe(true);
    expect(r.fromJsonOk, r.fromJsonError).toBe(true);
    expect(r.roundTripOk).toBe(true);

    const ids = new Set(value.entities.map((e) => e.id));
    expect(ids.size).toBe(value.entities.length);
    for (const e of value.entities) expect(e.provenance?.sourceId, e.id).toBe(value.source.id);
    expect(value.release.sourceId).toBe(value.source.id);

    const { refs, stray, unresolved } = closureReport(value);
    expect(stray, "id-shaped keys missing from the allowlist").toEqual([]);
    expect(refs.size).toBeGreaterThan(10);
    expect(unresolved, "unresolved references").toEqual([]);
    for (const o of value.overrides) if (o.entity) expect(o.entity.id).toBe(o.targetId);

    const byId = new Map(value.entities.map((e) => [e.id, e as Record<string, unknown>]));
    expect([...byId.keys()].filter((id) => id.includes("free-archetype")), "made-up names only").toEqual([]);
    const slots = (byId.get("variant.example-extra-feats")!.effects as { grantFeatSlot: { level: number; category: string } }[]).map(
      (e) => e.grantFeatSlot,
    );
    expect(slots.map((s) => s.level)).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20]);
    for (const s of slots) expect(s.category).toBe("FEAT_CATEGORY_ARCHETYPE");
    const prog = byId.get("progression.standard")!.progression as { maxRankByLevel: { level: number }[] };
    expect(prog.maxRankByLevel.map((m) => m.level)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(await selectorProblems(value), "selector key conventions").toEqual([]);
  });
});

describe("level-1 caster bundle closure (negative)", () => {
  it("[MODEL-011] a dangling reference is reported by the closure check", () => {
    const { value } = loadYaml("valid/l1-caster/bundle.yaml") as { value: BundleValue };
    const broken = structuredClone(value) as unknown as { entities: Record<string, unknown>[] } & BundleValue;
    const heritage = broken.entities.find((e) => e.id === "heritage.example-hearth");
    expect(heritage, "fixture has a heritage").toBeDefined();
    (heritage!.heritage as { ancestryId: string }).ancestryId = "ancestry.does-not-exist";
    expect(closureReport(value).unresolved).toEqual([]);
    expect(closureReport(broken).unresolved).toEqual(["ancestry.does-not-exist"]);
  });
});

describe("fixtures (all)", () => {
  it("[MODEL-004] every valid fixture passes both layers; every invalid fixture fails the named layer", async () => {
    const valid = allYaml("valid");
    const invalid = allYaml("invalid");
    expect(valid.length).toBeGreaterThan(40);
    for (const name of [
      "bad-id", "unknown-enum", "stray-field", "unspecified-enum", "double-oneof", "phase0-type-field",
      "text-origin-unspecified", "source-kind-unspecified", "source-license-unspecified",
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
      expect(["schema", "fromJson"], `${f} needs fails: schema | fromJson`).toContain(fails);
      const r = await runFixture(f);
      const msg = `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`;
      expect(fails === "schema" ? r.schemaOk : r.fromJsonOk, msg).toBe(false);
    }
  });
});

describe("docs", () => {
  it("[MODEL-012] docs/model.md documents the semantics", () => {
    const doc = readFileSync(join(import.meta.dirname, "..", "docs", "model.md"), "utf8");
    const headings = [
      "## Release order", "## Stacking", "## Overrides", "## Choice scope", "## Reference conventions",
      "## Core formulas", "## Validation layers",
    ];
    const at = headings.map((h) => {
      const i = doc.indexOf(`\n${h}\n`);
      expect(i, h).toBeGreaterThan(-1);
      return i;
    });
    expect(at, "sections appear in this order").toEqual([...at].sort((a, b) => a - b));
    expectTokens(docSection(doc, "## Validation layers"), ["fromJson", "fieldMask", "minItems", "oneof"]);
  });

  it("[MODEL-012] the Stacking section names every BonusType value", async () => {
    const stacking = docSection(readDoc("model.md"), "## Stacking");
    const values = (await enumSchema("BonusType")).values.filter((v) => v.number !== 0).map((v) => v.name);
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
        expect(() => readFileSync(join(dirname(f), spec)), `${f}: ${spec}`).not.toThrow();
      }
    }
  });
});

// --- Final-review wave (MODEL-015 … MODEL-026) ---

type Obj = Record<string, unknown>;
type L1 = Omit<BundleValue, "entities"> & { entities: (Obj & { id: string })[] };
const l1 = () => (loadYaml("valid/l1-caster/bundle.yaml") as { value: L1 }).value;
const effectsOf = (e: Obj) => (e.effects ?? []) as Obj[];
const readDoc = (...p: string[]) => readFileSync(join(import.meta.dirname, "..", "docs", ...p), "utf8");

describe("required enums (MODEL-015)", () => {
  it("[MODEL-015] TextBlock.origin, Source.kind and Source.license reject *_UNSPECIFIED", () => {
    const text = strictValidator("TextBlock");
    expect(text({ origin: "TEXT_ORIGIN_ORIGINAL", markdown: "x" })).toBe(true);
    expect(text({ origin: "TEXT_ORIGIN_UNSPECIFIED", markdown: "x" })).toBe(false);
    const src = strictValidator("Source");
    const ok = {
      id: "example", title: "Example", kind: "SOURCE_KIND_RULEBOOK", publisher: "Example Press", license: "LICENSE_ORC",
      attribution: "Example attribution.",
    };
    expect(src(ok)).toBe(true);
    expect(src({ ...ok, kind: "SOURCE_KIND_UNSPECIFIED" })).toBe(false);
    expect(src({ ...ok, license: "LICENSE_UNSPECIFIED" })).toBe(false);
  });

  it("[MODEL-015] TextBlock.origin is required", async () => {
    expect(strictValidator("TextBlock")({ markdown: "x" })).toBe(false);
    const origin = (await messageSchema("TextBlock")).fields.find((f) => f.name === "origin")!;
    expect(getOption(origin, fieldRules).required).toBe(true);
  });
});

describe("starting wealth and progression (MODEL-016)", () => {
  it("[MODEL-016] standard progression has 150 starting credits and the rank schedule", () => {
    expect(strictValidator("ProgressionBody")({ startingWealth: { credits: 150 } })).toBe(true);
    const prog = l1().entities.find((e) => e.id === "progression.standard")!.progression as {
      startingWealth: { credits: number };
      maxRankByLevel: { level: number; rank: string }[];
    };
    expect(prog.startingWealth).toEqual({ credits: 150 });
    const expected = (l: number) =>
      l <= 2 ? "TRAINED" : l <= 6 ? "EXPERT" : l <= 14 ? "MASTER" : "LEGENDARY";
    for (const m of prog.maxRankByLevel) expect(m.rank, `level ${m.level}`).toBe(`PROFICIENCY_RANK_${expected(m.level)}`);
  });
});

describe("entity kinds (MODEL-017)", () => {
  it("[MODEL-017] EntityKind mirrors Entity.body", async () => {
    const members = (await messageSchema("Entity")).oneofs.find((o) => o.name === "body")!.fields;
    const kinds = (await enumSchema("EntityKind")).values.filter((v) => v.number !== 0);
    expect(kinds.map((v) => v.name)).toEqual(members.map((f) => `ENTITY_KIND_${f.name.toUpperCase()}`));
    expect(kinds.map((v) => v.number)).toEqual(members.map((_, i) => i + 1));
  });

  it("[MODEL-017] ChoiceFilter.kind is a validated EntityKind; bodyKind is gone", async () => {
    const v = strictValidator("ChoiceFilter");
    expect(v({ kind: "ENTITY_KIND_SPELL" })).toBe(true);
    expect(v({ kind: "ENTITY_KIND_UNSPECIFIED" })).toBe(false);
    const r = checkBoth(await messageSchema("ChoiceFilter"), "ChoiceFilter", { bodyKind: "spell" });
    expect(r.schemaOk).toBe(false);
    expect(r.fromJsonOk).toBe(false);
  });
});

describe("reference closure (MODEL-018)", () => {
  it("[MODEL-018] the published closure list in docs/model.md equals the test's list", () => {
    const layers = docSection(readDoc("model.md"), "## Validation layers");
    const list = /Entity-id keys:([^\n]*)/.exec(layers);
    expect(list, "## Validation layers lists the Entity-id keys").not.toBeNull();
    const published = [...list![1].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    expect([...published].sort()).toEqual([...CLOSURE_KEYS].sort());
  });

  it("[MODEL-018] selector keys, term values and trait names are in the closure", () => {
    const { refs } = closureReport(l1());
    for (const r of ["skill.example-acrobatics", "skill.lore", "condition.example-condition", "trait.example-trait"]) {
      expect(refs.has(r), r).toBe(true);
    }
  });

  it("[MODEL-018] a dangling selector key, term value or trait name is reported", () => {
    type Mut = (b: L1) => void;
    const feat = (b: L1) => b.entities.find((e) => e.id === "feat.example-focus-training")!;
    const bg = (b: L1) => b.entities.find((e) => e.id === "background.example-scholar")!;
    const cases: [string, Mut][] = [
      ["skill.missing", (b) => {
        const gp = effectsOf(bg(b)).find((e) => e.id === "skill-training")!.grantProficiency as { selector: Sel };
        gp.selector.key = "skill.missing";
      }],
      ["condition.missing", (b) => {
        walkObjects(feat(b), (o) => {
          if (o.kind === "TERM_KIND_SELF_CONDITION") o.value = "condition.missing";
        });
      }],
      ["spell.missing", (b) => {
        walkObjects(b.entities, (o) => {
          if (o.kind === "TERM_KIND_CHOICE_EQUALS") o.value = "spell.missing";
        });
      }],
      ["trait.missing", (b) => {
        feat(b).traits = [{ name: "missing" }];
      }],
      ["trait.missing-filter", (b) => {
        walkObjects(feat(b), (o) => {
          if (Array.isArray(o.traits) && typeof o.traits[0] === "string") o.traits = ["missing-filter"];
        });
      }],
    ];
    for (const [ref, mutate] of cases) {
      const b = structuredClone(l1());
      mutate(b);
      expect(closureReport(b).unresolved, ref).toEqual([ref]);
    }
  });
});

describe("immunity (MODEL-019)", () => {
  it("[MODEL-019] Immunity targets a damage type, condition or trait, with no value", async () => {
    const schema = await messageSchema("Effect");
    const eff = (immunity: unknown) => ({ activation: "ACTIVATION_PASSIVE", immunity });
    for (const t of [{ damageTypeId: "damage-type.fire" }, { conditionId: "condition.example" }, { trait: "example" }]) {
      const r = checkBoth(schema, "Effect", eff(t));
      expect(r.schemaOk, r.schemaErrors).toBe(true);
      expect(r.fromJsonOk, r.fromJsonError).toBe(true);
    }
    expect(checkBoth(schema, "Effect", eff({ damageTypeId: "damage-type.fire", value: { constant: 5 } })).schemaOk).toBe(false);
    expect(checkBoth(schema, "Effect", eff({ conditionId: "Bad" })).schemaOk).toBe(false);
    expect(checkBoth(schema, "Effect", eff({ conditionId: "condition.a", trait: "a" })).fromJsonOk).toBe(false);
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
  it("[MODEL-020] AncestryBody keeps hp and size only; the rest are effects", async () => {
    const schema = await messageSchema("AncestryBody");
    expect(schema.fields.map((f) => f.name).sort()).toEqual(["hp", "size"]);
    for (const extra of [{ speed: 25 }, { boosts: {} }, { languages: {} }]) {
      const r = checkBoth(schema, "AncestryBody", { hp: 8, ...extra });
      expect(r.schemaOk).toBe(false);
      expect(r.fromJsonOk).toBe(false);
    }
    const anc = l1().entities.find((e) => e.id === "ancestry.example-folk")!;
    const kinds = effectsOf(anc).flatMap((e) => Object.keys(e));
    for (const k of ["setSpeed", "attributeBoosts", "grantLanguage"]) expect(kinds, k).toContain(k);
  });
});

describe("item categories (MODEL-021)", () => {
  it("[MODEL-021] weapon and armor categories; strengthRequirement replaces strength", async () => {
    expect(strictValidator("WeaponStats")({ category: "WEAPON_CATEGORY_SIMPLE" })).toBe(true);
    expect(strictValidator("WeaponStats")({ category: "WEAPON_CATEGORY_UNSPECIFIED" })).toBe(false);
    const armor = strictValidator("ArmorStats");
    expect(armor({ category: "ARMOR_CATEGORY_LIGHT", strengthRequirement: 1 })).toBe(true);
    expect(armor({ category: "ARMOR_CATEGORY_UNSPECIFIED" })).toBe(false);
    const r = checkBoth(await messageSchema("ArmorStats"), "ArmorStats", { strength: 1 });
    expect(r.schemaOk).toBe(false);
    expect(r.fromJsonOk).toBe(false);
    const names = async (e: string) => (await enumSchema(e)).values.map((v) => v.name);
    expect(await names("WeaponCategory")).toEqual([
      "WEAPON_CATEGORY_UNSPECIFIED", "WEAPON_CATEGORY_UNARMED", "WEAPON_CATEGORY_SIMPLE", "WEAPON_CATEGORY_MARTIAL",
      "WEAPON_CATEGORY_ADVANCED",
    ]);
    expect(await names("ArmorCategory")).toEqual([
      "ARMOR_CATEGORY_UNSPECIFIED", "ARMOR_CATEGORY_UNARMORED", "ARMOR_CATEGORY_LIGHT", "ARMOR_CATEGORY_MEDIUM",
      "ARMOR_CATEGORY_HEAVY",
    ]);
  });
});

describe("ref and term (MODEL-022)", () => {
  it("[MODEL-022] Ref.entityId and REF_KIND_KEY_ATTRIBUTE_MODIFIER", () => {
    const v = strictValidator("Ref");
    expect(v({ kind: "REF_KIND_CONDITION_VALUE", entityId: "condition.example" })).toBe(true);
    expect(v({ kind: "REF_KIND_CONDITION_VALUE", entityId: "Bad" })).toBe(false);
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
    expect(strictValidator("Term")({ kind: "TERM_KIND_PROFICIENCY_AT_LEAST", rank: "PROFICIENCY_RANK_UNSPECIFIED" })).toBe(false);
  });
});

describe("level-1 caster is computable (MODEL-023)", () => {
  it("[MODEL-023] GrantSpellcasting id, optional attribute, choiceIds; ChoiceFilter.traditionId", () => {
    const g = strictValidator("GrantSpellcasting");
    expect(g({ id: "arcane", kind: "SPELLCASTING_KIND_PREPARED", choiceIds: ["cantrips"] })).toBe(true);
    expect(g({ id: "Bad.Id", kind: "SPELLCASTING_KIND_PREPARED" })).toBe(false);
    expect(g({ kind: "SPELLCASTING_KIND_PREPARED", choiceIds: ["Bad.Id"] })).toBe(false);
    expect(strictValidator("ChoiceFilter")({ kind: "ENTITY_KIND_SPELL", traditionId: "tradition.example" })).toBe(true);
    expect(strictValidator("ChoiceFilter")({ traditionId: "Bad" })).toBe(false);
  });

  it("[MODEL-023] the fixture grants the class's initial proficiencies and wires spell choices", () => {
    const b = l1();
    const sels: Sel[] = [];
    const castingIds: string[] = [];
    for (const e of b.entities) {
      const choiceIds = new Set(effectsOf(e).flatMap((x) => (x.choiceSet ? [(x.choiceSet as { id: string }).id] : [])));
      for (const x of effectsOf(e)) {
        if (x.grantProficiency) sels.push((x.grantProficiency as { selector: Sel }).selector);
        const gs = x.grantSpellcasting as { id?: string; choiceIds?: string[] } | undefined;
        if (!gs) continue;
        expect(gs.id, `${e.id} grantSpellcasting.id`).toBeDefined();
        castingIds.push(gs.id!);
        expect(gs.choiceIds?.length, `${e.id} choiceIds`).toBeGreaterThan(0);
        for (const c of gs.choiceIds!) expect(choiceIds.has(c), `${e.id}: choice ${c}`).toBe(true);
      }
    }
    const has = (target: string, key?: string) => sels.some((s) => s.target === target && s.key === key);
    expect(has("SELECTOR_TARGET_PERCEPTION")).toBe(true);
    for (const save of ["fortitude", "reflex", "will"]) expect(has("SELECTOR_TARGET_SAVE", save), save).toBe(true);
    expect(sels.some((s) => s.target === "SELECTOR_TARGET_ARMOR_PROFICIENCY")).toBe(true);
    expect(sels.some((s) => s.target === "SELECTOR_TARGET_WEAPON_PROFICIENCY")).toBe(true);
    expect(castingIds.length).toBeGreaterThan(0);
    for (const id of castingIds) {
      expect(has("SELECTOR_TARGET_SPELL_ATTACK", id), id).toBe(true);
      expect(has("SELECTOR_TARGET_SPELL_DC", id), id).toBe(true);
    }
  });
});

describe("choice-equals terms (MODEL-027)", () => {
  it("[MODEL-027] Term carries a local-slug choiceId; value is the picked entity id", () => {
    const t = strictValidator("Term");
    expect(t({ kind: "TERM_KIND_CHOICE_EQUALS", choiceId: "chosen-spell", value: "spell.example-spark" })).toBe(true);
    expect(t({ kind: "TERM_KIND_CHOICE_EQUALS", choiceId: "Bad.Id", value: "spell.example-spark" })).toBe(false);
  });

  it("[MODEL-027] the fixture's choice-equals term names a ChoiceSet in its entity and its value is in the closure", () => {
    const b = l1();
    let found = 0;
    for (const e of b.entities) {
      const choiceIds = new Set(effectsOf(e).flatMap((x) => (x.choiceSet ? [(x.choiceSet as { id: string }).id] : [])));
      walkObjects(e, (o) => {
        if (o.kind !== "TERM_KIND_CHOICE_EQUALS") return;
        found++;
        expect(choiceIds.has(o.choiceId as string), `${e.id}: choiceId ${String(o.choiceId)}`).toBe(true);
        expect(o.value, `${e.id}: value is an entity id, not a compound string`).toMatch(/^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$/);
      });
    }
    expect(found, "fixture has a CHOICE_EQUALS term").toBeGreaterThan(0);
    const { refs } = closureReport(b);
    expect(refs.has("spell.example-spark")).toBe(true);
    const broken = structuredClone<typeof b>(b);
    walkObjects(broken, (o) => {
      if (o.kind === "TERM_KIND_CHOICE_EQUALS") o.value = "spell.does-not-exist";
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
        expect(owner.has(gs.id), `duplicate GrantSpellcasting.id ${gs.id}`).toBe(false);
        owner.set(gs.id, e.id);
      }
    }
    let crossEntity = 0;
    for (const e of b.entities) {
      walkObjects(e, (o) => {
        if (o.target !== "SELECTOR_TARGET_SPELL_ATTACK" && o.target !== "SELECTOR_TARGET_SPELL_DC") return;
        if (o.key === undefined) return;
        expect(owner.has(o.key as string), `${e.id}: ${String(o.target)} key ${JSON.stringify(o.key)}`).toBe(true);
        if (owner.get(o.key as string) !== e.id) crossEntity++;
      });
    }
    expect(crossEntity, "a SPELL_* key resolves to an entry granted by another entity").toBeGreaterThan(0);
  });

  it("[MODEL-028] the docs scope GrantSpellcasting.id to the character", () => {
    const model = readDoc("model.md");
    expectLine(docSection(model, "## Reference conventions"), ["`GrantSpellcasting.id`", "unique across the character"]);
    const migration = readDoc("migration", "s2-sf2e-data.md");
    const duties = docSection(migration, "## S2 validator duties");
    expectLine(duties, ["`GrantSpellcasting.id`", "unique across the bundle", "character-scoped"]);
    expectLine(duties, ["SPELL_ATTACK", "SPELL_DC"]);
    for (const line of duties.split("\n").filter((l) => l.includes("SPELL_ATTACK") || l.includes("SPELL_DC"))) {
      expect(line, "spell keys are not entity-local").not.toMatch(/resolves? within/);
    }
  });
});

describe("model.md conventions (MODEL-024)", () => {
  it("[MODEL-024] release order, reference conventions, toggles and core formulas are documented", () => {
    const doc = readDoc("model.md");
    const section = (h: string) => docSection(doc, h);
    const order = section("## Release order");
    for (const w of ["SOURCE_KIND_RULEBOOK", "SOURCE_KIND_ADVENTURE", "SOURCE_KIND_SCENARIO", "SOURCE_KIND_GUIDE",
      "SOURCE_KIND_ERRATA", "SOURCE_KIND_FAQ", "supersedes", "source.id"]) expect(order, w).toContain(w);
    const refs = section("## Reference conventions");
    for (const w of ["Selector.key", "fortitude", "movement.", "WEAPON_CATEGORY_", "ARMOR_CATEGORY_", "lore:",
      "Term.value", "TERM_KIND_SELF_CONDITION", "TERM_KIND_HAS_ENTITY", "trait.<name>", "REF_KIND_CHOICE",
      "REF_KIND_CONDITION_VALUE", "ACTIVATION_TOGGLED", "toggleId"]) expect(refs, w).toContain(w);
    const f = section("## Core formulas");
    for (const w of ["**max HP**", "**proficiency bonus**", "**check modifier**", "DC", "additionalSkills", "**key attribute**", "**class DC**"]) expect(f, w).toContain(w);
  });
});

describe("file layout (MODEL-025)", () => {
  it("[MODEL-025] types live in their frozen files and gen/ has no stale output", async () => {
    const file = async (m: string) => (await messageSchema(m)).file.name;
    expect(await file("ItemBody")).toBe("sf2e/v1/item");
    expect(await file("ItemVariant")).toBe("sf2e/v1/item");
    expect(await file("AncestryBody")).toBe("sf2e/v1/bodies");
    for (const e of ["FeatCategory", "EntityKind", "WeaponCategory", "ArmorCategory"]) {
      expect((await enumSchema(e)).file.name, e).toBe("sf2e/v1/common");
    }
    const protos = protoFiles().map((f) => f.name);
    const gen = readdirSync(join(repoRoot, "gen", "ts", "sf2e", "v1")).filter((n) => n.endsWith("_pb.js")).map((n) => n.slice(0, -6));
    expect(gen.sort()).toEqual(protos.sort());
  });
});

describe("versioning policy (MODEL-026)", () => {
  it("[MODEL-026] docs/versioning.md describes the breaking gate and the 0.x break procedure", () => {
    const doc = readDoc("versioning.md");
    expectTokens(docSection(doc, "## The breaking gate"), ["v0.1.0", "BUF_BREAKING_AGAINST", "In that PR only", "its own commit", "break commit's SHA", "merge commit", "fetch-depth: 0", "MINOR", "CHANGELOG.md", "release notes", "rewrite", "reset the override", "squash"]);
  });
});

describe("entity bodies in containers (MODEL-008)", () => {
  it("[MODEL-008] every body kind satisfies the bundle and REPLACE body rules (protovalidate)", async () => {
    const members = (await messageSchema("Entity")).oneofs.find((o) => o.name === "body")!.fields;
    const files = fixtureFiles("valid", "entity");
    expect(files.length, "one fixture per body member (MODEL-008)").toBe(members.length);
    const bundle = await messageSchema("ReleaseBundle");
    const override = await messageSchema("Override");
    const { schemaVersion, source, release } = l1() as L1 & { schemaVersion: string };
    for (const f of files) {
      const { value: standalone } = loadYaml(f) as { value: { id: string; provenance?: unknown } };
      // The standalone fixtures omit provenance, which a whole entity needs (MODEL-032).
      const value = { provenance: { sourceId: source.id, releaseDate: release.releaseDate }, ...standalone };
      expect(protovalidateViolations(bundle, { schemaVersion, source, release, entities: [value] }), `${f} in a ReleaseBundle`).toEqual([]);
      expect(
        protovalidateViolations(override, { targetId: value.id, op: "OVERRIDE_OP_REPLACE", entity: value }),
        `${f} in a REPLACE override`,
      ).toEqual([]);
    }
  });

  it("[MODEL-008] Entity.body is not required on its own; every ReleaseBundle entity needs one (protovalidate)", async () => {
    const entitySchema = await messageSchema("Entity");
    expect(protovalidateViolations(entitySchema, { id: "feat.example", traits: [{ name: "example" }] })).toEqual([]);
    const bundle = await messageSchema("ReleaseBundle");
    const good = l1();
    expect(protovalidateViolations(bundle, good)).toEqual([]);
    const broken = structuredClone<typeof good>(good);
    const first = broken.entities[0] as Record<string, unknown>;
    for (const k of Object.keys(first)) {
      if (!["id", "name", "rarity", "traits", "text", "effects", "provenance", "automation"].includes(k)) delete first[k];
    }
    expect(protovalidateViolations(bundle, broken).join()).toMatch(/body/);
  });
});

describe("dates (MODEL-029)", () => {
  const cases: [string, (d: string) => unknown][] = [
    ["SourceRelease.releaseDate", (d) => ({ sourceId: "example", releaseDate: d })],
    ["SourceRelease.retrievedOn", (d) => ({ sourceId: "example", releaseDate: "2026-01-15", retrievedOn: d })],
    ["ReleaseRef.releaseDate", (d) => ({ sourceId: "example", releaseDate: d })],
    ["Provenance.releaseDate", (d) => ({ sourceId: "example", releaseDate: d })],
    ["ManifestRelease.releaseDate", (d) => ({ releaseDate: d, path: "v1/x.json", sha256: "a".repeat(64) })],
  ];
  it.each(cases)("[MODEL-029] every date field accepts YYYY-MM-DD and rejects other forms (%s)", (field, make) => {
    const message = field.split(".")[0];
    const v = strictValidator(message);
    expect(v(make("2026-01-15")), `${field} 2026-01-15`).toBe(true);
    for (const bad of ["2026-1-15", "2026-01-5", "20260115", "15/01/2026"]) {
      expect(v(make(bad)), `${field} ${bad}`).toBe(false);
    }
  });
});

describe("review fixes: documented rules", () => {
  it("[MODEL-024] the feat slots subsection says which feats each slot takes", () => {
    const slots = docSubsection(readDoc("model.md"), "### Feat slots");
    expectTokens(slots, ["class slot", "skill slot", "general slot", "ancestry slot", "archetype slot", "FEAT_CATEGORY_ARCHETYPE",
      "skill trait", "dedication feat", "Free Archetype", "GrantFeatSlot"]);
  });

  it("[MODEL-024] release order makes supersedes a hard constraint", () => {
    const doc = readDoc("model.md");
    expect(doc.indexOf("\n## Release order\n"), "Release order precedes Stacking").toBeLessThan(doc.indexOf("\n## Stacking\n"));
    expectTokens(docSection(doc, "## Release order"), ["after every release it supersedes", "ReleaseRef", "cycle", "releaseDate", "Kind rank", "source.id"]);
  });

  it.each<[string, string]>([
    ["model.md", readDoc("model.md")],
    ["s2-sf2e-data.md", readFileSync(join(import.meta.dirname, "..", "docs", "migration", "s2-sf2e-data.md"), "utf8")],
  ])("[MODEL-012] the S2 duties in %s cover PATCH body members and unique local ids", (name, doc) => {
    const duties = docSection(doc, name === "model.md" ? "## Validation layers" : "## S2 validator duties");
    expectLine(duties, ["fieldMask", "PATCH", "feat.level", "names the target's body member"]);
    expectLine(duties, ["`Effect.id`", "`ChoiceSet.id`", "unique within an entity"]);
  });

  it("[MODEL-014] the package ships buf.yaml and buf.lock and documents the protovalidate dependency", () => {
    const root = join(import.meta.dirname, "..");
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { files: string[] };
    for (const f of ["proto", "gen", "buf.yaml", "buf.lock"]) expect(pkg.files, f).toContain(f);
    const readme = readFileSync(join(root, "README.md"), "utf8");
    for (const w of ["buf.build/bufbuild/protovalidate", "buf/validate/validate.proto", "buf export"]) {
      expect(readme, w).toContain(w);
    }
  });

  it("[MODEL-026] the 0.x break procedure keeps the override until the new tag exists", () => {
    const gate = docSection(readDoc("versioning.md"), "## The breaking gate");
    expectTokens(gate, ["BUF_BREAKING_AGAINST", "follow-up"]);
    expectLine(gate, ["follow-up PR removes the override", "new tag exists"]);
    expect(gate.indexOf("BUF_BREAKING_AGAINST"), "override is set before it is removed").toBeLessThan(gate.indexOf("follow-up"));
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
    for (const [h, min] of [["## Stacking", 2], ["## Core formulas", 8]] as const) {
      const blocks = quoteBlocks(sectionOf(doc, h));
      expect(blocks.length, `${h}: quotes`).toBeGreaterThanOrEqual(min);
      for (const b of blocks) {
        const last = b.split("\n").at(-1)!;
        expect(last, `${h}: citation for "${b.slice(0, 60)}…"`).toMatch(/^> — \*Starfinder Player Core\*, p\. \d+/);
      }
    }
  });

  it("[MODEL-030] progression.standard matches the Player Core advancement schedule", () => {
    const prog = l1().entities.find((e) => e.id === "progression.standard")!.progression as {
      level1FreeBoosts: number;
      alternateAncestryFreeBoosts: number;
      boostLevels: number[];
      boostsPerLevel: number;
      featSlots: { level: number; category: string }[];
      skillIncreaseLevels: number[];
      startingWealth: { credits: number };
    };
    const levels = (c: string) => prog.featSlots.filter((s) => s.category === `FEAT_CATEGORY_${c}`).map((s) => s.level);
    const range = (from: number, step: number) => Array.from({ length: 20 }, (_, i) => i + 1).filter((l) => l >= from && (l - from) % step === 0);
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
  "Annotation", "RulesCitation", // the annotation types themselves
  "EntityKind", "Provenance",
  "Effect", "Note", "GrantEntity", "EntityIdList", "ChoiceSet",
  "RefKind", "Operator", "Expr", "Ref", "Op", "LevelTable", "LevelTableEntry",
  "Selector",
  "OverrideOp", "Override",
  "TermKind", "CompareOp", "Predicate", "PredicateList", "Term", "Compare",
  "Automation", "Entity",
  "SourceKind", "License", "Source", "SourceRelease", "ReleaseRef",
  "TextOrigin", "TextBlock",
  "ReleaseBundle", "Manifest", "ManifestSource", "ManifestRelease",
  "SubclassBody",
];

const PAGE_REF = /\b(pp?\.?\s*\d|pg\.?\s*\d|pages?\s+\d|lines?\s+\d)/i;
const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?\*\//g;
const CITATION = /Rules:|Modelling choice:/;

type Annotated = { where: string; kind: "message" | "enum" | "field" | "enum value"; annotations: Annotation[] };

/** Every annotation option in a file, by declaration, field and enum value; and its top-level declarations. */
function fileAnnotations(file: DescFile): { top: Annotated[]; all: Annotated[] } {
  const all: Annotated[] = [];
  const top: Annotated[] = [];
  const add = (where: string, kind: Annotated["kind"], annotations: Annotation[]) => {
    const a = { where: `${file.name}.proto ${where}`, kind, annotations };
    all.push(a);
    return a;
  };
  const walkEnum = (e: DescEnum) => {
    const a = add(e.typeName, "enum", getOption(e, enum_annotations));
    for (const v of e.values) add(`${e.typeName}.${v.name}`, "enum value", getOption(v, enum_value_annotations));
    return a;
  };
  const walkMessage = (m: DescMessage): Annotated => {
    const a = add(m.typeName, "message", getOption(m, message_annotations));
    for (const f of m.fields) add(`${m.typeName}.${f.name}`, "field", getOption(f, field_annotations));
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
      if (!book.startsWith("Starfinder ")) problems.push(`book does not start with "Starfinder ": ${JSON.stringify(book)}`);
      if (headings.length === 0) problems.push("no headings");
      for (const h of headings) {
        if (h.trim() === "") problems.push("empty heading");
        else if (h.includes("›")) problems.push(`heading contains ›: ${h}`);
        else if (PAGE_REF.test(h)) problems.push(`page or line reference: ${h}`);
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
  return [...text.matchAll(COMMENT)].map((m) => m[0]).filter((c) => CITATION.test(c));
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
    ["Starfinder GM Core", "Running the Game", "Special Considerations", "Narrative Collaboration", "Story Points"],
  ],
  "BonusType.BONUS_TYPE_POTENCY": [
    ["Starfinder GM Core", "Building Games", "Variant Rules", "Automatic Bonus Progression"],
    ["Starfinder Player Core", "Introduction", "Key Terms", "Bonuses and Penalties"],
  ],
};

describe("rules citations (MODEL-033)", async () => {
  const files = (await schemaFiles()).map((f) => fileAnnotations(f));
  const top = files.flatMap((f) => f.top);
  const all = files.flatMap((f) => f.all);

  it("[MODEL-033] every top-level declaration carries an annotation or is named plumbing", () => {
    const allow = new Set(PLUMBING);
    const unclassified = top
      .filter((d) => !allow.has(d.where.split(" ")[1].replace(/^sf2e\.v1\./, "")))
      .filter((d) => d.annotations.length === 0)
      .map((d) => d.where);
    expect(unclassified, "add a (message_annotations) or (enum_annotations) option, or allowlist plumbing").toEqual([]);
  });

  it("[MODEL-033] every plumbing name exists", () => {
    const names = new Set(top.map((d) => d.where.split(" ")[1].replace(/^sf2e\.v1\./, "")));
    expect(PLUMBING.filter((n) => !names.has(n))).toEqual([]);
    expect(new Set(PLUMBING).size, "no duplicate allowlist names").toBe(PLUMBING.length);
  });

  it("[MODEL-033] every annotation names a Starfinder book and printed headings without a page or line, or a non-empty modelling choice", () => {
    const bad = all.flatMap((d) => d.annotations.flatMap((a) => annotationProblems(a).map((p) => `${d.where}: ${p}`)));
    expect(bad).toEqual([]);
  });

  it("[MODEL-033] the walker reads annotations on messages, enums, fields and enum values", () => {
    const kinds = new Set(all.filter((d) => d.annotations.length > 0).map((d) => d.kind));
    expect([...kinds].sort()).toEqual(["enum", "enum value", "field", "message"]);
    const price = top.find((d) => d.where === "sf2e/v1/common.proto sf2e.v1.Price");
    expect(price?.annotations.map((a) => a.kind.case === "rules" ? [a.kind.value.book, ...a.kind.value.headings] : a.kind.value)).toEqual([
      ["Starfinder Player Core", "Equipment", "Price"],
      ["Starfinder Player Core", "Equipment", "Credits and Currency"],
    ]);
  });

  it("[MODEL-033] the annotation check rejects malformed annotations", () => {
    const rules = (book: string, headings: string[]) => create(AnnotationSchema, { kind: { case: "rules", value: { book, headings } } });
    const choice = (value: string) => create(AnnotationSchema, { kind: { case: "modellingChoice", value } });
    expect(annotationProblems(rules("Starfinder Player Core", ["Conditions Appendix", "Off-Guard"]))).toEqual([]);
    expect(annotationProblems(rules("Starfinder Player Core", ["Skills", "Step 3", "Help"])), "no false positive inside a word").toEqual([]);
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
    for (const page of ["p. 12", "pp. 12-13", "p 12", "pg. 12", "pg 12", "page 7", "line 3", "Spells (p. 295)"]) {
      malformed.push([page, rules("Starfinder Player Core", ["Spells", page])]);
    }
    for (const [label, a] of malformed) expect(annotationProblems(a), label).not.toEqual([]);
  });

  it("[MODEL-033] the named enum values carry exactly their annotations", () => {
    const got = (name: string) => all.find((d) => d.where.endsWith(` sf2e.v1.${name}`))?.annotations
      .map((a) => a.kind.case === "rules" ? [a.kind.value.book, ...a.kind.value.headings] : [a.kind.case]);
    for (const [name, want] of Object.entries(VALUE_ANNOTATIONS)) expect(got(name), name).toEqual(want);
  });

  it("[MODEL-033] no proto comment cites a rule", () => {
    const bad = protoFiles().flatMap((f) => citationComments(f.text).map((l) => `${f.name}.proto: ${l.trim()}`));
    expect(bad, "move the citation into an annotation option").toEqual([]);
  });

  it("[MODEL-033] the comment check finds citations in line, trailing and block comments", () => {
    const fixture = [
      "// Rules: Starfinder Player Core › Conditions Appendix › Off-Guard",
      "message A {",
      "  int32 range = 1; // Modelling choice: kinds are listed once",
      "  /* Rules: Starfinder Player Core › Spells › Range */",
      "  /* A block comment",
      "     Rules: Starfinder Player Core › Spells › Area */",
      "  int32 b = 2 [(field_annotations) = {modelling_choice: \"no book source\"}];",
      "  // A prose comment.",
      "}",
    ].join("\n");
    expect(citationComments(fixture)).toEqual([
      "// Rules: Starfinder Player Core › Conditions Appendix › Off-Guard",
      "// Modelling choice: kinds are listed once",
      "/* Rules: Starfinder Player Core › Spells › Range */",
      "/* A block comment\n     Rules: Starfinder Player Core › Spells › Area */",
    ]);
  });
});
