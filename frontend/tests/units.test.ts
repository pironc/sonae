import { formatDistance, formatDuration, formatElevation } from "../src/units";

describe("formatDistance", () => {
  it("formats metric kilometres to one decimal", () => {
    expect(formatDistance(12.345, "metric")).toBe("12.3 km");
    expect(formatDistance(0, "metric")).toBe("0.0 km");
  });

  it("converts to miles for imperial", () => {
    expect(formatDistance(10, "imperial")).toBe("6.2 mi");
    expect(formatDistance(42.195, "imperial")).toBe("26.2 mi"); // marathon
  });

  it("prefixes ~ when approximate", () => {
    expect(formatDistance(5, "metric", true)).toBe("~5.0 km");
    expect(formatDistance(5, "imperial", true)).toBe("~3.1 mi");
  });
});

describe("formatElevation", () => {
  it("rounds metres to whole numbers", () => {
    expect(formatElevation(4808.73, "metric")).toBe("4809 m");
    expect(formatElevation(0, "metric")).toBe("0 m");
  });

  it("converts to whole feet for imperial", () => {
    expect(formatElevation(1000, "imperial")).toBe("3281 ft");
    expect(formatElevation(8848.86, "imperial")).toBe("29032 ft"); // Everest
  });

  it("keeps the sign for elevation below sea level", () => {
    expect(formatElevation(-430.4, "metric")).toBe("-430 m");
  });
});

describe("formatDuration", () => {
  it("shows minutes only under an hour", () => {
    expect(formatDuration(0.25)).toBe("15m");
    expect(formatDuration(0)).toBe("0m");
  });

  it("shows hours and minutes from one hour up", () => {
    expect(formatDuration(1.5)).toBe("1h 30m");
    expect(formatDuration(2)).toBe("2h 0m");
    expect(formatDuration(7.75)).toBe("7h 45m");
  });

  it("prefixes ~ when approximate", () => {
    expect(formatDuration(3.5, true)).toBe("~3h 30m");
    expect(formatDuration(0.5, true)).toBe("~30m");
  });

  // Regression: minutes used to be rounded after splitting off the whole
  // hours, so a fractional part >= 59.5 min rendered as "60m".
  test("carries rounded minutes into the next hour (1.995 h -> 2h 0m)", () => {
    expect(formatDuration(1.995)).toBe("2h 0m");
  });

  test("carries rounded minutes into the first hour (0.999 h -> 1h 0m)", () => {
    expect(formatDuration(0.999)).toBe("1h 0m");
  });
});
