import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import i18n from "../i18n";
import {
  apiLogin,
  apiLogout,
  apiMe,
  apiRegister,
  apiUpdateLanguage,
  apiUpdateUnits,
  type AuthUser,
} from "../api";
import type { DistanceUnit } from "../types";

interface AuthContextValue {
  user: AuthUser | null;
  /** True only until the initial /me check resolves. */
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Persist distance/elevation units on the profile (Settings). */
  setUnits: (units: DistanceUnit) => Promise<void>;
  /** Persist display language on the profile. */
  setLanguage: (lang: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setUser(await apiMe());
    } catch {
      setUser(null);
    }
  }, []);

  // Resolve the session cookie -> current user once on mount.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const resolved = await apiMe();
        if (active) setUser(resolved);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    setUser(await apiLogin(email, password));
  }, []);

  const register = useCallback(async (email: string, password: string) => {
    setUser(await apiRegister(email, password));
  }, []);

  const logout = useCallback(async () => {
    await apiLogout();
    setUser(null);
  }, []);

  const setUnits = useCallback(async (units: DistanceUnit) => {
    // Optimistic: flip immediately. The API response is redundant — replacing
    // the entire user object with it creates a race on slow connections where
    // a stale response can overwrite a newer optimistic update.
    setUser((prev) => prev ? { ...prev, units_pref: units } : prev);
    try {
      await apiUpdateUnits(units);
    } catch {
      void refresh();
    }
  }, [refresh]);

  const setLanguage = useCallback(async (lang: string) => {
    if (lang !== "en" && lang !== "zh" && lang !== "fr" && lang !== "es" && lang !== "ru") {
      return;
    }
    setUser((prev) => prev ? { ...prev, language_pref: lang as AuthUser["language_pref"] } : prev);
    try {
      await apiUpdateLanguage(lang as "en" | "zh" | "fr" | "es" | "ru");
    } catch {
      // eslint-disable-next-line no-void
      void refresh();
    }
  }, [refresh]);

  // Reconcile the profile's language_pref with the UI language once per user.
  // The column defaults to "en" (NOT NULL), so the server cannot tell "never
  // chose" apart from "explicitly chose English":
  //  - a non-"en" pref can only come from an explicit PATCH /language → it wins;
  //  - an "en" pref is treated as the default → keep the current UI language
  //    (the user's own pick cached in localStorage, else browser detection) and
  //    persist it upward.
  // The ref makes this a one-shot per signed-in user, so a failing PATCH (which
  // refreshes the user back to "en") cannot retrigger it in a loop.
  const languageSyncedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!user) {
      languageSyncedFor.current = null;
      return;
    }
    if (languageSyncedFor.current === user.id || !user.language_pref) return;
    languageSyncedFor.current = user.id;
    const uiLanguage = i18n.resolvedLanguage ?? i18n.language;
    if (user.language_pref === uiLanguage) return;
    if (user.language_pref !== "en") {
      void i18n.changeLanguage(user.language_pref);
    } else {
      void setLanguage(uiLanguage);
    }
  }, [user, setLanguage]);

  const value = useMemo(
    () => ({ user, loading, login, register, logout, refresh, setUnits, setLanguage }),
    [user, loading, login, register, logout, refresh, setUnits, setLanguage],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}

/** Like useAuth but returns null when outside AuthProvider (e.g. landing page). */
export function useAuthContext(): AuthContextValue | null {
  return useContext(AuthContext);
}
