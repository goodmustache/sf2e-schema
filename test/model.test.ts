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
