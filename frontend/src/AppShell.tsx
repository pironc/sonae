import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import App from "./App";
import AppNav from "./AppNav";
import AccountPage from "./auth/AccountPage";

/** Persistent chrome + dual panes so Map↔Profile fades without remounting the
 *  map (MapLibre state, route, tiles all stay alive under the account view). */
export default function AppShell() {
  const { pathname } = useLocation();
  const onAccount = pathname === "/account" || pathname.startsWith("/account/");
  const [accountMounted, setAccountMounted] = useState(onAccount);

  useEffect(() => {
    if (onAccount) setAccountMounted(true);
  }, [onAccount]);

  return (
    <div className="app-shell">
      <AppNav />
      <div className="app-shell-stage">
        <div
          className={
            onAccount ? "app-shell-pane is-inactive" : "app-shell-pane is-active"
          }
          aria-hidden={onAccount}
        >
          <App />
        </div>
        {accountMounted ? (
          <div
            className={
              onAccount ? "app-shell-pane is-active" : "app-shell-pane is-inactive"
            }
            aria-hidden={!onAccount}
          >
            <AccountPage />
          </div>
        ) : null}
      </div>
    </div>
  );
}
