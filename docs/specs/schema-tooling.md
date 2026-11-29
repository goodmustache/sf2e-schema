---
status: implemented
owner: goodmustache
---
# Schema tooling

The Protobuf definitions in `proto/sf2e/v1/` are the source of truth for the sf2e data model. Buf lints them and generates TypeScript (protobuf-es v2) into `gen/ts/` and JSON Schema (draft 2020-12, for the proto3 JSON mapping) into `gen/jsonschema/`. Generated output is committed so consumers can depend on a git tag without running codegen, which means the committed output must always match the protos. Tests live in `test/schema.test.ts`.

## Requirements

- **[SCHEMA-001]** Every `.proto` file passes `buf lint` (STANDARD rules) and `buf format --diff --exit-code` with no output.
- **[SCHEMA-002]** The generated TypeScript round-trips a `Source` through the proto3 JSON mapping: a message built with `create` serializes with `toJson` to lowerCamelCase field names and enum value names, and `fromJson` of that JSON yields an equal message.
- **[SCHEMA-003]** For every message in `proto/sf2e/v1/`, `gen/jsonschema/` contains `sf2e.v1.<Message>.jsonschema.json` (lenient) and `sf2e.v1.<Message>.jsonschema.strict.json` (canonical proto3 JSON only). The strict `Source` schema accepts a valid `Source` in the proto3 JSON mapping and rejects one with an unknown enum value, a wrongly typed field, or a field not in the canonical mapping (e.g. `homepage_url`). Nested messages are validated through relative `$ref`s.
- **[SCHEMA-004]** The committed `gen/` directory is byte-for-byte identical to what `buf generate` produces from the committed protos and `buf.gen.yaml`.
- **[SCHEMA-005]** `LEGAL.md` states that game mechanics in the repository (reproduced, paraphrased or summarized, including `docs/model.md` and the fixtures) remain ORC Licensed Material and that the Apache-2.0 license in `LICENSE` and `NOTICE` does not relicense them. `pnpm guard` fails without that statement.
