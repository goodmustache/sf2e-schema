# sf2e-schema

A versioned, tool-neutral data model for **Starfinder Second Edition** game content. It covers sources and releases, entities, overrides and errata, effects, and the universal build rules (progression and variant rules). Society chronicles and boons come later (roadmap S11). It is written in Protobuf and also published as JSON Schema and generated TypeScript types.

The schema doesn't contain any game data; that lives in [sf2e-data](https://github.com/goodmustache/sf2e-data). The first consumer is [Telescope](https://github.com/goodmustache/telescope), and any tool can use the schema.

## Usage

### Pin a version

Releases are git tags (`vX.Y.Z`), cut by merging a version bump. Depend on an exact tag; see [docs/versioning.md](docs/versioning.md) for what each bump means.

```sh
bun add github:goodmustache/sf2e-schema#v0.10.1
```

Any package manager installs the same spec (`npm i`, `pnpm add` or `bun add`). The package has no install scripts, and the generated code is plain ESM that needs only `@bufbuild/protobuf` v2 at runtime, so consuming it doesn't need Bun.

### Using the protos

The package ships `proto/` together with `buf.yaml` and `buf.lock`. The protos import `buf/validate/validate.proto` from the [`buf.build/bufbuild/protovalidate`](https://buf.build/bufbuild/protovalidate) module, which is not shipped:

- **buf**: the shipped `buf.yaml` declares the dependency and `buf.lock` pins it, so `buf build` and `buf generate` resolve it.
- **protoc**: export the module first, then add it to the include path:

  ```sh
  buf export buf.build/bufbuild/protovalidate -o vendor/protovalidate
  protoc -I node_modules/@goodmustache/sf2e-schema/proto -I vendor/protovalidate ...
  ```

The generated TypeScript and JSON Schema don't need this: `gen/ts/buf/validate/` is generated alongside the rest.

### TypeScript

The generated [protobuf-es v2](https://github.com/bufbuild/protobuf-es) code is exported under `./ts/*` (ESM). It needs `@bufbuild/protobuf` v2.

```ts
import { create, fromJson, toJson } from "@bufbuild/protobuf";
import {
  SourceSchema,
  SourceKind,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";

const source = create(SourceSchema, {
  id: "example",
  kind: SourceKind.RULEBOOK,
});
const json = toJson(SourceSchema, source); // proto3 JSON: lowerCamelCase fields, enum names
```

### Validating data

Run **both** the strict JSON Schema and `fromJson`: the JSON Schema does not enforce oneofs. Some rules are left to the sf2e-data validator. See [docs/model.md](docs/model.md) ("Validation layers"). Worked examples are [test/fixtures/valid/l1-caster/bundle.yaml](test/fixtures/valid/l1-caster/bundle.yaml) and, for items, [test/fixtures/valid/l1-gear/bundle.yaml](test/fixtures/valid/l1-gear/bundle.yaml).

### JSON Schema

There is one JSON Schema (draft 2020-12) per message. Each validates the proto3 JSON mapping, the format that sf2e-data YAML is written in.

- `sf2e.v1.<Message>.jsonschema.strict.json` accepts only canonical proto3 JSON. Use it for authored data.
- `sf2e.v1.<Message>.jsonschema.json` is lenient. It also accepts the forms that the proto3 JSON parsers allow, such as proto field names and numeric enums, with one exception: required fields are listed under `required` by their JSON (lowerCamelCase) names only, so a required field must use its JSON name (`bonusType`, not `bonus_type`). Optional fields may use either. This is stricter than `fromJson`, which accepts both names, and new in v0.2.0.

The schemas are exported under `./jsonschema/*` and published to GitHub Pages, for example <https://goodmustache.github.io/sf2e-schema/v1/sf2e.v1.Source.jsonschema.strict.json>. `https://goodmustache.github.io/sf2e-schema/v1/…` is the latest semver release, and `https://goodmustache.github.io/sf2e-schema/delta/v1/…` is the latest `main`. The root serves delta until a semver release has a site. Schemas refer to each other with relative `$ref`s, so load the whole directory into your validator.

## Rulings

[telescope's `docs/rulings.md`](https://github.com/goodmustache/telescope/blob/main/docs/rulings.md) is the project's single record of rulings against the official rules. Where the books are silent, ambiguous or conflicting, or where we deviate on purpose, the ruling goes there. When this repo's work makes or depends on a ruling, add or update its entry there, in a telescope PR. A `modelling_choice` annotation that implements a ruling ends with `(RULING-NNN)`.

## Development

You need Bun 1.5.0+ and [buf](https://buf.build/docs/cli/installation/). Set `DO_NOT_TRACK=1` in your shell: it turns off Bun's crash reports, and the repository's guards, the Claude Code hooks and the language-server wrapper run Bun with an empty `--config`, which skips any setting in `bunfig.toml`.

```sh
bun install
bun run generate     # regenerate gen/ from proto/ (commit the result)
bun run lint         # type-aware oxlint, buf lint, buf format and bun fmt checks, together
bun run format       # bun fmt, oxlint --type-aware --disable-nested-config --fix, bun fmt again (protos: buf format -w)
bun run breaking     # buf breaking against the latest v* tag
bun run typecheck
bun run test
bun run spec:check
bun run guard
bun run release:check   # version, tags and CHANGELOG.md agree
bun run checks       # spec:check, release:check, lint and typecheck together
```

The protos live in `proto/sf2e/v1/`. The generated output in `gen/` is committed, and CI fails if it is out of date.

## Forking

A fork publishes both channels under its own name with no code change. Once:

1. Enable Actions and the schedule on the fork. GitHub disables schedules in new forks, and again after 60 days without activity.
2. Set Pages to "GitHub Actions" (Settings, Pages, Source).
3. Leave immutable releases off, because publishing adds assets to the delta release, prunes old ones (an asset uploaded in the last 50 minutes is never pruned) and moves its tag. Rebuilding a semver release also adds an asset to a published release. Immutable releases don't allow any of this.
4. Update the contact in [LEGAL.md](LEGAL.md). This is legal text, and the one intended edit.

sf2e-schema reads no repository variables. See [docs/versioning.md](docs/versioning.md) for the channels and how a release is cut.

## Contributing with Claude Code

1. Run `scripts/setup-claude.sh` once per clone. It sets `core.hooksPath` to `guard-git/githooks`, whose hooks refuse a commit or a branch update that would add a PDF or `raw/` output, and installs the Claude Code plugins enabled in `.claude/settings.json`. The hooks come from the [guard-git](https://github.com/goodmustache/guard-git) subtree in `guard-git/`; its [README](guard-git/README.md) describes how to update it.
2. Work specs-first. Update the living spec in `docs/specs/` before you change code, and cite requirement IDs in your tests. See [docs/specs/README.md](docs/specs/README.md) and [CLAUDE.md](CLAUDE.md).

## Legal

This is an unofficial fan project and is not affiliated with Paizo. See [LEGAL.md](LEGAL.md). Licensed under Apache-2.0 (see [LICENSE](LICENSE)).
