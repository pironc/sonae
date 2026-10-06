// First-paint tab titles. The pages set their own title once React mounts (see
// usePageTitle), but on a refresh the static <title> would show until then —
// so vite.config.ts injects a tiny inline <head> script, built from these rules
// and the locale files, that sets the right translated title before first paint.
// Keep the keys in sync with the usePageTitle calls in the pages.
//
// Pure module (no DOM, no i18n import): it's also imported by vite.config.ts
// and the Jest tests.

/** [pathname regex, translation key, append " | Sonae"]. First match wins. */
export type TitleRule = readonly [pattern: string, key: string, suffixed: boolean];

export const TITLE_RULES: { landing: readonly TitleRule[]; app: readonly TitleRule[] } = {
  landing: [
    ["^/about/?$", "footer.links.about", true],
    ["^/contact/?$", "footer.links.contact", true],
    ["^/privacy/?$", "footer.links.privacy", true],
    ["^/terms/?$", "footer.links.terms", true],
    ["^/cookies/?$", "footer.links.cookies", true],
    // Landing catch-all (`/*` renders the home page).
    ["", "pageTitle.home", false],
  ],
  app: [
    ["^/login/?$", "auth.login.submit", true],
    ["^/register/?$", "pageTitle.register", true],
    ["^/verify-email/?$", "pageTitle.confirmEmail", true],
    ["^/oauth/callback/?$", "auth.login.busy", true],
    ["^/r/[^/]+/?$", "pageTitle.sharedRoute", true],
    ["^/routes(/.*)?$", "map.myRoutes", true],
    // Route view: generic until the route's name loads.
    ["^/route/[^/]+/?$", "map.myRoutes", true],
    ["^/settings/?$", "account.title", true],
    ["^/admin(/.*)?$", "nav.admin", true],
    // "/", the editor (`/route/:hash/edit`) and the app catch-all are the map.
    ["", "nav.map", true],
  ],
};

type Locale = Record<string, unknown>;

function lookup(locale: Locale | undefined, key: string): string | undefined {
  let cur: unknown = locale;
  for (const part of key.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return typeof cur === "string" ? cur : undefined;
}

/** Inline script for index.html. `locales` maps language code → translation
 *  JSON; missing strings fall back to English. Language detection mirrors
 *  i18n.ts: the saved `i18nextLng`, then the browser languages, then English. */
export function buildTitleBootScript(locales: Record<string, Locale>): string {
  const keys = [...new Set([...TITLE_RULES.landing, ...TITLE_RULES.app].map((r) => r[1]))];
  const dict: Record<string, Record<string, string>> = {};
  for (const lang of Object.keys(locales)) {
    dict[lang] = {};
    for (const key of keys) {
      const value = lookup(locales[lang], key) ?? lookup(locales.en, key);
      if (value) dict[lang][key] = value;
    }
  }
  const data = JSON.stringify({ rules: TITLE_RULES, dict });
  return (
    `(function(){try{var d=${data};` +
    `var h=location.hostname.indexOf("app.")===0?"app":"landing";` +
    `var c=[];try{c.push(localStorage.getItem("i18nextLng"))}catch(e){}` +
    `c=c.concat(navigator.languages||[],[navigator.language]);` +
    `var l="en";for(var i=0;i<c.length;i++){var x=(c[i]||"").slice(0,2).toLowerCase();if(d.dict[x]){l=x;break}}` +
    `var r=d.rules[h];for(var j=0;j<r.length;j++){if(new RegExp(r[j][0]).test(location.pathname)){` +
    `var v=d.dict[l][r[j][1]];if(v)document.title=r[j][2]?v+" | Sonae":v;return}}` +
    `}catch(e){}})();`
  );
}
