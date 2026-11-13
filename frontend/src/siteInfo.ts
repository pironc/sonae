// Operator details shown on the legal / contact pages (interpolated into the
// `pages.*` copy as {{operator}}, {{email}}, {{updated}}). Governing law /
// regulator (France, CNIL) is written into the translated copy itself.
export const SITE_INFO = {
  operator: "Cyprien Piron",
  email: "contact@sonae.io",
  /** ISO date — bump when Privacy / Terms / Cookies change materially. */
  updated: "2026-10-05",
} as const;

/** Landing-host pages linked from the footer (same SPA, landing router). */
export const SITE_PAGES = ["about", "contact", "faq", "privacy", "terms", "cookies"] as const;
export type SitePageKey = (typeof SITE_PAGES)[number];
