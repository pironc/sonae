import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { SITE_INFO } from "./siteInfo";

/** Structured `pages.*` copy with operator details interpolated. */
export function useSiteCopy<T>(key: string): T {
  const { t } = useTranslation();
  return t(key, { returnObjects: true, ...SITE_INFO }) as T;
}

/** Turns the contact address inside a copy string into a mailto link. */
export function withEmailLink(text: string): ReactNode {
  const at = text.indexOf(SITE_INFO.email);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <a href={`mailto:${SITE_INFO.email}`}>{SITE_INFO.email}</a>
      {text.slice(at + SITE_INFO.email.length)}
    </>
  );
}
