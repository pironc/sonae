import { useLayoutEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import LogoMark from "./LogoMark";
import { viewRouteHashFromPath } from "./RouteDetailPage";
import AuthMenu from "./auth/AuthMenu";
import { useAuth } from "./auth/AuthContext";

type TabKey = "map" | "routes" | "profile";

/** Product chrome: logo + centered Map/Routes/Profile tabs + admin + avatar.
 *  Map = editor (`/` or `/route/:hash/edit`); Routes covers My Routes + route view. */
export default function AppNav() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const mapActive = pathname === "/" || /^\/route\/[^/]+\/edit\/?$/.test(pathname);
  const onEditPath = /^\/route\/[^/]+\/edit\/?$/.test(pathname);
  const routesActive =
    pathname === "/routes" ||
    pathname.startsWith("/routes/") ||
    viewRouteHashFromPath(pathname) != null;
  const profileActive = pathname === "/account" || pathname.startsWith("/account/");

  const activeTab: TabKey | null = mapActive
    ? "map"
    : routesActive
      ? "routes"
      : profileActive
        ? "profile"
        : null;

  const tabsRef = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState({ left: 0, width: 0, visible: false });
  const [motionReady, setMotionReady] = useState(false);

  useLayoutEffect(() => {
    const nav = tabsRef.current;
    if (!nav || !activeTab) {
      setIndicator((prev) => ({ ...prev, visible: false }));
      return;
    }

    const tab = nav.querySelector<HTMLElement>(`[data-nav-tab="${activeTab}"]`);
    if (!tab) return;

    const update = () => {
      const navRect = nav.getBoundingClientRect();
      const tabRect = tab.getBoundingClientRect();
      setIndicator({
        left: tabRect.left - navRect.left,
        width: tabRect.width,
        visible: true,
      });
    };

    update();
    const frame = requestAnimationFrame(() => setMotionReady(true));
    const ro = new ResizeObserver(update);
    ro.observe(nav);
    ro.observe(tab);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [activeTab]);

  return (
    <header className="app-nav">
      <div className="app-nav-inner">
        <Link to="/" className="app-nav-brand">
          <LogoMark />
          <span>Talos</span>
        </Link>

        <nav ref={tabsRef} className="app-nav-tabs" aria-label="Primary">
          <NavLink
            to="/"
            end
            // Leaving `/route/{hash}/edit` via Map should wipe the editor back
            // to a fresh `/` (no compose panel, route, or chat) — App reads this.
            state={onEditPath ? { resetMap: true } : undefined}
            data-nav-tab="map"
            className={() => (mapActive ? "app-nav-tab is-active" : "app-nav-tab")}
          >
            Map
          </NavLink>
          <NavLink
            to="/routes"
            data-nav-tab="routes"
            className={() => (routesActive ? "app-nav-tab is-active" : "app-nav-tab")}
          >
            Routes
          </NavLink>
          <NavLink
            to="/account"
            data-nav-tab="profile"
            className={({ isActive }) =>
              isActive ? "app-nav-tab is-active" : "app-nav-tab"
            }
          >
            Profile
          </NavLink>
          <span
            className={
              "app-nav-tab-indicator" +
              (indicator.visible ? " is-visible" : "") +
              (motionReady ? " is-ready" : "")
            }
            style={{
              transform: `translateX(${indicator.left}px)`,
              width: indicator.width,
            }}
            aria-hidden="true"
          />
        </nav>

        <div className="app-nav-end">
          {user?.is_admin ? (
            <NavLink
              to="/admin"
              className={({ isActive }) =>
                isActive ? "app-nav-admin is-active" : "app-nav-admin"
              }
            >
              Admin
            </NavLink>
          ) : null}
          <AuthMenu />
        </div>
      </div>
    </header>
  );
}
