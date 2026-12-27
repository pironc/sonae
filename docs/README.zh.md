<p align="center">
  <img src="../assets/logo.svg" alt="Sonae Logo" width="216">
</p>

<p align="center">
  <strong>一款将步道几何映射到高分辨率微气候的山地路线规划器。</strong>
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

**在线演示已关闭。** 你仍然可以用 Docker [在自己的电脑上运行 Sonae](../README.md#local-development)。

一款山地路线规划器，利用 LLM 数据结构将地理步道路径映射到经海拔校正的天气指标。Sonae 处理原始空间网络，并将其与高分辨率大气网格配对，以评估特定路线时间轴上的微气候。

<p align="center">
  <img src="../assets/sonae.jpg" alt="Sonae — 山地路线规划器" width="820">
  <br><sub>Map © MapTiler © OpenStreetMap contributors</sub>
</p>

## 功能特性

* **自动路线规划：** 通过可插拔的路线提供方（默认 Valhalla，openrouteservice 作为备选），将起点/终点航点（以及可选的途经点）吸附到由三种偏好——路径直接度、路面和海拔——塑造的路线上，覆盖全球。以徒步为核心（界面固定为徒步；API 也接受越野跑）。地图下方的 Strava 风格详情栏显示距离、累计爬升/下降和预计移动时间，可切换公制或英制。当有路面归属信息时，海拔剖面图会区分步道（虚线）与道路（实线）。
* **悬浮聊天助手：** Sonae 位于地图右下角一个紧凑的聊天面板中——通过启动气泡或「Ask Sonae」按钮打开它。你可以在绘制路径之前根据地名规划行程，或分析地图上已有的路线。回复会逐字流式显示，并带有动画「思考中…」指示器；Enter 发送，Shift+Enter 换行，失败时会显示通俗易懂的错误信息和一键重试按钮。
* **对话式行程规划：** 在日历条上选择行程天数，并描述交通方式（汽车 / 出租车）、过夜方式和时间安排。对于自驾行程，Sonae 可以显示通往山地停车场的彩色驾车接驳路线供你选择。对于出租车 / 灵活终点，它会从 OpenStreetMap 发现步道入口（步道起点、停车场、山间小屋和已绘制的 `route=hiking` 路线走廊）——而非硬编码的步道列表——然后提出并测量一条以步道为主的行程。当你提到在现有路线上露营时，Sonae 会放置建议的营地标记（附预计到达时间）并将地图移动过去。
* **时空预报：** 沿着移动的时间轴动态评估天气指标——包括考虑风寒的「体感」温度——并锚定到你实际规划的行程日期，而不是假设徒步从你提问的那一刻开始。
* **经海拔校正的核心指标：** 通过将大气递减率直接应用于路线的精确海拔节点，计算局部温度变化。
* **大气层解析：** 提取低层和中层云量比例，以预测云层逆温、步道雾气和能见度窗口。
* **几何降采样：** 实现路径压缩，以优化空间坐标负载并尽量减少第三方 API 的速率限制。
* **结构化负载约束：** 每一轮聊天都受模式约束（`ChatTurn`）：一段对话式叙述，外加可选的路线标题、危险评估、建议航点和营地建议，由模型根据对话需要填充。
* **账户：** 邮箱/密码登录（可选 Google），「个人资料」页显示身份信息，「设置」页管理密码与 Google 绑定/解绑。绑定 Google 时会采用 Google 已验证邮箱作为账户地址；仅在未绑定 Google 时才允许更改邮箱（验证链接）。登录与账户弹窗共用同一套校验：红色字段边框 + 在字段上方以 morph 展开的错误横幅（无遮罩闪烁；失败时保留密码）。产品使用顶部 Map / Profile 导航；切换标签时地图保持挂载。

## 系统架构

该应用将数据处理隔离为不同的、解耦的阶段：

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

### 1. 全球路线规划与底图
底图和路线规划引擎都是托管的第三方服务——无需运行本地 OSM 数据提取、路线图构建或瓦片服务器。
底图来自 [MapTiler Cloud](https://www.maptiler.com/)（Outdoor v2 样式，在
`frontend/src/mapConfig.ts` 中配置）；路线规划通过可插拔的 `RoutingProvider`
（`backend/app/routing/`）——默认使用 [Valhalla](https://valhalla.github.io/valhalla/)，
经由 FOSSGIS 的免费公共实例（无需注册，且有宽松的合理使用速率限制），并提供
[openrouteservice](https://openrouteservice.org/) 作为备选。两者都提供完整的全球覆盖，
而无需运行你自己的数百 GB 路线图。

### 2. 时空向量化
当在界面上生成路径时，后端会计算沿海拔剖面的预计旅行时间。原始坐标数组会经过降采样处理，将数千个坐标压缩为一系列高效的关键地形检查点。

### 3. 气象数据聚合
后端使用每个检查点的精确海拔值查询本地化的大气数据。此步骤提取以下信息：
* 根据特定地形高度调整后的地面温度。
* 低层云量覆盖（0 至 3,000 米），用于识别山谷雾气和山脊白化现象。
* 10 米高度处的阵风数据，用于评估暴露山脊的安全性。

---

## 数据结构

### 路线规划响应（`POST /api/route/plan`）
自动路线规划返回一条用于地图的 GeoJSON 线，外加一条可直接用于分析的 `[lat, lon]` 路径：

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

累计爬升/下降为尽力而为的结果（对路线进行的一次批量 Open-Meteo 海拔采样），如果该查询失败则返回
`null`——路线规划本身从不依赖它。`waypoints`/`waypoint_path_indices` 是吸附到返回路径上的输入点
及其分段索引，前端用它们来放置标记，并在不重新计算的情况下撤销末尾航点。完整契约参见 `HANDOFF.MD`。

### 推理模型的输入负载
该流程在将数据传递给评估层之前，会将原始的空间和气象数据结构化为统一的时间矩阵：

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

### 预期的结构化输出
模型被约束为返回一个可预测的 JSON 模式，使前端应用无需专门的字符串处理即可原生解析：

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

# 快速开始

最新步骤请见[英文 README](../README.md#local-development)。

## 一键部署（推荐）

整个技术栈（前端、后端、用于账户/会话的 Postgres、本地 LLM）都打包在 Docker Compose 中——无需在本地安装 Python/Node。
地图瓦片和路线规划是托管服务（MapTiler、Valhalla），因此没有 OSM 数据提取需要下载，也没有路线图需要构建。

**前提条件：** 带有 Compose v2 的 [Docker](https://docs.docker.com/get-docker/)（近期的 Docker
Desktop / Docker Engine 已内置）。

```Bash
git clone https://github.com/pironc/sonae.git
cd sonae
docker compose up --build
```

首次运行会从 `.env.example` 创建 `.env` 并停止，以便你添加
[MapTiler API 密钥](https://cloud.maptiler.com/account/keys/)（免费，无需支付信息）——这是唯一必填的值。
路线规划默认使用 Valhalla 的免费公共实例（无需注册），危险分析默认使用本地 Ollama 模型，因此其余一切都已有可用的默认值。
再次运行 `docker compose up --build` 以启动技术栈。

启动后打开 [http://localhost:8080](http://localhost:8080)（或在使用共享 cookie / Google OAuth 时，用 `./dev.sh` 访问
[http://app.sonae.localhost:8080](http://app.sonae.localhost:8080)——参见 `.env.example` 中的 `COOKIE_DOMAIN`）。首次启动会拉取一个本地 LLM 模型（几 GB）——这是唯一较慢的步骤。
后续运行会复用缓存的模型并在几秒内启动。

**在此模式下，编辑不会实时生效。** `docker compose up --build` 会将后端和静态前端打包进镜像，因此代码更改只有在再次
`--build` 后才会出现。日常开发请改用热重载：

```Bash
./dev.sh
# same as: docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build
```

它会绑定挂载源代码并运行 uvicorn `--reload` + Vite——保存文件后容器会自动应用。生产风格的 nginx 构建请继续使用 `docker compose up --build`。

底图（MapTiler）和路线规划（Valhalla/ORS）都具有**全球覆盖**——你可以在地球上任何地方规划路线，而不仅限于预先配置的区域。
代价是两者都是第三方服务，而非无限量的自托管基础设施（自托管全球路线规划仅一次性图构建就需要一台 64-128GB+ 内存的服务器）——
不过 Valhalla 的合理使用速率限制（100 次/秒）足够宽松，实践中很少会成为问题。

默认情况下，危险分析通过内置的 [Ollama](https://ollama.com) 容器在一个小型本地模型上运行——任何数据都不会离开你的机器，也不需要 API 密钥。
若要改用 Anthropic、OpenAI 或 Gemini，或指向运行在你网络其他位置的更大模型，请编辑 `.env`（参见 `.env.example` 中的注释）并重新运行
`docker compose up --build`。

等效的手动命令（`docker compose up --build` 所运行的）：

```Bash
docker compose up --build
```

### 环境变量

完整列表见 `.env.example`。要点如下：

| 变量 | 用途 |
| --- | --- |
| `MAPTILER_API_KEY` | MapTiler 底图（必填）。在构建时以 `VITE_MAPTILER_API_KEY` 打包进前端。 |
| `ROUTING_PROVIDER` | `valhalla`（默认，免费公共实例，无需注册）或 `ors`。 |
| `ORS_API_KEY` | 仅当 `ROUTING_PROVIDER=ors` 时使用。免费注册，无需支付信息。 |
| `LLM_PROVIDER` | `ollama`（默认）、`anthropic`、`openai` 或 `gemini`。 |
| `ORS_BASE_URL` | 仅当指向不同的 ORS 实例（例如自托管）而非托管 API 时使用。 |
| `COOKIE_DOMAIN` / `COOKIE_SECURE` | 会话 cookie 作用域。与 `./dev.sh` 一起使用时设为 `.sonae.localhost`，以便落地页与 `app.*` 共享登录。 |
| `GOOGLE_CLIENT_ID` / `SECRET` / `REDIRECT_URI` | 可选的 Google 登录。留空即禁用（登录按钮仍会显示但返回 503；账户页的「连接」控件显示「Unavailable」）。重定向 URI 必须与 Google Console 完全一致（本地 http 使用 localhost）。 |
| `APP_BASE_URL` | 用于邮箱更改链接（`/verify-email`）的公共应用源。与 `./dev.sh` 一起使用时设为 `http://app.sonae.localhost:8080`。未设置时回退到 `GOOGLE_REDIRECT_URI` 的源。 |
| `SMTP_*` / `BREVO_API_KEY` | 可选的 Brevo（或其他）SMTP，用于邮箱更改确认。未设置或发送失败时，后端会**将链接写入日志**——适合本地开发。 |

### 故障排除

**路线规划失败并返回 429（使用 ORS 时）**

你已达到托管 ORS API 免费层的速率限制（40 次/分钟，由所有访问者共享）。可将 `ROUTING_PROVIDER`
改回 `valhalla`（默认值——其合理使用限制宽松约 150 倍），或在 ORS 控制台升级你的套餐。

**路线规划失败并返回 401/403（使用 ORS 时）**

`ORS_API_KEY` 缺失或无效。在 [openrouteservice.org](https://openrouteservice.org/dev/#/signup)
获取免费密钥，在 `.env` 中设置它，然后 `docker compose up -d backend`（无需重新构建——它在运行时读取，而非打包进镜像）。

**地图显示空白瓦片**

在 `.env` 中设置 `MAPTILER_API_KEY`，然后重新构建前端镜像以便将密钥打包进去：
`docker compose up --build frontend`（或重新构建整个技术栈）。

## 手动 / 本地开发配置

也支持在不使用 Docker 的情况下原生运行各组件，例如用于在热重载下迭代后端或前端代码。

### 前提条件
- **macOS 或 Linux 环境**（针对 Apple Silicon 优化）
- 后端使用 **Python 3.11+**，前端使用 **Node.js v20+**
- 本地安装 **[Ollama](https://ollama.com)**（或一个 Anthropic / OpenAI / Gemini API 密钥）
- 若未使用 Compose 的 `db` 服务，需要 **Postgres**（含 PostGIS）——账户/会话所必需

### 克隆仓库：

```Bash
git clone https://github.com/pironc/sonae.git
cd sonae
```

### 后端：

```Bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp ../.env.example .env  # 配置从相对 backend/ 的 ./.env 加载，因此复制到此处
# 以原生方式运行 Ollama（无 Docker）？默认 OLLAMA_BASE_URL 指向
# Docker `ollama` 服务主机名，在此无法解析——请设为 localhost：
echo "OLLAMA_BASE_URL=http://localhost:11434" >> .env
uvicorn app.main:app --reload
```

### 前端：

```Bash
cd frontend
npm install
echo "VITE_MAPTILER_API_KEY=your-key" > .env.local  # gitignored; read by Vite
npm run dev
```

地图瓦片由 [MapTiler](https://www.maptiler.com/) 提供（Outdoor v2 样式）。在
https://cloud.maptiler.com/account/keys/ 获取免费 API 密钥。（Docker 构建改为从根目录 `.env` 中以
`MAPTILER_API_KEY` 读取同一密钥；Vite 开发服务器只读取 `frontend/.env.local` 或内联环境变量。）

路线规划默认使用 [Valhalla](https://valhalla.github.io/valhalla/) 的免费公共实例——无需注册或密钥。
设置 `ROUTING_PROVIDER=ors` 加上 `ORS_API_KEY`（在 https://openrouteservice.org/dev/#/signup
免费注册）即可改用 openrouteservice。两种方式都不需要本地路线数据或图构建。

## 前端设计（贡献者）

视觉语言以及 **按钮 / morph 动效 / 表单错误 / 弹窗** 已为代理与人工贡献者记录在
[`.claude/skills/sonae-design/SKILL.md`](../.claude/skills/sonae-design/SKILL.md)
（设计令牌、按钮层级、每种 morph 如何出现、`AuthField` /
`FormErrorBanner` / `WipeCopy`、确认遮罩）。该文件夹是设计系统的归属地——请保持在
`.claude/skills/` 下，以便工具能将其作为 skill 加载；不要在仓库根目录再复制一套设计文档。
同一 UI 的工程上下文见 `CLAUDE.md`。

## 许可证

Sonae 采用 [PolyForm Noncommercial License 1.0.0](../LICENSE) 授权。
你可以将其用于个人及其他非商业目的的使用、修改和部署。
商业用途——包括出售该软件或将其作为付费产品或服务提供——在本许可证下不被允许。
