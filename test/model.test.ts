// Tests for docs/specs/data-model.md.
import { readdirSync } from "node:fs";
import { join } from "node:path";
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

  it("[MODEL-004] invalid common fixtures fail at least one layer", async () => {
    const files = fixtureFiles("invalid", "common");
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const r = await runFixture(f);
      expect(r.schemaOk && r.fromJsonOk && r.roundTripOk, `${f}: ${r.schemaErrors} ${r.fromJsonError ?? ""}`).toBe(false);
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
