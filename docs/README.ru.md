<p align="center">
  <img src="../assets/logo.svg" alt="Talos Logo" width="216">
</p>

<h1 align="center">Talos</h1>

<p align="center">
  <strong>Планировщик горных маршрутов, сопоставляющий геометрию троп с высокодетализированными микроклиматическими данными.</strong>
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

Планировщик горных маршрутов, который сопоставляет географические пути троп с погодными показателями, скорректированными по высоте, используя структуры данных LLM. Talos обрабатывает необработанные пространственные сети и объединяет их с высокодетализированными атмосферными сетками для оценки микроклимата на протяжении временной шкалы конкретного маршрута.

## Возможности

* **Пространственно-временное прогнозирование:** Динамически оценивает погодные показатели по движущейся временной шкале, а не полагается на статичный ежедневный прогноз для одной точки.
* **Ключевые показатели с поправкой на высоту:** Рассчитывает локальные изменения температуры, применяя атмосферные градиенты непосредственно к точным узлам высоты маршрута.
* **Анализ атмосферных слоёв:** Извлекает долю облачности нижнего и среднего уровней для прогнозирования температурных инверсий облаков, тумана на тропе и окон видимости.
* **Геометрическое прореживание:** Реализует сжатие пути для оптимизации нагрузки пространственных координат и минимизации ограничений частоты запросов сторонних API.
* **Обеспечение структурированной полезной нагрузки:** Использует жёсткие границы JSON-схемы для обеспечения надёжного анализа опасностей с помощью ИИ без сбоев во frontend-приложении.

## Архитектура системы

Приложение разделяет обработку данных на три отдельных, слабо связанных этапа:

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

### 1. Извлечение пространственной сети
Конвейер обрабатывает крупномасштабные выгрузки данных OpenStreetMap с помощью фильтров командной строки. Он удаляет тяжеловесные городские объекты, сохраняя при этом ключевую инфраструктуру для походов вне населённых пунктов:
* Тропы, пешеходные дорожки и грунтовые дороги (`highway=path`, `highway=track`).
* Местные, сельские и жилые соединительные дороги для сохранения непрерывности маршрута от точек пересадки.

### 2. Пространственно-временная векторизация
Когда на интерфейсе строится маршрут, backend рассчитывает предполагаемое время в пути вдоль профиля высоты. Массив необработанных координат прореживается, сжимая тысячи координат в высокоэффективную последовательность важнейших топографических контрольных точек.

### 3. Агрегация метеорологических данных
Backend запрашивает локализованные атмосферные данные для каждой контрольной точки, используя её точное значение высоты. На этом этапе выделяются:
* Приземная температура, скорректированная под конкретную высоту рельефа.
* Облачность нижнего уровня (от 0 до 3000 метров) для выявления тумана в долинах и белой мглы на гребнях.
* Порывы ветра на высоте 10 метров для оценки безопасности на открытых гребнях.

---

## Структуры данных

### Входная полезная нагрузка для модели вывода
Конвейер структурирует необработанные пространственные и метеорологические данные в единую временную матрицу перед передачей их на уровень оценки:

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

### Ожидаемый структурированный вывод
Модель ограничена возвратом предсказуемой JSON-схемы, которую frontend-приложение может разбирать нативно, без специальной обработки строк:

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

# Начало работы

## Развёртывание в один клик (рекомендуется)

Весь стек (frontend, backend, локальная LLM и конвейер данных OSM) упакован в Docker
Compose — локальная установка Python/Node/osmium не требуется.

**Требования:** [Docker](https://docs.docker.com/get-docker/) с Compose v2 (входит в
состав актуальных версий Docker Desktop / Docker Engine).

```Bash
git clone https://github.com/pironc/talos.git
cd talos
./deploy.sh
```

При первом запуске создаётся файл `.env` на основе `.env.example`, после чего скрипт
останавливается, чтобы вы могли указать бесплатный
[токен доступа Mapbox](https://account.mapbox.com/access-tokens/) — для всего
остального уже заданы рабочие значения по умолчанию. Запустите `./deploy.sh` ещё раз,
чтобы поднять стек.

После запуска откройте [http://localhost:8080](http://localhost:8080). Первый запуск
происходит медленно — загружается выгрузка OSM для Пиренеев и локальная LLM-модель
(несколько ГБ) в именованные тома Docker; при последующих запусках они переиспользуются,
и старт занимает секунды.

По умолчанию анализ опасностей выполняется на небольшой локальной модели через
встроенный контейнер [Ollama](https://ollama.com) — ничего не покидает вашу машину, и
ключ API не требуется. Чтобы вместо этого использовать Anthropic или OpenAI, либо
указать более крупную модель, работающую в вашей локальной сети, отредактируйте `.env`
(см. комментарии в `.env.example`) и снова выполните `docker compose up --build`.

Эквивалентная команда вручную (то, что выполняет `deploy.sh`):

```Bash
docker compose up --build
```

## Ручная настройка / локальная разработка

Также поддерживается запуск компонентов нативно (без Docker) — например, для итеративной
разработки backend или frontend с горячей перезагрузкой.

### Требования
- **Среда macOS или Linux** (оптимизировано для Apple Silicon)
- **Python 3.11+** для backend, **Node.js v20+** для frontend
- **osmium-tool** для предварительной обработки пространственных данных
- Локально установленный **[Ollama](https://ollama.com)** (или ключ API Anthropic/OpenAI)

### Клонируйте репозиторий:

```Bash
git clone https://github.com/pironc/talos.git
cd talos
```

### Backend:

```Bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp ../.env.example ../.env  # отредактируйте при необходимости
uvicorn app.main:app --reload
```

### Frontend:

```Bash
cd frontend
npm install
VITE_MAPBOX_TOKEN=ваш-токен npm run dev
```

### Данные троп OSM:

```Bash
python3 scripts/fetch_osm_extract.py
```

## Лицензия

Talos распространяется по [PolyForm Noncommercial License 1.0.0](../LICENSE).
Вы можете использовать, изменять и разворачивать его для личных и иных
некоммерческих целей. Коммерческое использование — включая продажу ПО или
предложение его как платного продукта или сервиса — этой лицензией не разрешено.
