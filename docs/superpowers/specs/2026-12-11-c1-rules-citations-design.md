# Design: rules citations in the schema (C1, sf2e-schema)

Card: goodmustache project #1, #75, sub-issue #76 (sf2e-schema). The sibling sub-issues (#77 telescope, #78 sf2e-data) do the same for engine code and tools.

## Intent

A proto declaration that encodes a Starfinder 2e rule says where the book states it, so a reader (or a reviewer with the PDF) can check the schema against the source, and tools (later, the UI) can show it. Today no declaration cites a book, and a few comments use terms the book does not (`ability scores`, `Universal Polymer Bonds`).

## Design

### Citation annotation

```proto
option (message_annotations) = {
  rules: {
    book: "Starfinder Player Core"
    headings: ["Playing the Game", "Checks", "Defenses", "Saving Throws"]
  }
};
```

- `proto/sf2e/v1/annotation.proto` defines `Annotation`, a oneof of `RulesCitation rules` and `string modelling_choice`, and `RulesCitation` (`book`, repeated `headings`, outermost first). Repeated extensions carry them on message, enum, enum value and field options: `message_annotations`, `enum_annotations`, `enum_value_annotations` and `field_annotations`, each number 50000 (the 50000-99999 range is for an organization's own use).
- The option sits on the declaration it annotates, or on a field or enum value when that member has its own source. One option per source.
- The book title is the PDF title (`Starfinder Player Core`, `Starfinder GM Core`). The headings are every printed level, in title case (a heading printed again below a same-named level is its own level; no level comes from the PDF bookmarks or table of contents alone, Chronicle Sheet being the one named exception), parentheses included only where printed, chapter numbers dropped. Player Core chapter 1 is `Introduction`, so character creation is `Introduction › Character Creation › …`. Boxed sidebars count as headings.
- The citation holds only the title and headings. Glosses, descriptions and lore go in the comment's prose. Book titles and proper-noun headings are descriptive references under the Paizo Community Use Policy; rules headings are mechanics names under the ORC License. No LEGAL, LICENSE or NOTICE change is needed.
- Never a page or line number. Pages stay in specs and docs (this document, the plan, `docs/model.md`).

### Modelling choices

Anything rule-shaped with no book source carries a `modelling_choice` annotation saying why (declaration, field or enum value). Examples: `BONUS_TYPE_UNTYPED` on a bonus (the book has untyped penalties only), `Recharge` NEVER, `Activation` TOGGLED, `ON_REDUNDANT_NONE`, `SubclassSlot`, `SelectorTarget` ATTRIBUTE_CHECK / ALL_SAVES / ALL_SKILLS, `ItemBody.usage`, `ChoiceFilter.traits_match`, `TraitsMatch`, `Resource`.

### Plumbing

Data-model structure that encodes no rule (containers, expression and predicate nodes, release and source metadata) needs no annotation. It is named in an exact-name allowlist in the test, so a new declaration is a conscious classification: a citation, a modelling choice, or an allowlist entry. An allowlisted name that no longer exists fails, so the list cannot rot.

### Requirement MODEL-033 and its test

`docs/specs/data-model.md` gains MODEL-033. The test in `test/model.test.ts` walks the descriptors embedded in `gen/ts` (every generated `sf2e/v1` file, through a shared helper) with `getOption` from `@bufbuild/protobuf` and checks:

1. every top-level `enum` and `message` carries at least one annotation, or is in the plumbing allowlist;
2. every allowlisted name exists;
3. every `RulesCitation`, at any level, has a `book` starting with `Starfinder ` and at least one heading, and no heading is empty, contains `›` or has a page or line reference (`p. N`, `pp.`, `page N`, `line N`); every `modelling_choice` is non-empty;
4. no proto comment contains `Rules:` or `Modelling choice:`.

Inline fixture annotations and an inline comment fixture show each check rejecting bad input, so a check that accepts everything fails.

Whether a citation is the right heading is not testable; the implementer re-reads each heading on the PDF, and the pre-PR reviewer re-checks them.

### Why this shape

- Options, not comments: comments become JSON Schema descriptions and JSDoc, which should describe the data. protobuf-es embeds the descriptors, options included, in `gen/ts`, so tools read citations with `getOption` and a UI can show them later. The data format does not change.
- A fixed structure (book and heading list) lets a test, a reviewer and a tool read every citation. Code outside the protos cites in a `Rules: <book> › <heading> › …` comment line with the same headings, so the three repos share one form.
- Headings, not pages, survive reprints and errata and match what a reader sees in the book's own navigation.
- Forcing a classification on every declaration keeps the coverage from decaying as the model grows, without pretending plumbing has a source.

### Other changes

- `CLAUDE.md` › Schema rules states the citation rule; › Hard rules points at the `Starfinder PDFs/` folder beside the repo checkouts.
- A new proto file with new messages and extensions: MINOR under `docs/versioning.md`, with a `CHANGELOG.md` entry. No version bump or release in this card. `gen/` is regenerated and committed with the protos (new `annotation_pb` and `Annotation` and `RulesCitation` JSON Schemas; TypeScript doc comments and JSON Schema descriptions lose the citation lines).

## Requirements

Adds [MODEL-033]. No other requirement changes. (CHAR-001 and CHAR-004 are telescope's, handled in #77.)

## Out of scope

`Recharge` lacks per-round, per-minute, per-hour and per-session frequencies; `BonusType` lacks a proficiency value and GM Core's potency bonus (variant). These are noted in the comments as gaps and left for follow-up cards.
