<p align="center">
  <img src="assets/logo.svg" alt="Talos Logo" width="216">
</p>

<p align="center">
  <strong>A mountain route planner mapping trail geometries to high-resolution microclimates.</strong>
</p>

<p align="center">
  <a href="README.md">English</a> •
  <a href="docs/README.es.md">Spanish</a> •
  <a href="docs/README.zh.md">简体中文</a> •
  <a href="docs/README.ru.md">Русский</a> •
  <a href="docs/README.fr.md">Français</a>
</p>

<p align="center">
  <a href="https://github.com/pironc/talos/blob/main/LICENSE"><img src="https://img.shields.io/github/license/pironc/talos?style=flat-square&color=blue" alt="License"></a>
  <a href="https://github.com/pironc/talos/stargazers"><img src="https://img.shields.io/github/stars/pironc/talos?style=flat-square" alt="Stars"></a>
  <a href="https://github.com/pironc/talos/issues"><img src="https://img.shields.io/github/issues/pironc/talos?style=flat-square&color=orange" alt="Issues"></a>
</p>

# Talos

A mountain route planner that maps geographic trail paths to altitude-adjusted weather metrics using LLM data structures. Talos processes raw spatial networks and pairs them with high-resolution atmospheric grids to evaluate microclimates along a specific route timeline.

## Features

* **Spatio-Temporal Forecasting:** Evaluates weather metrics dynamically along a moving timeline rather than relying on a static, single-location daily forecast.
* **Altitude-Adjusted Core Metrics:** Calculates local temperature shifts by applying atmospheric lapse rates directly to the route's exact elevation nodes.
* **Atmospheric Layer Parsing:** Extracts low-level and mid-level cloud fractions to predict cloud inversion levels, trail fog, and visibility windows.
* **Geometric Downsampling:** Implements path compression to optimize spatial coordinate payloads and minimize third-party API rate limits.
* **Structured Payload Enforcement:** Uses rigid JSON schema boundaries to ensure reliable AI hazard analysis without frontend application crashes.

## System Architecture

The application isolates data processing into three distinct, decoupled stages:

```mermaid
flowchart TD
    %% Stage 1: Inputs & Extraction
    OSM[OSM Country Data] -->|ETL / Osmium Filter| DB[(Local SQLite / SpatiaLite)]
    Path[Frontend Map Path] -->|Douglas-Peucker| Matrix[Spatio-Temporal Matrix]
    Meteo[Open-Meteo API Elevated]

    %% Stage 2: Convergence
    DB --> Context[Structured JSON Context]
    Matrix --> Context
    Meteo --> Context

    %% Stage 3: Inference & Output
    Context -->|LLM Inference| Render[Frontend UI Render]
```

### 1. Spatial Network Extraction
The pipeline processes large-scale OpenStreetMap data extracts using command-line filters. It strips out heavy urban features while retaining essential backcountry infrastructure:
* Trails, paths, and tracks (`highway=path`, `highway=track`).
* Local, rural, and residential connecting roads to preserve route continuity from transit points.

### 2. Spatio-Temporal Vectorization
When a path is generated on the interface, the backend calculates estimated travel times across the elevation profile. The raw coordinate array is downsampled to compress thousands of coordinates into a highly efficient sequence of critical topographic checkpoints.

### 3. Meteorological Aggregation
The backend queries localized atmospheric data for each checkpoint using its precise elevation value. This step isolates:
* Ground-level temperature adjusted to the specific terrain height.
* Low-level cloud cover (0 to 3,000 meters) to identify valley fog and ridge-line whiteouts.
* Wind gusts at 10 meters to evaluate exposed ridge safety.

---

## Data Structures

### Input Payload to Inference Model
The pipeline structures the raw spatial and meteorological data into a uniform temporal matrix before passing it to the evaluation layer:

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

### Expected Structured Output
The model is constrained to return a predictable JSON schema that the frontend application can parse natively without specialized string manipulation:

```json
{
  "safety_status": "WARNING",
  "hazard_zones": [
    {
      "checkpoint_index": 1,
      "risk_factor": "SEVERE_WHITEOUT",
      "description": "Trail segment intersects directly with a dense low cloud deck at 2,850m. High risk of immediate spatial disorientation."
    }
  ],
  "thermal_assessment": {
    "peak_chill_c": -4.5,
    "exposure_risk": "MODERATE"
  }
}
```

# Getting Started

## Prerequisites
- **macOS or Linux environment** (Optimized for Apple Silicon)
- **Node.js v18+** or **Python 3.10+**
- **osmium-tool** for spatial data pre-processing

## Installation

### Clone the repository:

```Bash
git clone [https://github.com/pironc/talos.git](https://github.com/pironc/talos.git)
cd talos
```

### Initialize dependencies:

```Bash
npm install
```

### Configure environment variables:

```Bash
cp .env.example .env
```