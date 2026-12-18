# Bun and Oxlint (sf2e-schema) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** sf2e-schema runs its scripts, hooks, tests and CI on Bun instead of Node and pnpm, and lints its TypeScript with type-aware Oxlint, with every existing gate keeping its meaning.

**Architecture:** `package.json` names Bun as the package manager, `bun.lock` replaces `pnpm-lock.yaml`, and a committed `bunfig.toml` makes `bun run` launch Node-shebang tools on Bun. Guards that must not trust the tree (git hooks, Claude Code hooks, CI's base-commit guard) run Bun with `--no-env-file`, an empty file from outside the tree as both `--config=` and `--tsconfig-override=`, and without `BUN_OPTIONS`, `BUN_INSPECT`, `BUN_INSPECT_PRELOAD` or `BUN_INSPECT_CONNECT_TO`. Oxlint runs first in `bun run lint`, ahead of buf.

**Tech Stack:** Bun 1.4.5, Oxlint 1.96.0 with oxlint-tsgolint 7.0.2009, Vitest 5 on Bun, TypeScript 7 (`tsc`), buf 1.75.0, GitHub Actions (`oven-sh/setup-bun@v2`).

**Spec:** `docs/superpowers/specs/2026-12-06-bun-oxlint-design.md` (this repo's copy). Living specs: `docs/specs/schema-tooling.md`, `docs/specs/release.md`, `docs/specs/data-model.md`, `docs/specs/README.md`.

This is the first of three plans (sf2e-schema, then sf2e-data, then telescope). sf2e-data copies this repo's `.oxlintrc.json`, the `No node` step text and the hook command strings, so keep them exactly as this plan names them.

## Global Constraints

- Bun pin: `"packageManager": "bun@1.4.5"`, `"engines": { "bun": ">=1.4.5" }` (no `node` engine); every `oven-sh/setup-bun@v2` step has `bun-version: 1.4.5`.
- Exact dev dependencies: `"oxlint": "1.96.0"`, `"oxlint-tsgolint": "7.0.2009"`. `@oxlint/migrate` is run once with `bunx`, never added to `package.json`.
- Never edit `scripts/cli.mjs`, `scripts/repo-guard.mjs`, `LEGAL.md`, `LICENSE` or `NOTICE`. Every caller runs the two scripts explicitly (`bun scripts/repo-guard.mjs …`).
- Untrusted-tree Bun runs are spelled `env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config=<f> --tsconfig-override=<f> …`, where `<f>` is an empty file outside the tree. Those four variables make Bun run other code ahead of the script (`BUN_INSPECT_PRELOAD` runs a file even with the flags), and `env -i` won't do because git passes `GIT_INDEX_FILE` to pre-commit. `bun install` takes no `--tsconfig-override`, so an untrusted install takes the `env -u` list and `--config=` only. Always `--config=<path>` with `=`: Bun reads `--config <path>` as the entry script, and `-c=<path>` still runs a planted `preload`. The empty file comes from `mktemp` locally and `$RUNNER_TEMP` in CI; it must be empty (an external config can itself carry `preload`). The same empty file serves as `--tsconfig-override=`: Bun reads the working directory's tsconfig (or jsconfig) even for an entry script outside the tree, and a `paths` mapping of `*` there replaces the entry script.
- `bunfig.toml` (committed) is exactly `env = false`, `[install] linker = "isolated"`, `[run] bun = true`. Bun reads it only from the working directory.
- Package scripts are always spelled `bun run <script>` (docs, skills, allowlist, CI). Bare `bun test` and `bun build` are Bun's own runner and bundler, never the package scripts.
- Tests: every spawn of `process.execPath` passes `--no-env-file` as its first argument; no test starts `"node"` by name; every fake binary written in JavaScript starts with `#!${process.execPath}`. No test that plants `bunfig.toml`, `.env` or `BUN_OPTIONS` starts such a fake: Bun would run it with the planted files. (This plan's planted-config tests start only the real `bun`, `git` and `sh`; sf2e-data's `writeBunStub` is the form for a fake that one of them needs.)
- `node` stub text (the `No node` step) and the Claude hook command strings are defined in Tasks 6 and 7; sf2e-data and telescope copy them byte for byte.
- Code navigation: use the LSP (definitions, references) for `.ts` and `.proto`; `rg` elsewhere.
- Run tests with `bun --bun vitest run <file> -t "<name>"`. Bun is installed locally; before Task 2 it runs against the pnpm-installed `node_modules`. Until Task 2, `bun run test` is not a Bun run: the script is still `vitest run`, there is no `bunfig.toml`, and Vitest's `#!/usr/bin/env node` finds the real Node on `PATH`. So before Task 2 the whole suite runs as `bun --bun vitest run`.
- Precondition, checked before Task 0: `git config --get-regexp '^core\.'` prints the line `core.hookspath .githooks` (git prints the key in lower case). If it doesn't, stop and ask the user to run `scripts/setup-claude.sh` (or `! git config core.hooksPath .githooks`). Read it only in that form: `.claude/hooks/guard-git.mjs` blocks every command that mentions the setting's name in any case, `git config --get core.hooksPath` included, and lets `--get-regexp '^core\.'` through.
- Before every commit run `bun scripts/repo-guard.mjs` (expected last line `repo-guard: ok`). From Task 5's commit on, `bun run lint` exits 0 before every commit too: each later task's verify step runs it, and a lint failure there is that task's defect. Commit with `git commit --no-gpg-sign -m "<subject>" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"`. (`git -c commit.gpgsign=false commit` has the same effect but `.claude/hooks/guard-git.mjs` blocks `-c` on commit commands.)
- Commits the Claude hook blocks are the user's to run. While `.githooks/` differs from `HEAD` (Task 6, or a fix that touches the githooks), `.claude/hooks/guard-git.mjs` blocks every commit and branch move, rebases included. Stage the change, print the exact command, and ask the user to run it with `! <command>`. Never try those commands yourself.
- A fix that belongs to an earlier commit goes into it: `git commit --no-gpg-sign --fixup=<sha>`, then `git rebase --autosquash <base>` (git runs autosquash without an editor). Never use `GIT_SEQUENCE_EDITOR`, `-c sequence.editor` or `rebase -i`.
- No history breadcrumbs in code, docs or commit messages: state what is and why.
- Baseline under Bun: `bun --bun vitest run` fails 7 tests in 2 files before this plan: `test/log-escape.test.ts` (6, spawn `ENOENT` wording) and `test/setup-claude.test.ts` (1). Tasks 3 and 8 own them.
- Red window (user decision): a commit in the middle of the branch may fail the repo's own checks; the branch head must pass them all. Every task's verification step lists, under **Expected red**, each check that fails at that point, including one the task's own change turns red in a file it doesn't touch (file and test count, or the check and its message), and the task that fixes it. Anything else that fails is a defect of the current task: fix it before committing. Anything listed that passes means the list is wrong: find out why before going on. A task that changes a string an existing test asserts updates that test in the same commit.
- Under `bun --bun vitest`, `node` on `PATH` is Bun's `node` link (a temp-dir symlink to `bun`). Observed on Bun 1.4.5: it reads the working directory's `bunfig.toml` (a planted `preload` runs), honours `BUN_OPTIONS` (when `bunfig.toml` also has a `preload`, that one runs instead of `BUN_OPTIONS`'s), and loads no `.env` file, not even with `env = true`. So a test that plants a `bunfig.toml` `preload` and runs something that still calls `node` fails before its task's change, on the preload's marker. A planted `.env` changes nothing before the change; it guards the `bun` runs the change introduces, which would load it without `--no-env-file`.

## Review Focus

1. A pull request plants `bunfig.toml` with `preload = ["./p.js"]`, a `.env`, or sets `BUN_OPTIONS` or `BUN_INSPECT_PRELOAD`: CI's base-commit guard, the git hooks and the Claude hooks still reach the same verdict and the preload never runs. Pinned by tests in Tasks 6 and 7.
2. A leftover `node` call in a workflow step or a hook: the `No node` stub fails it in CI, and the workflow harness runs plan steps with the stub first on `PATH` (Task 7). Leftovers inside scripts and tests are found only by the `rg` sweep (Task 9), because `bun --bun` puts its own `node` first on `PATH`.
3. Regeneration on a machine without Node: SCHEMA-004's regeneration test runs with a failing `node` first on `PATH` (Task 4).
4. Oxlint config drift: a rule turned off repo-wide to make lint pass, or an override that silences more than `scripts/cli.mjs`/`scripts/repo-guard.mjs`. Pinned by the SCHEMA-008 config test (Task 5).
5. `setup-bun`'s pin drifting from `packageManager`: a pull request bumping `packageManager` must not choose the Bun that runs the base guard. Pinned by the RELEASE-007 pin test (Task 7).

---

### Task 0: Commit the plan

**Files:**

- Add: `docs/superpowers/plans/2026-12-06-bun-oxlint.md` (this plan, as executed)

The plan is committed first, on its own, so every later `git status --porcelain` check sees a clean tree and the pull request carries the plan it was built from. A change to the plan during execution goes into this commit: `git commit --no-gpg-sign --fixup=<this commit>`, then `git rebase --autosquash <base>`.

- [ ] **Step 1: Check the precondition** (Global Constraints): `git config --get-regexp '^core\.'` shows `core.hookspath .githooks`; otherwise stop and ask the user.

- [ ] **Step 2: Commit**

```bash
bun scripts/repo-guard.mjs
git add docs/superpowers/plans/2026-12-06-bun-oxlint.md
git commit --no-gpg-sign -m "Plan the move to Bun and Oxlint" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

Expected: `repo-guard: ok`; afterwards `git status --porcelain` is empty. Expected red: the baseline (`bun --bun vitest run`: `test/log-escape.test.ts` 6, Task 3; `test/setup-claude.test.ts` 1, Task 8).

### Task 1: Living specs first

**Files:**

- Modify: `docs/specs/schema-tooling.md` (SCHEMA-004, -005, -006, -007; add SCHEMA-008)
- Modify: `docs/specs/release.md` (RELEASE-001, -007, -009, -010)
- Modify: `docs/specs/data-model.md` (MODEL-013)
- Modify: `docs/specs/README.md:37`

**Interfaces:**

- Produces: requirement `[SCHEMA-008]` and the reworded IDs, which every later task's tests cite.

- [ ] **Step 1: Sweep the specs**

Run: `rg -n -w 'node|pnpm|pnpm-lock\.yaml|Node|npm' docs/specs`
Expected: hits in MODEL-013, RELEASE-001, RELEASE-009 (`pnpm install`), SCHEMA-005 (`pnpm guard`), SCHEMA-006, SCHEMA-007, `README.md:37`. Reword each one below; anything else the sweep finds gets the same treatment.

- [ ] **Step 2: Reword the existing requirements**

- MODEL-013: `pnpm breaking` → `bun run breaking`.
- SCHEMA-004: append "buf runs the local `protoc-gen-es` through `scripts/protoc-gen-es`, a `#!/bin/sh` wrapper that runs the installed plugin's entry with `bun`, so generating needs no Node."
- SCHEMA-005: `pnpm guard` → `bun run guard`.
- SCHEMA-006: `node scripts/repo-guard.mjs --commits` → `bun scripts/repo-guard.mjs --commits`. Add: the per-commit step and then the tree guard (`bun run guard`) run before any install step, right after `setup-bun` and the `No node` step (RELEASE-007); the step runs every repo-guard as `env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$cfg" --tsconfig-override="$cfg"`, where `$cfg` is `$RUNNER_TEMP/bunfig.toml`, an empty file it creates, so the checked-out tree's `bunfig.toml` (a `preload`, say), its `.env` files and `tsconfig.json`, and `BUN_OPTIONS`, `BUN_INSPECT`, `BUN_INSPECT_PRELOAD` or `BUN_INSPECT_CONNECT_TO`, can't change how the guard runs.
- SCHEMA-007: `node scripts/repo-guard.mjs --staged` → `bun …`. The hooks run repo-guard as `env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config=<f> --tsconfig-override=<f>`, where `<f>` is an empty `mktemp` file. The Claude hook also blocks a commit or branch-moving git command that sets `BUN_*` (alongside `GIT_*` and `PATH`). `.claude/settings.json` runs each Claude Code hook the same way, and `stop-spec-check.mjs` starts its child with `--no-env-file` and its own empty file as both `--config=` and `--tsconfig-override=`, without `BUN_OPTIONS`, `BUN_INSPECT`, `BUN_INSPECT_PRELOAD` or `BUN_INSPECT_CONNECT_TO`. Its permission allowlist names each Bun command it allows without asking: `bun install`, `bun install --frozen-lockfile`, `bun run <script>` for each package script (`generate`, `lint`, `breaking`, `typecheck`, `test`, `spec:check`, `guard`, `release:check`), `bun scripts/spec-check.mjs` (with or without arguments) and `bun scripts/repo-guard.mjs`; never `bun run *`, `bunx` or `bun x`, because Bun reads options after `run` (`bun run --preload x lint`) and runs files (`bun run ./x.js`).
- RELEASE-001: `pnpm release:check` → `bun run release:check`.
- RELEASE-007: add "Every job that runs Bun starts, after checkout, with one `oven-sh/setup-bun@v2` step whose `bun-version` equals the version in `package.json`'s `packageManager`, followed by a `No node` step that puts first on `$GITHUB_PATH` a `node` that exits 1 with `node is not used here`. No job uses `actions/setup-node` or `pnpm/action-setup`; the publish jobs still run no Bun. Jobs that install restore `~/.bun/install/cache` with `actions/cache`, keyed on `bun.lock`; in the build jobs the tree guard (`bun run guard`) runs before `bufbuild/buf-action`, the cache and the install, as in CI's check job (SCHEMA-006). The committed `bunfig.toml` sets `[install] linker = "isolated"` and `[run] bun = true`, so package scripts launch their tools on Bun, and every `.mjs` file under `scripts/` and `.claude/hooks/` that starts with a shebang, except `scripts/repo-guard.mjs`, has the shebang `#!/usr/bin/env bun`." (The rule names `.mjs` only: `scripts/setup-claude.sh` is bash and `scripts/protoc-gen-es` is sh. A module without a shebang, such as `scripts/cli.mjs`, gets none.)
- RELEASE-009: the tool list `pnpm install` → `bun install`; `lint` prints Oxlint's report and buf's.
- RELEASE-010: add "A test that starts `process.execPath` (Bun) passes `--no-env-file` as its first argument, so a `.env` file can't add variables to the child; the scan enforces it. The committed `bunfig.toml` sets `env = false`, so no `bun run` loads `.env`."
- `docs/specs/README.md:37`: `node scripts/spec-check.mjs` → `bun scripts/spec-check.mjs`.

- [ ] **Step 3: Add SCHEMA-008 after SCHEMA-007**

```markdown
- **[SCHEMA-008]** `bun run lint` runs Oxlint with type-aware rules (`oxlint --type-aware`), then `buf lint` and `buf format --diff --exit-code`, and CI's check job runs it. `.oxlintrc.json` turns on Oxlint's correctness category and TypeScript plugin, every rule of ESLint's `js` and `typescript-eslint` recommended sets that Oxlint has, and these type-aware rules: `no-floating-promises`, `await-thenable`, `no-misused-spread`, `no-base-to-string`, `no-for-in-array`, `no-array-delete`, `unbound-method`, `restrict-template-expressions`, `require-array-sort-compare`, `no-unnecessary-type-assertion`, `no-redundant-type-constituents`, `no-implied-eval` and `no-duplicate-type-constituents`. It ignores `gen/`, `dist/`, `build/`, `.svelte-kit/` and `node_modules/`. It lints `scripts/cli.mjs` and `scripts/repo-guard.mjs`, which can't be edited; a rule either of them fails is turned off for that one file, with a one-line reason above the override. There are two other overrides. The first, which `@oxlint/migrate` generates from typescript-eslint's `eslint-recommended`, applies to `**/*.ts`, `**/*.tsx`, `**/*.mts` and `**/*.cts`: it turns off the 16 base rules that TypeScript checks itself and turns on `no-var`, `prefer-const`, `prefer-rest-params` and `prefer-spread`. The second turns off `typescript/no-implied-eval` for `test/helpers/workflow.ts` alone, whose `new Function` evaluates GitHub expressions on purpose, with a one-line reason above it. `oxlint` and `oxlint-tsgolint` are exact devDependencies.
```

- [ ] **Step 4: Check**

Run: `bun scripts/spec-check.mjs`
Expected red: exit 1, only SCHEMA-008 having no test (`schema-tooling.md` is `status: implemented`); Task 5 adds the test. `bun --bun vitest run` (not `bun run test`, which still starts Vitest on Node here): only the baseline (`test/log-escape.test.ts` 6, Task 3; `test/setup-claude.test.ts` 1, Task 8).

- [ ] **Step 5: Commit**

```bash
bun scripts/repo-guard.mjs
git add docs/specs
git commit --no-gpg-sign -m "Specify Bun and Oxlint in the living specs" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

### Task 2: Bun as runtime and package manager

**Files:**

- Modify: `package.json` (`engines`, `packageManager`, `scripts`)
- Create: `bunfig.toml`, `bun.lock` (generated)
- Delete: `pnpm-lock.yaml`
- Modify: shebangs of `scripts/{buf-breaking,build-site,delta,pages,release,spec-check}.mjs` and `.claude/hooks/{guard-git,stop-spec-check}.mjs`
- Create: `test/toolchain.test.ts`
- Modify: `test/workflow.test.ts:650` (RELEASE-001's assertion on the `release:check` script)

**Interfaces:**

- Produces: `package.json` scripts `breaking: "bun scripts/buf-breaking.mjs"`, `spec:check: "bun scripts/spec-check.mjs"`, `guard: "bun scripts/repo-guard.mjs"`, `release:check: "bun scripts/release.mjs check"`, `test: "bun --bun vitest run"`; `generate`, `typecheck` unchanged (`lint` changes in Task 5).

- [ ] **Step 1: Write the failing tests** in `test/toolchain.test.ts`

- `"[RELEASE-010] bunfig.toml turns off .env loading, links in isolation and runs tools on Bun"`: `readFileSync("bunfig.toml")` equals exactly `"env = false\n\n[install]\nlinker = \"isolated\"\n\n[run]\nbun = true\n"`.
- `"[RELEASE-007] package.json names Bun 1.4.5 and no Node engine"`: `packageManager === "bun@1.4.5"`, `engines` toEqual `{ bun: ">=1.4.5" }`.
- `"[RELEASE-007] package scripts run on Bun"`: for each of `breaking`, `spec:check`, `guard`, `release:check`, the script starts with `"bun scripts/"`; `test === "bun --bun vitest run"`; no script contains `pnpm` or matches `/\bnode\b/`.
- `"[RELEASE-007] every script's shebang is bun, except the one that can't be edited"`: for each `.mjs` file under `scripts/` and `.claude/hooks/` whose first line starts with `#!`, other than `scripts/repo-guard.mjs` (which keeps `#!/usr/bin/env node`), the first line is `#!/usr/bin/env bun`. Files without a shebang (`scripts/cli.mjs`) and non-`.mjs` files (`scripts/setup-claude.sh`, `scripts/protoc-gen-es`) are not checked; the test asserts the checked list is non-empty.
- `"[RELEASE-007] the repository has bun.lock and no pnpm files"`: `bun.lock` exists; `pnpm-lock.yaml` and `pnpm-workspace.yaml` don't.
- In `test/workflow.test.ts:650`, RELEASE-001's script assertion becomes `expect(scripts["release:check"]).toBe("bun scripts/release.mjs check")` (the step's `run` assertion changes in Task 7, with the workflow).

- [ ] **Step 2: Run to see them fail**

Run: `bun --bun vitest run test/toolchain.test.ts test/workflow.test.ts -t "RELEASE-007|RELEASE-010|RELEASE-001"`
Expected: the 5 toolchain tests and RELEASE-001's script test FAIL (no `bunfig.toml`, `packageManager` is `pnpm@12.23.0`, …).

- [ ] **Step 3: Implement**

Edit `package.json` and the shebangs as above; write `bunfig.toml`. Then migrate the lockfile, so no version drifts: `rm -rf node_modules && bun install` (Bun reads `pnpm-lock.yaml` and writes `bun.lock` from it). Check that the resolved versions are unchanged: the `name@version` keys under the last `packages:` section of `git show HEAD:pnpm-lock.yaml` must equal the set of `packages` entries' `[0]` in `bun.lock` (read `bun.lock` with `Function("return (" + text + ")")()`, as it has trailing commas); expected difference: none. Then `git rm -q pnpm-lock.yaml`. `bun pm untrusted` must print `Found 0 untrusted dependencies with scripts` (no `trustedDependencies`).

- [ ] **Step 4: Run the tests**

Run: `bun --bun vitest run test/toolchain.test.ts test/workflow.test.ts` → PASS.
Run: `bun run typecheck` → exit 0.
Expected red: `bun run test` fails `test/log-escape.test.ts` (6, Task 3) and `test/setup-claude.test.ts` (1, Task 8); `bun run spec:check` fails on SCHEMA-008 (Task 5).

- [ ] **Step 5: Commit** `package.json bunfig.toml bun.lock test/toolchain.test.ts test/workflow.test.ts scripts/*.mjs .claude/hooks/*.mjs` and the deletion of `pnpm-lock.yaml`, message "Run scripts and installs on Bun".

### Task 3: Tests run on Bun

**Files:**

- Modify: `test/breaking.test.ts:40,50,71`, `test/site.test.ts:242`, `test/release.test.ts:54`, `test/delta.test.ts:217-228`, `test/pages.test.ts:235-257,559-572`, `test/schema.test.ts:147,156`, `test/log-escape.test.ts` (stubs at 101, 248, 276, 346, 372, 431, 445; `ENOENT` assertions), `test/guard-git.test.ts:26`, `test/repo-guard.test.ts`, `test/workflow.test.ts:794`
- Modify: `test/helpers/env-scan.ts` (`violations`), `test/env.test.ts`

**Interfaces:**

- Produces: `violations(source: string): string[]` also reports `process.execPath started without --no-env-file` for a child-process call whose first argument is `process.execPath` and whose second argument is not an array literal starting with `"--no-env-file"`.

- [ ] **Step 1: Write the failing scan tests** in `test/env.test.ts`

- `"[RELEASE-010] the scan flags a Bun child without --no-env-file"`: `violations('spawnSync(process.execPath, [script], { env: testEnv() });')` contains `"process.execPath started without --no-env-file"`; so does `execFileSync(process.execPath, ["-e", code], { env: testEnv() })`.
- `"[RELEASE-010] the scan allows a Bun child with --no-env-file first"`: `violations('spawnSync(process.execPath, ["--no-env-file", script], { env: testEnv() });')` toEqual `[]`.

- [ ] **Step 2: Run** `bun --bun vitest run test/env.test.ts` → the "flags" test FAILS. The "allows" test already passes (no rule flags that call yet); it pins that the new rule doesn't flag a child started correctly.

- [ ] **Step 3: Implement the rule in `violations`**, then make the tree pass it and run on Bun:

- Every `spawnSync("node", …)` becomes `spawnSync(process.execPath, ["--no-env-file", …])`; every `process.execPath` spawn gets `"--no-env-file"` first; `test/log-escape.test.ts`'s `node()` helper (line 33) likewise, and the `"$NODE"` shell call at 986 becomes `"$NODE" --no-env-file`.
- Every `#!/usr/bin/env node` stub becomes `` `#!${process.execPath}` ``.
- `ENOENT` assertions for a missing executable match Bun's wording: `` `Executable not found in $PATH: \"<name>\"` `` replaces `spawnSync <name> ENOENT` inside the quoted message (keep the escaping assertion). `readFileSync` `ENOENT` wording is unchanged.
- `test/schema.test.ts:156` title: `"[SCHEMA-005] bun run guard fails without the statement"`.
- The deleted-working-directory test (`test/log-escape.test.ts:982`, `buf-breaking`) passes on Bun unchanged: Bun 1.4.5 still prints `buf-breaking: "ENOENT: process.cwd failed …"` there. Only its `"$NODE" "$SCRIPT"` gains `--no-env-file`.
- Sweep for the rest: `rg -n 'spawnSync|execFileSync|execFile\(|spawn\(|"node"|env node' test` and fix every hit the same way.

- [ ] **Step 4: Run** `bun --bun vitest run test/env.test.ts test/log-escape.test.ts test/breaking.test.ts test/site.test.ts test/release.test.ts test/delta.test.ts test/pages.test.ts test/schema.test.ts test/guard-git.test.ts test/repo-guard.test.ts`
      Expected: all PASS.
      Expected red: `bun run test` fails `test/setup-claude.test.ts` (1, Task 8); `bun run spec:check` fails on SCHEMA-008 (Task 5).

- [ ] **Step 5: Commit** the test files, message "Run the tests' child processes on Bun without .env files".

### Task 4: protoc-gen-es on Bun

**Files:**

- Create: `scripts/protoc-gen-es` (mode 100755)
- Modify: `buf.gen.yaml` (plugin `local`, header comment), `test/schema.test.ts` (SCHEMA-004 block)

- [ ] **Step 1: Write the failing tests** in the `[SCHEMA-004] committed gen/ output` describe

- `"[SCHEMA-004] buf runs protoc-gen-es through the Bun wrapper"`: `parse(buf.gen.yaml).plugins[0].local === "scripts/protoc-gen-es"`; the wrapper's text equals exactly
  ```
  #!/bin/sh
  # Runs the installed protoc-gen-es on Bun, so buf never picks up an npm shim that needs Node.
  exec bun "$(dirname "$0")/../node_modules/@bufbuild/protoc-gen-es/bin/protoc-gen-es" "$@"
  ```
  its mode has `0o111`, and `git ls-files -s scripts/protoc-gen-es` starts with `100755 ` once tracked.
- Change the existing regeneration test's environment so `PATH` starts with a temp dir holding an executable `node` that prints `node is not used here` and exits 1 (`bufEnv({ PATH: `${stub}${delimiter}${process.env["PATH"]}` })`).

- [ ] **Step 2: Run** `bun --bun vitest run test/schema.test.ts -t SCHEMA-004` → the wrapper test FAILS; the regeneration test FAILS once `node` is stubbed (buf finds the npm shim).

- [ ] **Step 3: Implement**: create the wrapper with that text, `chmod 755`, set `local: scripts/protoc-gen-es` and reword the header comment ("Run via `bun run generate`; protoc-gen-es runs on Bun through scripts/protoc-gen-es.").

- [ ] **Step 4: Run** `git add scripts/protoc-gen-es` first (the mode check reads `git ls-files -s`), then `bun --bun vitest run test/schema.test.ts -t SCHEMA-004` → PASS (needs network; the remote plugin can rate-limit: wait and retry). Then `bun run generate && git diff --exit-code -- gen/` → exit 0.
      Expected red: `bun run test` fails `test/setup-claude.test.ts` (1, Task 8); `bun run spec:check` fails on SCHEMA-008 (Task 5).

- [ ] **Step 5: Commit** `scripts/protoc-gen-es buf.gen.yaml test/schema.test.ts`, message "Run protoc-gen-es on Bun".

### Task 5: Oxlint (SCHEMA-008)

**Files:**

- Create: `.oxlintrc.json`, `test/lint.test.ts`
- Modify: `package.json` (`devDependencies`, `lint`), `bun.lock`, files Oxlint flags (`test/workflow.test.ts`, `test/helpers/*`, `test/publish.test.ts`, `test/repo-guard.test.ts`, `scripts/cli.d.mts`, `test/helpers/env-scan.ts`, …)

**Interfaces:**

- Produces: `.oxlintrc.json` that sf2e-data copies; `lint: "oxlint --type-aware && buf lint && buf format --diff --exit-code"`.

- [ ] **Step 1: Write the failing tests** in `test/lint.test.ts` (read `.oxlintrc.json` after dropping whole-line `//` comments; a test asserts every comment is a whole line):

- `"[SCHEMA-008] lint runs type-aware Oxlint, then buf lint and buf format"`: `scripts.lint === "oxlint --type-aware && buf lint && buf format --diff --exit-code"`.
- `"[SCHEMA-008] oxlint and oxlint-tsgolint are exact devDependencies"`: `devDependencies` has `oxlint: "1.96.0"`, `"oxlint-tsgolint": "7.0.2009"`.
- `"[SCHEMA-008] the config turns on correctness, the TypeScript plugin and the type-aware rules"`: `categories.correctness === "error"`; `plugins` contains `"typescript"`; each of the 13 SCHEMA-008 rules is `"error"` under `typescript/<name>`; `rules["no-unused-vars"]`, `rules["typescript/no-explicit-any"]` are `"error"` and the `**/*.ts` override sets `prefer-const` to `"error"` (samples of the migrated recommended sets); no `jsPlugins` entry is non-empty.
- `"[SCHEMA-008] the config ignores generated and build output"`: `ignorePatterns` contains `**/gen/`, `**/dist/`, `**/build/`, `**/.svelte-kit/`, `**/node_modules/`.
- `"[SCHEMA-008] a rule is turned off only for a file that can't be edited or the workflow harness's evaluator, with a reason"`: every `"off"` rule in `rules` or `overrides` sits either in an override whose `files` ⊆ `["scripts/cli.mjs", "scripts/repo-guard.mjs"]`, or in the one override whose `files` equals `["test/helpers/workflow.ts"]` and whose `rules` equals `{ "typescript/no-implied-eval": "off" }`; the raw text has a `//` line directly above each such override; except the `**/*.ts` override's `off` entries that `@oxlint/migrate` generated from typescript-eslint's `eslint-recommended` (assert that override's off list equals the 16 base rules it turns off, `no-unsafe-negation` among them, copied from the generated file).
- `"[SCHEMA-008] type-aware Oxlint reports a floating promise"`: in a temp dir write `.oxlintrc.json` (copy), `tsconfig.json` (`{"compilerOptions":{"strict":true,"module":"nodenext","target":"es2023","noEmit":true},"include":["*.ts"]}`), `floating.ts` (`async function f(): Promise<void> {}\nf();\n`), and symlink `node_modules` → the repo's; run `spawnSync(process.execPath, ["--no-env-file", "run", "--bun", "oxlint", "--type-aware", "floating.ts"], { cwd: dir, env: testEnv({ HOME: process.env["HOME"] }) })`; expect status 1 and stdout to contain `no-floating-promises`. It goes through `bun run --bun`: Oxlint starts the `tsgolint` launcher (`#!/usr/bin/env node`, third-party) as a child, and only `bun run` puts Bun's `node` link first on that child's `PATH`. Started as `bun --bun node_modules/.bin/oxlint`, the launcher reaches a real or stub `node` and the type-aware run fails.

The CI test for SCHEMA-008 (`Lint` step) is in Task 7, which adds the step.

- [ ] **Step 2: Run** `bun --bun vitest run test/lint.test.ts` → all FAIL.

- [ ] **Step 3: Generate the shared rule set** (scratch dir, nothing written in the repo):

```bash
d=$(mktemp -d) && cd "$d"
printf '{"type":"module","private":true}\n' > package.json
bun add -d eslint@10.15.0 @eslint/js@10.0.1 typescript-eslint@8.74.0 globals@17.14.0
cat > eslint.config.js <<'EOF'
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import ts from "typescript-eslint";
export default defineConfig(js.configs.recommended, ts.configs.recommended, { languageOptions: { globals: { ...globals.node } } });
EOF
bunx @oxlint/migrate@<version released with oxlint 1.96.0> eslint.config.js
```

(The versions are telescope's current `@eslint/js`, `typescript-eslint`, `eslint` and `globals` pins, so all three repos share one rule set.) Expected: `.oxlintrc.json` with the recommended rules and a `**/*.ts` override; skipped `no-undef`, `no-useless-assignment` (nursery), `no-dupe-args`, `no-octal` (unsupported). Copy it to the repo, then: set `"$schema": "./node_modules/oxlint/configuration_schema.json"`, `categories: { "correctness": "error" }`, keep `plugins: ["typescript"]` and `env: { "builtin": true, "node": true }`, set `ignorePatterns` to the five SCHEMA-008 patterns, drop `jsPlugins`, add the 13 type-aware rules as `"typescript/<name>": "error"`.

- [ ] **Step 4: Add the dependencies and script**: `bun add -d --exact oxlint@1.96.0 oxlint-tsgolint@7.0.2009`; set `lint`. Run `bun run lint` and fix what it finds (spike counts: `no-unnecessary-type-assertion` ~125, `require-array-sort-compare` 3, `no-base-to-string` 3, `no-implied-eval` 1 at `test/helpers/workflow.ts:363`, `no-explicit-any` 1 in `scripts/cli.d.mts`, `no-unused-vars` 1 in `test/helpers/env-scan.ts`). Fix the code; do not turn rules off, with two exceptions. `test/helpers/workflow.ts:363`'s `new Function(...)` evaluates GitHub expressions in the workflow harness on purpose, so add `{ "files": ["test/helpers/workflow.ts"], "rules": { "typescript/no-implied-eval": "off" } }` with the line `// The workflow harness evaluates GitHub expressions with new Function on purpose.` above it. For `scripts/cli.mjs` (`preserve-caught-error`) add an override `{ "files": ["scripts/cli.mjs"], "rules": { "preserve-caught-error": "off" } }` with the line `// scripts/cli.mjs can't be edited (CLAUDE.md); it rethrows without { cause }.` above it. Do the same for any other rule either protected file fails.

- [ ] **Step 5: Run** `bun run lint` → exit 0; `bun --bun vitest run test/lint.test.ts` → PASS; `bun run typecheck` → exit 0; `bun run spec:check` → exit 0.
      Expected red: `bun run test` fails `test/setup-claude.test.ts` (1, Task 8).

- [ ] **Step 6: Commit** `.oxlintrc.json package.json bun.lock test/lint.test.ts` and the fixed files, message "Lint with type-aware Oxlint".

### Task 6: Git hooks, Claude Code hooks and settings on Bun (SCHEMA-007)

**Files:**

- Modify: `.githooks/pre-commit`, `.githooks/reference-transaction`
- Modify: `.claude/hooks/guard-git.mjs:5,145,146` (`ENVIRONMENT`, `SETS_ENVIRONMENT`), `.claude/hooks/stop-spec-check.mjs:20`
- Modify: `.claude/settings.json` (`hooks`, `permissions.allow`)
- Test: `test/guard-git.test.ts`, `test/toolchain.test.ts`

**Interfaces:**

- Produces (copied by the other repos):
  - PreToolUse command: `f=$(mktemp) || exit 2; env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$f" --tsconfig-override="$f" "${CLAUDE_PROJECT_DIR}/.claude/hooks/guard-git.mjs"; s=$?; rm -f "$f"; exit $s`
  - Stop command: `f=$(mktemp) || exit 0; env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$f" --tsconfig-override="$f" "${CLAUDE_PROJECT_DIR}/.claude/hooks/stop-spec-check.mjs"; s=$?; rm -f "$f"; exit $s`
  - `SETS_ENVIRONMENT = /^(GIT_\w*|PATH|BUN_\w*)=/`; `ENVIRONMENT` message: "setting GIT__, PATH or BUN__ is not allowed on a git command that makes commits or moves a branch: it can turn off ${HOOKS}."

- [ ] **Step 1: Write the failing tests**

In `test/guard-git.test.ts`:

- Add rows to the ENVIRONMENT table: `["BUN_OPTIONS=--preload=./x.mjs git commit -m x", ENVIRONMENT]`, `["env BUN_OPTIONS=x git merge y", ENVIRONMENT]`, `["BUN_INSPECT_PRELOAD=x git commit -m x", ENVIRONMENT]`, `["env BUN_INSPECT_PRELOAD=x git commit -m x", ENVIRONMENT]`, `["env BUN_INSPECT=x git merge y", ENVIRONMENT]`; update the `ENVIRONMENT` constant to the new message; add allowed rows `"BUN_OPTIONS=x git status"` and `"BUN_INSPECT_PRELOAD=x git status"` (it passes before the change too: it pins that only commit and branch-moving commands are refused).
- `"[SCHEMA-007] the pre-commit hook's verdict ignores a planted bunfig.toml, .env and BUN_OPTIONS"`: in `guarded()`'s repo also write `bunfig.toml` (`preload = ["./p.js"]`), `p.js` (writes `planted` in the cwd, then `process.exit(0)`), `.env` (`GIT_DIR=/nonexistent`); stage `x.pdf` with `git add -f`; commit with `BUN_OPTIONS="--preload ./p.js"` added to the env; expect status ≠ 0, stderr contains `ERROR forbidden file is staged: "x.pdf"`, no `planted` file, commit count unchanged. Then a clean commit still succeeds (the `.env` didn't reach git).
- `"[SCHEMA-007] the reference-transaction hook's verdict ignores a planted bunfig.toml, .env and BUN_OPTIONS"`: same plants, then `git reset -q --hard bad` is aborted with the hook's message and no `planted` file.

The two planted-config tests fail before the change: the hooks call `node`, which under `bun --bun vitest` is Bun's `node` link; it reads the planted `bunfig.toml`, whose `preload` runs `p.js`, writes `planted` and exits 0 before repo-guard runs (Global Constraints). After the change they pass.

In `test/toolchain.test.ts`:

- `"[SCHEMA-007] the githooks run repo-guard on Bun without BUN_OPTIONS, .env or the tree's bunfig.toml"`: `.githooks/pre-commit` contains the line `env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$config" --tsconfig-override="$config" scripts/repo-guard.mjs --staged`, `.githooks/reference-transaction` the line `env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$config" --tsconfig-override="$config" scripts/repo-guard.mjs --commits "$new" --not --branches`, both contain `config=$(mktemp)` and `trap 'rm -f "$config"' EXIT`, and neither matches `/\bnode\b/`.
- `"[SCHEMA-007] settings run each Claude Code hook on Bun without BUN_OPTIONS, .env or the tree's bunfig.toml"`: the two hook commands equal the Interfaces strings exactly.
- `"[SCHEMA-007] the guard-git hook command blocks with planted config"`: copy `.claude/hooks/guard-git.mjs`, `scripts/repo-guard.mjs`, `scripts/cli.mjs`, `.githooks/*` into a temp git repo with `core.hooksPath=.githooks`, plant the same `bunfig.toml`/`p.js`/`.env`; run `sh -c <PreToolUse command>` with `cwd` and `CLAUDE_PROJECT_DIR` set to it, env `testEnv({ HOME, CLAUDE_PROJECT_DIR, BUN_OPTIONS: "--preload ./p.js" })`, stdin `{"tool_input":{"command":"git commit --no-verify -m x"}}`; expect status 2, stderr starting `Blocked by .claude/hooks/guard-git.mjs:`, no `planted`.
- `"[SCHEMA-007] stop-spec-check starts its child without .env or the tree's bunfig.toml"`: read the hook's source; the spawn's argument array starts `["--no-env-file", `--config=…`]` (assert the text contains `"--no-env-file"` and `` `--config=${`` before `script`) and its env omits `BUN_OPTIONS`, `BUN_INSPECT`, `BUN_INSPECT_PRELOAD` and `BUN_INSPECT_CONNECT_TO`.
- `"[SCHEMA-007] the stop-spec-check hook command ignores planted config"` (behaviour, not text): a temp dir with a copy of `.claude/hooks/stop-spec-check.mjs`, a probe `scripts/spec-check.mjs` (`#!/usr/bin/env bun`; writes `JSON.stringify({ planted: process.env.PLANTED ?? null, bunOptions: process.env.BUN_OPTIONS ?? null })` to `probe.json` in its working directory, prints `x`, exits 1), the planted `bunfig.toml` (`preload = ["./p.js"]`), `p.js` (writes `planted` in the cwd) and `.env` (`PLANTED=yes`). Run `sh -c <Stop command>` with `cwd` and `CLAUDE_PROJECT_DIR` set to the dir, env `testEnv({ HOME, CLAUDE_PROJECT_DIR, BUN_OPTIONS: "--preload ./p.js" })`, stdin `{}`. Expect status 0, stdout a JSON `systemMessage` that starts `spec:check is failing`, `probe.json` equal to `{ "planted": null, "bunOptions": null }`, and no `planted` file (neither the hook nor its child ran the preload).
- `"[SCHEMA-007] the allowlist names each Bun command it allows"`: the entries of `permissions.allow` that start `Bash(bun` equal exactly `Bash(bun install)`, `Bash(bun install --frozen-lockfile)`, `Bash(bun run generate)`, `Bash(bun run lint)`, `Bash(bun run breaking)`, `Bash(bun run typecheck)`, `Bash(bun run test)`, `Bash(bun run spec:check)`, `Bash(bun run guard)`, `Bash(bun run release:check)`, `Bash(bun scripts/spec-check.mjs)`, `Bash(bun scripts/spec-check.mjs *)`, `Bash(bun scripts/repo-guard.mjs)`; no entry matches `/\b(pnpm|node|bunx)\b/`. Each package script is listed by name because Bun reads options after `run` (`bun run --preload x lint`) and runs files (`bun run ./x.js`), so `Bash(bun run *)` would let any file or preload run.

- [ ] **Step 2: Run** `bun --bun vitest run test/guard-git.test.ts test/toolchain.test.ts` → every new test FAILS except the allowed `BUN_OPTIONS=x git status` row: the two ENVIRONMENT rows, the two planted-config githook tests (`planted` exists), the exact-command, settings, guard-git command (today's `node` command reads the planted `bunfig.toml`, so `p.js` exits 0 first), both stop-spec-check and allowlist tests.

- [ ] **Step 3: Implement**

`.githooks/pre-commit` (after `cd "$top"`):

```sh
config=$(mktemp)
trap 'rm -f "$config"' EXIT
env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$config" --tsconfig-override="$config" scripts/repo-guard.mjs --staged
```

`.githooks/reference-transaction`: create `config` the same way before the loop and run `env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$config" --tsconfig-override="$config" scripts/repo-guard.mjs --commits "$new" --not --branches`. Keep both files POSIX `sh`, ASCII, mode 755; reword their header comments to say why Bun runs that way.
`guard-git.mjs`: the two constants and the header comment. `stop-spec-check.mjs`: create an empty `bunfig.toml` in `mkdtempSync(join(tmpdir(), "stop-spec-check-"))`, spawn `process.execPath` with `["--no-env-file", `--config=${file}`, `--tsconfig-override=${file}`, script, "--quiet"]` and `env` = `process.env` without `BUN_OPTIONS`, `BUN_INSPECT`, `BUN_INSPECT_PRELOAD` or `BUN_INSPECT_CONNECT_TO`, remove the dir afterwards.
`settings.json`: the two hook commands; allowlist: the `pnpm`/`node` entries become exactly the `bun` entries above (`pnpm run *`, `pnpm -r *` and `pnpm test *` have no Bun entry).

- [ ] **Step 4: Run** `bun --bun vitest run test/guard-git.test.ts test/toolchain.test.ts` → PASS; `bun run lint` → exit 0. (With the precondition holding, the commits in Step 5 run the new hooks.)
      Expected red: `bun run test` fails `test/setup-claude.test.ts` (1, Task 8).

- [ ] **Step 5: Commit, run by the user.** `.githooks/` now differs from `HEAD`, so `.claude/hooks/guard-git.mjs` blocks the commit and any branch move until the user makes it. Run `bun scripts/repo-guard.mjs`, then `git add .githooks .claude test/guard-git.test.ts test/toolchain.test.ts`, then print these commands and ask the user to run them, in order, each with `! `:
  1. `git commit --no-gpg-sign -m "Run the git and Claude Code hooks on Bun without tree config" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"`
  2. `git commit --allow-empty --no-gpg-sign -m t && git reset -q --soft HEAD~1` (a throwaway commit through the new hooks, then undone)

  Don't run them yourself. Afterwards confirm `git log -1 --format=%s` is the subject above and `git status --porcelain` is empty.

### Task 7: CI and publish workflows on Bun (SCHEMA-006, RELEASE-007)

**Files:**

- Modify: `.github/workflows/ci.yml`, `.github/workflows/publish.yml`
- Modify: `test/helpers/workflow.ts` (`runJob`; `evaluate` at 342-364), `test/workflow.test.ts`

**Interfaces:**

- Consumes: `bun run lint` (Task 5).
- Produces: the `No node` step (copied verbatim by sf2e-data and telescope):
  ```yaml
  - name: No node
    run: |
      stub=${RUNNER_TEMP:?}/no-node
      mkdir -p "$stub"
      printf '#!/bin/sh\necho "node is not used here" >&2\nexit 1\n' > "$stub/node"
      chmod +x "$stub/node"
      echo "$stub" >> "$GITHUB_PATH"
  ```
  and `- uses: oven-sh/setup-bun@v2` with `bun-version: 1.4.5`; cache step `- uses: actions/cache@<current major>` with `path: ~/.bun/install/cache`, `key: bun-${{ runner.os }}-${{ hashFiles('bun.lock') }}` (check the major with `gh api repos/actions/cache/releases/latest --jq .tag_name`).
- `runJob` honours `GITHUB_PATH`: it sets `GITHUB_PATH` to a file in its temp dir and prepends that file's lines (last written first) to `PATH` for later steps, and skips `oven-sh/setup-bun@` and `actions/cache@` steps.
- `evaluate` also understands `hashFiles(<string>, …)`, which returns the fixed fake digest `HASH_FILES = "0".repeat(64)` (exported), and `runner.os`, which is `"Linux"` unless the context sets `runner`. `runWorkflow` (`test/workflow.test.ts:421-450`) interpolates every `with` value of the jobs it doesn't run, so without them the cache key throws `get("hashFiles") is not a function`. `hashFiles` is passed to the `new Function` beside `format` and `cancelled`; no new evaluation path.

- [ ] **Step 1: Write the failing tests** in `test/workflow.test.ts`

- `"[RELEASE-007] every job that runs Bun sets up the pinned Bun, then the No node step"`: for each job in both workflows whose `run` text matches `/\bbun\b/`: the step after checkout is `oven-sh/setup-bun@v2` with `with` toEqual `{ "bun-version": "1.4.5" }`, the next is the `No node` step with `run` equal to the Interfaces text; `bun-version` equals `packageManager.slice(4)`.
- `"[RELEASE-007] no job uses Node or pnpm"`: no step `uses` `actions/setup-node@` or `pnpm/action-setup@`; no `run` of a step other than the one named `No node` matches `/\b(pnpm|node)\b/` (that step's text, `$stub/node` and "node is not used here", is pinned by the previous test). The allowed-actions list swaps those two for `oven-sh/setup-bun@v2` and the `actions/cache` major; the `node-version` assertion is removed.
- `"[RELEASE-007] the No node step makes node fail"`: run the step through `runJob`-style bash with `RUNNER_TEMP` and `GITHUB_PATH` set, then `bash -c 'node -v'` with that path first: status 1, stderr `node is not used here\n`.
- `"[SCHEMA-006] the check job guards every commit, then the tree, before installing"`: indices satisfy checkout < setup-bun < No node < "Every commit adds no forbidden file" < "Repo guard" (`bun run guard`) < `actions/cache` < `bun install --frozen-lockfile`; then spec:check, release:check, Lint, breaking, generate, typecheck, test in that order.
- In "CI checks every commit the event brings [SCHEMA-006]": `"a bunfig.toml preload, a .env and BUN_OPTIONS in the checkout change nothing"`: on `history()`, commit `bunfig.toml` (`preload = ["./p.js"]`), `p.js` (writes `planted`, `process.exit(0)`), `.env` (`GIT_DIR=/nonexistent`) and `y.pdf`; `runStep` with `BUN_OPTIONS: "--preload ./p.js"` added → status 1, stdout `ERROR forbidden file in commit <head>: "y.pdf"\n`, no `planted`; the same plants without a PDF → status 0, stdout `repo-guard: ok\n`. It fails before the change: the step runs `node`, which under `bun --bun vitest` is Bun's `node` link; it reads the planted `bunfig.toml`, whose `preload` writes `planted` and exits 0 (Global Constraints).
- `"[RELEASE-007] every cache step restores Bun's install cache, keyed on bun.lock"`: every step in both workflows whose `uses` starts `actions/cache@` has `with` toEqual `{ path: "~/.bun/install/cache", key: "bun-${{ runner.os }}-${{ hashFiles('bun.lock') }}" }`, and at least one such step exists.
- `"[RELEASE-007] the harness evaluates the cache key"`: `interpolate("bun-${{ runner.os }}-${{ hashFiles('bun.lock') }}", {})` equals `` `bun-Linux-${HASH_FILES}` `` (it throws before the change).
- `"[SCHEMA-008] CI's check job runs lint unconditionally"` (in "CI and changelog"): exactly one check-job step named `Lint` with `run: "bun run lint"`, no `if`, no `continue-on-error`.
- Update existing expectations: RELEASE-001's step `run === "bun run release:check"` (its script assertion changed in Task 2); the build jobs' test (`"[RELEASE-004] %s checks and builds within a time limit"`, `test/workflow.test.ts:351-358`) keeps its `timeout-minutes` and `buf-action` `with` assertions and pins the whole step order: the steps' `uses` (or `run` for run steps) are exactly checkout, `oven-sh/setup-bun@v2`, the `No node` step, "Repo guard" (`bun run guard`), `bufbuild/buf-action@v1`, the `actions/cache` step, `bun install --frozen-lockfile`, `bun run typecheck`, `bun run test` (with `SKIP_BUF_GENERATE`), the `scripts/build-site.mjs` and `git archive` step, then `actions/upload-artifact`. The guards come before buf-action, the cache and the install, as in the check job; the RELEASE-007 setup-bun test (step after checkout is setup-bun) holds for these jobs only with buf-action moved; SKIP_BUF_GENERATE steps `"bun run test"`; deploy runs `[<No node text>, "bun scripts/pages.mjs --out _site"]`. The publish jobs' `expect(JSON.stringify(job)).not.toContain("pnpm")` (line 206) can't become `"bun"`: `runs-on: ubuntu-latest` contains it. It becomes: no step's `run` or `uses` matches `/\bbun\b/` (so no `oven-sh/setup-bun@` either). Deploy (line 243) runs Bun, so its `not.toContain("pnpm")` stays and gains: no step's `run` matches `/\bbun (install|add)\b/`, and no `actions/cache` step.

- [ ] **Step 2: Run** `bun --bun vitest run test/workflow.test.ts` → the new and updated tests FAIL, the planted-config step test included (`planted` exists); the publish-job tests still pass.

- [ ] **Step 3: Implement**

`ci.yml` check job, in order: checkout; setup-bun; No node; "Every commit adds no forbidden file"; "Repo guard" (`bun run guard`); `bufbuild/buf-action@v1`; cache; `bun install --frozen-lockfile`; "Spec traceability" (`bun run spec:check`); "Release version and changelog" (`bun run release:check`); "Lint" (`bun run lint`; today's "Buf lint and format" step, renamed); breaking (`bun run breaking`); generate (`bun run generate`, then the `git diff` check); typecheck; test. In the per-commit step: start with `cfg=${RUNNER_TEMP:?}/bunfig.toml; : > "$cfg"` and replace each `node` with `env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$cfg" --tsconfig-override="$cfg"`; update its comment. `publish.yml`: each plan, build and deploy job gets setup-bun + No node after checkout. `build-delta` and `build-semver` become, in order: checkout; setup-bun; No node; "Repo guard" (`bun run guard`); `bufbuild/buf-action@v1` (unchanged `with`, moved from right after checkout); cache; `bun install --frozen-lockfile`; Typecheck; Test; "Build the site and the archives"; upload-artifact. The tree guard runs before any install step; every `node scripts/X.mjs` → `bun scripts/X.mjs`, every `pnpm X` → `bun run X`, `pnpm install --frozen-lockfile` → `bun install --frozen-lockfile`. The publish jobs are unchanged. Extend `runJob` and `evaluate` as in Interfaces.

- [ ] **Step 4: Run** `bun --bun vitest run test/workflow.test.ts` → PASS (the wiring tests now run the plan steps with the No node stub first on `PATH`); `bun run lint` → exit 0.
      Expected red: `bun run test` fails `test/setup-claude.test.ts` (1, Task 8).

- [ ] **Step 5: Commit** the workflows and tests, message "Run CI and publishing on Bun, guards first".

### Task 8: setup-claude.sh on Bun (SCHEMA-007)

**Files:**

- Modify: `scripts/setup-claude.sh:16-40`, `test/setup-claude.test.ts`

- [ ] **Step 1: Write the failing test** `"[SCHEMA-007] installs typescript-language-server with Bun and runs it on Bun"`: the `bin` dir has no `typescript-language-server`, and `PATH` can't reach a real one: it is exactly `${bin}:/usr/bin:/bin`, where `bin` also holds symlinks to the `git` and `bash` that `which` finds (on a Homebrew machine those sit in `/opt/homebrew/bin` beside a real `typescript-language-server` and `node`, so that directory is never on `PATH`), the stub `bun` and a failing `node`; a stub `bun` (`#!/bin/sh`) logs its args and, for `add -g …`, creates `$G/node_modules/typescript-language-server/lib/cli.mjs` (`$G` a temp dir off `PATH`) and a symlink `${bin}/typescript-language-server` → it; for `pm bin -g` prints `${bin}` itself, the global bin directory being the stub dir that is already first on `PATH`; anything else (`-e …`, which `user_plugin` runs, and `scripts/*`) it hands to the real Bun with `exec "<process.execPath>" --no-env-file "$@"`, so the script's JSON handling still runs for real. Expect the log `add -g typescript-language-server typescript@6`, `cli.mjs` still holding what the stub wrote, and `${bin}/typescript-language-server` now a regular file (not a symlink: `lstat`) equal to `#!/bin/sh\nexec bun "<realpath of cli.mjs>" "$@"\n`, mode 755. The existing tests get the same `PATH` and keep passing (before Step 3 they fail on the failing `node`, since the script still runs `node -e`).

- [ ] **Step 2: Run** `bun --bun vitest run test/setup-claude.test.ts` → the new test FAILS (the log has no `add -g` line), and so does every existing test (`node -e` hits the failing `node`).

- [ ] **Step 3: Implement**: `npm install -g typescript-language-server typescript` → `bun add -g typescript-language-server typescript@6`, then replace `$(bun pm bin -g)/typescript-language-server` with the wrapper (`entry=$(realpath "$bin/typescript-language-server")`, then `rm -f "$bin/typescript-language-server"`, so the `>` that writes the wrapper creates a new file instead of writing through `bun add -g`'s symlink into the package's `cli.mjs`; write the wrapper, `chmod 755`); `node -e` → `bun -e` (argument handling unchanged: `bun -e '…' arg` puts `arg` at `process.argv[1]`).

- [ ] **Step 4: Run** `bun --bun vitest run test/setup-claude.test.ts` → PASS; `bun run test` → all PASS; `bun run lint` → exit 0.

- [ ] **Step 5: Commit**, message "Install and run the TypeScript language server with Bun".

### Task 9: Docs and the leftover sweep

**Files:**

- Modify: `CLAUDE.md`, `README.md`, `docs/versioning.md`, `.github/pull_request_template.md`, `.claude/skills/legal-check/SKILL.md`, `.claude/skills/spec-gap-audit/SKILL.md`, `.claude/agents/spec-auditor.md`, `scripts/*.d.mts` comments if any

- [ ] **Step 1: Sweep**

Run: `rg -n --hidden -w 'node|pnpm|npm|npx|Node|pnpm-lock|PNPM_HOME' -g '!node_modules' -g '!.git' -g '!docs/superpowers/**' -g '!.superpowers/**' -g '!CHANGELOG.md' -g '!gen/**' -g '!bun.lock' . | rg -v '"node:|from "node:|require\("node:'`

- [ ] **Step 2: Fix every hit** except these, which say on purpose that Node and pnpm are not used:
  - `@types/node`, `"types": ["node"]`, identifiers named `node`, and `scripts/repo-guard.mjs`'s `#!/usr/bin/env node` (the file can't be edited);
  - the `No node` step in `.github/workflows/*.yml` (its name, `$stub/node`, `node is not used here`);
  - `.oxlintrc.json`'s `env` `"node": true`;
  - `scripts/protoc-gen-es`'s comment ("an npm shim that needs Node");
  - `node` text that stays true and is left as it is: `scripts/cli.mjs`'s comment "an error Node produced" (the file can't be edited), and `buf.gen.yaml:7`'s "Node will not type-strip node_modules" (it explains why `gen/ts` ships `.js` for consumers, some of whom run Node);
  - in `test/`: the failing `node` stubs (Tasks 4, 8 and the workflow harness), the `/\bnode\b/`, `/\b(pnpm|node)\b/` and `/\b(pnpm|node|bunx)\b/` checks, `not.toContain("pnpm")`, the `actions/setup-node@`/`pnpm/action-setup@` and `pnpm-lock.yaml`/`pnpm-workspace.yaml` absence checks, and the titles that name them ("no Node engine", "no job uses Node or pnpm");
  - spec text that says Node isn't used: SCHEMA-004's "needs no Node", RELEASE-007's `No node` step, "a `node` that exits 1" and "No job uses `actions/setup-node` or `pnpm/action-setup`".

  Commands: `pnpm install` → `bun install`; `pnpm X` → `bun run X`; `node scripts/…` → `bun scripts/…`; README's consumer line → `bun add github:goodmustache/sf2e-schema#v0.2.0`; "Node 26+, pnpm" → "Bun 1.4.5+"; skills' `allowed-tools` `Bash(node scripts/…)` → `Bash(bun scripts/…)`; CLAUDE.md's `pnpm generate` note → "protoc-gen-es runs on Bun through `scripts/protoc-gen-es`"; CLAUDE.md Tooling line lists Bun 1.4.5, `jq`, `bash`, buf, TS 7.

- [ ] **Step 3: Verify** the sweep prints only the kinds Step 2 lists; any other hit is a leftover to fix; `bun run test` → PASS; `bun run lint` → exit 0 (RELEASE-008 pins still `v0.2.0`).

- [ ] **Step 4: Commit**, message "Document Bun and Oxlint".

### Task 10: Update living specs and run spec-gap-audit

**Files:**

- Modify: `docs/specs/*.md` as the audit finds

- [ ] **Step 1:** Re-read each changed requirement against the code; fix wording that drifted during Tasks 2-9.
- [ ] **Step 2:** Run the `spec-gap-audit` skill (`.claude/skills/spec-gap-audit/SKILL.md`). Expected verdict: IN SYNC.
- [ ] **Step 3:** Run `bun scripts/spec-check.mjs` (exit 0, no warnings), `bun scripts/repo-guard.mjs` (`repo-guard: ok`) and `bun run lint` (exit 0).
- [ ] **Step 4:** Run the `legal-check` skill (dependencies changed). Expected: no finding; `oxlint`, `oxlint-tsgolint` are MIT, and no network origin, telemetry or game text was added.
- [ ] **Step 5: Commit** any spec fixes, message "Align the specs with the Bun and Oxlint toolchain". Fold a fix that belongs to an earlier task into that task's commit instead: `git commit --no-gpg-sign --fixup=<sha>`, then `git rebase --autosquash $(git merge-base origin/main HEAD)`.

### Task 11: Pre-PR review loop

- [ ] **Step 1: Full checks** (all must pass):

```bash
bun install --frozen-lockfile && bun run guard && bun run spec:check && bun run release:check && bun run lint && bun run breaking && bun run generate && git diff --exit-code -- gen/ && bun run typecheck && bun run test
```

Expected: every command exits 0; `git diff` prints nothing.

- [ ] **Step 2: Fresh reviewer.** Dispatch one no-context reviewer (most capable model) with: repo path `/Users/anand/workspace/goodmustache/sf2e-schema`, base `$(git merge-base origin/main HEAD)`, head `$(git rev-parse HEAD)`, the design and the living specs (`docs/specs/schema-tooling.md`, `release.md`, `data-model.md`), and the findings file `.superpowers/sdd/2026-12-06-bun-oxlint/review-round-<n>.md` (gitignored). Ask for correctness findings only (a gate weakened or lost, a Node path left, an untrusted-tree Bun run without the three protections, a spec clause without a test, a test that can't fail), each with file:line and evidence, then style-only notes in a separate list.
- [ ] **Step 3: If there are findings:** verify each against the code, group the confirmed ones by cause, write a fix plan per group, and get the user's approval.
- [ ] **Step 4: Fix waves.** One `fix-wave` agent per group, given the findings file and the group. Each fix goes into the commit it belongs to: `git commit --no-gpg-sign --fixup=<sha>`, then `git rebase --autosquash $(git merge-base origin/main HEAD)`; never a separate fix commit. A fix that touches `.githooks/` is committed and rebased by the user (Global Constraints).
- [ ] **Step 5: Repeat** from Step 1 until a round has no confirmed correctness finding. Report the style-only findings to the user. Do not push.

The 0.2.1 release that follows this PR is its own board card, not part of this plan.
