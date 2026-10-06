import { useEffect } from "react";

/** "{content} | Sonae" — the tab title for every page except the landing home. */
export function pageTitle(content: string): string {
  return `${content} | Sonae`;
}

/** Sets the tab title while `enabled`. AppShell keeps panes mounted, so hidden
 *  panes pass `enabled={false}` and only the visible one owns the title. */
export function usePageTitle(title: string, enabled = true): void {
  useEffect(() => {
    if (enabled) document.title = title;
  }, [title, enabled]);
}
