<p align="center">
  <img src="../assets/logo.svg" alt="Sonae Logo" width="216">
</p>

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
  <a href="../LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-blue?style=flat-square" alt="License"></a>
  <a href="https://github.com/pironc/sonae"><img src="https://img.shields.io/github/stars/pironc/sonae?style=flat-square" alt="Stars"></a>
  <a href="https://github.com/pironc/sonae/issues"><img src="https://img.shields.io/github/issues/pironc/sonae?style=flat-square&color=orange" alt="Issues"></a>
</p>

# Sonae

**La demo en línea está cerrada.** Aún puedes [ejecutar Sonae en tu ordenador](../README.md#local-development) con Docker.

Un planificador de rutas de montaña que mapea trayectos geográficos con métricas meteorológicas ajustadas por altitud utilizando estructuras de datos de LLM. Sonae procesa redes espaciales en bruto y las combina con rejillas atmosféricas de alta resolución para evaluar los microclimas a lo largo de la línea temporal de una ruta específica.

<p align="center">
  <img src="../assets/sonae.jpg" alt="Sonae — planificador de rutas de montaña" width="820">
  <br><sub>Map © MapTiler © OpenStreetMap contributors</sub>
</p>

## Características

* **Planificación Automática de Rutas:** Ajusta los waypoints de inicio/fin (y puntos de paso opcionales) a rutas moldeadas por tres preferencias — trazado directo, superficie y elevación — mediante un proveedor de rutas conectable (Valhalla por defecto, openrouteservice como alternativa), con cobertura global. Enfocado en senderismo (la interfaz fija senderismo; la API también acepta trail running). Una barra de detalles estilo Strava bajo el mapa muestra distancia, desnivel positivo/negativo y tiempo de movimiento estimado, en métrico o imperial. El perfil de elevación distingue sendero (punteado) de carretera (sólido) cuando hay atribución de superficie disponible.
* **Asistente de Chat Flotante:** Sonae vive en un panel de chat compacto en la esquina inferior derecha del mapa — ábrelo desde la burbuja de lanzamiento o el botón «Ask Sonae». Puedes planificar un viaje a partir de nombres de lugares antes de dibujar un trazado, o analizar una ruta ya en el mapa. Las respuestas aparecen palabra por palabra con un indicador animado de «Pensando…»; Enter envía, Shift+Enter añade una línea y los fallos muestran un error en lenguaje claro con un botón de Reintentar.
* **Planificación Conversacional de Viajes:** Elige los días del viaje en la tira de calendario y describe el acceso (coche / taxi), el estilo de pernocta y los horarios. Para viajes en coche, Sonae puede mostrar aproximaciones de conducción coloreadas hacia aparcamientos de montaña para que elijas. Para taxi / finales flexibles, descubre accesos a senderos desde OpenStreetMap (inicios de sendero, aparcamientos, refugios y corredores `route=hiking` mapeados) — no una lista de senderos codificada — y luego propone y mide un itinerario que prioriza el sendero. Cuando mencionas acampar en una ruta existente, Sonae coloca marcadores de campamento sugeridos (con horas estimadas de llegada) y desplaza el mapa hacia ellos.
* **Previsión Espacio-Temporal:** Evalúa las métricas meteorológicas — incluida una temperatura de «sensación térmica» por enfriamiento del viento — de forma dinámica a lo largo de una línea temporal en movimiento, anclada a las fechas reales planificadas de tu viaje en lugar de asumir que la caminata comienza en el momento en que preguntas.
* **Métricas Principales Ajustadas por Altitud:** Calcula los cambios locales de temperatura aplicando las tasas de disminución atmosférica directamente a los nodos de elevación exactos de la ruta.
* **Análisis de Capas Atmosféricas:** Extrae las fracciones de nubosidad de niveles bajo y medio para predecir inversiones de nubes, niebla en el sendero y ventanas de visibilidad.
* **Reducción de Muestreo Geométrico:** Implementa compresión de trayectos para optimizar las cargas de coordenadas espaciales y minimizar los límites de tasa de las API de terceros.
* **Cumplimiento de Carga Útil Estructurada:** Cada turno del chat está ligado a un esquema (`ChatTurn`): una narrativa conversacional más un título de ruta opcional, una evaluación de riesgos, waypoints propuestos y sugerencias de campamento que el modelo rellena según lo requiera la conversación.
* **Cuentas:** Inicio de sesión con correo/contraseña (Google opcional), pestaña Perfil para la identidad y Ajustes para contraseña y vincular/desvincular Google. Vincular Google adopta el correo verificado de Google como dirección de la cuenta; el cambio de correo (enlace de verificación) solo se permite cuando Google no está vinculado. Auth y diálogos de cuenta comparten el mismo patrón de validación: bordes rojos en los campos + un banner de error que aparece con morph encima de los campos (sin parpadeo del overlay; la contraseña se conserva si falla). El producto usa una navegación superior Map / Profile; el mapa sigue activo al cambiar de pestaña.

## Arquitectura del Sistema

La aplicación aísla el procesamiento de datos en etapas distintas y desacopladas:

```mermaid
flowchart TD
    %% Basemap & routing inputs
    MapTiler[MapTiler Outdoor v2] --> Map[Frontend MapLibre Map]
    Waypoints[Map Waypoints] -->|POST /api/route/plan| Router[Routing Provider: Valhalla / ORS]
    Router --> Route[Snapped Route Path]

    %% Analysis pipeline
    Route -->|Douglas-Peucker| Matrix[Spatio-Temporal Matrix]
    Meteo[Open-Meteo API] --> Matrix
    Matrix --> Context[Structured JSON Context]
    Context -->|LLM Inference| Render[Frontend UI Render]
```

### 1. Rutas Globales y Mapa Base
Tanto el mapa base como el motor de rutas son servicios de terceros alojados — no hay
ningún extracto de OSM local, construcción de grafo de rutas ni servidor de teselas que
ejecutar. El mapa base proviene de [MapTiler Cloud](https://www.maptiler.com/) (estilo
Outdoor v2, configurado en `frontend/src/mapConfig.ts`); las rutas pasan por un
`RoutingProvider` conectable (`backend/app/routing/`) — por defecto
[Valhalla](https://valhalla.github.io/valhalla/) a través de la instancia pública gratuita
de FOSSGIS (sin registro, con un límite de uso justo generoso), con
[openrouteservice](https://openrouteservice.org/) disponible como alternativa. Ambos
ofrecen cobertura planetaria completa sin necesidad de ejecutar tu propio grafo de rutas
de cientos de GB.

### 2. Vectorización Espacio-Temporal
Cuando se genera una ruta en la interfaz, el backend calcula los tiempos de viaje estimados a lo largo del perfil de elevación. La matriz de coordenadas en bruto se reduce por muestreo para comprimir miles de coordenadas en una secuencia altamente eficiente de puntos de control topográficos críticos.

### 3. Agregación Meteorológica
El backend consulta datos atmosféricos localizados para cada punto de control utilizando su valor de elevación preciso. Este paso aísla:
* La temperatura a nivel del suelo ajustada a la altura del terreno específico.
* La cobertura de nubes de nivel bajo (de 0 a 3.000 metros) para identificar niebla en los valles y nubes en las crestas.
* Las ráfagas de viento a 10 metros para evaluar la seguridad en crestas expuestas.

---

## Estructuras de Datos

### Respuesta del Plan de Ruta (`POST /api/route/plan`)
El enrutamiento automático devuelve una línea GeoJSON para el mapa más un trazado `[lat, lon]` listo para el análisis:

```json
{
  "geometry": { "type": "Feature", "geometry": { "type": "LineString", "coordinates": [[-0.11, 42.69], [0.12, 42.82]] } },
  "path": [[42.69, -0.11], [42.82, 0.12]],
  "distance_km": 14.2,
  "duration_hours": 3.5,
  "elevation_gain_m": 743.0,
  "elevation_loss_m": 733.0,
  "waypoints": [[42.69, -0.11], [42.82, 0.12]],
  "waypoint_path_indices": [0, 155]
}
```

El desnivel positivo/negativo es de mejor esfuerzo (un único muestreo por lotes de la
elevación de la ruta con Open-Meteo) y vuelve como `null` si esa consulta falla — el
enrutamiento en sí nunca depende de ello. `waypoints`/`waypoint_path_indices` son las
entradas ajustadas al trazado devuelto junto con sus índices de segmento, que el frontend
usa para colocar marcadores y para deshacer waypoints finales sin recálculo. Consulta
`HANDOFF.MD` para el contrato completo.

### Carga Útil de Entrada al Modelo de Inferencia
El pipeline estructura los datos espaciales y meteorológicos en bruto en una matriz temporal uniforme antes de pasarla a la capa de evaluación:

```json
{
  "route_metadata": {
    "total_distance_km": 14.2,
    "elevation_gain_m": 1150,
    "elevation_loss_m": 420
  },
  "timeline_checkpoints": [
    {
      "elapsed_hours": 0.0,
      "coordinate": [42.3812, 2.1145],
      "elevation_m": 1200,
      "metrics": {
        "temperature_c": 14.5,
        "feels_like_c": 14.5,
        "wind_speed_kmh": 12,
        "low_cloud_fraction_pct": 10,
        "precipitation_probability_pct": 5
      }
    },
    {
      "elapsed_hours": 3.5,
      "coordinate": [42.3956, 2.1312],
      "elevation_m": 2850,
      "metrics": {
        "temperature_c": 2.1,
        "feels_like_c": -4.8,
        "wind_speed_kmh": 45,
        "low_cloud_fraction_pct": 95,
        "precipitation_probability_pct": 40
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

Los pasos actualizados están en el [README en inglés](../README.md#local-development).

## Despliegue con un clic (recomendado)

Todo el stack (frontend, backend, Postgres para cuentas/sesiones, LLM local) está
empaquetado en Docker Compose — no se necesita instalar Python/Node localmente. Las
teselas del mapa y el enrutamiento son servicios alojados (MapTiler, Valhalla), así que
no hay ningún extracto de OSM que descargar ni grafo de rutas que construir.

**Requisitos previos:** [Docker](https://docs.docker.com/get-docker/) con Compose v2
(incluido en las versiones recientes de Docker Desktop / Docker Engine).

```Bash
git clone https://github.com/pironc/sonae.git
cd sonae
docker compose up --build
```

La primera ejecución crea `.env` a partir de `.env.example` y se detiene para que puedas
añadir una [clave de API de MapTiler](https://cloud.maptiler.com/account/keys/) (gratuita,
sin datos de pago) — ese es el único valor obligatorio. El enrutamiento usa por defecto la
instancia pública gratuita de Valhalla (sin registro) y el análisis de riesgos usa por
defecto un modelo local de Ollama, así que todo lo demás ya tiene un valor por defecto
funcional. Ejecuta `docker compose up --build` de nuevo para iniciar el stack.

Abre [http://localhost:8080](http://localhost:8080) cuando esté listo (o
[http://app.sonae.localhost:8080](http://app.sonae.localhost:8080) con `./dev.sh` cuando
uses cookies compartidas / Google OAuth — consulta `COOKIE_DOMAIN` en `.env.example`). El
primer inicio descarga un modelo LLM local (varios GB) — ese es el único paso lento. Las
siguientes ejecuciones reutilizan el modelo en caché y arrancan en segundos.

**Las ediciones no son en vivo en este modo.** `docker compose up --build` compila el backend y un
frontend estático en imágenes, así que los cambios de código solo aparecen tras otro
`--build`. Para el trabajo diario usa recarga en caliente en su lugar:

```Bash
./dev.sh
# same as: docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

Eso monta el código fuente y ejecuta uvicorn `--reload` + Vite — guarda un archivo y los
contenedores lo recogen. Sigue usando `docker compose up --build` para la compilación de producción con
nginx.

Tanto el mapa base (MapTiler) como el enrutamiento (Valhalla/ORS) tienen **cobertura
global** — puedes planificar una ruta en cualquier lugar de la Tierra, no solo en una
región preconfigurada. La contrapartida es que ambos son servicios de terceros en lugar de
infraestructura autoalojada ilimitada (autoalojar el enrutamiento global requiere un
servidor de más de 64-128 GB de RAM solo para la construcción única del grafo) — aunque el
límite de uso justo de Valhalla (100 llamadas/seg) es lo bastante generoso como para que
esto rara vez importe en la práctica.

Por defecto, el análisis de riesgos se ejecuta en un modelo local pequeño a través de un
contenedor [Ollama](https://ollama.com) incluido — nada sale de tu máquina y no se
necesita ninguna clave de API. Para usar Anthropic, OpenAI o Gemini en su lugar, o apuntar
a un modelo más grande que se ejecute en otra parte de tu red, edita `.env` (consulta los
comentarios en `.env.example`) y vuelve a ejecutar `docker compose up --build`.

Comando manual equivalente (lo que ejecuta `docker compose up --build`):

```Bash
docker compose up --build
```

### Variables de entorno

Consulta `.env.example` para la lista completa. Las esenciales:

| Variable | Propósito |
| --- | --- |
| `MAPTILER_API_KEY` | Mapa base de MapTiler (obligatorio). Se incrusta en el frontend en tiempo de compilación como `VITE_MAPTILER_API_KEY`. |
| `ROUTING_PROVIDER` | `valhalla` (por defecto, instancia pública gratuita, sin registro) o `ors`. |
| `ORS_API_KEY` | Solo se usa cuando `ROUTING_PROVIDER=ors`. Registro gratuito, sin datos de pago. |
| `LLM_PROVIDER` | `ollama` (por defecto), `anthropic`, `openai` o `gemini`. |
| `ORS_BASE_URL` | Solo al apuntar a una instancia de ORS diferente (p. ej. autoalojada) en lugar de la API alojada. |
| `COOKIE_DOMAIN` / `COOKIE_SECURE` | Ámbito de la cookie de sesión. Usa `.sonae.localhost` con `./dev.sh` para compartir el login entre la landing y `app.*`. |
| `GOOGLE_CLIENT_ID` / `SECRET` / `REDIRECT_URI` | Inicio de sesión opcional con Google. Déjalos en blanco para desactivar (el botón de inicio de sesión sigue visible pero responde 503; el control «Conectar» de la cuenta muestra «Unavailable»). La redirección debe coincidir exactamente con Google Console (localhost para http local). |
| `APP_BASE_URL` | Origen público de la app para enlaces de cambio de correo (`/verify-email`). Con `./dev.sh` usa `http://app.sonae.localhost:8080`. Si no está definido, toma el origen de `GOOGLE_REDIRECT_URI`. |
| `SMTP_*` / `BREVO_API_KEY` | SMTP opcional de Brevo (u otro) para la confirmación de cambio de correo. Si no está configurado o el envío falla, el backend **registra el enlace** en el log — válido para desarrollo local. |

### Solución de problemas

**La planificación de rutas falla con 429 (usando ORS)**

Has alcanzado el límite de tasa del nivel gratuito de la API alojada de ORS (40
solicitudes/min, compartidas entre todos los visitantes). Cambia `ROUTING_PROVIDER` de
nuevo a `valhalla` (el valor por defecto — su límite de uso justo es ~150 veces más
generoso) o mejora tu plan en el panel de ORS.

**La planificación de rutas falla con 401/403 (usando ORS)**

`ORS_API_KEY` falta o no es válida. Consigue una clave gratuita en
[openrouteservice.org](https://openrouteservice.org/dev/#/signup), configúrala en `.env`
y luego `docker compose up -d backend` (no hace falta recompilar — se lee en tiempo de
ejecución, no se incrusta en una imagen).

**El mapa muestra teselas en blanco**

Configura `MAPTILER_API_KEY` en `.env` y luego recompila la imagen del frontend para que
la clave quede incrustada: `docker compose up --build frontend` (o recompila todo el
stack).

## Configuración manual / desarrollo local

También se admite ejecutar las piezas de forma nativa (sin Docker), por ejemplo para
iterar sobre el código del backend o del frontend con recarga en caliente.

### Requisitos previos
- **Entorno macOS o Linux** (optimizado para Apple Silicon)
- **Python 3.11+** para el backend, **Node.js v20+** para el frontend
- **[Ollama](https://ollama.com)** instalado localmente (o una clave de API de Anthropic / OpenAI / Gemini)
- **Postgres** (con PostGIS) si no usas el servicio `db` de Compose — necesario para cuentas/sesiones

### Clonar el repositorio:

```Bash
git clone https://github.com/pironc/sonae.git
cd sonae
```

### Backend:

```Bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp ../.env.example .env  # la configuración carga ./.env relativo a backend/, así que cópialo aquí
# ¿Ejecutas Ollama de forma nativa (sin Docker)? El OLLAMA_BASE_URL por defecto apunta al
# hostname del servicio Docker `ollama`, que aquí no se resuelve — configúralo a localhost:
echo "OLLAMA_BASE_URL=http://localhost:11434" >> .env
uvicorn app.main:app --reload
```

### Frontend:

```Bash
cd frontend
npm install
echo "VITE_MAPTILER_API_KEY=your-key" > .env.local  # gitignored; read by Vite
npm run dev
```

Las teselas del mapa las sirve [MapTiler](https://www.maptiler.com/) (estilo Outdoor v2).
Consigue una clave de API gratuita en https://cloud.maptiler.com/account/keys/. (La
compilación de Docker toma la misma clave del `.env` raíz como `MAPTILER_API_KEY` en su
lugar; el servidor de desarrollo de Vite solo lee `frontend/.env.local` o una variable de
entorno en línea.)

El enrutamiento usa por defecto la instancia pública gratuita de
[Valhalla](https://valhalla.github.io/valhalla/) — sin registro ni clave. Establece
`ROUTING_PROVIDER=ors` más `ORS_API_KEY` (registro gratuito en
https://openrouteservice.org/dev/#/signup) para usar openrouteservice en su lugar. No se
necesitan datos de rutas locales ni construcción de grafo en ningún caso.

## Diseño frontend (contribuidores)

El lenguaje visual y **botones / morphs / errores de formulario / modales** están
documentados para agentes y humanos en
[`.claude/skills/sonae-design/SKILL.md`](../.claude/skills/sonae-design/SKILL.md)
(tokens, jerarquía de botones, cómo aparece cada morph, `AuthField` /
`FormErrorBanner` / `WipeCopy`, overlays de confirmación). Esa carpeta es el hogar
del sistema de diseño — mantenla bajo `.claude/skills/` para que las herramientas
puedan cargarla como skill; no dupliques una segunda raíz de diseño en la raíz del
repo. El contexto de ingeniería de la misma UI vive en `CLAUDE.md`.

## Licencia

Sonae se distribuye bajo la [PolyForm Noncommercial License 1.0.0](../LICENSE).
Puedes usarlo, modificarlo y desplegarlo con fines personales y no comerciales.
El uso comercial — incluida la venta del software o su oferta como producto o
servicio de pago — no está permitido bajo esta licencia.
