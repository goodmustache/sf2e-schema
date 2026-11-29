// Tests for docs/specs/data-model.md (MODEL-013).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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

  it("[MODEL-013] latestTag ignores pre-release and non-semver tags", () => {
    expect(latestTag(tempRepo(["v0.9.1", "v0.10.0", "v0.2.0-rc.1", "v0.11.0-beta", "vnext"]))).toBe("v0.10.0");
    expect(latestTag(tempRepo(["v0.11.0-rc.1", "vnext", "v1"]))).toBeUndefined();
  });

  it("[MODEL-013] skips when no tag exists", () => {
    const env = { ...process.env };
    delete env.BUF_BREAKING_AGAINST;
    const r = spawnSync("node", [script], { cwd: tempRepo([]), encoding: "utf8", env });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("no v* tag yet");
  });

  it("[MODEL-013] exits non-zero when git tag fails (not a git repository)", () => {
    const dir = mkdtempSync(join(tmpdir(), "breaking-nogit-"));
    dirs.push(dir);
    const env: NodeJS.ProcessEnv = { ...process.env, GIT_CEILING_DIRECTORIES: dirname(dir) };
    delete env.BUF_BREAKING_AGAINST;
    expect(() => latestTag(dir, env)).toThrow();
    const r = spawnSync("node", [script], { cwd: dir, encoding: "utf8", env });
    expect(r.status, r.stdout + r.stderr).not.toBe(0);
    expect(r.stdout).not.toContain("no v* tag yet");
  });

  const hasBuf = spawnSync("buf", ["--version"], { stdio: "ignore" }).status === 0;
  it.skipIf(!hasBuf)(
    `[MODEL-013] detects a breaking change after a v* tag${hasBuf ? "" : " (skipped: buf not on PATH)"}`,
    () => {
      const dir = tempRepo([]);
      const git = (...args: string[]) =>
        execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "user.name=t",
          "-c", "user.email=t@example.com", ...args], { cwd: dir, stdio: "pipe" });
      const proto = join(dir, "proto", "example", "v1", "example.proto");
      mkdirSync(dirname(proto), { recursive: true });
      writeFileSync(join(dir, "buf.yaml"), "version: v2\nmodules:\n  - path: proto\nbreaking:\n  use:\n    - FILE\n");
      writeFileSync(proto, 'edition = "2023";\n\npackage example.v1;\n\nmessage Thing {\n  string name = 1;\n}\n');
      git("add", ".");
      git("commit", "-q", "-m", "schema");
      git("tag", "v0.1.0");
      const env = { ...process.env };
      delete env.BUF_BREAKING_AGAINST;
      const run = () => spawnSync("node", [script], { cwd: dir, encoding: "utf8", env });

      const clean = run();
      expect(clean.status, clean.stdout + clean.stderr).toBe(0);
      expect(clean.stdout).toContain("comparing against v0.1.0");

      writeFileSync(proto, readFileSync(proto, "utf8").replace("string name = 1;", "string title = 1;"));
      const broken = run();
      expect(broken.status, broken.stdout + broken.stderr).not.toBe(0);
    },
    60_000,
  );
});
