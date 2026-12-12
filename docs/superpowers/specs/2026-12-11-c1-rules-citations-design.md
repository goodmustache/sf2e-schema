# Design: rules citations in the schema (C1, sf2e-schema)

Card: goodmustache project #1, #75, sub-issue #76 (sf2e-schema). The sibling sub-issues (#77 telescope, #78 sf2e-data) do the same for engine code and tools.

## Intent

A proto declaration that encodes a Starfinder 2e rule says where the book states it, so a reader (or a reviewer with the PDF) can check the schema against the source. Today no declaration cites a book, and a few comments use terms the book does not (`ability scores`, `Universal Polymer Bonds`).

## Design

### Citation line

```
Rules: Starfinder Player Core › Playing the Game › Checks › Defenses › Saving Throws
```

- It sits in the leading `//` comment of a declaration, or in the comment of a field or enum value when that member has its own source. One line per source.
- The book title is the PDF title (`Starfinder Player Core`, `Starfinder GM Core`). The headings are the book's own, exactly as printed, parentheses included only where printed, chapter numbers dropped. Player Core chapter 1 is `Introduction`, so character creation is `Introduction › Character Creation › …`. Boxed sidebars count as headings.
- The line holds only the title and headings. Glosses, descriptions and lore go in the comment's prose. Book titles and proper-noun headings are descriptive references under the Paizo Community Use Policy; rules headings are mechanics names under the ORC License. No LEGAL, LICENSE or NOTICE change is needed.
- Never a page or line number. Pages stay in specs and docs (this document, the plan, `docs/model.md`).

### Modelling choices

Anything rule-shaped with no book source says `Modelling choice: <why>` in its comment (declaration, field or enum value). Examples: `BONUS_TYPE_UNTYPED` on a bonus (the book has untyped penalties only), `Recharge` NEVER, `Activation` TOGGLED, `ON_REDUNDANT_NONE`, `SubclassSlot`, `SelectorTarget` ATTRIBUTE_CHECK / ALL_SAVES / ALL_SKILLS, `ItemBody.usage`, `ChoiceFilter.traits_match`, `TraitsMatch`, `Resource`.

### Plumbing

Data-model structure that encodes no rule (containers, expression and predicate nodes, release and source metadata) needs neither line. It is named in an exact-name allowlist in the test, so a new declaration is a conscious classification: a citation, a modelling choice, or an allowlist entry. An allowlisted name that no longer exists fails, so the list cannot rot.

### Requirement MODEL-033 and its test

`docs/specs/data-model.md` gains MODEL-033. The test in `test/model.test.ts` reads every `proto/sf2e/v1/*.proto` (the file listing that MODEL-025 already uses becomes a shared helper) and checks:

1. every top-level `enum` and `message` has at least one `Rules:` line or a `Modelling choice:` line in its leading comment, or is in the plumbing allowlist;
2. every allowlisted name exists;
3. every `Rules:` line in any comment (declaration, field, enum value) matches `^Rules: Starfinder [^›]+( › [^›]+)+$` and has no page or line reference (`p. N`, `pp.`, `page N`, `line N`).

Whether a citation is the right heading is not testable; the implementer re-reads each heading on the PDF, and the pre-PR reviewer re-checks them.

### Why this shape

- A grep-able, fixed line form lets a test and a reviewer find every citation, and lets the three repos share one form.
- Headings, not pages, survive reprints and errata and match what a reader sees in the book's own navigation.
- Forcing a classification on every declaration keeps the coverage from decaying as the model grows, without pretending plumbing has a source.

### Other changes

- `CLAUDE.md` › Schema rules states the citation rule; › Hard rules points at the `Starfinder PDFs/` folder beside the repo checkouts.
- Comment-only proto change: PATCH under `docs/versioning.md`. No version bump or release in this card. `gen/` is regenerated and committed with the protos (TypeScript doc comments and JSON Schema descriptions change).

## Requirements

Adds [MODEL-033]. No other requirement changes. (CHAR-001 and CHAR-004 are telescope's, handled in #77.)

## Out of scope

`Recharge` lacks per-round, per-minute, per-hour and per-session frequencies; `BonusType` lacks a proficiency value and GM Core's potency bonus (variant). These are noted in the comments as gaps and left for follow-up cards.
