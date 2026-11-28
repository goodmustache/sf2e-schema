// Tests for docs/specs/data-model.md (MODEL-013).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { latestTag } from "../scripts/buf-breaking.mjs";

const script = join(import.meta.dirname, "..", "scripts", "buf-breaking.mjs");
const dirs: string[] = [];

function tempRepo(tags: string[]): string {
  const dir = mkdtempSync(join(tmpdir(), "breaking-"));
  dirs.push(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
  git("init", "-q");
  git("-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "init");
  for (const t of tags) git("-c", "tag.gpgsign=false", "-c", "commit.gpgsign=false", "tag", t);
  return dir;
}

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("tag-based breaking check", () => {
  it("[MODEL-013] latestTag picks the highest semver v* tag", () => {
    expect(latestTag(tempRepo(["v0.2.0", "v0.10.0", "v0.9.1"]))).toBe("v0.10.0");
    expect(latestTag(tempRepo([]))).toBeUndefined();
  });

  it("[MODEL-013] skips when no tag exists", () => {
    const env = { ...process.env };
    delete env.BUF_BREAKING_AGAINST;
    const r = spawnSync("node", [script], { cwd: tempRepo([]), encoding: "utf8", env });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("no v* tag yet");
  });
});
