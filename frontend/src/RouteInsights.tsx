import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { checkRouteGear, getRouteInsights, getRoutePois, updateSavedRoute } from "./api";
import DateRangePicker from "./DateRangePicker";
import InfoWidget from "./InfoWidget";
import { moonPhase } from "./moon";
import WipeCopy from "./WipeCopy";
import type {
  DistanceUnit,
  GearCheck,
  NightConditions,
  NightPlace,
  RouteInsights as Insights,
  RoutePois,
  SavedRouteDetail,
} from "./types";
import { formatElevation, formatTemp, formatWind } from "./units";
import {
  DownArrow,
  DropIcon,
  ElevationIcon,
  GearIcon,
  MoonPhaseIcon,
  ShelterIcon,
  SunIcon,
  TentIcon,
  UpArrow,
  WeatherIcon,
} from "./widgetIcons";

/** Local-calendar `YYYY-MM-DD` for an ISO instant (the picker works in local days). */
function localDay(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Trip days start at 08:00 local, same convention as the map's Ask Sonae dates. */
function dayToIso(day: string | null): string | null {
  return day ? new Date(`${day}T08:00:00`).toISOString() : null;
}

const GEAR_STATUS = {
  suitable: "suitable",
  limited: "limited",
  not_suitable: "not-suitable",
} as const;

function skyKey(cloudPct: number): "clear" | "partly" | "overcast" {
  return cloudPct < 25 ? "clear" : cloudPct < 60 ? "partly" : "overcast";
}

export interface RouteConditions {
  /** null while loading. */
  insights: Insights | null;
  gear: GearCheck | null;
  pois: RoutePois | null;
  /** Take a new forecast (owner only); the gear verdict follows. */
  refresh: () => void;
  refreshing: boolean;
}

/** Loads everything the route page shows about the trip: the forecast for the
 *  saved dates, the viewer's gear verdict, and huts / water near the line.
 *  All three are stored on the route server-side, so a plain open reads them
 *  back; only a route / dates / gear change (or `refresh`) recomputes. */
export function useRouteConditions(detail: SavedRouteDetail | null): RouteConditions {
  const [insights, setInsights] = useState<Insights | null>(null);
  const [gear, setGear] = useState<GearCheck | null>(null);
  const [pois, setPois] = useState<RoutePois | null>(null);
  const hash = detail?.hash ?? null;
  const plannedStart = detail?.planned_start ?? null;
  const plannedEnd = detail?.planned_end ?? null;

  // Forecast follows the route + its saved dates.
  useEffect(() => {
    if (!hash) return;
    let cancelled = false;
    setInsights(null);
    setGear(null);
    getRouteInsights(hash)
      .then((next) => {
        if (!cancelled) setInsights(next);
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) {
          setInsights({ status: "unavailable", walking: null, nights: [], sunrise: null, sunset: null });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [hash, plannedStart, plannedEnd]);

  // Gear verdict needs a forecast; the backend short-circuits "no gear" cheaply.
  useEffect(() => {
    if (!hash || !insights) return;
    let cancelled = false;
    setGear(null);
    checkRouteGear(hash)
      .then((next) => {
        if (!cancelled) setGear(next);
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setGear({ status: "incomplete", reason: "error", headline: null, advice: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [hash, insights]);

  // Places depend on the line only, not the dates.
  useEffect(() => {
    if (!hash) return;
    let cancelled = false;
    setPois(null);
    getRoutePois(hash)
      .then((next) => {
        if (!cancelled) setPois(next);
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setPois({ status: "unavailable", pois: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [hash]);

  // The first forecast doesn't wait for the (slow) huts / water lookup, so its
  // nights have no hut rows: once places are in, ask again — once.
  const repickedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!hash || repickedFor.current === hash) return;
    if (pois?.status !== "ok" || insights?.status !== "ok" || insights.with_places) return;
    repickedFor.current = hash;
    let cancelled = false;
    getRouteInsights(hash)
      .then((next) => {
        if (!cancelled) setInsights(next);
      })
      .catch((err) => console.error(err));
    return () => {
      cancelled = true;
    };
  }, [hash, pois, insights]);

  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(() => {
    if (!hash) return;
    setRefreshing(true);
    getRouteInsights(hash, true)
      .then(setInsights)
      .catch((err) => console.error(err))
      .finally(() => setRefreshing(false));
  }, [hash]);

  return { insights, gear, pois, refresh, refreshing };
}

/** Sidebar control: the owner picks the trip dates (saved on the route); other
 *  viewers just read them. Renders nothing for a viewer when no dates are set. */
export function TripDates({
  detail,
  onDetailChange,
}: {
  detail: SavedRouteDetail;
  onDetailChange: (next: SavedRouteDetail) => void;
}) {
  const { t, i18n } = useTranslation();
  const [range, setRange] = useState<{ start: string | null; end: string | null }>(() => ({
    start: localDay(detail.planned_start),
    end: localDay(detail.planned_end),
  }));
  const saveTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    },
    [],
  );

  function onRangeChange(start: string | null, end: string | null) {
    setRange({ start, end });
    // Picking a range fires start-only then start+end; save once it settles.
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      updateSavedRoute(detail.hash, {
        planned_start: dayToIso(start),
        planned_end: dayToIso(end),
      })
        .then(onDetailChange)
        .catch((err) => console.error(err));
    }, 700);
  }

  if (!detail.is_owner && !range.start) return null;
  const pretty = (day: string) =>
    new Intl.DateTimeFormat(i18n.language, { weekday: "short", day: "numeric", month: "short" }).format(
      new Date(`${day}T12:00:00`),
    );

  return (
    <div className="route-detail-dates">
      <span className="route-detail-creator-label">{t("map.tripDates")}</span>
      {detail.is_owner ? (
        <DateRangePicker start={range.start} end={range.end} onChange={onRangeChange} />
      ) : (
        <span className="route-detail-dates-text">
          {range.start ? pretty(range.start) : ""}
          {range.end && range.end !== range.start ? ` – ${pretty(range.end)}` : ""}
        </span>
      )}
    </div>
  );
}

/** Trip conditions for a saved route: the landing "snapshot" widgets fed with
 *  real data (weather, elevation, daylight, nights, moon, refuges, water,
 *  gear), plus the per-night and gear-advice detail underneath. */
export default function RouteInsights({
  detail,
  unit,
  conditions,
}: {
  detail: SavedRouteDetail;
  unit: DistanceUnit;
  conditions: RouteConditions;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { insights, gear, pois, refresh, refreshing } = conditions;
  const navigate = useNavigate();
  const nightsRef = useRef<HTMLDivElement>(null);
  /** Owner without a usable forecast: the weather card leads to the date picker. */
  const scrollToDates = () =>
    document
      .querySelector(".route-detail-dates")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });

  // Sunrise / sunset arrive as naive local times at the trailhead: parsing them
  // as browser-local keeps that wall clock whatever timezone the viewer is in.
  const time = (iso: string) =>
    new Intl.DateTimeFormat(lang, { hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const day = (iso: string) =>
    new Intl.DateTimeFormat(lang, { weekday: "short", day: "numeric", month: "short" }).format(
      new Date(`${iso}T12:00:00`),
    );

  const ok = insights?.status === "ok" ? insights : null;
  const walking = ok?.walking ?? null;
  const nights: NightConditions[] = ok?.nights ?? [];
  // Coldest and mildest place over all nights: whatever the hiker's pace or
  // stopping point, the night falls between the two.
  const nightPlaces = nights.flatMap((night) => night.places);
  const coldest = nightPlaces.reduce<NightPlace | null>(
    (min, place) => (min === null || place.low_c < min.low_c ? place : min),
    null,
  );
  const mildest = nightPlaces.reduce<NightPlace | null>(
    (max, place) => (max === null || place.low_c > max.low_c ? place : max),
    null,
  );
  const placeName = (place: NightPlace) => place.name ?? t(`insights.nights.place.${place.kind}`);

  // Shared "no forecast" presentation for the weather card.
  const stateKey = insights && !ok ? insights.status : null;
  const stateHover = stateKey
    ? t(
        stateKey === "no_dates" && !detail.is_owner
          ? "insights.state.no_dates.hoverViewer"
          : `insights.state.${stateKey}.hover`,
      )
    : undefined;

  const elevations = detail.elevation_profile.map((s) => s.elevation_m);
  const daylightMin =
    ok?.sunrise && ok.sunset
      ? Math.round((new Date(ok.sunset).getTime() - new Date(ok.sunrise).getTime()) / 60000)
      : null;

  // Moon on the first evening of the trip — needs a date, not a forecast.
  const moon = detail.planned_start ? moonPhase(new Date(detail.planned_start)) : null;

  // OSM "shelters" include wind walls and overhangs: only roofed ones count.
  const refuges = (pois?.pois ?? []).filter((poi) => poi.roofed);
  const waterCount = (pois?.pois ?? []).filter((poi) => poi.kind === "water").length;
  const placesPending = !pois
    ? t("insights.loading")
    : pois.status === "unavailable"
      ? t("insights.state.unavailable.value")
      : null;
  const refugeValue =
    placesPending ??
    (refuges.length > 0
      ? t("insights.refuges.count", { count: refuges.length })
      : t("insights.refuges.none"));
  const waterValue =
    placesPending ??
    (waterCount > 0 ? t("insights.water.count", { count: waterCount }) : t("insights.water.none"));

  const gearValue = !gear
    ? t("insights.gear.checking")
    : gear.status !== "incomplete"
      ? t(`widgets.gear.status.${gear.status === "not_suitable" ? "notSuitable" : gear.status}`)
      : gear.reason === "no_gear"
        ? t("insights.gear.addGear")
        : t("widgets.gear.status.incomplete");
  const gearHover = !gear
    ? undefined
    : gear.headline ??
      t(
        gear.reason === "no_gear"
          ? "insights.gear.noGearHover"
          : gear.reason === "no_forecast"
            ? "insights.gear.noForecastHover"
            : "insights.gear.errorHover",
      );

  return (
    <section className="route-insights" aria-label={t("insights.title")}>
      <div className="route-insights-head">
        <h2 className="route-insights-title">{t("insights.title")}</h2>
        {ok?.fetched_at ? (
          <span className="route-insights-updated">
            {t("insights.forecastFrom", {
              date: new Intl.DateTimeFormat(lang, {
                day: "numeric",
                month: "short",
                hour: "numeric",
                minute: "2-digit",
              }).format(new Date(ok.fetched_at)),
            })}
            {detail.is_owner ? (
              <button
                type="button"
                className="route-insights-refresh"
                onClick={refresh}
                disabled={refreshing}
              >
                <WipeCopy
                  morphKey={refreshing ? "busy" : "idle"}
                  as="span"
                  animateInitial={false}
                >
                  {refreshing ? t("insights.refreshing") : t("insights.refresh")}
                </WipeCopy>
              </button>
            ) : null}
          </span>
        ) : null}
      </div>

      <div className="route-insights-grid">
        {walking ? (
          <InfoWidget
            fluid
            badge={<WeatherIcon />}
            title={t("widgets.weather.title")}
            value={
              <span className="iw-weather-value">
                {formatTemp(walking.temp_min_c, unit)} – {formatTemp(walking.temp_max_c, unit, true)}{" "}
                <span>{formatWind(walking.wind_max_kmh, unit)}</span>
              </span>
            }
            color="var(--widget-weather)"
            hoverText={t("insights.weather.hover", {
              feels: formatTemp(walking.feels_min_c, unit, true),
              rain: Math.round(walking.rain_max_pct),
            })}
          />
        ) : (
          <InfoWidget
            fluid
            badge={insights ? undefined : <WeatherIcon />}
            title={t("widgets.weather.title")}
            value={
              <WipeCopy morphKey={stateKey ?? "loading"} as="span" animateInitial={false}>
                {stateKey ? t(`insights.state.${stateKey}.value`) : t("insights.loading")}
              </WipeCopy>
            }
            variant={insights ? "incomplete" : undefined}
            color={insights ? "var(--widget-muted)" : "var(--widget-weather)"}
            hoverText={stateHover}
            onClick={
              detail.is_owner && stateKey && stateKey !== "unavailable" ? scrollToDates : undefined
            }
          />
        )}

        {detail.elevation_gain_m != null ? (
          <InfoWidget
            fluid
            badge={<ElevationIcon />}
            title={t("widgets.elevation.title")}
            value={
              <span className="iw-elev-stats">
                <span>
                  <UpArrow /> {formatElevation(detail.elevation_gain_m, unit)}
                </span>
                {detail.elevation_loss_m != null ? (
                  <span>
                    <DownArrow /> {formatElevation(detail.elevation_loss_m, unit)}
                  </span>
                ) : null}
              </span>
            }
            color="var(--widget-elevation)"
            hoverText={
              elevations.length >= 2
                ? t("insights.elevation.hover", {
                    high: formatElevation(Math.max(...elevations), unit),
                    low: formatElevation(Math.min(...elevations), unit),
                  })
                : undefined
            }
          />
        ) : null}

        {ok?.sunrise && ok.sunset && daylightMin != null ? (
          <InfoWidget
            fluid
            badge={<SunIcon />}
            title={t("widgets.daylight.title")}
            value={
              <span className="iw-compact-value">
                {time(ok.sunrise)} – {time(ok.sunset)}
              </span>
            }
            variant="daynight"
            color="var(--widget-day)"
            badgeColor="var(--widget-day-badge)"
            hoverText={t("insights.daylight.hover", {
              hours: Math.floor(daylightMin / 60),
              minutes: daylightMin % 60,
            })}
          />
        ) : null}

        {coldest && mildest ? (
          <InfoWidget
            fluid
            badge={<TentIcon />}
            title={t("insights.nights.title")}
            value={
              <span className="iw-weather-value">
                {formatTemp(coldest.low_c, unit)} – {formatTemp(mildest.low_c, unit, true)}{" "}
                <span>{t("insights.nights.count", { count: nights.length })}</span>
              </span>
            }
            color="var(--widget-night)"
            onClick={() =>
              nightsRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })
            }
            hoverText={t("insights.nights.hover", {
              place: placeName(coldest),
              elevation: formatElevation(coldest.elevation_m, unit),
              feels: formatTemp(coldest.feels_low_c, unit, true),
            })}
          />
        ) : null}

        {moon ? (
          <InfoWidget
            fluid
            badge={<MoonPhaseIcon />}
            title={t("widgets.moonPhase.title")}
            value={
              <span className="iw-moon-value">
                {t(`insights.moon.${moon.phase}`)} <span>{Math.round(moon.lit * 100)}%</span>
              </span>
            }
            variant="moon"
            color="var(--widget-moon)"
            badgeColor="var(--widget-moon-badge)"
            hoverText={
              nights.length > 0
                ? t("insights.moon.hoverSky", {
                    sky: t(`insights.nights.${skyKey(nights[0].cloud_pct)}`),
                  })
                : t("insights.moon.hover")
            }
          />
        ) : null}

        <InfoWidget
          fluid
          badge={pois?.status === "unavailable" ? undefined : <ShelterIcon />}
          title={t("widgets.refuges.title")}
          value={
            <WipeCopy morphKey={refugeValue} as="span" animateInitial={false}>
              {refugeValue}
            </WipeCopy>
          }
          variant={pois?.status === "unavailable" ? "incomplete" : undefined}
          color={pois?.status === "unavailable" ? "var(--widget-muted)" : "var(--widget-refuge)"}
          hoverText={
            !pois
              ? undefined
              : pois.status === "unavailable"
                ? t("insights.places.unavailable")
                : refuges.length > 0
                  ? refuges
                      .slice(0, 3)
                      .map((poi) =>
                        t("insights.refuges.offRoute", {
                          name: poi.name ?? t(`insights.refuges.${poi.kind}`),
                          distance: formatElevation(poi.off_route_m, unit),
                        }),
                      )
                      .join("\n")
                  : t("insights.refuges.hoverNone")
          }
        />

        <InfoWidget
          fluid
          badge={pois?.status === "unavailable" ? undefined : <DropIcon />}
          title={t("insights.water.title")}
          value={
            <WipeCopy morphKey={waterValue} as="span" animateInitial={false}>
              {waterValue}
            </WipeCopy>
          }
          variant={pois?.status === "unavailable" ? "incomplete" : undefined}
          color={pois?.status === "unavailable" ? "var(--widget-muted)" : "var(--widget-water)"}
          hoverText={
            !pois
              ? undefined
              : pois.status === "unavailable"
                ? t("insights.places.unavailable")
                : t(waterCount > 0 ? "insights.water.hover" : "insights.water.hoverNone")
          }
        />

        <InfoWidget
          fluid
          badge={<GearIcon />}
          title={t("widgets.gear.title")}
          value={
            <WipeCopy morphKey={gearValue} as="span" animateInitial={false}>
              {gearValue}
            </WipeCopy>
          }
          status={gear && gear.status !== "incomplete" ? GEAR_STATUS[gear.status] : undefined}
          variant={gear?.status === "incomplete" ? "incomplete" : undefined}
          color="var(--widget-muted)"
          hoverText={gearHover}
          onClick={() => navigate("/settings#gear")}
        />
      </div>

      {nightPlaces.length > 0 ? (
        <div className="route-insights-card" ref={nightsRef}>
          <h3 className="route-insights-card-title">{t("insights.nights.tableTitle")}</h3>
          <div className="route-insights-table-wrap">
            <table className="route-insights-table">
              <thead>
                <tr>
                  <th>{t("insights.nights.placeCol")}</th>
                  <th>{t("insights.nights.elevation")}</th>
                  <th>{t("insights.nights.lowCol")}</th>
                  <th>{t("insights.nights.feels")}</th>
                  <th>{t("insights.nights.wind")}</th>
                </tr>
              </thead>
              {nights.map((night) => (
                <tbody key={night.date}>
                  <tr className="route-insights-night">
                    <th colSpan={5} scope="rowgroup">
                      {day(night.date)}
                      <span>
                        {t("insights.nights.rain")} {Math.round(night.rain_max_pct)}%
                        {" · "}
                        {t(`insights.nights.${skyKey(night.cloud_pct)}`)}
                      </span>
                    </th>
                  </tr>
                  {night.places.map((place) => (
                    <tr key={`${place.kind}-${place.lat}-${place.lon}`}>
                      <td>{placeName(place)}</td>
                      <td>{formatElevation(place.elevation_m, unit)}</td>
                      <td>{formatTemp(place.low_c, unit, true)}</td>
                      <td>{formatTemp(place.feels_low_c, unit, true)}</td>
                      <td>{formatWind(place.wind_max_kmh, unit)}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
          <p className="route-insights-note">{t("insights.nights.note")}</p>
        </div>
      ) : null}

      {gear && (gear.headline || gear.reason === "no_gear") ? (
        <div className="route-insights-card">
          <div className="route-insights-card-head">
            <h3 className="route-insights-card-title">{t("insights.gear.title")}</h3>
            <Link to="/settings#gear" className="route-insights-link">
              {t("insights.gear.manage")}
            </Link>
          </div>
          <p className="route-insights-headline">
            {gear.headline ?? t("insights.gear.noGearHover")}
          </p>
          {gear.advice.length > 0 ? (
            <ul className="route-insights-advice">
              {gear.advice.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
