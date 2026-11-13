import type { ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { pageTitle, usePageTitle } from "./usePageTitle";
import { Link } from "react-router-dom";
import { SiteFooter, SiteNav } from "./SiteChrome";
import { useSiteCopy, withEmailLink } from "./siteCopy";
import { SITE_INFO, type SitePageKey } from "./siteInfo";
import { FaqList, type FaqCopy } from "./Faq";
import "./landing.css";

// Footer pages on the landing host (about, contact, FAQ, legal).
// All copy lives in `pages.*` of each locale; operator details are
// interpolated from SITE_INFO so they're edited in one place.

type DocSection = {
  h: string;
  p?: string[];
  list?: string[];
  table?: { head: string[]; rows: string[][] };
  after?: string[];
};

type DocCopy = { title: string; lede?: string; sections: DocSection[] };

type LegalKey = "privacy" | "terms" | "cookies";
const LEGAL: LegalKey[] = ["privacy", "terms", "cookies"];

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="lp">
      <SiteNav />
      <main className="lp-page">{children}</main>
      <SiteFooter />
    </div>
  );
}

function PageHead({ title, lede, meta }: { title: string; lede?: string; meta?: ReactNode }) {
  return (
    <header className="lp-page-head">
      <h1>{title}</h1>
      {lede ? <p className="lp-page-lede">{withEmailLink(lede)}</p> : null}
      {meta}
    </header>
  );
}

function Sections({ sections, numbered }: { sections: DocSection[]; numbered?: boolean }) {
  return (
    <>
      {sections.map((s, i) => (
        <section key={s.h} id={`s${i + 1}`} className="lp-doc-section">
          <h2>
            {numbered ? <span className="lp-doc-num">{i + 1}.</span> : null}
            {s.h}
          </h2>
          {s.p?.map((para) => <p key={para}>{withEmailLink(para)}</p>)}
          {s.list ? (
            <ul>
              {s.list.map((item) => (
                <li key={item}>{withEmailLink(item)}</li>
              ))}
            </ul>
          ) : null}
          {s.table ? (
            <div className="lp-doc-table-wrap">
              <table className="lp-doc-table">
                <thead>
                  <tr>
                    {s.table.head.map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {s.table.rows.map((row) => (
                    <tr key={row[0]}>
                      {row.map((cell, c) => (c === 0 ? <td key={c}><code>{cell}</code></td> : <td key={c}>{cell}</td>))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {s.after?.map((para) => <p key={para}>{withEmailLink(para)}</p>)}
        </section>
      ))}
    </>
  );
}

/** Privacy / Terms / Cookies: sticky contents rail + numbered sections. */
function LegalPage({ kind }: { kind: LegalKey }) {
  const { t, i18n } = useTranslation();
  const copy = useSiteCopy<DocCopy>(`pages.${kind}`);
  usePageTitle(pageTitle(t(`footer.links.${kind}`)));
  const updated = new Intl.DateTimeFormat(i18n.language, { dateStyle: "long" }).format(
    new Date(`${SITE_INFO.updated}T12:00:00`),
  );
  return (
    <Shell>
      <PageHead
        title={copy.title}
        lede={copy.lede}
        meta={
          <p className="lp-page-meta">
            {t("pages.common.updated", { date: updated })}
            {i18n.language !== "en" ? <> · {t("pages.common.translationNote")}</> : null}
          </p>
        }
      />
      <div className="lp-doc">
        <aside className="lp-doc-rail">
          <nav aria-label={t("pages.common.contents")}>
            <p className="lp-doc-rail-title">{t("pages.common.contents")}</p>
            <ol>
              {copy.sections.map((s, i) => (
                <li key={s.h}>
                  <a href={`#s${i + 1}`}>{s.h}</a>
                </li>
              ))}
            </ol>
            <p className="lp-doc-rail-title">{t("footer.groups.legal")}</p>
            <ul>
              {LEGAL.filter((k) => k !== kind).map((k) => (
                <li key={k}>
                  <Link to={`/${k}`}>{t(`footer.links.${k}`)}</Link>
                </li>
              ))}
            </ul>
          </nav>
        </aside>
        <article className="lp-doc-body">
          <Sections sections={copy.sections} numbered />
        </article>
      </div>
    </Shell>
  );
}

function AboutPage() {
  const { t } = useTranslation();
  const copy = useSiteCopy<DocCopy>("pages.about");
  usePageTitle(pageTitle(t("footer.links.about")));
  return (
    <Shell>
      <div className="lp-about">
        <PageHead title={copy.title} lede={copy.lede} />
        <article className="lp-doc-body">
          <Sections sections={copy.sections} />
        </article>
      </div>
    </Shell>
  );
}

type ContactCopy = {
  title: string;
  lede: string;
  cards: { h: string; p: string }[];
};

function ContactPage() {
  const { t } = useTranslation();
  const copy = useSiteCopy<ContactCopy>("pages.contact");
  usePageTitle(pageTitle(t("footer.links.contact")));
  return (
    <Shell>
      <PageHead title={copy.title} lede={copy.lede} />
      <div className="lp-contact">
        <a className="lp-contact-email" href={`mailto:${SITE_INFO.email}`}>
          {SITE_INFO.email}
        </a>
        <div className="lp-contact-cards">
          {copy.cards.map((c) => (
            <div key={c.h} className="lp-contact-card">
              <h2>{c.h}</h2>
              <p>{c.p}</p>
            </div>
          ))}
        </div>
        <p className="lp-pricing-note">
          <Trans i18nKey="pages.contact.faqHint" components={{ faq: <Link to="/faq" /> }} />
        </p>
      </div>
    </Shell>
  );
}

function FaqPage() {
  const { t } = useTranslation();
  const copy = useSiteCopy<FaqCopy>("pages.faq");
  usePageTitle(pageTitle(t("footer.links.faq")));
  return (
    <Shell>
      <PageHead title={copy.title} lede={copy.lede} />
      <FaqList />
    </Shell>
  );
}

export default function SitePage({ page }: { page: SitePageKey }) {
  switch (page) {
    case "about":
      return <AboutPage />;
    case "contact":
      return <ContactPage />;
    case "faq":
      return <FaqPage />;
    default:
      return <LegalPage kind={page} />;
  }
}
