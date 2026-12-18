// Shared helpers for model fixture tests.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  createRegistry,
  fromJson,
  toJson,
  type DescEnum,
  type DescFile,
  type DescMessage,
  type JsonValue,
} from "@bufbuild/protobuf";
import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { createValidator, type Validator } from "@bufbuild/protovalidate";
import { parse } from "yaml";

const root = join(import.meta.dirname, "..", "..");
const fixturesDir = join(root, "test", "fixtures");
const jsonSchemaDir = join(root, "gen", "jsonschema");
const tsDir = join(root, "gen", "ts", "sf2e", "v1");

/** Reads and parses a YAML file under test/fixtures/. */
export function loadYaml(relPath: string): unknown {
  return parse(readFileSync(join(fixturesDir, relPath), "utf8"));
}

let ajv: Ajv2020 | undefined;
function getAjv(): Ajv2020 {
  if (!ajv) {
    ajv = new Ajv2020({ strict: false, allErrors: true });
    addFormats.default(ajv);
    for (const f of readdirSync(jsonSchemaDir).filter((n) =>
      n.endsWith(".json"),
    )) {
      ajv.addSchema(JSON.parse(readFileSync(join(jsonSchemaDir, f), "utf8")));
    }
  }
  return ajv;
}

/** Strict (canonical proto3 JSON) validator for `sf2e.v1.<message>`. */
export function strictValidator(message: string): ValidateFunction {
  const v = getAjv().getSchema(`sf2e.v1.${message}.jsonschema.strict.json`);
  if (!v) throw new Error(`no strict JSON Schema for ${message}`);
  return v;
}

/** Runs the strict JSON Schema, `fromJson` and a `toJson(fromJson(json))` round trip. */
export function checkBoth(
  schema: DescMessage,
  message: string,
  json: unknown,
): {
  schemaOk: boolean;
  schemaErrors: string;
  fromJsonOk: boolean;
  fromJsonError?: string;
  roundTripOk: boolean;
} {
  const validate = strictValidator(message);
  const schemaOk = validate(json) === true;
  const schemaErrors = schemaOk ? "" : getAjv().errorsText(validate.errors);
  let fromJsonOk = false;
  let roundTripOk = false;
  let fromJsonError: string | undefined;
  try {
    const msg = fromJson(schema, json as JsonValue);
    fromJsonOk = true;
    roundTripOk = isDeepStrictEqual(toJson(schema, msg), json);
  } catch (e) {
    fromJsonError = e instanceof Error ? e.message : String(e);
  }
  return { schemaOk, schemaErrors, fromJsonOk, fromJsonError, roundTripOk };
}

let schemaFilesP: Promise<DescFile[]> | undefined;
/** The file descriptors of every generated `sf2e/v1` file, sorted by name. */
export function schemaFiles(): Promise<DescFile[]> {
  schemaFilesP ??= (async () => {
    const files: DescFile[] = [];
    for (const name of readdirSync(tsDir)
      .filter((n) => n.endsWith("_pb.js"))
      .sort()) {
      const mod = (await import(join(tsDir, name))) as Record<string, unknown>;
      for (const v of Object.values(mod)) {
        if (
          typeof v === "object" &&
          v !== null &&
          (v as { kind?: string }).kind === "file"
        )
          files.push(v as DescFile);
      }
    }
    return files;
  })();
  return schemaFilesP;
}

let registry: Promise<ReturnType<typeof createRegistry>> | undefined;
function getRegistry() {
  registry ??= schemaFiles().then((files) => createRegistry(...files));
  return registry;
}

/** Resolves the message descriptor `sf2e.v1.<name>` from every generated file. */
export async function messageSchema(name: string): Promise<DescMessage> {
  const m = (await getRegistry()).getMessage(`sf2e.v1.${name}`);
  if (!m) throw new Error(`unknown message sf2e.v1.${name}`);
  return m;
}

/** Resolves the enum descriptor `sf2e.v1.<name>` from every generated file. */
export async function enumSchema(name: string): Promise<DescEnum> {
  const e = (await getRegistry()).getEnum(`sf2e.v1.${name}`);
  if (!e) throw new Error(`unknown enum sf2e.v1.${name}`);
  return e;
}

let pv: Validator | undefined;
/**
 * Runs protovalidate (the `buf.validate` annotations, including CEL rules) on a proto3 JSON value.
 * Returns the violation strings; an empty list means valid. Throws if `fromJson` fails.
 */
export function protovalidateViolations(
  schema: DescMessage,
  json: unknown,
): string[] {
  pv ??= createValidator();
  const r = pv.validate(schema, fromJson(schema, json as JsonValue));
  if (r.kind === "error") throw r.error;
  return r.kind === "invalid" ? r.violations.map((v) => v.toString()) : [];
}
