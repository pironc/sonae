<p align="center">
  <img src="../assets/logo.svg" alt="Talos Logo" width="600">
</p>

<h1 align="center">Talos</h1>

<p align="center">
  <strong>一款山地路线规划工具，将步道几何形态映射到高分辨率的微气候数据。</strong>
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

Talos 是一款山地路线规划工具，使用 LLM 数据结构将地理步道路径映射到经过海拔调整的气象指标。它处理原始的空间网络数据，并将其与高分辨率大气网格数据配对，从而评估特定路线时间线上的微气候情况。

## 功能特性

* **时空预测：** 沿移动时间线动态评估天气指标，而非依赖单一地点的静态每日预报。
* **海拔调整核心指标：** 通过将大气递减率直接应用于路线的精确海拔节点，计算局部温度变化。
* **大气层解析：** 提取低层和中层云量占比，以预测云层逆温、步道雾气和能见度窗口。
* **几何降采样：** 实现路径压缩，以优化空间坐标负载并最大限度地减少第三方 API 的速率限制。
* **结构化负载强制约束：** 使用严格的 JSON 模式边界，确保 AI 风险分析结果可靠，避免前端应用崩溃。

## 系统架构

该应用将数据处理隔离为三个独立解耦的阶段：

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

### 1. 空间网络提取
该流程使用命令行过滤器处理大规模的 OpenStreetMap 数据提取。它剔除繁重的城市特征信息，同时保留必要的野外基础设施：
* 步道、小径和轨道（`highway=path`、`highway=track`）。
* 本地、乡村和住宅连接道路，以保持从交通点出发的路线连续性。

### 2. 时空向量化
当在界面上生成路径时，后端会计算沿海拔剖面的预计旅行时间。原始坐标数组会经过降采样处理，将数千个坐标压缩为一系列高效的关键地形检查点。

### 3. 气象数据聚合
后端使用每个检查点的精确海拔值查询本地化的大气数据。此步骤提取以下信息：
* 根据特定地形高度调整后的地面温度。
* 低层云量覆盖（0 至 3,000 米），用于识别山谷雾气和山脊白化现象。
* 10 米高度处的阵风数据，用于评估暴露山脊的安全性。

---

## 数据结构

### 推理模型的输入负载
在传递给评估层之前，该流程会将原始的空间和气象数据结构化为统一的时间矩阵：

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

### 预期的结构化输出
该模型被限制返回一个可预测的 JSON 模式，前端应用可以原生解析该模式，无需进行专门的字符串操作：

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

## 前提条件
- **macOS 或 Linux 环境**（针对 Apple Silicon 优化）
- **Node.js v18+** 或 **Python 3.10+**
- 用于空间数据预处理的 **osmium-tool**

## 安装

### 克隆仓库：

```Bash
git clone [https://github.com/pironc/talos.git](https://github.com/pironc/talos.git)
cd talos
```

### 初始化依赖：

```Bash
npm install
```

### 配置环境变量：

```Bash
cp .env.example .env
```
