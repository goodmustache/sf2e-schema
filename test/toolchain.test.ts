// Tests for docs/specs/release.md: Bun is the runtime and package manager (RELEASE-007, RELEASE-010).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const pkg = JSON.parse(read("package.json")) as {
  packageManager: string;
  engines: Record<string, string>;
  scripts: Record<string, string>;
};

describe("Bun as runtime and package manager", () => {
  it("[RELEASE-010] bunfig.toml turns off .env loading, links in isolation and runs tools on Bun", () => {
    expect(read("bunfig.toml")).toBe('env = false\n\n[install]\nlinker = "isolated"\n\n[run]\nbun = true\n');
  });

  it("[RELEASE-007] package.json names Bun 1.4.5 and no Node engine", () => {
    expect(pkg.packageManager).toBe("bun@1.4.5");
    expect(pkg.engines).toEqual({ bun: ">=1.4.5" });
  });

  it("[RELEASE-007] package scripts run on Bun", () => {
    for (const name of ["breaking", "spec:check", "guard", "release:check"]) {
      expect(pkg.scripts[name]).toMatch(/^bun scripts\//);
    }
    expect(pkg.scripts["test"]).toBe("bun --bun vitest run");
    for (const [name, script] of Object.entries(pkg.scripts)) {
      expect(script, name).not.toContain("pnpm");
      expect(script, name).not.toMatch(/\bnode\b/);
    }
  });

  it("[RELEASE-007] every script's shebang is bun, except the one that can't be edited", () => {
    const files = ["scripts", ".claude/hooks"].flatMap((dir) =>
      readdirSync(join(root, dir))
        .filter((f) => f.endsWith(".mjs"))
        .map((f) => `${dir}/${f}`),
    );
    const checked = files.filter((f) => f !== "scripts/repo-guard.mjs" && read(f).startsWith("#!"));
    expect(checked.length).toBeGreaterThan(0);
    for (const f of checked) expect(read(f).split("\n")[0], f).toBe("#!/usr/bin/env bun");
  });

  it("[RELEASE-007] the repository has bun.lock and no pnpm files", () => {
    expect(existsSync(join(root, "bun.lock"))).toBe(true);
    expect(existsSync(join(root, "pnpm-lock.yaml"))).toBe(false);
    expect(existsSync(join(root, "pnpm-workspace.yaml"))).toBe(false);
  });
});
