// Tests for docs/specs/schema-tooling.md.
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, relative } from "node:path";
import { parse } from "yaml";
import { create, fromJson, toJson, equals } from "@bufbuild/protobuf";
import { Ajv2020 } from "ajv/dist/2020.js";
import { afterAll, describe, expect, it, onTestFinished, vi } from "vitest";
import { file_sf2e_v1_common } from "../gen/ts/sf2e/v1/common_pb.js";
import { file_sf2e_v1_entity } from "../gen/ts/sf2e/v1/entity_pb.js";
import {
  License,
  SourceKind,
  SourceSchema,
  file_sf2e_v1_source,
} from "../gen/ts/sf2e/v1/source_pb.js";
import { file_sf2e_v1_text } from "../gen/ts/sf2e/v1/text_pb.js";
import { bufEnv, testEnv } from "./helpers/env.js";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const root = join(import.meta.dirname, "..");
const jsonSchemaDir = join(root, "gen", "jsonschema");

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

const sampleSourceJson = {
  id: "player-core",
  title: "Starfinder Player Core",
  kind: "SOURCE_KIND_RULEBOOK",
  publisher: "Paizo Inc.",
  license: "LICENSE_ORC",
  attribution: "Starfinder Player Core © 2025 Paizo Inc.",
  authors: ["Jessica Catalan", "Thurston Hillman"],
  homepageUrl: "https://paizo.com/",
};

describe("schema tooling", () => {
  it("[SCHEMA-001] protos pass buf lint and buf format", () => {
    const lint = spawnSync("buf", ["lint"], {
      cwd: root,
      encoding: "utf8",
      env: bufEnv(),
    });
    expect(lint.stdout + lint.stderr).toBe("");
    expect(lint.status).toBe(0);
    const fmt = spawnSync("buf", ["format", "--diff", "--exit-code"], {
      cwd: root,
      encoding: "utf8",
      env: bufEnv(),
    });
    expect(fmt.stdout + fmt.stderr).toBe("");
    expect(fmt.status).toBe(0);
  });

  it("[SCHEMA-002] generated TypeScript round-trips a Source through proto3 JSON", () => {
    const source = create(SourceSchema, {
      id: "player-core",
      title: "Starfinder Player Core",
      kind: SourceKind.RULEBOOK,
      publisher: "Paizo Inc.",
      license: License.ORC,
      attribution: "Starfinder Player Core © 2025 Paizo Inc.",
      authors: ["Jessica Catalan", "Thurston Hillman"],
      homepageUrl: "https://paizo.com/",
    });
    const json = toJson(SourceSchema, source);
    expect(json).toEqual(sampleSourceJson);
    const back = fromJson(SourceSchema, json);
    expect(equals(SourceSchema, source, back)).toBe(true);
  });

  describe("[SCHEMA-003] JSON Schema", () => {
    const ajv = new Ajv2020({ strict: false });
    for (const f of readdirSync(jsonSchemaDir).filter((n) =>
      n.endsWith(".json"),
    )) {
      ajv.addSchema(JSON.parse(readFileSync(join(jsonSchemaDir, f), "utf8")));
    }
    const strictSource = () =>
      ajv.getSchema("sf2e.v1.Source.jsonschema.strict.json")!;

    it("[SCHEMA-003] emits lenient and strict schemas for every top-level message", () => {
      const messages = [
        file_sf2e_v1_source,
        file_sf2e_v1_text,
        file_sf2e_v1_entity,
        file_sf2e_v1_common,
      ].flatMap((f) => f.messages.map((m) => m.typeName));
      expect(messages.length).toBeGreaterThan(0);
      for (const name of messages) {
        expect(ajv.getSchema(`${name}.jsonschema.json`), name).toBeDefined();
        expect(
          ajv.getSchema(`${name}.jsonschema.strict.json`),
          name,
        ).toBeDefined();
      }
    });

    it("[SCHEMA-003] accepts a valid Source in the proto3 JSON mapping", () => {
      const validate = strictSource();
      expect(validate(sampleSourceJson), JSON.stringify(validate.errors)).toBe(
        true,
      );
    });

    it("[SCHEMA-003] rejects an unknown enum value, a wrong type and an unknown field", () => {
      const validate = strictSource();
      expect(validate({ ...sampleSourceJson, kind: "SOURCE_KIND_NOVEL" })).toBe(
        false,
      );
      expect(
        validate({ ...sampleSourceJson, authors: "Jessica Catalan" }),
      ).toBe(false);
      expect(
        validate({ ...sampleSourceJson, homepage_url: "https://paizo.com/" }),
      ).toBe(false);
    });

    it("[SCHEMA-003] validates nested messages through $ref", () => {
      const validate = ajv.getSchema("sf2e.v1.Entity.jsonschema.strict.json")!;
      const entity = {
        id: "feat.example",
        name: "Example",
        traits: [{ name: "general" }],
        text: [
          {
            origin: "TEXT_ORIGIN_ORIGINAL",
            markdown: "Example text.",
            page: 12,
          },
        ],
        feat: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
        provenance: {
          sourceId: "player-core",
          releaseDate: "2025-08-01",
          page: 12,
        },
      };
      expect(validate(entity), JSON.stringify(validate.errors)).toBe(true);
      expect(validate({ ...entity, text: [{ origin: "VERBATIM" }] })).toBe(
        false,
      );
    });
  });

  describe("[SCHEMA-004] committed gen/ output", () => {
    const out = mkdtempSync(join(tmpdir(), "sf2e-schema-gen-"));
    afterAll(() => rmSync(out, { recursive: true, force: true }));

    it("[SCHEMA-004] buf runs protoc-gen-es through the Bun wrapper", () => {
      const config = parse(
        readFileSync(join(root, "buf.gen.yaml"), "utf8"),
      ) as { plugins: { local?: string }[] };
      expect(config.plugins[0]?.local).toBe("scripts/protoc-gen-es");
      const wrapper = join(root, "scripts", "protoc-gen-es");
      expect(readFileSync(wrapper, "utf8")).toBe(
        [
          "#!/bin/sh",
          "# Runs the installed protoc-gen-es on Bun, so buf never picks up an npm shim that needs Node.",
          'exec bun "$(dirname "$0")/../node_modules/@bufbuild/protoc-gen-es/bin/protoc-gen-es" "$@"',
          "",
        ].join("\n"),
      );
      expect(statSync(wrapper).mode & 0o111).toBe(0o111);
      const staged = execFileSync(
        "git",
        ["ls-files", "-s", "scripts/protoc-gen-es"],
        { cwd: root, encoding: "utf8", env: testEnv() },
      );
      expect(staged.startsWith("100755 ")).toBe(true);
    });

    // Buf's remote plugin is rate limited, so local and publish runs may set SKIP_BUF_GENERATE=1.
    // Only exactly "1" skips; CI never sets it, so it always runs there.
    it.skipIf(process.env.SKIP_BUF_GENERATE === "1")(
      "[SCHEMA-004] matches a fresh buf generate",
      () => {
        const stub = mkdtempSync(join(tmpdir(), "sf2e-no-node-"));
        writeFileSync(
          join(stub, "node"),
          "#!/bin/sh\necho 'node is not used here'\nexit 1\n",
        );
        chmodSync(join(stub, "node"), 0o755);
        onTestFinished(() => rmSync(stub, { recursive: true, force: true }));
        execFileSync("buf", ["generate", "--output", out], {
          cwd: root,
          stdio: "pipe",
          env: bufEnv({ PATH: `${stub}${delimiter}${process.env["PATH"]}` }),
        });
        const committed = join(root, "gen");
        const fresh = join(out, "gen");
        const rel = (base: string) =>
          listFiles(base)
            .map((f) => relative(base, f))
            .sort();
        expect(rel(fresh)).toEqual(rel(committed));
        for (const f of rel(committed)) {
          expect(readFileSync(join(fresh, f), "utf8"), f).toBe(
            readFileSync(join(committed, f), "utf8"),
          );
        }
      },
      60_000,
    );
  });
});

describe("[SCHEMA-010] notices in the package", () => {
  it("[SCHEMA-010] package.json files lists LEGAL.md and NOTICE", () => {
    const files = (
      JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
        files: string[];
      }
    ).files;
    expect(files).toEqual(expect.arrayContaining(["LEGAL.md", "NOTICE"]));
  });

  it("[SCHEMA-010] package.json points bugs at telescope's tracker and homepage at this readme", () => {
    const pkg = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    ) as { bugs: { url: string }; homepage: string };
    expect(pkg.bugs.url).toBe(
      "https://github.com/goodmustache/telescope/issues",
    );
    expect(pkg.homepage).toBe(
      "https://github.com/goodmustache/sf2e-schema#readme",
    );
  });
});

describe("[SCHEMA-005] ORC scope in LEGAL.md", () => {
  const statement =
    "Game mechanics in this repository, whether reproduced, paraphrased or summarized";
  const guard = join(root, "scripts", "repo-guard.mjs");
  const dirs: string[] = [];
  afterAll(() => {
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  });
  function guardIn(legal: string) {
    const dir = mkdtempSync(join(tmpdir(), "sf2e-guard-"));
    dirs.push(dir);
    execFileSync("git", ["init", "-q"], { cwd: dir, env: testEnv() });
    for (const f of ["LICENSE", "NOTICE"])
      writeFileSync(join(dir, f), readFileSync(join(root, f)));
    writeFileSync(join(dir, "LEGAL.md"), legal);
    return spawnSync(process.execPath, ["--no-env-file", guard], {
      cwd: dir,
      encoding: "utf8",
      env: testEnv(),
    });
  }

  it("[SCHEMA-005] LEGAL.md keeps game mechanics under ORC, not Apache-2.0", () => {
    const legal = readFileSync(join(root, "LEGAL.md"), "utf8");
    expect(legal).toContain(statement);
    expect(legal).toMatch(/does not relicense ORC Licensed Material/);
  });

  it("[SCHEMA-005] LEGAL.md's contact line links telescope's issue tracker", () => {
    expect(readFileSync(join(root, "LEGAL.md"), "utf8")).toContain(
      "**Contact:** <https://github.com/goodmustache/telescope/issues>",
    );
  });

  it("[SCHEMA-005] bun run guard fails without the statement", () => {
    const legal = readFileSync(join(root, "LEGAL.md"), "utf8");
    expect(guardIn(legal).status).toBe(0);
    const stripped = legal
      .split("\n")
      .filter((l) => !l.includes(statement))
      .join("\n");
    const r = guardIn(stripped);
    expect(r.status, r.stdout).not.toBe(0);
    expect(r.stdout).toContain(statement);
  });
});
