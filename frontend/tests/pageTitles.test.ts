import fs from "fs";
import path from "path";
import vm from "vm";
import { TITLE_RULES, buildTitleBootScript } from "../src/pageTitles";

const LOCALES_DIR = path.join(__dirname, "..", "src", "locales");
const LANGS = ["en", "fr", "es", "zh", "ru"];
const locales: Record<string, Record<string, unknown>> = Object.fromEntries(
  LANGS.map((l) => [
    l,
    JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, l, "translation.json"), "utf8")),
  ]),
);

function lookup(lang: string, key: string): string {
  let cur: unknown = locales[lang];
  for (const part of key.split(".")) cur = (cur as Record<string, unknown>)[part];
  return cur as string;
}

/** Runs the inline boot script in a fake browser and returns document.title. */
function bootTitle(opts: {
  hostname: string;
  pathname: string;
  saved?: string | null;
  languages?: string[];
}): string {
  const document = { title: "Sonae: Mountain Route Planner" };
  vm.runInNewContext(buildTitleBootScript(locales), {
    location: { hostname: opts.hostname, pathname: opts.pathname },
    document,
    localStorage: { getItem: () => opts.saved ?? null },
    navigator: { languages: opts.languages ?? ["en-US"], language: (opts.languages ?? ["en-US"])[0] },
  });
  return document.title;
}

// [host, pathname, key the page itself sets via usePageTitle, suffixed]
const CASES: [string, string, string, boolean][] = [
  ["sonae.io", "/", "pageTitle.home", false],
  ["sonae.io", "/about", "footer.links.about", true],
  ["sonae.io", "/contact", "footer.links.contact", true],
  ["sonae.io", "/privacy", "footer.links.privacy", true],
  ["sonae.io", "/terms", "footer.links.terms", true],
  ["sonae.io", "/cookies", "footer.links.cookies", true],
  ["sonae.io", "/unknown-page", "pageTitle.home", false],
  ["app.sonae.io", "/", "nav.map", true],
  ["app.sonae.io", "/route/abc123/edit", "nav.map", true],
  ["app.sonae.io", "/routes", "map.myRoutes", true],
  ["app.sonae.io", "/route/abc123", "map.myRoutes", true],
  ["app.sonae.io", "/settings", "account.title", true],
  ["app.sonae.io", "/admin", "nav.admin", true],
  ["app.sonae.io", "/login", "auth.login.submit", true],
  ["app.sonae.io", "/register", "pageTitle.register", true],
  ["app.sonae.io", "/verify-email", "pageTitle.confirmEmail", true],
  ["app.sonae.io", "/oauth/callback", "auth.login.busy", true],
  ["app.sonae.io", "/r/abc123", "pageTitle.sharedRoute", true],
];

describe("first-paint title boot script", () => {
  test.each(LANGS.flatMap((lang) => CASES.map((c) => [lang, ...c] as const)))(
    "%s %s%s",
    (lang, hostname, pathname, key, suffixed) => {
      const text = lookup(lang, key);
      expect(bootTitle({ hostname, pathname, saved: lang })).toBe(
        suffixed ? `${text} | Sonae` : text,
      );
    },
  );

  test("falls back to the browser language, then English", () => {
    expect(bootTitle({ hostname: "app.sonae.io", pathname: "/", languages: ["fr-FR", "en"] })).toBe(
      `${lookup("fr", "nav.map")} | Sonae`,
    );
    expect(bootTitle({ hostname: "app.sonae.io", pathname: "/", languages: ["de-DE"] })).toBe(
      `${lookup("en", "nav.map")} | Sonae`,
    );
  });

  test("never shows the landing title on an app page", () => {
    for (const lang of LANGS) {
      expect(bootTitle({ hostname: "app.sonae.io", pathname: "/", saved: lang })).not.toBe(
        lookup(lang, "pageTitle.home"),
      );
    }
  });

  test("every rule key exists in every locale", () => {
    for (const [, key] of [...TITLE_RULES.landing, ...TITLE_RULES.app]) {
      for (const lang of LANGS) expect(typeof lookup(lang, key)).toBe("string");
    }
  });
});
