// Operator details shown on the legal / contact pages (interpolated into the
// `pages.*` copy as {{operator}}, {{email}}, {{updated}}). Governing law /
// regulator (France, CNIL) is written into the translated copy itself.
export const SITE_INFO = {
  operator: "Cyprien Piron",
  email: "contact@sonae.io",
  /** ISO date — bump when Privacy / Terms / Cookies change materially. */
  updated: "2026-12-27",
} as const;

export const GITHUB_URL = "https://github.com/pironc/sonae";

/** The live demo on sonae.io is closed: its server is off, so the site links to
 *  the code instead of the app. Set to true to bring the app back, and put back
 *  the /api rewrite in vercel.json in place of the app host redirect (DEPLOY.md). */
export const LIVE_DEMO: boolean = false;

/** Landing-host pages linked from the footer (same SPA, landing router). */
export const SITE_PAGES = ["about", "contact", "faq", "privacy", "terms", "cookies"] as const;
export type SitePageKey = (typeof SITE_PAGES)[number];
