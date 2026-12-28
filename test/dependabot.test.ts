// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/schema-tooling.md: the Dependabot configuration (SCHEMA-011).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { root } from "./helpers/workflow.js";

// A helper this file imports can start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

interface Group {
  patterns?: string[];
  "exclude-patterns"?: string[];
  "update-types"?: string[];
}
interface Update {
  "package-ecosystem": string;
  directory: string;
  schedule: { interval: string };
  cooldown?: { "default-days"?: number };
  "commit-message"?: { prefix?: string };
  assignees?: string[];
  groups?: Record<string, Group>;
  ignore?: unknown;
}

const file = join(root, ".github", "dependabot.yml");
const text = existsSync(file) ? readFileSync(file, "utf8") : "";
const config = (text ? parse(text) : { updates: [] }) as {
  version?: number;
  updates: Update[];
};
const entry = (ecosystem: string): Update | undefined =>
  config.updates.find((u) => u["package-ecosystem"] === ecosystem);

/** Every dependency name in the root manifest. */
const manifest = JSON.parse(
  readFileSync(join(root, "package.json"), "utf8"),
) as Record<string, Record<string, string> | undefined>;
const dependencies = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
].flatMap((k) => Object.keys(manifest[k] ?? {}));
/** Whether a Dependabot pattern (`*` matches any run of characters) names a dependency of the repository. */
const matchesDependency = (pattern: string): boolean => {
  const [first, ...rest] = pattern.split("*");
  const matches = (name: string): boolean => {
    if (!name.startsWith(first)) return false;
    if (rest.length === 0) return name === first;
    let at = first.length;
    for (const [i, part] of rest.entries()) {
      const found =
        i === rest.length - 1
          ? name.length - part.length
          : name.indexOf(part, at);
      if (found < at || !name.startsWith(part, found)) return false;
      at = found + part.length;
    }
    return true;
  };
  return dependencies.some(matches);
};
const ALL = ["major", "minor", "patch"];

describe("Dependabot configuration", () => {
  it("[SCHEMA-011] updates Bun packages and GitHub Actions from the repository root only", () => {
    expect(config.version).toBe(2);
    expect(
      config.updates.map((u) => [u["package-ecosystem"], u.directory]),
    ).toEqual([
      ["bun", "/"],
      ["github-actions", "/"],
    ]);
  });

  it.each(["bun", "github-actions"])(
    "[SCHEMA-011] %s updates run weekly after a 7-day cooldown",
    (ecosystem) => {
      const u = entry(ecosystem);
      expect(u?.schedule).toEqual({ interval: "weekly" });
      expect(u?.cooldown).toEqual({ "default-days": 7 });
    },
  );

  it("[SCHEMA-011] groups the toolchains, majors included, ahead of the remaining minor and patch updates", () => {
    // Groups run in file order, and a later group skips a dependency an earlier one handled, so the order matters.
    expect(Object.keys(entry("bun")?.groups ?? {})).toEqual([
      "oxlint",
      "protobuf-es",
      "bun-minor-and-patch",
    ]);
    expect(entry("bun")?.groups).toEqual({
      oxlint: { patterns: ["oxlint", "tsrs"], "update-types": ALL },
      "protobuf-es": {
        patterns: [
          "@bufbuild/protobuf",
          "@bufbuild/protoc-gen-es",
          "@bufbuild/protovalidate",
        ],
        "update-types": ALL,
      },
      "bun-minor-and-patch": { "update-types": ["minor", "patch"] },
    });
    expect(entry("github-actions")?.groups).toEqual({
      "actions-minor-and-patch": { "update-types": ["minor", "patch"] },
    });
  });

  it("[SCHEMA-011] ignores nothing", () => {
    expect(entry("bun")?.ignore).toBeUndefined();
    expect(entry("github-actions")?.ignore).toBeUndefined();
  });

  it("[SCHEMA-011] groups name exact dependencies, and each toolchain group has all of its family", () => {
    // The pattern-less catch-all counts as more specific than a wildcard and takes its dependencies, so a wildcard
    // group would never apply.
    const groups: Record<string, Group | undefined> =
      entry("bun")?.groups ?? {};
    const names = Object.values(groups).flatMap((g) => [
      ...(g?.patterns ?? []),
      ...(g?.["exclude-patterns"] ?? []),
    ]);
    expect(names.length).toBeGreaterThan(0);
    expect(
      names.filter((n) => n.includes("*") || ![...dependencies].includes(n)),
    ).toEqual([]);
    const members = (group: string): string[] =>
      [...(groups[group]?.patterns ?? [])].sort();
    const family = (prefix: string): string[] =>
      [...dependencies].filter((d) => d.startsWith(prefix)).sort();
    expect(family("@bufbuild/"), "protobuf-es").toEqual(members("protobuf-es"));
  });

  it("[SCHEMA-011] names only dependencies the repository has", () => {
    const names = Object.values(entry("bun")?.groups ?? {}).flatMap((g) => [
      ...(g.patterns ?? []),
      ...(g["exclude-patterns"] ?? []),
    ]);
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => !matchesDependency(n))).toEqual([]);
  });

  it("[SCHEMA-011] is printable ASCII", () => {
    expect(text).not.toBe("");
    const bad = text
      .split("\n")
      .flatMap((line, i) =>
        /[^\x20-\x7e]/.test(line) ? [`${i + 1}: ${JSON.stringify(line)}`] : [],
      );
    expect(bad).toEqual([]);
  });

  it.each(["bun", "github-actions"])(
    "[SCHEMA-011] assigns %s update PRs to XenoPhex",
    (ecosystem) => {
      expect(entry(ecosystem)?.assignees).toEqual(["XenoPhex"]);
    },
  );

  it("[SCHEMA-011] labels Bun updates deps and Actions updates ci in commit messages", () => {
    expect(entry("bun")?.["commit-message"]).toEqual({ prefix: "deps" });
    expect(entry("github-actions")?.["commit-message"]).toEqual({
      prefix: "ci",
    });
  });
});
