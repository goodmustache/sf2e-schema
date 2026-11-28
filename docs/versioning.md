# Versioning

sf2e-schema uses [Semantic Versioning](https://semver.org/). A release is a git tag `vX.Y.Z` on `main`. Each tag includes the protos and the committed generated output (`gen/ts`, `gen/jsonschema`), and the release workflow attaches a tarball of `proto/` and `gen/jsonschema/` to a GitHub Release.

## What each part of the version means

| Bump | When | Examples |
|---|---|---|
| **MAJOR** | A new proto package version (`sf2e.v2`). This is the only way to make a breaking change. | Renaming or removing a field, changing a field's type or number, changing a field's JSON name |
| **MINOR** | Additive, backward-compatible changes inside the current package. | New messages, new fields, new enum values, new files |
| **PATCH** | No change to the wire or JSON format. | Comments and docs, generator configuration that produces equivalent output |

While the version is `0.x`, the model is still being designed (roadmap item S1) and minor releases may break compatibility. From `1.0.0` the rules above are strict.

## Compatibility rules within `sf2e.v1`

- Never break wire or JSON compatibility. CI runs `buf breaking` (FILE rules) against the latest `v*` tag, and skips while no tag exists. Set `BUF_BREAKING_AGAINST` to compare against something else.
- Never reuse or renumber a field number or enum value.
- Never rename a field or enum value. The proto3 JSON mapping uses the names, so a rename breaks data.

## Deprecation

1. Mark the field, message or enum value `[deprecated = true]` and say what replaces it in the comment. Release as MINOR.
2. Keep it for at least one MINOR release so consumers can migrate.
3. To remove it, delete it and add its number **and** name to `reserved` in the same change, so neither can be reused:

   ```proto
   message Source {
     reserved 4;
     reserved product_code;
   }
   ```

   Removing a field breaks compatibility. Inside `v1` that is only allowed before `1.0.0`; after that it waits for `v2`.

## Pinning (consumers)

Depend on an exact tag, never a branch:

```jsonc
// package.json
"dependencies": {
  "@goodmustache/sf2e-schema": "github:goodmustache/sf2e-schema#v0.1.0"
}
```

JSON Schemas are published to GitHub Pages at `https://goodmustache.github.io/sf2e-schema/v1/<file>.json`. That URL always tracks the latest `main`. For a pinned version, use the files in the tagged package or the release tarball.

Upgrading the schema is a change in each consumer repo, with its own spec (see CLAUDE.md, "Cross-repo changes").
