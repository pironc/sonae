import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { OpenSonae, appTarget } from "./SiteChrome";
import { useSiteCopy, withEmailLink } from "./siteCopy";

// Landing Pricing + FAQ blocks (sections live in Landing.tsx). Copy is in
// `pages.pricing` / `pages.faq` of each locale.

export type PricingCopy = {
  title: string;
  lede: string;
  plan: { name: string; badge: string; price: string; blurb: string; features: string[] };
};

export type FaqCopy = { title: string; lede: string; items: { q: string; a: string }[] };

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Single beta plan card. */
export function PricingPlan() {
  const { t } = useTranslation();
  const copy = useSiteCopy<PricingCopy>("pages.pricing");
  return (
    <div className="lp-pricing">
      <div className="lp-plan">
        <div className="lp-plan-head">
          <h3>{copy.plan.name}</h3>
          <span className="lp-plan-badge">{copy.plan.badge}</span>
        </div>
        <p className="lp-plan-price">
          <span>{copy.plan.price}</span>
        </p>
        <p className="lp-plan-blurb">{copy.plan.blurb}</p>
        <OpenSonae className="lp-btn primary lg lp-plan-cta" href={appTarget()} label={t("brand.startPlanning")} />
        <ul className="lp-plan-features">
          {copy.plan.features.map((f) => (
            <li key={f}>
              <CheckIcon />
              {f}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** One FAQ row — the answer morphs open (grid rows 0fr → 1fr), no pop. */
function FaqItem({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={`lp-faq-item ${open ? "is-open" : ""}`}>
      <h3>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          <span>{q}</span>
          <span className="lp-faq-icon" aria-hidden="true" />
        </button>
      </h3>
      <div className="lp-faq-answer" id={id} role="region" aria-hidden={!open}>
        <div>
          <p>{withEmailLink(a)}</p>
        </div>
      </div>
    </div>
  );
}

/** Collapsible FAQ list. */
export function FaqList() {
  const copy = useSiteCopy<FaqCopy>("pages.faq");
  return (
    <div className="lp-faq">
      {copy.items.map((it) => (
        <FaqItem key={it.q} q={it.q} a={it.a} />
      ))}
    </div>
  );
}
