<p align="center">
  <img src="../assets/logo.svg" alt="Sonae Logo" width="216">
</p>

<p align="center">
  <strong>Un planificateur d'itinéraires de montagne qui met en correspondance la géométrie des sentiers avec des microclimats haute résolution.</strong>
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

**La démo en ligne est fermée.** Vous pouvez toujours [lancer Sonae sur votre ordinateur](../README.md#local-development) avec Docker.

Un planificateur d'itinéraires de montagne qui met en correspondance des tracés géographiques avec des métriques météorologiques ajustées à l'altitude à l'aide de structures de données de LLM. Sonae traite des réseaux spatiaux bruts et les associe à des grilles atmosphériques haute résolution pour évaluer les microclimats le long de la chronologie d'un itinéraire précis.

<p align="center">
  <img src="../assets/sonae.jpg" alt="Sonae — planificateur d'itinéraires de montagne" width="820">
  <br><sub>Map © MapTiler © OpenStreetMap contributors</sub>
</p>

## Fonctionnalités

* **Planification automatique d'itinéraires :** Aligne les waypoints de départ/arrivée (et les points intermédiaires optionnels) sur des itinéraires façonnés par trois préférences — directivité du tracé, surface et dénivelé — via un fournisseur de routage enfichable (Valhalla par défaut, openrouteservice en alternative), avec une couverture mondiale. Axé sur la randonnée (l'interface fixe la randonnée ; l'API accepte aussi le trail running). Une barre de détails façon Strava sous la carte affiche la distance, le dénivelé positif/négatif et le temps de marche estimé, en métrique ou impérial. Le profil altimétrique distingue le sentier (pointillé) de la route (plein) lorsque l'attribution de surface est disponible.
* **Assistant de chat flottant :** Sonae vit dans un panneau de chat compact en bas à droite de la carte — ouvrez-le depuis la bulle de lancement ou le bouton « Ask Sonae ». Vous pouvez planifier une sortie à partir de noms de lieux avant de tracer un chemin, ou analyser un itinéraire déjà sur la carte. Les réponses s'affichent mot à mot avec un indicateur animé « Réflexion… » ; Entrée envoie, Maj+Entrée ajoute une ligne, et les échecs affichent une erreur en langage clair avec un bouton Réessayer en un clic.
* **Planification conversationnelle de sorties :** Choisissez les jours de la sortie sur la bande calendaire et décrivez l'accès (voiture / taxi), le mode de nuitée et les horaires. Pour les sorties en voiture, Sonae peut afficher des approches routières colorées vers des parkings de montagne à choisir. Pour les taxis / fins flexibles, il découvre les accès aux sentiers depuis OpenStreetMap (départs de sentier, parkings, refuges et corridors `route=hiking` cartographiés) — pas une liste de sentiers codée en dur — puis propose et mesure un itinéraire privilégiant le sentier. Lorsque vous mentionnez le bivouac sur un itinéraire existant, Sonae place des marqueurs de campement suggérés (avec heures d'arrivée estimées) et déplace la carte vers eux.
* **Prévision spatio-temporelle :** Évalue les métriques météorologiques — dont une température de « ressenti » par refroidissement éolien — de manière dynamique le long d'une chronologie en mouvement, ancrée aux dates réelles prévues de votre sortie plutôt que de supposer que la randonnée commence au moment où vous posez la question.
* **Métriques de base ajustées à l'altitude :** Calcule les variations locales de température en appliquant les gradients thermiques atmosphériques directement aux nœuds d'élévation exacts de l'itinéraire.
* **Analyse des couches atmosphériques :** Extrait les fractions de nuages de niveaux bas et moyen pour prédire les inversions nuageuses, le brouillard sur le sentier et les fenêtres de visibilité.
* **Sous-échantillonnage géométrique :** Met en œuvre une compression de tracé pour optimiser les charges utiles de coordonnées spatiales et minimiser les limites de débit des API tierces.
* **Application d'une charge utile structurée :** Chaque tour de chat est lié à un schéma (`ChatTurn`) : un récit conversationnel plus un titre d'itinéraire optionnel, une évaluation des dangers, des waypoints proposés et des suggestions de campement que le modèle remplit selon les besoins de la conversation.
* **Comptes :** Connexion e-mail/mot de passe (Google optionnel), onglet Profil pour l'identité et Paramètres pour le mot de passe et la liaison/déliaison Google. Lier Google adopte l'e-mail vérifié Google comme adresse du compte ; le changement d'e-mail (lien de vérification) n'est autorisé que lorsque Google n'est pas lié. Auth et dialogues de compte partagent le même motif de validation : bordures rouges des champs + un bandeau d'erreur qui apparaît en morph au-dessus des champs (pas de clignotement de l'overlay ; le mot de passe est conservé en cas d'échec). Le produit utilise une navigation supérieure Map / Profile ; la carte reste active lors du changement d'onglet.

## Architecture du système

L'application isole le traitement des données en étapes distinctes et découplées :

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

### 1. Routage mondial et fond de carte
Le fond de carte comme le moteur de routage sont des services tiers hébergés — il n'y a
aucun extrait OSM local, aucune construction de graphe de routage ni serveur de tuiles à
faire tourner. Le fond de carte provient de [MapTiler Cloud](https://www.maptiler.com/)
(style Outdoor v2, configuré dans `frontend/src/mapConfig.ts`) ; le routage passe par un
`RoutingProvider` enfichable (`backend/app/routing/`) — par défaut
[Valhalla](https://valhalla.github.io/valhalla/) via l'instance publique gratuite de
FOSSGIS (sans inscription, avec une limite d'usage équitable généreuse), avec
[openrouteservice](https://openrouteservice.org/) disponible en alternative. Les deux
offrent une couverture planétaire complète sans faire tourner votre propre graphe de
routage de plusieurs centaines de Go.

### 2. Vectorisation spatio-temporelle
Lorsqu'un tracé est généré sur l'interface, le backend calcule les temps de parcours estimés le long du profil altimétrique. Le tableau de coordonnées brut est sous-échantillonné pour comprimer des milliers de coordonnées en une séquence très efficace de points de contrôle topographiques critiques.

### 3. Agrégation météorologique
Le backend interroge des données atmosphériques localisées pour chaque point de contrôle en utilisant sa valeur d'élévation précise. Cette étape isole :
* La température au niveau du sol ajustée à la hauteur spécifique du terrain.
* La couverture nuageuse de bas niveau (de 0 à 3 000 mètres) pour identifier le brouillard de vallée et les white-outs sur les crêtes.
* Les rafales de vent à 10 mètres pour évaluer la sécurité sur les crêtes exposées.

---

## Structures de données

### Réponse du plan d'itinéraire (`POST /api/route/plan`)
Le routage automatique renvoie une ligne GeoJSON pour la carte plus un tracé `[lat, lon]` prêt pour l'analyse :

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

Le dénivelé positif/négatif est fourni au mieux (un unique échantillonnage groupé de
l'élévation de l'itinéraire via Open-Meteo) et revient à `null` si cette requête échoue —
le routage lui-même n'en dépend jamais. `waypoints`/`waypoint_path_indices` sont les
entrées alignées sur le tracé renvoyé ainsi que leurs indices de segment, que le frontend
utilise pour placer les marqueurs et pour annuler les waypoints de fin sans recalcul.
Consultez `HANDOFF.MD` pour le contrat complet.

### Charge utile d'entrée du modèle d'inférence
Le pipeline structure les données spatiales et météorologiques brutes en une matrice temporelle uniforme avant de la transmettre à la couche d'évaluation :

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

### Sortie structurée attendue
Le modèle est contraint de renvoyer un schéma JSON prévisible que l'application frontend peut analyser nativement sans manipulation de chaînes spécialisée :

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

Les étapes à jour sont dans le [README en anglais](../README.md#local-development).

## Déploiement en un clic (recommandé)

L'ensemble de la stack (frontend, backend, Postgres pour les comptes/sessions, LLM local)
est empaqueté dans Docker Compose — aucune installation locale de Python/Node requise.
Les tuiles de carte et le routage sont des services hébergés (MapTiler, Valhalla), il n'y
a donc aucun extrait OSM à télécharger ni graphe de routage à construire.

**Prérequis :** [Docker](https://docs.docker.com/get-docker/) avec Compose v2 (fourni avec
les versions récentes de Docker Desktop / Docker Engine).

```Bash
git clone https://github.com/pironc/sonae.git
cd sonae
docker compose up --build
```

La première exécution crée `.env` à partir de `.env.example` et s'arrête pour que vous
puissiez ajouter une [clé API MapTiler](https://cloud.maptiler.com/account/keys/) (gratuite,
sans informations de paiement) — c'est la seule valeur requise. Le routage utilise par
défaut l'instance publique gratuite de Valhalla (sans inscription) et l'analyse des dangers
utilise par défaut un modèle Ollama local, donc tout le reste a déjà une valeur par défaut
fonctionnelle. Exécutez `docker compose up --build` à nouveau pour démarrer la stack.

Ouvrez [http://localhost:8080](http://localhost:8080) une fois prête (ou
[http://app.sonae.localhost:8080](http://app.sonae.localhost:8080) avec `./dev.sh` lorsque
vous utilisez des cookies partagés / Google OAuth — voir `COOKIE_DOMAIN` dans
`.env.example`). Le premier démarrage télécharge un modèle LLM local (quelques Go) — c'est
la seule étape lente. Les exécutions suivantes réutilisent le modèle en cache et démarrent
en quelques secondes.

**Les modifications ne sont pas en direct dans ce mode.** `docker compose up --build` compile le backend
et un frontend statique dans des images, donc les changements de code n'apparaissent
qu'après un nouveau `--build`. Pour le travail quotidien, utilisez plutôt le rechargement à
chaud :

```Bash
./dev.sh
# same as: docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

Cela monte le code source et exécute uvicorn `--reload` + Vite — enregistrez un fichier et
les conteneurs le prennent en compte. Continuez à utiliser `docker compose up --build` pour la
compilation de production avec nginx.

Le fond de carte (MapTiler) comme le routage (Valhalla/ORS) ont une **couverture
mondiale** — vous pouvez planifier un itinéraire n'importe où sur Terre, pas seulement dans
une région préconfigurée. Le compromis est que les deux sont des services tiers plutôt
qu'une infrastructure auto-hébergée illimitée (auto-héberger le routage mondial nécessite
un serveur de plus de 64-128 Go de RAM rien que pour la construction unique du graphe) —
même si la limite d'usage équitable de Valhalla (100 appels/s) est assez généreuse pour que
cela importe rarement en pratique.

Par défaut, l'analyse des dangers s'exécute sur un petit modèle local via un conteneur
[Ollama](https://ollama.com) inclus — rien ne quitte votre machine et aucune clé API n'est
nécessaire. Pour utiliser Anthropic, OpenAI ou Gemini à la place, ou pointer vers un
modèle plus grand tournant ailleurs sur votre réseau, modifiez `.env` (voir les
commentaires dans `.env.example`) et relancez `docker compose up --build`.

Commande manuelle équivalente (ce que `docker compose up --build` exécute) :

```Bash
docker compose up --build
```

### Variables d'environnement

Voir `.env.example` pour la liste complète. L'essentiel :

| Variable | Rôle |
| --- | --- |
| `MAPTILER_API_KEY` | Fond de carte MapTiler (requis). Intégré au frontend à la compilation sous `VITE_MAPTILER_API_KEY`. |
| `ROUTING_PROVIDER` | `valhalla` (par défaut, instance publique gratuite, sans inscription) ou `ors`. |
| `ORS_API_KEY` | Utilisé uniquement quand `ROUTING_PROVIDER=ors`. Inscription gratuite, sans informations de paiement. |
| `LLM_PROVIDER` | `ollama` (par défaut), `anthropic`, `openai` ou `gemini`. |
| `ORS_BASE_URL` | Uniquement pour pointer vers une instance ORS différente (p. ex. auto-hébergée) au lieu de l'API hébergée. |
| `COOKIE_DOMAIN` / `COOKIE_SECURE` | Portée du cookie de session. Utilisez `.sonae.localhost` avec `./dev.sh` pour partager la connexion entre la landing et `app.*`. |
| `GOOGLE_CLIENT_ID` / `SECRET` / `REDIRECT_URI` | Connexion Google optionnelle. Laisser vide pour désactiver (le bouton de connexion reste visible mais renvoie 503 ; le contrôle « Connecter » du compte affiche « Unavailable »). La redirection doit correspondre exactement à la Google Console (localhost pour le http local). |
| `APP_BASE_URL` | Origine publique de l'app pour les liens de changement d'e-mail (`/verify-email`). Avec `./dev.sh`, utilisez `http://app.sonae.localhost:8080`. Si non défini, reprend l'origine de `GOOGLE_REDIRECT_URI`. |
| `SMTP_*` / `BREVO_API_KEY` | SMTP Brevo (ou autre) optionnel pour la confirmation de changement d'e-mail. Si non configuré ou si l'envoi échoue, le backend **journalise le lien** — adapté au développement local. |

### Dépannage

**La planification d'itinéraire échoue avec 429 (en utilisant ORS)**

Vous avez atteint la limite de débit du niveau gratuit de l'API ORS hébergée (40
requêtes/min, partagées entre tous les visiteurs). Repassez `ROUTING_PROVIDER` à `valhalla`
(la valeur par défaut — sa limite d'usage équitable est ~150 fois plus généreuse) ou
améliorez votre offre sur le tableau de bord ORS.

**La planification d'itinéraire échoue avec 401/403 (en utilisant ORS)**

`ORS_API_KEY` est manquante ou invalide. Obtenez une clé gratuite sur
[openrouteservice.org](https://openrouteservice.org/dev/#/signup), définissez-la dans
`.env`, puis `docker compose up -d backend` (aucune recompilation nécessaire — elle est lue
à l'exécution, pas intégrée à une image).

**La carte affiche des tuiles vides**

Définissez `MAPTILER_API_KEY` dans `.env`, puis recompilez l'image du frontend pour que la
clé y soit intégrée : `docker compose up --build frontend` (ou recompilez toute la stack).

## Configuration manuelle / développement local

Exécuter les composants nativement (sans Docker) est également pris en charge, par exemple
pour itérer sur le code backend ou frontend avec rechargement à chaud.

### Prérequis
- **Environnement macOS ou Linux** (optimisé pour Apple Silicon)
- **Python 3.11+** pour le backend, **Node.js v20+** pour le frontend
- **[Ollama](https://ollama.com)** installé localement (ou une clé API Anthropic / OpenAI / Gemini)
- **Postgres** (avec PostGIS) si vous n'utilisez pas le service `db` de Compose — requis pour les comptes/sessions

### Cloner le dépôt :

```Bash
git clone https://github.com/pironc/sonae.git
cd sonae
```

### Backend :

```Bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp ../.env.example .env  # la configuration charge ./.env relatif à backend/, donc copiez-le ici
# Vous lancez Ollama en natif (sans Docker) ? Le OLLAMA_BASE_URL par défaut pointe vers le
# hostname du service Docker `ollama`, qui ne se résout pas ici — définissez-le sur localhost :
echo "OLLAMA_BASE_URL=http://localhost:11434" >> .env
uvicorn app.main:app --reload
```

### Frontend :

```Bash
cd frontend
npm install
echo "VITE_MAPTILER_API_KEY=your-key" > .env.local  # gitignored; read by Vite
npm run dev
```

Les tuiles de carte sont servies par [MapTiler](https://www.maptiler.com/) (style Outdoor
v2). Obtenez une clé API gratuite sur https://cloud.maptiler.com/account/keys/. (La
compilation Docker prend la même clé depuis le `.env` racine sous `MAPTILER_API_KEY` ; le
serveur de développement Vite ne lit que `frontend/.env.local` ou une variable
d'environnement en ligne.)

Le routage utilise par défaut l'instance publique gratuite de
[Valhalla](https://valhalla.github.io/valhalla/) — sans inscription ni clé. Définissez
`ROUTING_PROVIDER=ors` plus `ORS_API_KEY` (inscription gratuite sur
https://openrouteservice.org/dev/#/signup) pour utiliser openrouteservice à la place.
Aucune donnée de routage locale ni construction de graphe nécessaire dans les deux cas.

## Design frontend (contributeurs)

Le langage visuel et les **boutons / morphs / erreurs de formulaire / modales** sont
documentés pour les agents et les humains dans
[`.claude/skills/sonae-design/SKILL.md`](../.claude/skills/sonae-design/SKILL.md)
(tokens, hiérarchie des boutons, apparition de chaque morph, `AuthField` /
`FormErrorBanner` / `WipeCopy`, overlays de confirmation). Ce dossier est le foyer
du système de design — gardez-le sous `.claude/skills/` pour que les outils puissent
le charger comme skill ; ne dupliquez pas une seconde racine de design à la racine du
dépôt. Le contexte d'ingénierie de la même UI se trouve dans `CLAUDE.md`.

## Licence

Sonae est distribué sous la [PolyForm Noncommercial License 1.0.0](../LICENSE).
Vous pouvez l'utiliser, le modifier et le déployer à des fins personnelles et autres fins
non commerciales. L'usage commercial — y compris la vente du logiciel ou son offre en tant
que produit ou service payant — n'est pas autorisé sous cette licence.
