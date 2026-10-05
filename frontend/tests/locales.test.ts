import { readFileSync, readdirSync } from "fs";
import { join } from "path";

// Parity between every locale and the English source of truth. Run on the raw
// JSON (not via src/i18n.ts, which depends on Vite's import.meta.glob).

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

const LOCALES_DIR = join(__dirname, "..", "src", "locales");
const SOURCE = "en";
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

/** Optional per-locale overrides the code falls back from on purpose, so they
 *  may exist in only some locales. `marquee`: Landing.tsx uses
 *  `t("marquee", { returnObjects: true })` when it is an array and otherwise
 *  falls back to the built-in English MARQUEE list. */
const OPTIONAL_ROOTS = ["marquee"];

function isOptional(path: string): boolean {
  return OPTIONAL_ROOTS.some(
    (root) => path === root || path.startsWith(`${root}[`) || path.startsWith(`${root}.`),
  );
}

function load(locale: string): Json {
  return JSON.parse(readFileSync(join(LOCALES_DIR, locale, "translation.json"), "utf8"));
}

/** Flattens to leaf path -> value. Array items get `[i]` segments, so array
 *  lengths and per-item object shapes are compared via the paths too. */
function flatten(node: Json, prefix = "", out = new Map<string, Json>()): Map<string, Json> {
  if (Array.isArray(node)) {
    if (node.length === 0) out.set(`${prefix}[]`, "[]");
    node.forEach((item, i) => flatten(item, `${prefix}[${i}]`, out));
  } else if (node !== null && typeof node === "object") {
    const keys = Object.keys(node);
    if (keys.length === 0) out.set(`${prefix}{}`, "{}");
    for (const key of keys) flatten(node[key], prefix ? `${prefix}.${key}` : key, out);
  } else {
    out.set(prefix, node);
  }
  return out;
}

/** Plural forms legitimately differ per language (ru has _few/_many, zh only
 *  _other), so collapse `key_one`/`key_few`/... to a single `key_<plural>`. */
function pluralBase(path: string): string {
  return path.replace(PLURAL_SUFFIX, "_<plural>");
}

/** For a plural group, compare against English `_other`; otherwise the same key. */
function englishCounterpart(path: string, en: Map<string, Json>): Json | undefined {
  if (en.has(path)) return en.get(path);
  if (PLURAL_SUFFIX.test(path)) return en.get(path.replace(PLURAL_SUFFIX, "_other"));
  return undefined;
}

function placeholders(s: string): string[] {
  return [...s.matchAll(/\{\{\s*([^},\s]+)[^}]*\}\}/g)].map((m) => m[1]).sort();
}

/** Opening / closing / self-closing tags as used by <Trans> components. */
function tags(s: string): string[] {
  return [...s.matchAll(/<\s*(\/?)\s*([A-Za-z0-9_-]+)\s*(\/?)\s*>/g)]
    .map(([, close, name, self]) => `<${close}${name}${self}>`)
    .sort();
}

const locales = readdirSync(LOCALES_DIR, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
const translations = locales.filter((l) => l !== SOURCE);
const flat = new Map(locales.map((l) => [l, flatten(load(l))] as const));
const en = flat.get(SOURCE)!;

it("discovers the English source and at least one translation", () => {
  expect(locales).toContain(SOURCE);
  expect(translations.length).toBeGreaterThan(0);
});

describe.each(translations)("locale %s", (locale) => {
  const tr = flat.get(locale)!;
  const enKeys = new Set([...en.keys()].map(pluralBase));
  const trKeys = new Set([...tr.keys()].map(pluralBase));

  it("has every key that English has (including array items)", () => {
    const missing = [...enKeys].filter((k) => !trKeys.has(k) && !isOptional(k));
    expect(missing).toEqual([]);
  });

  it("has no keys that English lacks (including extra array items)", () => {
    const extra = [...trKeys].filter((k) => !enKeys.has(k) && !isOptional(k));
    expect(extra).toEqual([]);
  });

  it("provides the `_other` form for every pluralised key", () => {
    const missingOther = [...en.keys()]
      .filter((k) => k.endsWith("_other"))
      .filter((k) => !tr.has(k));
    expect(missingOther).toEqual([]);
  });

  it("uses the same value type as English for every key", () => {
    const mismatched = [...tr.entries()]
      .filter(([k, v]) => {
        const source = englishCounterpart(k, en);
        return source !== undefined && typeof source !== typeof v;
      })
      .map(([k]) => k);
    expect(mismatched).toEqual([]);
  });

  it("keeps the same {{placeholders}} as English", () => {
    const broken = [...tr.entries()].flatMap(([k, v]) => {
      const source = englishCounterpart(k, en);
      if (typeof source !== "string" || typeof v !== "string") return [];
      const want = placeholders(source);
      const got = placeholders(v);
      return want.join() === got.join() ? [] : [`${k}: expected {{${want}}} got {{${got}}}`];
    });
    expect(broken).toEqual([]);
  });

  it("keeps the same <tag> markup as English (for <Trans>)", () => {
    const broken = [...tr.entries()].flatMap(([k, v]) => {
      const source = englishCounterpart(k, en);
      if (typeof source !== "string" || typeof v !== "string") return [];
      const want = tags(source);
      const got = tags(v);
      return want.join() === got.join() ? [] : [`${k}: expected ${want} got ${got}`];
    });
    expect(broken).toEqual([]);
  });
});

describe.each(locales)("locale %s values", (locale) => {
  it("contains no empty or whitespace-only strings", () => {
    const empty = [...flat.get(locale)!.entries()]
      .filter(([, v]) => typeof v === "string" && v.trim() === "")
      .map(([k]) => k);
    expect(empty).toEqual([]);
  });
});

describe("parity helpers", () => {
  it("flattens arrays and nested objects into indexed paths", () => {
    expect([...flatten({ a: { b: ["x", { c: "y" }] }, d: [] }).keys()]).toEqual([
      "a.b[0]",
      "a.b[1].c",
      "d[]",
    ]);
  });

  it("extracts placeholder names, ignoring formats and spacing", () => {
    expect(placeholders("Hi {{name}}, {{ count, number }} and {{name}}")).toEqual([
      "count",
      "name",
      "name",
    ]);
  });

  it("treats only the allow-listed roots as optional", () => {
    expect(isOptional("marquee[3]")).toBe(true);
    expect(isOptional("marquee")).toBe(true);
    expect(isOptional("marqueeTitle")).toBe(false);
    expect(isOptional("hero.marquee")).toBe(false);
  });

  it("extracts Trans-style tags", () => {
    expect(tags("See the <faq>FAQ</faq><br/>")).toEqual(["</faq>", "<br/>", "<faq>"]);
  });
});
