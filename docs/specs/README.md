# Living Specs

This folder describes how the system behaves **today**. Its files are the source of truth for behavior, and every feature and bug fix keeps them current.

| Kind        | Where                                                 | Describes                                                                |
| ----------- | ----------------------------------------------------- | ------------------------------------------------------------------------ |
| Living spec | `docs/specs/<capability>.md`                          | Current behavior, written as numbered requirements                       |
| Design doc  | `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` | A proposed **change** (Superpowers brainstorming output)                 |
| Plan        | `docs/superpowers/plans/YYYY-MM-DD-<feature>.md`      | The implementation steps for a change (Superpowers writing-plans output) |

A plan is deleted in its card's last pull request; design docs stay.

## File format

```markdown
---
status: draft | implemented
owner: <github handle or team>
---

# <Capability name>

<One paragraph: what this capability is and why it exists.>

## Requirements

- **[EXAMPLE-001]** Releases are applied in ascending `release_date` order.
- **[EXAMPLE-002]** When two releases define the same entity id, the later release wins.
```

- A **requirement ID** is `<AREA>-<NNN>`; GUARD-011 (in `guard-git/docs/spec.md`) states its format and the definition, citation and uniqueness rules, and GUARD-012 states `spec-check`'s options and output, GUARD-013 its reference rules and GUARD-014 the requirement size budget. IDs are never reused or renumbered. A removed requirement keeps a strikethrough line with `(removed YYYY-MM-DD: reason)` and no bold-bracket ID markup.
- `status: implemented` means every requirement in the file has at least one test. `guard-git/spec-check.mjs` enforces this in CI.
- **Tests** cite requirements by putting the ID in brackets in the test name, e.g. `it("[EXAMPLE-002] later release wins", …)`.
- Text another repo owns is referenced by its ID, not restated; cross-repo references are links. In "Per [T RELEASE-005](https://github.com/goodmustache/telescope/blob/main/docs/specs/release.md); here: …" the delta replaces T where they differ, and a bare ID inside this repo's files is this repo's.

## Workflow

1. Brainstorm with `superpowers:brainstorming`. The design doc lists the requirement IDs it adds, changes or removes.
2. Update the living spec **first**, before writing code.
3. Plan with `superpowers:writing-plans`; its last task is "update living specs and run spec-gap-audit", followed only by the pre-PR review. Write tests that cite the IDs, then implement (TDD, `superpowers:test-driven-development`).
4. Finish by running `bun run spec:check`, the `spec-gap-audit` skill and `bun scripts/repo-guard.mjs`; run `legal-check` when game data, UI text, branding, network calls or dependencies change.

### Bug fixes

Classify the bug before you fix it:

- **Spec missing.** Add the requirement it reveals.
- **Spec wrong.** Correct the requirement. Note what changed in the PR.
- **Code violates spec.** No spec change is needed.

In every case, add a regression test that cites the requirement ID.

### Rulings

[telescope's `docs/rulings.md`](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md) is the single record of rulings against the official rules: where the books are silent, ambiguous or conflicting, or where we deviate on purpose. When work here makes or depends on a ruling, add or update its entry in a telescope PR. A `modelling_choice` annotation with a rules effect ends with `(RULING-NNN)`. Specs and docs link the ruling's heading (`https://github.com/goodmustache/telescope/blob/main/docs/rulings.md#ruling-nnn`), never the bare ID.

`docs/superpowers/**` are dated cycle records, not current behavior; `docs/specs` wins on conflict.
