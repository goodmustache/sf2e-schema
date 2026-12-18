# Delta and semver publishing for sf2e-schema, sf2e-data and telescope

## Context

Merging should be the last manual step, in upstream and in forks. Today sf2e-schema needs a hand-pushed signed tag and hand-added notes; sf2e-data and telescope have no versions; all three deploy Pages from `main`; and `goodmustache` is hard-coded in dependencies, the CSP, links and tests.

**Outcome:** each repo publishes two channels.

| Channel | Trigger                                                                    | Upstreams it uses                | Published as                                |
| ------- | -------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------- |
| delta   | Every push to `main`                                                       | The other repos' delta           | Rolling prerelease `delta`; Pages `/delta/` |
| semver  | A push that changes root `version` (never to below the highest merged tag) | The other repos' semver releases | Tag and release `vX.Y.Z`; Pages root        |

A fork points at upstream or its own repos through GitHub settings, without code edits.

**Non-goals:** opening bump or pin PRs, npm or GitHub Packages, hosting every semver version on Pages, loading data in the app (S4 and later), updating the roadmap Project.

**Anti-goals:** one channel's failure blocking the other; a cross-repo token; an override that gets committed.

## Approaches

| Decision          | Chosen                                               | Not chosen                                                                                                    |
| ----------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Tooling           | In-house workflow and scripts, copied into each repo | release-please (token; commit messages pick versions); shared reusable workflow (couples repos)               |
| Pages             | Assemble from release assets                         | Rebuild both per deploy (an unbuildable tag blocks deploys); `gh-pages` branch (bot commits, settings change) |
| Required PR check | Semver schema only                                   | Delta, or both (upstream merges turn consumer PRs red)                                                        |

## Design

### Fork settings (Actions repository variables; unset means upstream)

| Variable                            | Repos                | Default                                    |
| ----------------------------------- | -------------------- | ------------------------------------------ |
| `SF2E_SCHEMA_REPO`                  | sf2e-data, telescope | `goodmustache/sf2e-schema`                 |
| `SF2E_SCHEMA_VERSION` (semver only) | sf2e-data, telescope | The tag pinned in `package.json`           |
| `SF2E_DATA_URL`                     | telescope            | `https://goodmustache.github.io/sf2e-data` |

GitHub doesn't copy variables to forks, so a new fork starts on upstream. The repo's own identity (links, Pages base path) comes from `GITHUB_REPOSITORY` and `actions/configure-pages`. Package names stay `@goodmustache/*`, so imports don't change.

Variables aren't passed to PRs opened from another fork, so those checks use the defaults. CI prints the upstream it resolved. After changing a variable, run `publish.yml` manually for each channel.

One-time fork setup, documented in each README: enable Actions and the schedule, set Pages to "GitHub Actions", leave immutable releases off, update the contact in `LEGAL.md` (legal text, the one intended edit).

### Scripts (zero dependencies, tested)

- **`scripts/release.mjs`**: version logic.
  - `check` (CI): V is `X.Y.Z`; V equal to the highest tag T passes; `0.0.0` with no tags passes; V above T needs a non-empty `## X.Y.Z` section in `CHANGELOG.md` (a section ends at the next `## X.Y.Z` heading); V below T fails; a failing `git tag` fails.
  - `plan`: on a push, release only if V differs from `<before>:package.json` and isn't `0.0.0` (all-zero `before` or a missing version counts as `0.0.0`); fail if V is below the highest tag reachable from `HEAD`. On a manual semver run, release V at `main` if `vV` has no tag, otherwise rebuild the latest tag, which must contain `scripts/release.mjs` (else fail with a clear message). Writes `notes.md`. A `before` that isn't an ancestor of `HEAD` (a force-push) fails, even if a tag still holds it, and a manual semver run releases instead. A V whose tag is at another commit isn't released, and the plan warns that it already is. A push that keeps a V with no tag prints a warning that names the manual run, unless a higher tag exists: a failed release isn't retried, so a push-triggered release is always the pushed commit that changed the version. A manual run releases the head of `main`.
  - `latestTag` moves here from `buf-breaking.mjs`, which re-exports it. `delta` is not a release tag, so the breaking gate ignores it.
- **`scripts/upstream.mjs`** (sf2e-data, telescope): validates the variables and resolves the schema.
  - semver, variables unset: `pnpm install --frozen-lockfile`.
  - semver, overridden: `github:<repo>#<version>`.
  - delta: `github:<repo>#<sha>`, the commit of that repo's `delta` tag. The repo must have a `delta` release whose `version.json` commit equals the tag's; otherwise fail with a message naming the repo (a fork can hold a copied, stale tag).
  - Overrides are written to the runner's `pnpm-workspace.yaml` only, then installed without a frozen lockfile. No manifest changes, so ARCH-001 still checks the committed pin. The file is written Prettier-clean.
  - After every install, it asserts that the lockfile's resolved repo and commit match the request, and passes the expected schema version to the tests in `EXPECTED_SCHEMA_VERSION`.

### `.github/workflows/publish.yml` (replaces `pages.yml` and `release.yml`)

Triggers: push to `main`; every 6 hours; manual with `channel: delta | semver`. Values reach shell steps through `env`.

Every job runs only on the default branch and has `timeout-minutes`.

1. **plan-delta**, **plan-semver** (`contents: read`): separate jobs, and no delta job needs a semver job. A scheduled run builds delta only if the `delta` tag isn't at `main`, the upstream delta commit differs from `version.json`, or the release, a complete build or `version.json` is missing or unreadable.
2. **build-delta**, **build-semver** (`contents: read`, plus `pages: read` in telescope for `configure-pages`): resolve upstreams, run `guard`, typecheck and tests, build, and upload the site, tarball and `version.json` (`channel`, `version`, `commit`, upstream repos and commits) as a workflow artifact. `version.json` is also in the site. sf2e-schema sets up `buf` as CI does. Telescope's e2e suite stays in CI. sf2e-schema's builds set `SKIP_BUF_GENERATE=1`, which skips only the test that regenerates code with Buf's rate-limited remote plugin; CI runs it.
3. **publish-delta** (`contents: write`, concurrency group `delta` with `queue: max`, no checkout, `GH_REPO` set):
   - Publish only a commit that is on `main` now. If the `delta` commit is on `main` too, skip when `GITHUB_SHA` is behind it. A `delta` commit that left `main` (a fork reset to upstream) is replaced.
   - Create the prerelease (`--prerelease --latest=false`) if missing, upload assets named `<sha>-<run>-<attempt>`, then move the tag, then prune all but the new build and the one that was current before it. A commit's current build is the highest run and attempt with all its assets. Assets are only added, because `gh` replaces one by deleting it first, and a commit is rebuilt when only an upstream moved. A failed prune doesn't fail the job.
4. **publish-semver** (`contents: write`, concurrency group `semver` with `queue: max`, no checkout):
   - A new release that isn't a rebuild must be of a commit that is on `main` now, or the job fails. An existing tag must resolve (annotated tags peeled) to the built commit. Delete a leftover draft.
   - Then `gh release create vX.Y.Z --notes-file notes.md`, with `--verify-tag` or `--target`. Add `--generate-notes --notes-start-tag <previous semver tag>` unless there is none, and `--latest=false` if a higher version is published. Both are decided at publish time.
   - A rebuild adds `site-<run>-<attempt>.tar.gz`, and creates the release if the tag has none. A push re-run of a published release adds a site only if it has none.
5. **deploy** (concurrency group `pages`; runs if either publish job succeeded, and on every scheduled run so a failed deploy is retried): root is the newest site of the highest published `vX.Y.Z` release that has one, or delta if there is none. `/delta/` is the current build of the `delta` tag's commit, or is omitted if there is none. It reads the tag before the releases.

### Per repo

| Repo        | Site                                                            | Extra asset                                                      | Other changes                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------- | --------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| sf2e-schema | `v1/*.json`, index page with derived links                      | Today's tarball, built with `git archive`                        | Test that documented pins equal `version`; backfill changelog 0.1.0 and 0.2.0 (`###` headings, no generated lists)                                                                                                                                                                                                                                                                                     |
| sf2e-data   | `dist` from `pnpm bundle` (real sources only), derived links    | `dist/v1` plus `LICENSE`, `NOTICE`, `LEGAL.md`, `ATTRIBUTION.md` | DATA-017 and bundle tests expect `EXPECTED_SCHEMA_VERSION`, or the `package.json` pin when it is unset                                                                                                                                                                                                                                                                                                 |
| telescope   | App built with base path `<pages base>` or `<pages base>/delta` | None                                                             | Add `version: 0.0.0`; `csp.ts` takes its origin from `SF2E_DATA_URL` (https, no credentials, query or wildcard); the build exposes the data base URL as a Vite constant (`<url>`, or `<url>/delta` for delta; trailing slash removed) for S4 to use, and the semver build fails unless `<url>/version.json` says `semver`; footer issue link derived; CSP, privacy and legal tests use the same values |

Every repo: `release:check` in the `check` CI job with `fetch-depth: 0`, `CHANGELOG.md`, and updates to `CLAUDE.md`, `README.md` and `docs/versioning.md`. CI in sf2e-data and telescope installs through `upstream.mjs --channel semver`. `CLAUDE.md`'s network rule and PRIV-001/002 become "its own origin and the configured game data origin, `https://goodmustache.github.io` by default".

### Requirements

- New `docs/specs/release.md` in each repo: **RELEASE-001** version check, **-002** when semver releases, **-003** notes, **-004** delta publishing and ordering, **-005** Pages assembly and fallback, **-006** upstream resolution and fork settings, **-007** channel independence and job permissions, **-008** (sf2e-schema) documented pins, (sf2e-data) asset contents.
- Changed: DATA-017 (sf2e-data); PRIV-001, PRIV-002, LEGAL-002 (telescope).

## Consequences

- **sf2e-schema's `/v1/` becomes semver** at its first release under this workflow. Until a repo has one, its root serves delta.
- **Telescope can't release semver until its data repo has.** This stops a semver app from reading delta data. Forks on their own data repo have the same rule.
- **Delta can stay broken** from a breaking schema merge until the schema is tagged and the consumer adopts it. The last good delta stays live, and each scheduled run fails visibly.
- **Data can get ahead of telescope.** Telescope semver reads the latest data release, so data on schema 0.3 can't load until telescope adopts 0.3. A fork that picks another schema minor also needs telescope code, because the engine accepts only `0.2.x`.
- **A fork can set any https data origin** for its own build. Upstream's CSP is unchanged.
- **Both telescope channels share browser storage.** S4 must key saved data by channel.
- **Semver tags are not SSH-signed:** they are lightweight, on GitHub-signed merge commits. A merged bump is public at once.
- **`delta` is a moving tag.** `git fetch --tags` refuses to update an existing local copy without `--force`.
- **GitHub disables schedules** in new forks and after 60 days without activity.
- **Merge order:** sf2e-schema first (its first run creates `delta`), then sf2e-data, then telescope. First semver releases go in the same order.
- **Tagging can be refused** if workflow files at the commit differ from `main`. Don't merge workflow edits until a pending release is published. The recovery (push the tag by hand, re-run) is untested.

**Existing issue, not fixed here:** the 0.x break procedure in sf2e-schema `docs/versioning.md` can't pass CI, because its override compares the PR with its own pre-break base. Fix it before the next intentional break.

## Verification

- All CI commands in each repo; `actionlint` if available.
- Script cases: bump, no change, lower, malformed, `0.0.0`, empty section, zero `before`, re-run after a higher tag, `0.9.1` against `0.10.0`; variables unset, valid and invalid; missing or stale `delta`; diverged history; rebuild of a tag without `release.mjs`; scheduled run with and without upstream movement.
- Assembly cases: both channels, delta only, semver only, newest release without a site asset.
- Build telescope locally with default and fork settings; check base path, CSP and footer in each.
- Replay: `plan --before 8e2fed8^1` in a worktree of 8e2fed8 with the new script and changelog says release v0.2.0.
- After each merge: delta prerelease at the merge commit, `/delta/version.json` correct, root still served. First real bump per repo: tag, release, root updated, delta untouched.
- Fork proof: run both channels in a fork with its own variables.
