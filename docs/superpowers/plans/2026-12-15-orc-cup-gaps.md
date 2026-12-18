# ORC and CUP compliance gaps (sf2e-schema) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tag every book-text field with `TextOrigin` and close sf2e-schema's CUP notice gaps, then release v0.9.0.

**Architecture:** Retype `Note.markdown` and four `FeatBody` strings to `TextBlock` as an intentional 0.x break through the breaking gate. Put the CUP notice in release notes from one workflow env value, kept equal to LEGAL.md by a test. Complete repo-guard's notice list and LEGAL.md's attribution and contact.

**Tech Stack:** Protobuf, buf, protovalidate, Bun, vitest, GitHub Actions (bash).

**Spec:** telescope `docs/superpowers/specs/2026-12-15-orc-cup-gaps-design.md` (branch `orc-cup-gaps`); sub-issue telescope#221, follow-up #226.

## Global Constraints

- Commit unsigned: `git -c commit.gpgsign=false commit`. Run `bun scripts/repo-guard.mjs` before every commit.
- Each review fix amends the commit it belongs to (`--fixup` + `GIT_SEQUENCE_EDITOR=: git -c commit.gpgsign=false rebase --autosquash origin/main`).
- The breaking change is its own commit (`docs/versioning.md`, The breaking gate). Merge with a merge commit, never squash.
- Proto comments and annotations cite rules as `Rules: <book> › … › <entry>` or `Modelling choice: <why>`, never a page.
- Tracked YAML stays printable ASCII. LEGAL.md text is approved by the user in the PR.
- No corpus text in the repo. Attribution lines come from each scenario's ORC notice, word for word.
- No history breadcrumbs in code, specs or docs.

## Review Focus

1. A `FeatBody` with the new `TextBlock` fields but no `origin` → protovalidate rejects it (TextBlock's own rule). Test in Task 1.
2. A bundle still using `prerequisitesText: "..."` as a string → JSON decode fails with a clear error, not a silent drop. Test in Task 1.
3. A CHANGELOG section that is empty → the release still fails at the guard; the appended notice must not mask it. Test in Task 3.
4. The workflow's notice drifting from LEGAL.md → a test fails. Test in Task 3.
5. LEGAL.md missing the trade-dress sentence → repo-guard fails. Test in Task 2.

---

### Task 1: Retype book-text fields to TextBlock (the breaking commit)

**Files:**

- Modify: `proto/sf2e/v1/effect.proto` (`Note`), `proto/sf2e/v1/bodies.proto` (`FeatBody`), `proto/sf2e/v1/source.proto:31-33` (`LICENSE_CUP_REFERENCE` comment)
- Regenerate: `gen/` (`bun run generate`, needs network)
- Modify: `test/required.test.ts:35,118`, `test/fixtures/valid/entity/feat.yaml:18-21`, `test/fixtures/valid/l1-caster/bundle.yaml:817`, `test/model.test.ts` (new tests)
- Modify: `docs/specs/data-model.md` (MODEL-031; new MODEL-050), `docs/model.md:735,751,803`, `CHANGELOG.md`, `package.json` (`version` 0.9.0), `.github/workflows/ci.yml:117-118`

**Interfaces:**

- Produces:
  - `Note { Selector selector = 1; TextBlock text = 3 (required); reserved 2; reserved "markdown"; }`. JSON name `text`.
  - `FeatBody { TextBlock prerequisites_text = 10; TextBlock frequency = 11; TextBlock trigger = 12; TextBlock requirements = 13; reserved 5, 6, 7, 8; }`. The names stay, so only the numbers are reserved. JSON names are unchanged (`prerequisitesText`, …).

- [ ] **Step 1: Write failing tests**
  - `required.test.ts`:
    - the TABLE entry `"Note.markdown"` becomes `"Note.text"`;
    - the Note sample becomes `{ selector, text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "Example." } }` with `required: ["selector", "text"]`.
  - Fixtures:
    - `feat.yaml`: each of the four fields becomes `{ origin: TEXT_ORIGIN_ORIGINAL, markdown: <same text> }`;
    - `bundle.yaml:817` changes the same way.
  - New tests in `test/model.test.ts`:
    - `[MODEL-050] FeatBody text fields are TextBlocks`: a FeatBody whose `trigger` lacks `origin` is rejected by protovalidate, with the violation path ending `trigger.origin`.
    - `[MODEL-050] a FeatBody text field given as a string fails JSON decoding`: `fromJson` throws for `trigger: "x"`.
    - `[MODEL-050] Note.markdown is reserved`: the `Note` descriptor has no field named `markdown`, and field 2 is in its reserved ranges.

- [ ] **Step 2: Run and confirm they fail.** Run `bun run test test/required.test.ts test/model.test.ts`. Expected: FAIL (no field `text` on Note).

- [ ] **Step 3: Change the protos as in Interfaces.**
  - Keep the existing comments. `prerequisites_text` keeps "The prerequisites as printed."
  - The `LICENSE_CUP_REFERENCE` comment says that no Paizo text is reproduced verbatim, and that a paraphrase is the project's own wording.
  - Then run `bun run generate`.

- [ ] **Step 4: Update the docs and specs.**
  - MODEL-031: replace `Note` `markdown` with `Note` `text`.
  - Add **[MODEL-050]**. Book text lives in `TextBlock`, which carries `TextOrigin`; that covers `Entity.text`, `Note.text` and the four `FeatBody` text fields. These string fields are author-written UI text that never holds book prose:
    - `Effect.label`, `Modifier.label`, `SubclassSlot.label`;
    - `ChoiceSet.prompt`, `ChoiceOption.label`;
    - `ItemBody.usage` (a stat-line label);
    - `ActionCost.activity_text` (a duration such as "1 minute");
    - `Trait.value`;
    - `Override.reason`, `Override.errata_ref`;
    - `SourceRelease.label`.
  - `docs/model.md` examples: `markdown:` becomes `text: { origin: TEXT_ORIGIN_ORIGINAL, markdown: … }`.

- [ ] **Step 5: Bump the version and set the gate.**
  - `package.json` version becomes `0.9.0`.
  - Add a CHANGELOG `## 0.9.0` section: a breaking change, with a migration note for each field (string → `{origin, markdown}`).
  - Update every `sf2e-schema#vX.Y.Z` pin in this repo (`rg -n 'sf2e-schema#v'`) to v0.9.0, as CLAUDE.md requires.
- [ ] **Step 6: Verify.** Run `bun run lint && bun run typecheck && bun run test && bun run spec:check`. Expected: PASS. Then run `bun run breaking`. Expected: FAIL; this is the intended break.

- [ ] **Step 7: Commit the break.** Message: `feat!: tag Note and FeatBody book text with TextOrigin (MODEL-050)`.

- [ ] **Step 8: Set the breaking-gate override.** This is a separate commit, as `docs/versioning.md:44-51` requires.
  - Set `BUF_BREAKING_AGAINST` in the `ci.yml` "Buf breaking" step to the break commit's own SHA.
  - Message: `ci: run the breaking gate against the v0.9.0 break`.
  - Verify with `BUF_BREAKING_AGAINST=<sha> bun run breaking`. Expected: PASS. The script reads the environment, not `ci.yml`.
  - After any rebase that rewrites the break commit (autosquash fixups, the signing rebase), reset the override to the new SHA and amend this commit.

### Task 2: LEGAL.md attribution and contact; repo-guard notice list; package metadata

**Files:**

- Modify: `LEGAL.md:9,24,38`, `scripts/repo-guard.mjs:106-115`, `test/repo-guard.test.ts`, `package.json` (`bugs`, `homepage`), `CLAUDE.md:60`, `docs/specs/schema-tooling.md` (new **[SCHEMA-013]**: "Per [T REPO-002](https://github.com/goodmustache/telescope/blob/main/docs/specs/repo-hygiene.md)": repo-guard fails when LEGAL.md lacks any of the notice texts T REPO-002 lists, the trade-dress sentence and the Free bullet included)

- [ ] **Step 1: Write a failing test.** In `test/repo-guard.test.ts`, add `[SCHEMA-013] repo-guard fails when LEGAL.md lacks each required notice line`. It uses `it.each` over the required strings, including the two new ones:
  - `"is an unofficial, free, non-commercial community project. It is not affiliated with Paizo Inc. It does not use Paizo's trade dress, logos, or artwork."`
  - `"**Free.** Access to this project is and will remain free of charge"`

  For each string, remove it from a copy of LEGAL.md in the temp repository. Expect exit 1, and stderr containing `LEGAL.md is missing required notice text`.

- [ ] **Step 2: Run it.** Expected: FAIL for the two new strings.
- [ ] **Step 3: Update `scripts/repo-guard.mjs` and LEGAL.md.**
  - Add the two strings to the `required` list in `repo-guard.mjs`.
  - Contact line: `**Contact:** <https://github.com/goodmustache/telescope/issues>`.
  - After #1-01, add five ORC credit lines, word for word from each scenario's ORC notice:
    - #1-04 Alex Speidel;
    - #1-05 Lysle Kapp;
    - #1-06 Scott D. Young;
    - #1-07 Shan Wolf;
    - #1-08 Elizabeth V Nold.
  - Append each to the copyright line as `Starfinder Society Scenario #1-0X: <Title> © 2025, Paizo Inc.`.
  - Change #1-01's apostrophe to the curly `Invasion’s`, in both places.
- [ ] **Step 4: Update the metadata and CLAUDE.md.**
  - `package.json`: `"bugs": { "url": "https://github.com/goodmustache/telescope/issues" }` and `"homepage": "https://github.com/goodmustache/sf2e-schema#readme"`.
  - `CLAUDE.md:60`: add that a scenario's ORC attribution may be read from any page of its PDF, and that nothing else is read from those pages.
- [ ] **Step 5: Verify.** Run `bun run test test/repo-guard.test.ts && bun scripts/repo-guard.mjs`. Expected: PASS, `repo-guard: ok`.
- [ ] **Step 6: Commit.** Message: `docs: complete CUP notices, contact and scenario attribution`.

### Task 3: CUP notice in release notes

**Files:**

- Modify: `.github/workflows/publish.yml` (top-level `env`, delta `release create` :283, semver notes :517-589), `test/helpers/workflow.ts:241-250` (the gh stub stores the release body), `test/publish.test.ts`, `test/workflow.test.ts`, `docs/specs/release.md` (RELEASE-003 cross-reference)

**Interfaces:**

- Produces: a workflow `env.CUP_NOTICE`: the LEGAL.md paragraph under `## Paizo Community Use Policy` that starts "sf2e-schema uses trademarks", verbatim.
- The release body:
  - delta: `<existing text>\n\n$CUP_NOTICE\n\nLegal notices: $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/blob/$GITHUB_SHA/LEGAL.md`;
  - semver: `notes/notes.md` gains `\n\n$CUP_NOTICE\n\nLegal notices: …/blob/$COMMIT/LEGAL.md` after the empty-section guard, before `release create`.

- [ ] **Step 1: Make the gh stub record the release body.** On `release create`, the stub stores `body` in the release state: the `--notes` value, or else the `--notes-file` content. It ignores `--generate-notes`, because gh appends generated notes after the given ones.
- [ ] **Step 2: Write failing tests.**
  - `test/workflow.test.ts`: `[RELEASE-003] publish.yml's CUP_NOTICE equals LEGAL.md's CUP paragraph`.
  - `test/publish.test.ts`:
    - `[RELEASE-003] delta release notes end with the CUP notice and a LEGAL.md link at the built commit`;
    - `[RELEASE-003] semver release notes are the CHANGELOG section, then the CUP notice and LEGAL.md link`. Its body starts with `Added things.`, and contains CUP_NOTICE after it.
    - `[RELEASE-003] an empty CHANGELOG section still fails the release`, with notes `"  \n"`. Expect the existing guard error, and no `release create`.
- [ ] **Step 3: Run them.** Expected: FAIL.
- [ ] **Step 4: Implement in `publish.yml`.**
  - Keep the env value's lines printable ASCII, apart from what LEGAL.md itself holds. The paragraph is ASCII.
  - Build the strings with `printf`, not `echo`.
- [ ] **Step 5: Update the spec.** In `docs/specs/release.md`, RELEASE-003 says the release notes follow T RELEASE-003 (CHANGELOG section, then the CUP notice and LEGAL.md link, then generated notes).
- [ ] **Step 6: Verify.** Run `bun run test && bun run lint`. Expected: PASS.
- [ ] **Step 7: Commit.** Message: `ci: carry the CUP notice in release notes (RELEASE-003)`.

### Task 4: Update living specs and run spec-gap-audit

- [ ] Run `bun run spec:check`, the `spec-gap-audit` skill, and `bun scripts/repo-guard.mjs`. Fix any gaps by amending the commit each belongs to.
- [ ] Release:
  - after the PR merges (merge commit) and the publish run tags v0.9.0, open the follow-up PR (#226) that removes `BUF_BREAKING_AGAINST` from `ci.yml`;
  - the CI breaking step then runs against the default base again.
