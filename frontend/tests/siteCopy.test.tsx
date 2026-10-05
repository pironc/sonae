import { isValidElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { withEmailLink } from "../src/siteCopy";
import { SITE_INFO } from "../src/siteInfo";

const EMAIL = SITE_INFO.email;

describe("withEmailLink", () => {
  it("returns the original string untouched when the address is absent", () => {
    const text = "Write to us any time.";
    expect(withEmailLink(text)).toBe(text);
  });

  it("wraps the address in a mailto link, keeping surrounding text", () => {
    const node = withEmailLink(`Questions? Email ${EMAIL} and we'll reply.`);
    expect(isValidElement(node)).toBe(true);
    expect(renderToStaticMarkup(<>{node}</>)).toBe(
      `Questions? Email <a href="mailto:${EMAIL}">${EMAIL}</a> and we&#x27;ll reply.`,
    );
  });

  it("handles the address at the very start or end", () => {
    expect(renderToStaticMarkup(<>{withEmailLink(`${EMAIL} is monitored`)}</>)).toBe(
      `<a href="mailto:${EMAIL}">${EMAIL}</a> is monitored`,
    );
    expect(renderToStaticMarkup(<>{withEmailLink(`Contact: ${EMAIL}`)}</>)).toBe(
      `Contact: <a href="mailto:${EMAIL}">${EMAIL}</a>`,
    );
  });

  it("links only the first occurrence", () => {
    const html = renderToStaticMarkup(<>{withEmailLink(`${EMAIL} or ${EMAIL}`)}</>);
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html.endsWith(` or ${EMAIL}`)).toBe(true);
  });

  it("does not match a different address that merely contains the domain", () => {
    expect(withEmailLink("press@sonae.io")).toBe("press@sonae.io");
  });
});
