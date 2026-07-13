# Project Architecture Specification: Talos

This document serves as the complete technical handoff specification for the implementation of Project Talos. It contains the system architecture, data constraints, mathematical formulas, and pipeline workflows required to construct the initial engineering scaffolding.

---

## 1. Project Overview

Talos is a specialized mountain routing engine and spatio-temporal microclimate analyzer optimized for local execution on Apple Silicon (macOS, M3, 24GB RAM).

Instead of relying on regional city-level weather reports, which average atmospheric data across broad horizontal grids and flat altitudes, Talos maps a hiker's moving timeline to exact geographic coordinates and elevation coordinates ($X, Y, Z$). The system downsamples spatial arrays, fetches altitude-adjusted atmospheric metrics, and passes structured contexts to a Large Language Model (LLM) to perform deterministic safety dispatching and risk evaluations.

---

## 2. Technical Stack

* **Runtime Environment:** Python 3.10+ (FastAPI).
* **Geospatial Processing Engine:** `osmium-tool` for Extract-Transform-Load (ETL) pipelines.
* **Database Management System:** SQLite using its built-in `RTREE` virtual table module for localized spatial indexing (a lighter-weight substitute for the `SpatiaLite` extension, chosen to avoid bundling `libspatialite`/GEOS/PROJ native bindings across container architectures).
* **Mapping Interface:** React, TypeScript, and Mapbox GL JS (utilizing Digital Elevation Models for 3D terrain mesh rendering).
* **Primary Data Sources:** OpenStreetMap (OSM) regional extracts (Geofabrik) and the Open-Meteo API.
* **Inference Layer:** Provider-agnostic. A local model served via [Ollama](https://ollama.com) is the default (runs on the same machine, or on a separate box on the local network by pointing `OLLAMA_BASE_URL` at it). Anthropic Claude and OpenAI are supported as drop-in alternatives behind the same interface, selected via `LLM_PROVIDER`.

---

## 3. Data Pipeline Architecture

The application isolates execution into three independent, decoupled processing pipelines.

```text
+---------------------------------------------------------------------------------+
| 1. SPATIAL ETL ENGINE                                                           |
| Raw OSM Extract (.pbf) -> Osmium Filter Tool -> SQLite/SpatiaLite Spatial Index |
+---------------------------------------------------------------------------------+
                                       |
                                       v
+---------------------------------------------------------------------------------+
| 2. SPATIO-TEMPORAL VECTORIZATION ENGINE                                         |
| User Drawn Path (GeoJSON) -> Douglas-Peucker Downsampler -> Checkpoint Timeline  |
+---------------------------------------------------------------------------------+
                                       |
                                       v
+---------------------------------------------------------------------------------+
| 3. METEOROLOGICAL INTEGRATION & INFERENCE                                       |
| Checkpoint List + Elevation Params -> Open-Meteo API -> LLM Structured Output  |
+---------------------------------------------------------------------------------+

```

### Phase 1: Spatial ETL Engine

To respect OpenStreetMap's Acceptable Use Policy and eliminate runtime external network bottlenecks, the application relies on a pre-computed local spatial database.

* **Source Boundaries:** The initial Minimum Viable Product (MVP) operates on a bounding box covering the Pyrenees mountain range, yielding a raw track layer under 600MB.
* **Filtering Specification:** The ETL script strips out buildings, land boundaries, and high-tier transit networks, retaining only trails and local transit connections:
* Include Backcountry Tracks: `highway=path`, `highway=track`, `highway=footway`, `route=hiking`.
* Include Connecting Infrastructure: `highway=residential`, `highway=tertiary`, `highway=unclassified`.
* Exclude: `highway=motorway`, `highway=trunk`, `highway=primary`.


* **Resulting Index:** The filtered spatial geometry must fit within an 80MB SQLite database file running locally.

### Phase 2: Spatio-Temporal Vectorization Engine

When the frontend interface registers a user-drawn trajectory or an uploaded `.gpx` track, the backend translates the static coordinates into a moving timeline matrix.

* **Velocity Function:** The backend computes travel times along the elevation profile using distance and vertical accumulation.
* **Downsampling Pipeline:** Raw paths often contain thousands of coordinates, which triggers rate limiting when queried against external APIs. The backend must implement a path compression routine to select 10 to 15 critical topographic checkpoints while preserving elevation accuracy.

### Phase 3: Meteorological Integration & Inference

The application maps the downsampled checkpoints to high-resolution weather models.

* **Elevation Mapping:** For every checkpoint coordinate, the backend passes the exact localized terrain height directly into the API request using the `&elevation=` parameter. This overrides the default regional grid averaging.
* **Inversion Layer Analysis:** The code isolates the `cloud_cover_low` metric (tracking clouds from sea level up to 3,000 meters) and evaluates it against the checkpoint's height node to calculate fog exposure.
* **Context Serialization:** The compiled matrix is converted into a strict JSON context payload and evaluated by the inference layer.

---

## 4. Core Algorithms & Mathematical Logic

### Path Compression (Douglas-Peucker Algorithm)

The coordinate array is recursively simplified by calculating the perpendicular distance of intermediate points from a baseline vector. Intermediate points that fall below a specified distance threshold ($\epsilon$) are discarded, retaining only the dominant vector vertices along the mountain profile.

### Atmospheric Thermodynamic Adjustments

High-altitude temperature degradation is estimated by calculating localized atmospheric lapse rates. When parsing meteorological models, the target node temperature is calculated using the following thermodynamic baseline:

$$T_{\text{target}} = T_{\text{base}} - \left( \frac{6.5}{1000} \right) \cdot (H_{\text{target}} - H_{\text{base}})$$

Where $T$ is the temperature in degrees Celsius and $H$ is the absolute height elevation in meters.

---

## 5. Strict Data Structures

### Input Context Schema to LLM

The backend wraps all spatial, temporal, and atmospheric vectors into a rigid, non-nested matrix block to populate the system context:

```json
{
  "route_metadata": {
    "total_distance_km": 14.2,
    "elevation_gain_m": 1150
  },
  "timeline_checkpoints": [
    {
      "elapsed_hours": 0.0,
      "coordinate": [42.3812, 2.1145],
      "elevation_m": 1200,
      "metrics": {
        "temperature_c": 14.5,
        "wind_speed_kmh": 12,
        "low_cloud_fraction_pct": 10
      }
    },
    {
      "elapsed_hours": 3.5,
      "coordinate": [42.3956, 2.1312],
      "elevation_m": 2850,
      "metrics": {
        "temperature_c": 2.1,
        "wind_speed_kmh": 45,
        "low_cloud_fraction_pct": 95
      }
    }
  ]
}

```

### JSON Schema Output Enforcement

The model is strictly bounded via functional tool calling or Pydantic output schemas to return a predictable response framework, eliminating the need for unvalidated regular expressions or string splitting:

```json
{
  "type": "object",
  "properties": {
    "safety_status": {
      "type": "string",
      "enum": ["CLEAR", "WARNING", "CRITICAL"]
    },
    "hazard_zones": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "checkpoint_index": { "type": "integer" },
          "risk_factor": { "type": "string" },
          "description": { "type": "string" }
        },
        "required": ["checkpoint_index", "risk_factor", "description"]
      }
    },
    "thermal_assessment": {
      "type": "object",
      "properties": {
        "peak_chill_c": { "type": "number" },
        "exposure_risk": { "type": "string" }
      },
      "required": ["peak_chill_c", "exposure_risk"]
    }
  },
  "required": ["safety_status", "hazard_zones", "thermal_assessment"]
}

```

---

## 6. Development Directives for Initial Implementation

When constructing the repository layers:

1. **Prioritize Spatial Filtering Execution:** Write the initial shell or Python automation script using `osmium` to download the geographic region bounding box and output the trimmed SQLite target.
2. **Enforce Absolute State Isolation:** Keep the frontend rendering loops completely clean of data transformations. The UI should strictly consume the structured GeoJSON outputs generated by the server.
3. **Implement Fallback Loops:** Write standard JSON parsing retry logic on the server to catch open API network drops, ensuring that model parameters are preserved if a recovery re-call is triggered.