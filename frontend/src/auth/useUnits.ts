import type { DistanceUnit } from "../types";
import { useAuth } from "./AuthContext";

/** Account units preference — defaults to metric when signed out / unset. */
export function useUnits(): DistanceUnit {
  const { user } = useAuth();
  return user?.units_pref === "imperial" ? "imperial" : "metric";
}
