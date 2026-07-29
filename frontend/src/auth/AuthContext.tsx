import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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
  register: (email: string, password: string, displayName?: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  /** Persist distance/elevation units on the profile (Settings). */
  setUnits: (units: DistanceUnit) => Promise<void>;
  /** Persist display language on the profile. */
  setLanguage: (lang: string) => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  // Sync language from server profile → i18n on initial load & refresh.
  // If server has no preference but browser detected one, persist it upward.
  useEffect(() => {
    if (user?.language_pref && user.language_pref !== i18n.language) {
      void i18n.changeLanguage(user.language_pref);
    } else if (user && user.language_pref === "en" && i18n.language !== "en") {
      // User has default "en" on server but browser chose something else.
      // Persist the browser-detected language to the profile (one-time sync).
      void setLanguage(i18n.language);
    }
  }, [user?.language_pref]);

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

  const register = useCallback(
    async (email: string, password: string, displayName?: string) => {
      setUser(await apiRegister(email, password, displayName));
    },
    [],
  );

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
