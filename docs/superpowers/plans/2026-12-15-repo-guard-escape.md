# repo-guard escapes the missing notice (sf2e-schema) Implementation Plan

**Goal:** `scripts/repo-guard.mjs` prints a missing LEGAL.md notice through `escapeForLog`, as telescope's does, and a test asserts the exact line.

**Spec:** SCHEMA-013 in `docs/specs/schema-tooling.md`; telescope#229.

## Tasks

- [ ] Spec: SCHEMA-013 states that the ERROR line is escaped.
- [ ] Test: each SCHEMA-013 case asserts stdout is exactly `ERROR LEGAL.md is missing required notice text: <escapeForLog(notice)>`.
- [ ] Code: print the notice with `escapeForLog` (no hand-added quotes).
- [ ] Run `bun scripts/repo-guard.mjs`, lint, typecheck, test, `spec:check`, guard and `release:check`; run spec-gap-audit.
