/**
 * @jest-environment jsdom
 */
import { buildRouteGpx, downloadGpx, gpxFilename, type NamedPoint } from "../src/gpx";
import { pathDistanceKm } from "../src/pathGeometry";
import type { ElevationSample, ResolvedCampsite } from "../src/types";

type LatLon = [number, number];

const GPX_NS = "http://www.topografix.com/GPX/1/1";

function parse(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  expect(doc.getElementsByTagName("parsererror")).toHaveLength(0);
  return doc;
}

function all(doc: Document, tag: string): Element[] {
  return Array.from(doc.getElementsByTagNameNS(GPX_NS, tag));
}

function build(overrides: Partial<Parameters<typeof buildRouteGpx>[0]> = {}): string {
  return buildRouteGpx({
    title: "Tour du Mont Blanc",
    path: [
      [45.9237, 6.8694],
      [45.9300, 6.8800],
    ],
    elevationProfile: [],
    waypoints: [],
    ...overrides,
  });
}

describe("buildRouteGpx", () => {
  it("produces a well-formed GPX 1.1 document", () => {
    const doc = parse(build());
    const root = doc.documentElement;
    expect(root.localName).toBe("gpx");
    expect(root.namespaceURI).toBe(GPX_NS);
    expect(root.getAttribute("version")).toBe("1.1");
    expect(root.getAttribute("creator")).toBe("Sonae");
  });

  it("uses the trimmed title for metadata and track names", () => {
    const doc = parse(build({ title: "  Haute Route  " }));
    const names = all(doc, "name").map((n) => n.textContent);
    expect(names).toEqual(["Haute Route", "Haute Route"]);
  });

  it.each([null, "", "   "])("falls back to 'Sonae route' for title %p", (title) => {
    const doc = parse(build({ title }));
    expect(all(doc, "name")[0].textContent).toBe("Sonae route");
  });

  it("escapes XML special characters in names and descriptions", () => {
    const nasty = `Tom & Jerry's <"route">`;
    const xml = build({
      title: nasty,
      waypoints: [{ lat: 1, lon: 2, name: nasty, desc: nasty }],
    });
    expect(xml).not.toContain(nasty);
    const doc = parse(xml);
    expect(all(doc, "name").map((n) => n.textContent)).toEqual([nasty, nasty, nasty]);
    expect(all(doc, "desc")[0].textContent).toBe(nasty);
  });

  it("emits one <trkpt> per path point, [lat, lon] -> lat/lon attributes at 6 dp", () => {
    const path: LatLon[] = [
      [45.1234567, 6.7654321],
      [45.2, 6.8],
      [45.3, 6.9],
    ];
    const pts = all(parse(build({ path })), "trkpt");
    expect(pts).toHaveLength(3);
    expect(pts[0].getAttribute("lat")).toBe("45.123457");
    expect(pts[0].getAttribute("lon")).toBe("6.765432");
    expect(pts[2].getAttribute("lat")).toBe("45.300000");
  });

  it("emits an empty track segment for an empty path", () => {
    const doc = parse(build({ path: [] }));
    expect(all(doc, "trkseg")).toHaveLength(1);
    expect(all(doc, "trkpt")).toHaveLength(0);
  });

  it("omits <ele> when there is no elevation profile", () => {
    const doc = parse(build({ elevationProfile: [] }));
    expect(all(doc, "ele")).toHaveLength(0);
  });

  it("interpolates elevation along cumulative distance and clamps at both ends", () => {
    // Points along the equator at 0, 0.5 and 2 degrees of longitude.
    const path: LatLon[] = [
      [0, 0],
      [0, 0.5],
      [0, 2],
    ];
    const halfDegKm = pathDistanceKm(path.slice(0, 2));
    const profile: ElevationSample[] = [
      { distance_km: 0, elevation_m: 1000 },
      { distance_km: halfDegKm * 2, elevation_m: 2000 },
    ];
    const eles = all(parse(build({ path, elevationProfile: profile })), "ele").map((e) =>
      Number(e.textContent),
    );
    // start, halfway through the profile, beyond the profile end (clamped)
    expect(eles).toEqual([1000, 1500, 2000]);
  });

  it("clamps to the first sample when the profile starts after km 0", () => {
    const profile: ElevationSample[] = [
      { distance_km: 5, elevation_m: 1234.56 },
      { distance_km: 10, elevation_m: 2000 },
    ];
    const ele = all(parse(build({ elevationProfile: profile })), "ele")[0];
    expect(ele.textContent).toBe("1234.6");
  });

  it("does not divide by zero on duplicate profile distances", () => {
    const path: LatLon[] = [
      [0, 0],
      [0, 0.5],
      [0, 1],
    ];
    const halfKm = pathDistanceKm(path.slice(0, 2));
    const profile: ElevationSample[] = [
      { distance_km: 0, elevation_m: 100 },
      { distance_km: halfKm, elevation_m: 200 },
      { distance_km: halfKm, elevation_m: 300 },
      { distance_km: halfKm * 2, elevation_m: 400 },
    ];
    const eles = all(parse(build({ path, elevationProfile: profile })), "ele").map((e) =>
      e.textContent,
    );
    expect(eles).toHaveLength(3);
    eles.forEach((e) => expect(e).not.toBe("NaN"));
    expect(eles[2]).toBe("400.0");
  });

  it("writes route waypoints then campsites as <wpt>, camps prefixed with a tent", () => {
    const waypoints: NamedPoint[] = [
      { lat: 45.9, lon: 6.87, name: "Les Houches" },
      { lat: 45.8, lon: 6.95, name: "Refuge", desc: "Hut" },
    ];
    const campsites: ResolvedCampsite[] = [
      {
        lat: 45.85,
        lon: 6.9,
        label: "Lac Blanc",
        reason: "Sheltered, water nearby",
        arrival_hours: 6,
        arrival_iso: null,
      },
    ];
    const doc = parse(build({ waypoints, campsites }));
    const wpts = all(doc, "wpt");
    expect(wpts).toHaveLength(3);
    expect(wpts.map((w) => w.getElementsByTagNameNS(GPX_NS, "name")[0].textContent)).toEqual([
      "Les Houches",
      "Refuge",
      "⛺ Lac Blanc",
    ]);
    // No <desc> for a waypoint without one; campsite reason becomes its desc.
    expect(wpts[0].getElementsByTagNameNS(GPX_NS, "desc")).toHaveLength(0);
    expect(wpts[1].getElementsByTagNameNS(GPX_NS, "desc")[0].textContent).toBe("Hut");
    expect(wpts[2].getElementsByTagNameNS(GPX_NS, "desc")[0].textContent).toBe(
      "Sheltered, water nearby",
    );
    expect(wpts[2].getAttribute("lat")).toBe("45.850000");
  });

  it("places waypoints before the track (GPX 1.1 schema order)", () => {
    const xml = build({ waypoints: [{ lat: 1, lon: 1, name: "A" }] });
    expect(xml.indexOf("<wpt")).toBeLessThan(xml.indexOf("<trk>"));
    expect(xml.indexOf("<metadata>")).toBeLessThan(xml.indexOf("<wpt"));
  });

  it("includes <time> in metadata only when a start time is given", () => {
    expect(all(parse(build()), "time")).toHaveLength(0);
    expect(all(parse(build({ startTimeIso: null })), "time")).toHaveLength(0);
    const doc = parse(build({ startTimeIso: "2026-07-01T06:00:00Z" }));
    const time = all(doc, "time");
    expect(time).toHaveLength(1);
    expect(time[0].parentElement?.localName).toBe("metadata");
    expect(time[0].textContent).toBe("2026-07-01T06:00:00Z");
  });
});

describe("gpxFilename", () => {
  it("slugifies the title", () => {
    expect(gpxFilename("Tour du Mont Blanc")).toBe("tour-du-mont-blanc.gpx");
    expect(gpxFilename("  GR20 -- North/South (2026)!  ")).toBe("gr20-north-south-2026.gpx");
  });

  it.each([null, "", "   ", "!!!", "???---"])("falls back to sonae-route for %p", (title) => {
    expect(gpxFilename(title)).toBe("sonae-route.gpx");
  });

  it("caps the slug at 60 characters", () => {
    const name = gpxFilename("a".repeat(200));
    expect(name).toBe(`${"a".repeat(60)}.gpx`);
  });

  it("falls back to the default name for fully non-Latin titles", () => {
    // Current behaviour: Cyrillic / CJK titles are stripped entirely.
    expect(gpxFilename("Эльбрус")).toBe("sonae-route.gpx");
    expect(gpxFilename("富士山")).toBe("sonae-route.gpx");
  });

  // Regression: truncation used to run after the hyphen trim, so a separator
  // landing on character 60 survived as a trailing hyphen.
  test("never ends the slug with a hyphen after truncation", () => {
    const title = `${"a".repeat(59)} bcd`;
    expect(gpxFilename(title)).not.toMatch(/-\.gpx$/);
  });
});

describe("downloadGpx", () => {
  const createObjectURL = jest.fn(() => "blob:sonae/123");
  const revokeObjectURL = jest.fn();

  beforeAll(() => {
    // jsdom does not implement the object-URL API.
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  });

  it("clicks a temporary download link and cleans up after itself", () => {
    const clicks: HTMLAnchorElement[] = [];
    const clickSpy = jest
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        clicks.push(this);
        expect(document.body.contains(this)).toBe(true);
      });

    downloadGpx("route.gpx", "<gpx/>");

    expect(clickSpy).toHaveBeenCalledTimes(1);
    const [a] = clicks;
    expect(a.download).toBe("route.gpx");
    expect(a.getAttribute("href")).toBe("blob:sonae/123");
    expect(document.body.contains(a)).toBe(false);

    const blob = (createObjectURL.mock.calls[0] as unknown[])[0] as Blob;
    expect(blob.type).toBe("application/gpx+xml");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:sonae/123");
  });
});
