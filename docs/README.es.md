<p align="center">
  <img src="../assets/logo.svg" alt="Talos Logo" width="600">
</p>

<h1 align="center">Talos</h1>

<p align="center">
  <strong>Un planificador de rutas de montaña que mapea la geometría de senderos con microclimas de alta resolución.</strong>
</p>

<p align="center">
  <a href="../README.md">English</a> •
  <a href="README.es.md">Spanish</a> •
  <a href="README.zh.md">简体中文</a> •
  <a href="README.ru.md">Русский</a> •
  <a href="README.fr.md">Français</a>
</p>

<p align="center">
  <a href="https://github.com/pironc/talos/blob/main/LICENSE"><img src="https://img.shields.io/github/license/pironc/talos?style=flat-square&color=blue" alt="License"></a>
  <a href="https://github.com/pironc/talos/stargazers"><img src="https://img.shields.io/github/stars/pironc/talos?style=flat-square" alt="Stars"></a>
  <a href="https://github.com/pironc/talos/issues"><img src="https://img.shields.io/github/issues/pironc/talos?style=flat-square&color=orange" alt="Issues"></a>
</p>

# Talos

Un planificador de rutas de montaña que mapea trayectos geográficos con métricas meteorológicas ajustadas por altitud utilizando estructuras de datos de LLM. Talos procesa redes espaciales en bruto y las combina con rejillas atmosféricas de alta resolución para evaluar los microclimas a lo largo de la línea temporal de una ruta específica.

## Características

* **Previsión Espacio-Temporal:** Evalúa las métricas meteorológicas de forma dinámica a lo largo de una línea temporal en movimiento, en lugar de depender de una previsión diaria estática de una única ubicación.
* **Métricas Principales Ajustadas por Altitud:** Calcula los cambios locales de temperatura aplicando las tasas de disminución atmosférica directamente a los nodos de elevación exactos de la ruta.
* **Análisis de Capas Atmosféricas:** Extrae las fracciones de nubosidad de niveles bajo y medio para predecir inversiones de nubes, niebla en el sendero y ventanas de visibilidad.
* **Reducción de Muestreo Geométrico:** Implementa compresión de trayectos para optimizar las cargas de coordenadas espaciales y minimizar los límites de tasa de las API de terceros.
* **Cumplimiento de Carga Útil Estructurada:** Utiliza límites rígidos de esquema JSON para garantizar un análisis de riesgos fiable mediante IA sin provocar fallos en la aplicación frontend.

## Arquitectura del Sistema

La aplicación aísla el procesamiento de datos en tres etapas distintas y desacopladas:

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

### 1. Extracción de la Red Espacial
El pipeline procesa extractos de datos de OpenStreetMap a gran escala utilizando filtros de línea de comandos. Elimina las características urbanas pesadas conservando la infraestructura esencial de montaña:
* Senderos, caminos y pistas (`highway=path`, `highway=track`).
* Carreteras locales, rurales y residenciales de conexión para preservar la continuidad de la ruta desde los puntos de tránsito.

### 2. Vectorización Espacio-Temporal
Cuando se genera una ruta en la interfaz, el backend calcula los tiempos de viaje estimados a lo largo del perfil de elevación. La matriz de coordenadas en bruto se reduce por muestreo para comprimir miles de coordenadas en una secuencia altamente eficiente de puntos de control topográficos críticos.

### 3. Agregación Meteorológica
El backend consulta datos atmosféricos localizados para cada punto de control utilizando su valor de elevación preciso. Este paso aísla:
* La temperatura a nivel del suelo ajustada a la altura del terreno específico.
* La cobertura de nubes de nivel bajo (de 0 a 3.000 metros) para identificar niebla en los valles y nubes en las crestas.
* Las ráfagas de viento a 10 metros para evaluar la seguridad en crestas expuestas.

---

## Estructuras de Datos

### Carga Útil de Entrada al Modelo de Inferencia
El pipeline estructura los datos espaciales y meteorológicos en bruto en una matriz temporal uniforme antes de pasarla a la capa de evaluación:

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

### Salida Estructurada Esperada
El modelo está restringido a devolver un esquema JSON predecible que la aplicación frontend puede analizar de forma nativa sin manipulación de cadenas especializada:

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

# Primeros Pasos

## Requisitos Previos
- **Entorno macOS o Linux** (optimizado para Apple Silicon)
- **Node.js v18+** o **Python 3.10+**
- **osmium-tool** para el preprocesamiento de datos espaciales

## Instalación

### Clonar el repositorio:

```Bash
git clone [https://github.com/pironc/talos.git](https://github.com/pironc/talos.git)
cd talos
```

### Inicializar dependencias:

```Bash
npm install
```

### Configurar las variables de entorno:

```Bash
cp .env.example .env
```
