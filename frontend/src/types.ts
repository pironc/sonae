export interface HazardZone {
  checkpoint_index: number;
  risk_factor: string;
  description: string;
}

export interface ThermalAssessment {
  peak_chill_c: number;
  exposure_risk: string;
}

export interface SafetyAssessment {
  safety_status: "CLEAR" | "WARNING" | "CRITICAL";
  hazard_zones: HazardZone[];
  thermal_assessment: ThermalAssessment;
}
