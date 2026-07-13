import type { SafetyAssessment } from "./types";

export async function analyzeRoute(path: [number, number][]): Promise<SafetyAssessment> {
  const response = await fetch("/api/route/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Route analysis failed (${response.status}): ${detail}`);
  }

  return response.json();
}
