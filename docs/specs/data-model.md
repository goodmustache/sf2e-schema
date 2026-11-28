---
status: implemented
owner: goodmustache
---
# Data model

The S1 core model: the Protobuf messages in `proto/sf2e/v1/` that describe Starfinder Second Edition game content (entities with typed bodies, effects, overrides, manifests and release bundles), validated through the generated strict JSON Schema, `fromJson`, and protovalidate constraints. Authored data lives in sf2e-data as YAML in the proto3 JSON mapping.

## Requirements

- **[MODEL-001]** Every entity id, and every field that references an entity id, must match `^[a-z][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)+$`, and the strict JSON Schema enforces it. Optional reference fields may be empty.
- **[MODEL-002]** Enum-typed fields reject `*_UNSPECIFIED` in the strict JSON Schema.
- **[MODEL-003]** `fromJson` rejects a message that sets more than one member of a oneof. The strict JSON Schema does not.
- **[MODEL-004]** Every valid fixture passes the strict JSON Schema, decodes with `fromJson`, and round-trips through `toJson` unchanged. Every invalid fixture fails at least one of those checks.
- **[MODEL-005]** The strict JSON Schema rejects unknown fields, non-canonical field names, and unknown enum names.
- **[MODEL-006]** `Expr` and `Predicate` nest to any depth and validate through recursive `$ref`s.
- **[MODEL-007]** Every `Effect.kind` member has a valid fixture.
- **[MODEL-008]** An `Entity` has a typed `body` oneof covering the S1 body kinds, and every body kind has a valid fixture. The Phase-0 `type` and `level` fields are reserved and rejected. A heritage with no `ancestryId` is versatile.
- **[MODEL-009]** An `Override` has a `targetId`, an `op` (REPLACE, PATCH or REMOVE), an optional `entity`, and a `fieldMask` in the JSON string form.
- **[MODEL-010]** `Manifest` has sf2e-data's grouped shape (`schemaVersion`, `sources[].releases[]`), and the empty manifest validates.
- **[MODEL-011]** The level-1 caster `ReleaseBundle` fixture validates, and every id it references resolves within the bundle.
- **[MODEL-012]** `docs/model.md` documents release order, stacking, overrides, choice scope and the validation layers.
- **[MODEL-013]** `pnpm breaking` compares against the highest `v*` tag (or `BUF_BREAKING_AGAINST`), and skips when no tag exists.
- **[MODEL-014]** The generated TypeScript needs no runtime package beyond `@bufbuild/protobuf`, because the protovalidate descriptors are generated into `gen/ts/buf/validate/`.
