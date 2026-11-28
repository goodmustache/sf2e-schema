# sf2e-schema

A versioned, tool-neutral data model for **Starfinder Second Edition** game content. It covers sources and releases, entities, overrides and errata, effects, and Society chronicles. It is written in Protobuf and also published as JSON Schema and generated TypeScript types.

The schema doesn't contain any game data; that lives in [sf2e-data](https://github.com/goodmustache/sf2e-data). The first consumer is [Telescope](https://github.com/goodmustache/telescope), and any tool can use the schema.

## Usage

### Pin a version

Releases are git tags (`vX.Y.Z`). Depend on an exact tag; see [docs/versioning.md](docs/versioning.md) for what each bump means.

```sh
pnpm add github:goodmustache/sf2e-schema#v0.1.0
```

### TypeScript

The generated [protobuf-es v2](https://github.com/bufbuild/protobuf-es) code is exported under `./ts/*` (ESM). It needs `@bufbuild/protobuf` v2.

```ts
import { create, fromJson, toJson } from "@bufbuild/protobuf";
import { SourceSchema, SourceKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";

const source = create(SourceSchema, { id: "player-core", kind: SourceKind.RULEBOOK });
const json = toJson(SourceSchema, source); // proto3 JSON: lowerCamelCase fields, enum names
```

### JSON Schema

There is one JSON Schema (draft 2020-12) per message. Each validates the proto3 JSON mapping, the format that sf2e-data YAML is written in.

- `sf2e.v1.<Message>.jsonschema.strict.json` accepts only canonical proto3 JSON. Use it for authored data.
- `sf2e.v1.<Message>.jsonschema.json` is lenient. It also accepts the forms that the proto3 JSON parsers allow, such as proto field names and numeric enums.

The schemas are exported under `./jsonschema/*` and published from `main` at `https://goodmustache.github.io/sf2e-schema/v1/<file>.json`, for example <https://goodmustache.github.io/sf2e-schema/v1/sf2e.v1.Source.jsonschema.strict.json>. Schemas refer to each other with relative `$ref`s, so load the whole directory into your validator.

## Development

You need Node 26+, pnpm and [buf](https://buf.build/docs/cli/installation/).

```sh
pnpm install
pnpm generate     # regenerate gen/ from proto/ (commit the result)
pnpm lint         # buf lint + format check
pnpm breaking     # buf breaking against main
pnpm typecheck
pnpm test
pnpm spec:check
pnpm guard
```

The protos live in `proto/sf2e/v1/`. The generated output in `gen/` is committed, and CI fails if it is out of date.

## Contributing with Claude Code

1. Run `scripts/setup-claude.sh` once per clone to install the Claude Code plugins this repo uses.
2. Work specs-first. Update the living spec in `docs/specs/` before you change code, and cite requirement IDs in your tests. See [docs/specs/README.md](docs/specs/README.md) and [CLAUDE.md](CLAUDE.md).

## Legal

This is an unofficial fan project and is not affiliated with Paizo. See [LEGAL.md](LEGAL.md). Licensed under Apache-2.0 (see [LICENSE](LICENSE)).
