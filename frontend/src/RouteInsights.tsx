import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { checkRouteGear, getRouteInsights, updateSavedRoute } from "./api";
import DateRangePicker from "./DateRangePicker";
import InfoWidget from "./InfoWidget";
import WipeCopy from "./WipeCopy";
import type {
  DistanceUnit,
  GearCheck,
  NightConditions,
  RouteInsights as Insights,
  SavedRouteDetail,
} from "./types";
import { formatElevation, formatTemp, formatWind } from "./units";
import {
  DownArrow,
  ElevationIcon,
  GearIcon,
  MoonPhaseIcon,
  SunIcon,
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

/** Trip conditions for a saved route: live weather / elevation / daylight /
 *  nights / gear widgets (the landing "snapshots", with real data), the owner's
 *  trip-date control, and the per-night + gear-advice detail underneath. */
export default function RouteInsights({
  detail,
  unit,
  onDetailChange,
}: {
  detail: SavedRouteDetail;
  unit: DistanceUnit;
  onDetailChange: (next: SavedRouteDetail) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const [insights, setInsights] = useState<Insights | null>(null);
  const [gear, setGear] = useState<GearCheck | null>(null);
  const [range, setRange] = useState<{ start: string | null; end: string | null }>(() => ({
    start: localDay(detail.planned_start),
    end: localDay(detail.planned_end),
  }));
  const saveTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
  }, []);

  // Forecast follows the route + its saved dates.
  useEffect(() => {
    let cancelled = false;
    setInsights(null);
    setGear(null);
    getRouteInsights(detail.hash)
      .then((next) => {
        if (!cancelled) setInsights(next);
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setInsights({ status: "unavailable", walking: null, nights: [], sunrise: null, sunset: null });
      });
    return () => {
      cancelled = true;
    };
  }, [detail.hash, detail.planned_start, detail.planned_end]);

  // Gear verdict needs a forecast; the backend short-circuits "no gear" cheaply.
  useEffect(() => {
    if (!insights) return;
    let cancelled = false;
    setGear(null);
    checkRouteGear(detail.hash)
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
  }, [detail.hash, insights]);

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
  const coldest = nights.reduce<NightConditions | null>(
    (min, n) => (min === null || n.feels_low_c < min.feels_low_c ? n : min),
    null,
  );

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
      <h2 className="route-insights-title">{t("insights.title")}</h2>

      <div className="route-insights-grid">
        {detail.is_owner ? (
          <div className="route-insights-dates">
            <span className="field-label">{t("map.tripDates")}</span>
            <DateRangePicker start={range.start} end={range.end} onChange={onRangeChange} />
          </div>
        ) : null}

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

        {coldest ? (
          <InfoWidget
            fluid
            badge={<MoonPhaseIcon />}
            title={t("insights.nights.title")}
            value={
              <span className="iw-moon-value">
                {t("insights.nights.low", { temp: formatTemp(coldest.low_c, unit, true) })}{" "}
                <span>{t("insights.nights.count", { count: nights.length })}</span>
              </span>
            }
            variant="moon"
            color="var(--widget-moon)"
            badgeColor="var(--widget-moon-badge)"
            hoverText={t("insights.nights.hover", {
              date: day(coldest.date),
              elevation: formatElevation(coldest.elevation_m, unit),
              feels: formatTemp(coldest.feels_low_c, unit, true),
            })}
          />
        ) : null}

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
        />
      </div>

      {nights.length > 0 ? (
        <div className="route-insights-card">
          <h3 className="route-insights-card-title">{t("insights.nights.tableTitle")}</h3>
          <div className="route-insights-table-wrap">
            <table className="route-insights-table">
              <thead>
                <tr>
                  <th>{t("insights.nights.night")}</th>
                  <th>{t("insights.nights.camp")}</th>
                  <th>{t("insights.nights.lowCol")}</th>
                  <th>{t("insights.nights.feels")}</th>
                  <th>{t("insights.nights.wind")}</th>
                  <th>{t("insights.nights.rain")}</th>
                  <th>{t("insights.nights.sky")}</th>
                </tr>
              </thead>
              <tbody>
                {nights.map((n) => (
                  <tr key={n.date}>
                    <td>{day(n.date)}</td>
                    <td>{formatElevation(n.elevation_m, unit)}</td>
                    <td>{formatTemp(n.low_c, unit, true)}</td>
                    <td>{formatTemp(n.feels_low_c, unit, true)}</td>
                    <td>{formatWind(n.wind_max_kmh, unit)}</td>
                    <td>{Math.round(n.rain_max_pct)}%</td>
                    <td>{t(`insights.nights.${skyKey(n.cloud_pct)}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="route-insights-note">{t("insights.campNote")}</p>
        </div>
      ) : null}

      {gear && (gear.headline || gear.reason === "no_gear") ? (
        <div className="route-insights-card">
          <div className="route-insights-card-head">
            <h3 className="route-insights-card-title">{t("insights.gear.title")}</h3>
            <Link to="/settings" className="route-insights-link">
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
