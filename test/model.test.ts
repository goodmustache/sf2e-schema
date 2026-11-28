// Tests for docs/specs/data-model.md.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkBoth, loadYaml, messageSchema, strictValidator } from "./helpers/model.js";

const fixturesRoot = join(import.meta.dirname, "fixtures");

function fixtureFiles(kind: "valid" | "invalid", area: string): string[] {
  return readdirSync(join(fixturesRoot, kind, area))
    .filter((n) => n.endsWith(".yaml"))
    .sort()
    .map((n) => `${kind}/${area}/${n}`);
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
  const entity = { id: "feat.example", name: "Example", feat: {} };

  it("[MODEL-009] override ops validate", async () => {
    const schema = await messageSchema("Override");
    const cases = [
      { targetId: "feat.example", op: "OVERRIDE_OP_REPLACE", entity, reason: "errata", errataRef: "errata-1" },
      {
        targetId: "feat.example",
        op: "OVERRIDE_OP_PATCH",
        fieldMask: "feat.level,traits",
        entity: { id: "feat.example", traits: [{ name: "example" }] },
      },
      { targetId: "feat.example", op: "OVERRIDE_OP_REMOVE" },
    ];
    for (const c of cases) {
      const r = checkBoth(schema, "Override", c);
      expect(r.schemaOk, `${c.op}: ${r.schemaErrors}`).toBe(true);
      expect(r.fromJsonOk, `${c.op}: ${r.fromJsonError}`).toBe(true);
      expect(r.roundTripOk, c.op).toBe(true);
    }
    const v = strictValidator("Override");
    expect(v({ targetId: "Bad", op: "OVERRIDE_OP_REMOVE" })).toBe(false);
    expect(v({ targetId: "feat.a", op: "OVERRIDE_OP_UNSPECIFIED" })).toBe(false);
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
      source: { id: "example", title: "Example", kind: "SOURCE_KIND_RULEBOOK", license: "LICENSE_ORC" },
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

const ENTITY_ID_KEYS = new Set([
  "entityId", "targetId", "ancestryId", "classId", "featureIds", "spellIds", "traditions", "traditionId",
  "movementId", "senseId", "damageTypeId", "groupId", "overrides",
]);
// Id-shaped keys that name something local to an entity, not an entity.
const LOCAL_ID_KEYS = new Set(["choiceId", "toggleId", "sourceId"]);

function collectRefs(node: unknown, parent: string, out: Set<string>, stray: string[]): void {
  const add = (v: unknown) => {
    if (typeof v === "string") out.add(v);
    else if (Array.isArray(v)) v.forEach(add);
  };
  if (Array.isArray(node)) {
    for (const n of node) collectRefs(n, parent, out, stray);
    return;
  }
  if (typeof node !== "object" || node === null) return;
  const obj = node as Record<string, unknown>;
  if (obj.kind === "TERM_KIND_HAS_ENTITY") add(obj.value);
  for (const [k, v] of Object.entries(obj)) {
    if (ENTITY_ID_KEYS.has(k)) add(v);
    else if (k === "ids" && parent === "explicit") add(v);
    else if (k === "fixed" && (parent === "grantLanguage" || parent === "languages")) add(v);
    else if (/Ids?$/.test(k) && !LOCAL_ID_KEYS.has(k)) stray.push(k);
    collectRefs(v, k, out, stray);
  }
}

interface BundleValue {
  source: { id: string };
  release: { sourceId: string };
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
    const slots = (byId.get("variant.free-archetype")!.effects as { grantFeatSlot: { level: number; category: string } }[]).map(
      (e) => e.grantFeatSlot,
    );
    expect(slots.map((s) => s.level)).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20]);
    for (const s of slots) expect(s.category).toBe("FEAT_CATEGORY_ARCHETYPE");
    const prog = byId.get("progression.standard")!.progression as { maxRankByLevel: { level: number }[] };
    expect(prog.maxRankByLevel.map((m) => m.level)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});

describe("level-1 caster bundle closure (negative)", () => {
  it("[MODEL-011] a dangling reference is reported by the closure check", () => {
    const { value } = loadYaml("valid/l1-caster/bundle.yaml") as { value: BundleValue };
    const broken = structuredClone(value) as unknown as { entities: Record<string, unknown>[] } & BundleValue;
    const ancestry = broken.entities.find((e) => e.id === "heritage.example-hearth");
    expect(ancestry, "fixture has a heritage").toBeDefined();
    (ancestry!.heritage as { ancestryId: string }).ancestryId = "ancestry.does-not-exist";
    expect(closureReport(value).unresolved).toEqual([]);
    expect(closureReport(broken).unresolved).toEqual(["ancestry.does-not-exist"]);
  });
});

describe("fixtures (all)", () => {
  it("[MODEL-004] every valid fixture passes both layers; every invalid fixture fails the named layer", async () => {
    const valid = allYaml("valid");
    const invalid = allYaml("invalid");
    expect(valid.length).toBeGreaterThan(40);
    for (const name of ["bad-id", "unknown-enum", "stray-field", "unspecified-enum", "double-oneof", "phase0-type-field"]) {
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
    for (const h of ["## Release order", "## Stacking", "## Overrides", "## Choice scope", "## Validation layers"]) {
      expect(doc, h).toContain(`\n${h}\n`);
    }
    const layers = doc.slice(doc.indexOf("## Validation layers"));
    for (const w of ["fromJson", "fieldMask", "minItems", "oneof"]) expect(layers, w).toContain(w);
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
        const spec = m[1]!;
        if (spec.startsWith("@bufbuild/protobuf")) continue;
        expect(spec.startsWith("."), `${f}: ${spec}`).toBe(true);
        expect(() => readFileSync(join(dirname(f), spec)), `${f}: ${spec}`).not.toThrow();
      }
    }
  });
});
