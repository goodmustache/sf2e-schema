# sf2e-schema Release Automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish sf2e-schema's delta and semver channels from GitHub Actions with no manual step, in upstream and in forks.

**Architecture:** Four zero-dependency Node scripts hold the decisions (versions, when to rebuild delta, a channel's site, Pages assembly). One workflow, `publish.yml`, calls them from read-only jobs; two write jobs without a checkout publish the releases; a deploy job combines the two sites.

**Tech Stack:** Node 26 `.mjs` with `.d.mts`, vitest 5, GitHub Actions, `gh`.

**Spec:** `docs/superpowers/specs/2026-11-30-release-automation-design.md`; living spec `docs/specs/release.md`.

## Global Constraints

- Scripts use only Node built-ins, `git` and `gh`. Each has a `.d.mts`, and runs its CLI under `import.meta.main`.
- Actions: `checkout@v7`, `setup-node@v7`, `pnpm/action-setup@v6`, `bufbuild/buf-action@v1` (1.75.0), `upload-artifact@v7`, `download-artifact@v8`, `configure-pages@v6`, `upload-pages-artifact@v5`, `deploy-pages@v5`. Node 26.
- Asset names. Delta: `site-<sha>-<run>-<attempt>.tar.gz`, `version-<sha>-<run>-<attempt>.json`, `sf2e-schema-<sha>-<run>-<attempt>.tar.gz`. Semver: `site.tar.gz`, `version.json`, `sf2e-schema-vX.Y.Z.tar.gz`; a rebuild adds `site-<run>-<attempt>.tar.gz`. `<sha>` is the full commit. Assets are only added, never replaced.
- `version.json`: `{ "channel": "delta" | "semver", "version": "X.Y.Z", "commit": "<sha>", "upstreams": {} }`.
- Workflow values reach shell through `env`, never `${{ }}` inside `run`.
- Tests cite `[RELEASE-NNN]`. Specs, commits and docs carry no history of how decisions were made.

## Review Focus

1. **CRLF or trailing spaces in `CHANGELOG.md`**: the section is still found. _(Task 1)_
2. **A changelog heading that only starts like the version** (`## 0.3.0-rc.1` or `## 10.3.0` for `0.3.0`): not matched. _(Task 1)_
3. **A re-run of an older release after a newer tag exists off its history**: still releases. _(Task 1)_
4. **`GITHUB_REPOSITORY` with unexpected characters**: rejected, not written into HTML. _(Task 3)_
5. **More than 100 releases, drafts and prereleases**: the highest published release with a site is still chosen. _(Task 4)_

---

### Task 1: Version logic

**Files:** Create `scripts/release.mjs`, `scripts/release.d.mts`, `test/release.test.ts`. Modify `scripts/buf-breaking.mjs`, `scripts/buf-breaking.d.mts` (re-export `latestTag`).

**Produces:**

```ts
export function parseVersion(
  text: string,
): [number, number, number] | undefined; // exact X.Y.Z, no leading zeros
export function compareVersions(a: string, b: string): number; // throws on a malformed version
export function releaseTags(
  cwd?: string,
  env?: NodeJS.ProcessEnv,
  opts?: { merged?: boolean },
): string[]; // highest first; throws if git fails
export function latestTag(
  cwd?: string,
  env?: NodeJS.ProcessEnv,
): string | undefined;
export function changelogSection(
  changelog: string,
  version: string,
): string | undefined; // trimmed; undefined if absent or empty
export function checkVersion(i: {
  version: string;
  latest?: string;
  changelog: string;
}): string | undefined; // the problem
export interface Plan {
  release: boolean;
  rebuild: boolean;
  tag?: string;
}
export function planPush(i: {
  version: string;
  before: string;
  tags: string[];
  merged: string[];
  changelog: string;
}): Plan;
export function planManual(i: {
  version: string;
  tags: string[];
  changelog: string;
  hasScript: (tag: string) => boolean;
}): Plan;
```

Planning throws an `Error` naming the version when it must fail. CLI: `check`; `plan --event push --before <sha>`; `plan --event manual`. `plan` writes `notes.md` when `release` or `rebuild`, and prints `release=`, `rebuild=`, `tag=` lines.

- [ ] Write failing tests:
  - `[RELEASE-001]` table for `checkVersion`: (`0.2.0`,`v0.2.0`) pass; (`0.0.0`, none) pass; (`0.3.0`,`v0.2.0`) with section pass, without or with an empty section fail; (`0.1.0`,`v0.2.0`) fail; (`0.9.1`,`v0.10.0`) fail; (`0.1.0`, none) needs a section; `01.0.0`, `0.3`, `v0.3.0`, `0.3.0-rc.1` fail.
  - `[RELEASE-001]` `check` exits 1 outside a git repository.
  - `[RELEASE-002]` `planPush`: same version no; `0.2.0`→`0.3.0` release `v0.3.0`; any → `0.0.0` no; V below a merged tag throws; `tags: ["v0.4.0"]`, `merged: ["v0.2.0"]`, V `0.3.0` releases; V equal to an existing merged tag releases (re-run).
  - `[RELEASE-002]` CLI `plan --event push` in a temporary repo: all-zero `before` and a `before` without `version` count as `0.0.0`; a `before` that isn't a commit fails.
  - `[RELEASE-002]` `planManual`: untagged V releases; untagged V without a section throws; tagged V rebuilds the highest tag; `hasScript` false throws.
  - `[RELEASE-003]` `changelogSection`: stops at the next `## X.Y.Z`; keeps `## Other` and `###` inside; CRLF; trailing spaces; ignores `## 0.3.0-rc.1` and `## 10.3.0`.
- [ ] Run `pnpm vitest run test/release.test.ts`; expect failure on the missing module.
- [ ] Implement; move `latestTag` out of `buf-breaking.mjs`. Run `pnpm test && pnpm typecheck`; expect pass, with `test/breaking.test.ts` unchanged.
- [ ] Commit: `feat(release): plan semver releases from package.json (RELEASE-001 to RELEASE-003)`.

### Task 2: When to rebuild delta

**Files:** Create `scripts/delta.mjs`, `scripts/delta.d.mts`, `test/delta.test.ts`.

**Produces:**

```ts
export interface VersionInfo {
  channel: "delta" | "semver";
  version: string;
  commit: string;
  upstreams: Record<string, { repo: string; ref: string; commit: string }>;
}
export function parseVersionInfo(
  text: string | undefined,
): VersionInfo | undefined; // undefined if missing or malformed
export function needsDelta(i: {
  event: string;
  head: string;
  deltaCommit?: string;
  info?: VersionInfo;
  upstreams: Record<string, string>;
}): boolean; // upstreams: name -> current commit
```

CLI `plan --event <event> --head <sha>` reads the `delta` ref and `version-<sha>.json` through `gh` (`GH_REPO`), and prints `build=true|false`. A 404 means missing; any other `gh` failure exits 1.

- [ ] Write failing `[RELEASE-004]` tests: `push` and `workflow_dispatch` always build; `schedule` builds when `deltaCommit` is missing or differs from `head`, `info` is undefined, `info.commit` differs from `deltaCommit`, or an upstream commit differs or is absent; otherwise not. `parseVersionInfo` rejects invalid JSON, a wrong channel and a non-40-hex commit. CLI with a stub `gh` on `PATH`: 404 builds; a 500 exits 1.
- [ ] Run, implement, run `pnpm test && pnpm typecheck`.
- [ ] Commit: `feat(release): decide when delta is rebuilt (RELEASE-004)`.

### Task 3: A channel's site

**Files:** Create `scripts/build-site.mjs`, `scripts/build-site.d.mts`, `test/site.test.ts`. Modify `.gitignore` (`_site/`, `_out/`, `notes.md`).

**Produces:** `export function buildSite(i: { channel: "delta" | "semver"; commit: string; repository?: string; root?: string; out: string }): void`. CLI: `--channel <c> --commit <sha> --out <dir>`, with the repository from `GITHUB_REPOSITORY`.

- [ ] Write failing tests:
  - `[RELEASE-005]` output has `v1/` equal to `gen/jsonschema/*.json` and `version.json` with the exact Global Constraints shape.
  - `[RELEASE-006]` unset repository links to `goodmustache/sf2e-schema`; `acme/fork` links only to `acme/fork`; `a/b"><script>`, `acme`, and `a/b/c` throw (allowed: `^[\w.-]+/[\w.-]+$`).
  - The index carries the CUP notice and ORC link that `.github/workflows/pages.yml` writes today, and names the channel: semver says "version X.Y.Z", delta says "the latest `main`". `[RELEASE-005]`
- [ ] Run, implement (HTML moves from `pages.yml`), run `pnpm test && pnpm typecheck && pnpm guard`.
- [ ] Commit: `feat(release): build a channel's site (RELEASE-005, RELEASE-006)`.

### Task 4: Pages assembly

**Files:** Create `scripts/pages.mjs`, `scripts/pages.d.mts`, `test/pages.test.ts`.

**Produces:**

```ts
export interface Release {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  assets: { name: string }[];
}
export function chooseSites(i: { releases: Release[]; deltaCommit?: string }): {
  root: { tag: string; asset: string };
  delta?: { tag: string; asset: string };
}; // throws if neither exists
```

CLI `--out <dir>`: lists every release with `gh api --paginate --slurp`, resolves the `delta` ref, downloads with `gh release download`, and unpacks into `<dir>` and `<dir>/delta`.

- [ ] Write failing `[RELEASE-005]` tests: both channels; delta only (root is delta, and `/delta/` too); semver only (no `delta`); newest release without a site falls back to the next; a rebuilt site beats `site.tar.gz`; an incomplete delta build is ignored; `v0.10.0` beats `v0.9.1`; drafts, prereleases and non-release tags ignored; the highest is found among 150 releases; `delta` release whose assets don't match `deltaCommit` is ignored; neither throws. CLI with a stub `gh` unpacks both, and a release page of 150 entries over two slurped pages is flattened.
- [ ] Run, implement, run `pnpm test && pnpm typecheck`.
- [ ] Commit: `feat(release): assemble Pages from release assets (RELEASE-005)`.

### Task 5: Workflow, changelog and CI

**Files:** Create `.github/workflows/publish.yml`, `CHANGELOG.md`, `test/workflow.test.ts`. Delete `.github/workflows/pages.yml`, `.github/workflows/release.yml`. Modify `.github/workflows/ci.yml`, `package.json` (`"release:check": "node scripts/release.mjs check"`).

Jobs, all with `if` including `github.ref == 'refs/heads/main'`:

| Job              | Needs                         | Permissions                                         | Does                                                                                                                                              |
| ---------------- | ----------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan-delta`     | none                          | `contents: read`                                    | checkout, `delta.mjs plan`; skipped when a manual run chose semver                                                                                |
| `build-delta`    | `plan-delta`                  | `contents: read`                                    | `timeout-minutes: 15`; buf, pnpm, guard, typecheck, test, `build-site.mjs`, tarballs; artifact `delta`                                            |
| `publish-delta`  | `build-delta`                 | `contents: write`                                   | concurrency `delta`, `queue: max`; publish only commits on `main` that aren't behind a `delta` on `main`; create release, upload, move tag, prune |
| `plan-semver`    | none                          | `contents: read`                                    | `fetch-depth: 0`; `release.mjs plan`; push or manual semver only                                                                                  |
| `build-semver`   | `plan-semver`                 | `contents: read`                                    | as delta; a rebuild checks out the tag; artifact `semver` with `notes.md`                                                                         |
| `publish-semver` | `plan-semver`, `build-semver` | `contents: write`                                   | concurrency `semver`, `queue: max`; release or rebuild as the design says                                                                         |
| `deploy`         | both publish jobs             | `contents: read`, `pages: write`, `id-token: write` | `!cancelled()` and either succeeded, or a schedule; concurrency `pages`; `pages.mjs`; deploy                                                      |

Delta pruning keeps the new build and the build that was current before it. The schema tarball is `git archive --prefix="sf2e-schema-<tag or sha>/"` of `proto gen/jsonschema buf.yaml buf.lock LICENSE NOTICE LEGAL.md`.

- [ ] Write failing tests parsing the YAML: `[RELEASE-004]` triggers are push to `main`, one schedule, and `workflow_dispatch` with `channel` options `delta`, `semver`; in `publish-delta`, the upload step precedes the tag move. `[RELEASE-007]` every job's `if` has the ref guard; transitive `needs` of delta jobs contain no semver job and the reverse; only publish jobs have `contents: write`; publish jobs have no `actions/checkout` and no `pnpm`; no `run` contains `${{`; `deploy`'s `if`. `[RELEASE-001]` CI's `check` job runs `pnpm release:check` with `fetch-depth: 0`. `[RELEASE-003]` `--generate-notes` is used only with `--notes-start-tag`. `[RELEASE-008]` pins match `package.json`.
- [ ] Run; implement. `CHANGELOG.md` has `## 0.2.0` (the published hand-written notes, headings as `###`) and `## 0.1.0` (a one-paragraph summary: the core content model).
- [ ] Run every step of `ci.yml` locally, and `pnpm release:check`; expect pass. Run `bash -n` on each extracted `run` block.
- [ ] Commit: `feat(release): publish delta and semver channels (RELEASE-004, RELEASE-007, RELEASE-008)`.

### Task 6: Docs, spec and verification

**Files:** Modify `README.md`, `CLAUDE.md`, `docs/versioning.md`, `docs/specs/release.md`.

- [ ] `docs/versioning.md`: releases are cut by merging a PR that sets `version`, `CHANGELOG.md` and the documented pins; the two channels; an intentional 0.x break carries the MINOR bump in the same PR, replacing step 3's manual tag; JSON Schema URLs (root semver, `/delta/` latest `main`). `README.md`: same URLs, "Forking" section with the one-time setup. `CLAUDE.md`: a Releases section and the new commands.
- [ ] Verify: build both sites and tarballs locally; the schema tarball's file list equals the v0.2.0 asset's apart from the top folder name. Replay: in a worktree of `8e2fed8` with the new script and changelog copied in, `plan --event push --before 8e2fed8^1` prints `release=true`, `tag=v0.2.0`; on this branch `--before 3f9d251` prints `release=false`.
- [ ] Set the spec to `status: implemented`; run `pnpm spec:check`, `spec-gap-audit` and `legal-check`.
- [ ] Commit: `docs: describe the release channels and forking`.
- [ ] Dispatch a fresh no-context reviewer for the branch, then return to plan mode with its findings before opening the PR. Fixes amend their related commits; a new reviewer then reviews the whole branch.
