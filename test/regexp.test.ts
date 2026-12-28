// Tests for docs/specs/release.md: regular expressions are built from text only through escapeRegExp.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { escapeRegExp } from "../scripts/cli.mjs";
import { scan, sourceFiles, violations } from "./helpers/regexp-scan.js";

// A helper this file imports can start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const ALL = "\\.*+?^${}()|[]/-";
const TAG = "/<\\/?[A-Za-z][^<>\\n]*>/g";

describe("escapeRegExp [RELEASE-009]", () => {
  it.each([
    ALL,
    "a\\.b",
    "\\",
    "\\\\n",
    "(a|b)+",
    "plain",
    "github.ref == 'refs/heads/main'",
  ])(
    "[RELEASE-009] a regex built from escaped text matches exactly that text: %j",
    (text) => {
      const exact = new RegExp(`^${escapeRegExp(text)}$`);
      expect(exact.test(text)).toBe(true);
      expect(exact.test(text + "x")).toBe(false);
      expect(exact.test("x" + text)).toBe(false);
    },
  );

  it("[RELEASE-009] escaped text does not match a pattern or a character class", () => {
    expect(new RegExp(`^${escapeRegExp("a.c")}$`).test("abc")).toBe(false);
    expect(new RegExp(`^${escapeRegExp("a\\d")}$`).test("a1")).toBe(false);
  });
});

describe("regular expressions in scripts/ and test/ [RELEASE-009]", () => {
  it("[RELEASE-009] none is built from unescaped text", () => {
    expect(scan(["scripts", "test"], [".mjs", ".ts"])).toEqual([]);
  });

  it.each([
    'new RegExp(`^${GUARD.replace(/\\./g, "\\\\.")}$`)',
    'const x = text.replace(/\\./g, "\\\\.");',
    'const x = text.replaceAll(/\\./g, "\\\\.");',
    'const x = text.replaceAll(".", "\\\\.");',
    "new RegExp(someVar)",
    'new RegExp(`^${what}$`, "m")',
    'new RegExp("a" + b)',
    "const ID = f(x);\nnew RegExp(`^${ID}$`)",
    "const ID = `a${b}`;\nnew RegExp(`^${ID}$`)",
    "new RegExp(`^${ID}$`)",
  ])(
    "[RELEASE-009] the scan flags a partial escape and a bare variable: %j",
    (source) => {
      expect(violations(source)).not.toEqual([]);
    },
  );

  it.each([
    "const m = text.match(x);",
    "const m = text.search(x);",
    "const m = text.match(parts[1]);",
    "const m = text.matchAll(x);",
    "const pattern = build();\nconst m = text.match(pattern);",
    "const m = text.match(`^${name}$`);",
  ])(
    "[RELEASE-009] the scan flags a non-literal match or search argument: %j",
    (source) => {
      expect(violations(source)).not.toEqual([]);
    },
  );

  it.each([
    'new RegExp("^a+$", "m")',
    "new RegExp(`^${escapeRegExp(name)}\\\\.x`)",
    'const ID = /[a-z]+/;\nnew RegExp(`\\\\[(${ID})\\\\]`, "g")',
    'const ID = "[a-z]+";\nnew RegExp(`\\\\[(${ID})\\\\]`, "g")',
    'const ID: string | ((s: string) => string) = "[a-z]+";\nnew RegExp(`\\\\[(${ID})\\\\]`, "g")',
    'const ID: { a: string; b: string }["a"] = "[a-z]+";\nnew RegExp(`\\\\[(${ID})\\\\]`, "g")',
    "new RegExp(f.match).test(x)",
    '// new RegExp(someVar)\nnew RegExp("a")',
    'const s = "new RegExp(someVar)";',
    "const m = text.match(/a+/);",
    'const m = text.match("a+");',
    "const re = /a+/g;\nconst m = text.match(re);\nconst n = text.search(re);",
    'const m = text.match(new RegExp("a"));',
    "const m = text.match(`^${escapeRegExp(name)}$`);",
  ])(
    "[RELEASE-009] the scan allows literals, escaped text, pattern constants and stub matches: %j",
    (source) => {
      expect(violations(source)).toEqual([]);
    },
  );

  it.each([
    `const full = decoded.replace(${TAG}, "");`,
    `const TAG = ${TAG};\nconst full = decoded.replace(TAG, "");`,
    `const tag = ${TAG};\nconst full = decoded.replace(tag, "");`,
    `const full = decoded.replaceAll(${TAG}, "");`,
    `const full = decoded.replace(${TAG}, "  ");`,
    `const full = decoded.replace(${TAG}, () => "");`,
    `const full = decoded.replace(${TAG}, function () { return ""; });`,
    'x.replace(/\\[([^[\\]]*)\\]\\([^()]*\\)/g, "$1");',
    'x.replace(/\\/\\*[\\s\\S]*?\\*\\//g, "");',
    'x.replace(/\\([^()]*\\)/g, "");',
    'x.replace(/\\[[^\\]]*\\]\\(\\S*/g, "");',
    'x.replace(/[(][^()]*[)]/g, "");',
    `x.replace(${TAG}, "$&");`,
    `x.replace(${TAG}, "$<name>");`,
    `x.replace(${TAG}, " $1 ");`,
  ])(
    "[RELEASE-009] the scan flags a one-pass removal of a tag, a link, a comment or a group: %j",
    (source) => {
      expect(violations(source)).not.toEqual([]);
    },
  );

  it("[RELEASE-009] the scan reports the violations of every file under the directories it is given", () => {
    const dir = mkdtempSync(join(tmpdir(), "regexp-scan-"));
    mkdirSync(join(dir, "t"));
    writeFileSync(join(dir, "t", "a.ts"), "new RegExp(someVar);\n");
    writeFileSync(join(dir, "t", "b.ts"), 'new RegExp("a");\n');
    try {
      expect(scan(["t"], [".ts"], dir)).toEqual([
        `${join("t", "a.ts")}: regular expression from \`someVar\` is not a literal, a template, or a stub match`,
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("[RELEASE-009] a postfix non-null assertion does not hide code from the scan", () => {
    expect(
      violations(
        "const n = a.length! / 2; const m = s.match(userText); const k = 1 / 2;",
      ),
      "after `!`",
    ).not.toEqual([]);
    expect(
      violations("if (!/x/.test(s)) s.match(userText);"),
      "prefix `!`",
    ).not.toEqual([]);
  });

  it("[RELEASE-009] a pattern variable that is reassigned is not a literal constant", () => {
    expect(violations('let p = "a"; p = userText; s.match(p);')).not.toEqual(
      [],
    );
    expect(violations('const p = "a"; s.match(p);')).toEqual([]);
  });

  it("[RELEASE-009] the source of a constant regex literal may be interpolated", () => {
    expect(
      violations("const RE = /a+/;\nnew RegExp(`^${RE.source}$`);"),
    ).toEqual([]);
    expect(
      violations("let RE = /a+/;\nnew RegExp(`^${RE.source}$`);"),
    ).not.toEqual([]);
    expect(
      violations("const RE = f();\nnew RegExp(`^${RE.source}$`);"),
    ).not.toEqual([]);
    expect(violations("new RegExp(`^${other.source}$`);")).not.toEqual([]);
  });

  it("[RELEASE-009] the scan reads the scripts and tests", () => {
    expect(sourceFiles(["scripts"], [".mjs"])).toContain("scripts/cli.mjs");
    expect(sourceFiles(["test"], [".ts"])).toContain("test/regexp.test.ts");
  });

  it.each([
    `const full = t.replace(${TAG}, (m, n) => vars[n]);`,
    `const full = t.replace(${TAG}, function (m) { return vars[m]; });`,
    'const re = /a+/;\nconst r = new RegExp(re.source, "g");',
  ])(
    "[RELEASE-009] the scan allows a function replacement that does not return an empty string, and a built regex whose text is a literal's: %j",
    (source) => {
      expect(violations(source)).toEqual([]);
    },
  );

  it.each([
    `const full = t.replace(${TAG}, (m) => '');`,
    `const full = t.replace(${TAG}, (m) => { return ""; });`,
    `const full = t.replace(${TAG}, function (m) { return ''; });`,
    'const r = new RegExp(f.source, "g");',
    'const re = f();\nconst r = new RegExp(re.source, "g");',
  ])(
    "[RELEASE-009] the scan flags a function replacement that returns an empty string, and a built regex whose text is not a literal's: %j",
    (source) => {
      expect(violations(source)).not.toEqual([]);
    },
  );

  it.each([
    `x.replace(${TAG}, "x");`,
    `x.replace(${TAG}, "<$1>");`,
    'replaceUntilStable(x, /<[^>]*>/g, "");',
    'x.replace(/\\s+/g, " ");',
    'x.replace(/(?<![a-z])y/g, "");',
  ])(
    "[RELEASE-009] the scan allows replaceUntilStable and unrelated replacements: %j",
    (source) => {
      expect(violations(source)).toEqual([]);
    },
  );

  it.each([
    "function escapeRegExp(t) { return t; }\nnew RegExp(`^${escapeRegExp(x)}$`);",
    "const escapeRegExp = (t) => t;\nnew RegExp(`^${escapeRegExp(x)}$`);",
    "let escapeRegExp;\nescapeRegExp = (t) => t;\nnew RegExp(`^${escapeRegExp(x)}$`);",
    "export function escapeRegExp(t) { return t; }",
  ])(
    "[RELEASE-009] the scan does not trust an escapeRegExp defined anywhere but scripts/cli.mjs: %j",
    (source) => {
      expect(violations(source, "test/helpers/a.ts")).not.toEqual([]);
      expect(violations(source, "scripts/other.mjs")).not.toEqual([]);
    },
  );

  it("[RELEASE-009] the scan trusts the escapeRegExp of scripts/cli.mjs", () => {
    expect(
      violations(
        'export const escapeRegExp = (text) => text.replace(/[.*]/g, "\\\\$&");',
        "scripts/cli.mjs",
      ),
    ).toEqual([]);
    expect(
      violations(
        'import { escapeRegExp } from "./cli.mjs";\nnew RegExp(`^${escapeRegExp(x)}$`);',
        "test/a.ts",
      ),
    ).toEqual([]);
  });

  it.each([
    'export const escapeRegExp = (text) =>\n  text.replace(/[.*]/g, "\\\\$&");',
    'export const escapeRegExp = (text) => {\n  return text.replace(/[.*]/g, "\\\\$&");\n};',
    'export function escapeRegExp(text) {\n  return text.replace(/[.*]/g, "\\\\$&");\n}',
    'export const escapeRegExp =\n  (text) =>\n    text.replace(/[.*]/g, "\\\\$&");',
  ])(
    "[RELEASE-009] the scan trusts a wrapped escapeRegExp definition in scripts/cli.mjs: %j",
    (source) => {
      expect(violations(source, "scripts/cli.mjs")).toEqual([]);
    },
  );

  it.each([
    'export const escapeRegExp = (text) => text;\nconst x = text.replace(/[.*]/g, "\\\\$&");',
    'export const escapeRegExp = (text) =>\n  text;\nconst x = text.replace(/[.*]/g, "\\\\$&");',
    'export function escapeRegExp(text) {\n  return text;\n}\nconst x = text\n  .replace(/[.*]/g, "\\\\$&");',
    'export const escapeRegExp = (text) =>\n  text\nconst x = text.replace(/[.*]/g, "\\\\$&");',
    '  const escapeRegExp = (text) =>\n    text\n  const x = text.replace(/[.*]/g, "\\\\$&");',
  ])(
    "[RELEASE-009] the scan flags a hand-written escape after the wrapped definition in scripts/cli.mjs: %j",
    (source) => {
      expect(violations(source, "scripts/cli.mjs")).not.toEqual([]);
    },
  );

  it.each([
    'const escapeRegExp = (text) =>\n  text.replace(/[.*]/g, "\\\\$&");',
    "function escapeRegExp(text) {\n  return text;\n}",
  ])(
    "[RELEASE-009] the scan flags a wrapped escapeRegExp definition outside scripts/cli.mjs: %j",
    (source) => {
      expect(violations(source, "test/helpers/a.ts")).not.toEqual([]);
    },
  );

  it.each([
    "escapeRegExp(a) + (b)",
    "escapeRegExp(a).replace(/x/g, '')",
    "escapeRegExp(a) + escapeRegExp(b)",
    "escapeRegExp(a) || b",
    "escapeRegExp(a)(b)",
    "escapeRegExp(a, b) + c",
    "escapeRegExp()",
    "escapeRegExp( )",
  ])(
    "[RELEASE-009] an interpolation is unsafe unless it is one escapeRegExp call spanning the whole expression: %s",
    (expression) => {
      expect(violations("new RegExp(`^${" + expression + "}$`);")).not.toEqual(
        [],
      );
    },
  );

  it.each([
    "escapeRegExp(a)",
    "escapeRegExp(f(a, (b)))",
    "escapeRegExp(a + (b))",
    "escapeRegExp('a)')",
  ])(
    "[RELEASE-009] an interpolation is safe as one escapeRegExp call spanning the whole expression: %s",
    (expression) => {
      expect(violations("new RegExp(`^${" + expression + "}$`);")).toEqual([]);
    },
  );

  it("[RELEASE-009] a parameter typed RegExp may be a pattern argument", () => {
    expect(
      violations(
        "const spans = (regex: RegExp, text: string) => [...text.matchAll(regex)];",
      ),
    ).toEqual([]);
    expect(
      violations(
        "function f(text: string, regex: RegExp) { return text.search(regex); }",
      ),
    ).toEqual([]);
  });

  it.each([
    "const spans = (regex: string, text: string) => [...text.matchAll(regex)];",
    "const spans = (regex: RegExp | string, text: string) => [...text.matchAll(regex)];",
    "const spans = (regex, text) => [...text.matchAll(regex)];",
    "const f = (regex: RegExp) => 1;\nconst g = (regex: string, t: string) => t.match(regex);",
    "const f = (regex: RegExp) => 1;\nconst regex = userText;\nt.match(regex);",
    "function f(regex: RegExp) { regex = userText; return t.match(regex); }",
  ])(
    "[RELEASE-009] a string or untyped parameter may not be a pattern argument: %j",
    (source) => {
      expect(violations(source)).not.toEqual([]);
    },
  );

  it.each([
    'x.replace(/[.*]/g, (c) => "\\\\" + c);',
    "x.replace(/[.*]/g, (c) => `\\\\${c}`);",
    'x.replace(/[.*]/g, function (c) { return "\\\\" + c; });',
    'x.replace(/[.*]/g, c => "\\\\" + c);',
    'const out = decoded.replace(new RegExp("<[^>]*>", "g"), "");',
    'const TAG = new RegExp("<[^>]*>", "g");\nconst out = decoded.replace(TAG, "");',
    'const out = decoded.replace(/[<][^>]*[>]/g, "");',
    'const out = decoded.replace(/[<][^>]*>/g, "");',
    'x.replace(new RegExp("\\\\[[^\\\\]]*\\\\]\\\\([^()]*\\\\)", "g"), "$1");',
  ])(
    "[RELEASE-009] the scan flags a function replacement that escapes, a RegExp string and a one-character class: %j",
    (source) => {
      expect(violations(source)).not.toEqual([]);
    },
  );

  it.each([
    "x.replace(/[<>&]/g, (c) => ENTITIES[c]);",
    'x.replace(/[<]/g, "&lt;");',
    'x.replace(new RegExp("\\\\s+", "g"), " ");',
  ])(
    "[RELEASE-009] the scan allows a function replacement that maps entities, a one-character class that is escaped text and a RegExp string of a real pattern: %j",
    (source) => {
      expect(violations(source)).toEqual([]);
    },
  );

  it.each([
    "let ID = /[a-z]+/;\nnew RegExp(`^${ID}$`);",
    'var ID = "a";\nnew RegExp(`^${ID}$`);',
    'const ID = "a";\nvar ID = "b";\nnew RegExp(`^${ID}$`);',
  ])(
    "[RELEASE-009] an all-caps constant is not a safe pattern unless declared with const: %j",
    (source) => {
      expect(violations(source)).not.toEqual([]);
    },
  );

  it("[RELEASE-009] an all-caps constant declared with const is a safe pattern", () => {
    expect(violations('const ID = "a";\nnew RegExp(`^${ID}$`);')).toEqual([]);
  });

  it.each(["id", "Id", "pattern"])(
    "[RELEASE-009] a constant that is not all-caps is not a safe pattern: %s",
    (name) => {
      expect(
        violations(`const ${name} = "a";\nnew RegExp(\`^\${${name}}$\`);`),
      ).not.toEqual([]);
    },
  );

  it("[RELEASE-009] a comment or a literal never hides code or counts as code", () => {
    expect(
      violations("// a/*.ts\nnew RegExp(x);"),
      "line comment, then a call",
    ).not.toEqual([]);
    expect(
      violations("// workflows/*.yml\nconst m = t.match(x);\n/* c */"),
      "opener in a comment",
    ).not.toEqual([]);
    expect(violations('new RegExp("a"); // new RegExp(x)')).toEqual([]);
    expect(violations('const s = "RegExp(x)";')).toEqual([]);
    expect(violations("const s = `RegExp(x) ${1}`;")).toEqual([]);
    expect(
      violations('const m = /"/.test(x);\nnew RegExp(y);'),
      "a quote in a regex",
    ).not.toEqual([]);
    expect(violations('const m = f(/"/, "a");\nnew RegExp("a");')).toEqual([]);
    expect(
      violations("const s = `a${new RegExp(x)}`;"),
      "code in a template",
    ).not.toEqual([]);
  });

  it("[RELEASE-009] the scan skips the guard-git/ subtree, whose own tests scan it", () => {
    const base = mkdtempSync(join(tmpdir(), "regexp-guard-git-"));
    try {
      for (const f of [
        "guard-git/a.mjs",
        "scripts/b.mjs",
        "scripts/guard-git/c.mjs",
      ]) {
        mkdirSync(join(base, f, ".."), { recursive: true });
        writeFileSync(join(base, f), "// x\n");
      }
      expect(sourceFiles(["."], [".mjs"], base).sort()).toEqual([
        "scripts/b.mjs",
        "scripts/guard-git/c.mjs",
      ]);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("[RELEASE-009] an arrow with a block body and no `;` after the `}` ends there, so a hand-written escape after it is reported and its own body is not", () => {
    const body =
      'export const escapeRegExp = (text) => {\n  return text.replace(/[.*]/g, "\\\\$&");\n}\n';
    expect(violations(body, "scripts/cli.mjs")).toEqual([]);
    const after = violations(
      body + 'const x = text.replace(/[.*]/g, "\\\\$&");\n',
      "scripts/cli.mjs",
    );
    expect(
      after.filter((v) => v.startsWith("hand-written escape")),
    ).toHaveLength(1);
  });

  it("[RELEASE-009] a definition wrapped after `=` with a blank line before its body is trusted in scripts/cli.mjs", () => {
    const source =
      'export const escapeRegExp = (text) =>\n\n  text.replace(/[.*]/g, "\\\\$&");\n';
    expect(violations(source, "scripts/cli.mjs")).toEqual([]);
  });

  it.each([
    'const ID = "a" +\n  userText;\nnew RegExp(`^${ID}$`);',
    "const ID =\n  userText;\nnew RegExp(`^${ID}$`);",
    'const ID = "a"\n  + userText;\nnew RegExp(`^${ID}$`);',
    'new RegExp(\n  userText,\n  "g",\n);',
    "const m = text.match(\n  userText,\n);",
    "const ID =\n  userText;\nconst pattern = ID;\nnew RegExp(pattern);",
  ])(
    "[RELEASE-009] a statement wrapped by a formatter is judged like its one-line form: %j",
    (source) => {
      expect(violations(source)).not.toEqual([]);
    },
  );

  it.each([
    'const ID =\n  "[a-z]+";\nnew RegExp(`^${ID}$`);',
    "const ID =\n  /[a-z]+/;\nnew RegExp(`^${ID}$`);",
    'new RegExp(\n  "a+",\n  "g",\n);',
    "const m = text.match(\n  /a+/,\n);",
  ])(
    "[RELEASE-009] a wrapped literal constant or argument is still allowed: %j",
    (source) => {
      expect(violations(source)).toEqual([]);
    },
  );
});
