import { useId, useState } from "react";
import { useSiteCopy, withEmailLink } from "./siteCopy";

// FAQ page body (/faq). Copy is in `pages.faq` of each locale.

export type FaqCopy = { title: string; lede: string; items: { q: string; a: string }[] };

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
