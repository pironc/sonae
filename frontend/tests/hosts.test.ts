import { appIsOpen, appOrigin, hasAuthHint, isAppHost } from "../src/hosts";
import { LIVE_DEMO } from "../src/siteInfo";

// hosts.ts only reads window.location.{protocol,hostname,port} and
// document.cookie, so a tiny fake is enough — and unlike jsdom's
// non-configurable `location`, it lets each case pick its own host.
type Loc = { protocol: string; hostname: string; port: string };
const g = globalThis as unknown as { window?: { location: Loc }; document?: { cookie: string } };

function at(url: string): void {
  const u = new URL(url);
  g.window = { location: { protocol: u.protocol, hostname: u.hostname, port: u.port } };
}

function cookies(value: string): void {
  g.document = { cookie: value };
}

afterEach(() => {
  delete g.window;
  delete g.document;
});

describe("isAppHost", () => {
  it.each([
    ["https://app.sonae.io/", true],
    ["http://app.lvh.me:8080/", true],
    ["http://app.sonae.localhost:8080/", true],
    ["https://sonae.io/", false],
    ["http://localhost:5173/", false],
    ["https://application.io/", false],
    ["https://apple.com/", false],
    ["https://www.app.sonae.io/", false],
  ])("%s -> %p", (url, expected) => {
    at(url);
    expect(isAppHost()).toBe(expected);
  });
});

describe("appOrigin", () => {
  it.each([
    ["https://sonae.io/pricing", "https://app.sonae.io"],
    ["https://app.sonae.io/route/abc", "https://app.sonae.io"],
    ["http://lvh.me:8080/", "http://app.lvh.me:8080"],
    ["http://localhost:5173/", "http://app.localhost:5173"],
    ["http://app.localhost:5173/", "http://app.localhost:5173"],
  ])("%s -> %s", (url, expected) => {
    at(url);
    expect(appOrigin()).toBe(expected);
  });

  it("prefixes any non-app host verbatim (www is not special-cased)", () => {
    at("https://www.sonae.io/");
    expect(appOrigin()).toBe("https://app.www.sonae.io");
  });

  it("is idempotent: the app origin is itself an app host", () => {
    for (const url of ["https://sonae.io/", "https://app.sonae.io/", "http://lvh.me:8080/"]) {
      at(url);
      const origin = appOrigin();
      at(origin);
      expect(isAppHost()).toBe(true);
      expect(appOrigin()).toBe(origin);
    }
  });
});

describe("appIsOpen", () => {
  it.each([
    ["http://localhost:8080/", true],
    ["http://sonae.localhost:8080/", true],
    ["http://lvh.me:8080/", true],
    ["https://sonae.io/", LIVE_DEMO],
    ["https://sonae-git-master.vercel.app/", LIVE_DEMO],
    ["https://notlocalhost/", LIVE_DEMO],
  ])("%s -> %p", (url, expected) => {
    at(url);
    expect(appIsOpen()).toBe(expected);
  });
});

describe("hasAuthHint", () => {
  it.each([
    ["", false],
    ["sonae_auth=1", true],
    ["theme=dark; sonae_auth=1", true],
    ["sonae_auth=1; i18nextLng=fr", true],
    ["a=b; sonae_auth=1; c=d", true],
    ["sonae_auth=0", false],
    ["sonae_auth=10", false],
    ["xsonae_auth=1", false],
    ["sonae_session=1", false],
  ])("cookie %p -> %p", (cookie, expected) => {
    cookies(cookie);
    expect(hasAuthHint()).toBe(expected);
  });
});
