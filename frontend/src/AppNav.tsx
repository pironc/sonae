import { Link, NavLink } from "react-router-dom";
import LogoMark from "./LogoMark";
import AuthMenu from "./auth/AuthMenu";

const TABS = [
  { to: "/", label: "Map", end: true },
  { to: "/account", label: "Profile", end: false },
] as const;

/** Product chrome: logo + primary tabs + account avatar. Map is one tab among
 *  others — not a special "back" destination from account screens. */
export default function AppNav() {
  return (
    <header className="app-nav">
      <div className="app-nav-inner">
        <Link to="/" className="app-nav-brand">
          <LogoMark />
          <span>Talos</span>
        </Link>

        <nav className="app-nav-tabs" aria-label="Primary">
          {TABS.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                isActive ? "app-nav-tab is-active" : "app-nav-tab"
              }
            >
              {tab.label}
            </NavLink>
          ))}
        </nav>

        <AuthMenu />
      </div>
    </header>
  );
}
