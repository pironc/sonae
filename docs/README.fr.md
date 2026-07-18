<p align="center">
  <img src="../assets/logo.svg" alt="Talos Logo" width="216">
</p>

<h1 align="center">Talos</h1>

<p align="center">
  <strong>Un planificateur d'itinéraires de montagne qui associe la géométrie des sentiers à des microclimats haute résolution.</strong>
</p>

<p align="center">
  <a href="../README.md">English</a> •
  <a href="README.es.md">Spanish</a> •
  <a href="README.zh.md">简体中文</a> •
  <a href="README.ru.md">Русский</a> •
  <a href="README.fr.md">Français</a>
</p>

<p align="center">
  <a href="https://github.com/pironc/talos/blob/main/LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-blue?style=flat-square" alt="License"></a>
  <a href="https://github.com/pironc/talos/stargazers"><img src="https://img.shields.io/github/stars/pironc/talos?style=flat-square" alt="Stars"></a>
  <a href="https://github.com/pironc/talos/issues"><img src="https://img.shields.io/github/issues/pironc/talos?style=flat-square&color=orange" alt="Issues"></a>
</p>

# Talos

Un planificateur d'itinéraires de montagne qui associe les tracés géographiques des sentiers à des mesures météorologiques ajustées en fonction de l'altitude, à l'aide de structures de données LLM. Talos traite des réseaux spatiaux bruts et les associe à des grilles atmosphériques haute résolution afin d'évaluer les microclimats tout au long de la ligne temporelle d'un itinéraire donné.

## Fonctionnalités

* **Prévision spatio-temporelle :** Évalue dynamiquement les mesures météorologiques le long d'une ligne temporelle mobile, plutôt que de s'appuyer sur une prévision quotidienne statique pour un seul emplacement.
* **Mesures principales ajustées en altitude :** Calcule les variations locales de température en appliquant directement les taux de gradient atmosphérique aux nœuds d'altitude exacts de l'itinéraire.
* **Analyse des couches atmosphériques :** Extrait les fractions de nébulosité des niveaux bas et moyen afin de prédire les inversions de nuages, le brouillard sur les sentiers et les fenêtres de visibilité.
* **Sous-échantillonnage géométrique :** Met en œuvre une compression des tracés afin d'optimiser les charges utiles de coordonnées spatiales et de minimiser les limites de débit des API tierces.
* **Application stricte du schéma de charge utile :** Utilise des limites de schéma JSON rigides pour garantir une analyse fiable des risques par IA, sans provoquer de plantage de l'application frontend.

## Architecture du système

L'application isole le traitement des données en trois étapes distinctes et découplées :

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

### 1. Extraction du réseau spatial
Le pipeline traite des extraits de données OpenStreetMap à grande échelle à l'aide de filtres en ligne de commande. Il supprime les éléments urbains lourds tout en conservant l'infrastructure essentielle en arrière-pays :
* Sentiers, chemins et pistes (`highway=path`, `highway=track`).
* Routes locales, rurales et résidentielles de connexion afin de préserver la continuité de l'itinéraire depuis les points de transit.

### 2. Vectorisation spatio-temporelle
Lorsqu'un tracé est généré sur l'interface, le backend calcule les temps de trajet estimés le long du profil d'altitude. Le tableau de coordonnées brutes est sous-échantillonné afin de compresser des milliers de coordonnées en une séquence hautement efficace de points de contrôle topographiques critiques.

### 3. Agrégation météorologique
Le backend interroge des données atmosphériques localisées pour chaque point de contrôle en utilisant sa valeur d'altitude précise. Cette étape isole :
* La température au sol ajustée à la hauteur spécifique du terrain.
* La couverture nuageuse de niveau bas (0 à 3 000 mètres) afin d'identifier le brouillard de vallée et les whiteouts de crête.
* Les rafales de vent à 10 mètres afin d'évaluer la sécurité des crêtes exposées.

---

## Structures de données

### Charge utile d'entrée du modèle d'inférence
Le pipeline structure les données spatiales et météorologiques brutes en une matrice temporelle uniforme avant de les transmettre à la couche d'évaluation :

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

### Sortie structurée attendue
Le modèle est contraint de renvoyer un schéma JSON prévisible que l'application frontend peut analyser nativement, sans manipulation de chaînes spécialisée :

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

# Pour commencer

## Déploiement en un clic (recommandé)

L'ensemble de la pile (frontend, backend, LLM local et pipeline de données OSM) est
intégré à Docker Compose — aucune installation locale de Python/Node/osmium n'est requise.

**Prérequis :** [Docker](https://docs.docker.com/get-docker/) avec Compose v2 (inclus
dans les versions récentes de Docker Desktop / Docker Engine).

```Bash
git clone https://github.com/pironc/talos.git
cd talos
./deploy.sh
```

La première exécution crée `.env` à partir de `.env.example` puis s'arrête afin que vous
puissiez renseigner un [jeton d'accès Mapbox](https://account.mapbox.com/access-tokens/)
(gratuit) — tout le reste dispose déjà d'une valeur par défaut fonctionnelle. Relancez
`./deploy.sh` pour démarrer la pile.

Ouvrez [http://localhost:8080](http://localhost:8080) une fois lancé. Le premier
démarrage est lent : il télécharge un extrait OSM des Pyrénées et récupère un modèle LLM
local (plusieurs Go) dans des volumes Docker nommés ; les exécutions suivantes les
réutilisent et démarrent en quelques secondes.

Par défaut, l'analyse des risques s'exécute sur un petit modèle local via un conteneur
[Ollama](https://ollama.com) intégré — rien ne quitte votre machine et aucune clé d'API
n'est nécessaire. Pour utiliser Anthropic ou OpenAI à la place, ou pointer vers un modèle
plus volumineux hébergé ailleurs sur votre réseau, modifiez `.env` (voir les commentaires
dans `.env.example`) puis relancez `docker compose up --build`.

Commande manuelle équivalente (celle exécutée par `deploy.sh`) :

```Bash
docker compose up --build
```

## Configuration manuelle / développement local

Il est également possible d'exécuter les composants nativement (sans Docker), par
exemple pour itérer sur le code du backend ou du frontend avec rechargement à chaud.

### Prérequis
- **Environnement macOS ou Linux** (optimisé pour Apple Silicon)
- **Python 3.11+** pour le backend, **Node.js v20+** pour le frontend
- **osmium-tool** pour le prétraitement des données spatiales
- **[Ollama](https://ollama.com)** installé localement (ou une clé d'API Anthropic/OpenAI)

### Cloner le dépôt :

```Bash
git clone https://github.com/pironc/talos.git
cd talos
```

### Backend :

```Bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp ../.env.example ../.env  # à modifier si nécessaire
uvicorn app.main:app --reload
```

### Frontend :

```Bash
cd frontend
npm install
VITE_MAPBOX_TOKEN=votre-jeton npm run dev
```

### Données de sentiers OSM :

```Bash
python3 scripts/fetch_osm_extract.py
```

## Licence

Talos est sous [PolyForm Noncommercial License 1.0.0](../LICENSE).
Vous pouvez l’utiliser, le modifier et le déployer à des fins personnelles et
non commerciales. L’usage commercial — y compris la vente du logiciel ou son
offre comme produit ou service payant — n’est pas autorisé par cette licence.
