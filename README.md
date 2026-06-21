# 盲人视觉导航助手

AI 视觉辅助 · 实时语音引导 — 基于 YOLO + DeepSeek 的视障人士安全出行系统。

---

## 项目结构

```
.
├── app/                    # Flask 后端
│   ├── __init__.py         # App 工厂
│   ├── config.py           # 配置 & system_prompt
│   ├── models.py           # YOLO 模型加载
│   ├── routes.py           # REST API (10 端点)
│   ├── pipeline.py         # 轮廓提取 & 样条平滑
│   ├── video_processor.py  # 后台视频逐帧处理
│   ├── database.py         # SQLite 持久层
│   └── deepseek.py         # DeepSeek API 封装
├── static/                 # 前端 JS/CSS
│   └── js/                 # track / capture / detect / render / speech / app
├── templates/              # index.html (家属监护面板)
├── models/                 # YOLO 权重 (.pt)
├── uploads/                # 上传视频
├── data/                   # SQLite 数据库
├── run.py                  # 入口
└── requirements.txt
```

---

## 1. 功能框图

```mermaid
graph LR
    A[摄像头/视频] --> B[帧截取<br/>480px JPEG]
    B --> C[POST /api/detect]
    C --> D[YOLO 三模型并行推理<br/>红绿灯 + 障碍物 + 盲道]
    D --> E[聚合检测结果]
    E --> F[前端追踪 & 场景组装]
    F --> G[POST /api/advice]
    G --> H[DeepSeek 生成建议]
    H --> I[TTS 语音播报]
    E --> J[Canvas 可视化叠加]
    D --> K[后台异步写入 SQLite]
    K --> L[历史回放]
```

---

## 2. 用例图

```plantuml
@startuml
left to right direction

actor "视障用户" as User
actor "家属" as Dev

Dev --|> User

rectangle "盲人视觉导航助手" {
  usecase "实时摄像头监护" as UC1
  usecase "上传视频分析" as UC2
  usecase "接收语音导航建议" as UC3
  usecase "回放历史记录" as UC4
  usecase "修改AI提示词" as UC5
}

User --> UC1
User --> UC2
User --> UC3
User --> UC4
User --> UC5

UC1 ..> UC3 : <<include>>
UC2 ..> UC3 : <<include>>
UC4 ..> UC5 : <<extend>>

@enduml
```

---

## 3. 核心流程图

```mermaid
flowchart TD
    A[打开页面] --> B{选择模式}
    B -->|实时摄像头| C[获取摄像头 → 开始监护]
    B -->|上传视频| D[选择文件 → 自动分析]
    C --> E[循环截帧 → 后端检测]
    D --> E
    E --> F[前端渲染叠加框]
    E --> G{场景变化?}
    G -->|是| H[请求 AI 建议]
    H --> I[语音播报]
    G -->|否| E
    D --> J[后台逐帧存入数据库]
    J --> K[历史记录可回放]
```

---

## 4. 时序图

```mermaid
sequenceDiagram
    actor U as 用户
    participant B as 浏览器
    participant F as Flask 后端
    participant Y as YOLO GPU
    participant D as DeepSeek

    U->>B: 点击开始监护
    loop 检测循环
        B->>F: POST /api/detect (base64 帧)
        F->>Y: 三模型并行推理
        Y-->>F: 检测结果
        F-->>B: JSON (红绿灯/障碍物/盲道)
        B->>B: Canvas 渲染叠加
        alt 路况变化
            B->>F: POST /api/advice (场景描述)
            F->>D: chat/completions
            D-->>F: 导航建议
            F-->>B: 建议文本
            B->>B: TTS 语音播报
        end
    end
```

---

## 5. 系统架构图

```mermaid
graph TB
    subgraph 前端["前端 (浏览器)"]
        UI[家属监护面板<br/>Canvas 叠加 · TTS 语音]
    end
    subgraph 后端["后端 (Flask)"]
        API[REST API<br/>检测 · 建议 · 录像管理]
    end
    subgraph AI["AI 推理"]
        YOLO[YOLO 三模型<br/>红绿灯 · 障碍物 · 盲道]
        LLM[DeepSeek API]
    end
    subgraph 存储["存储"]
        DB[(SQLite<br/>录像 + 检测帧)]
        FS[文件系统<br/>视频 · 模型]
    end

    UI -->|HTTP| API
    API --> YOLO
    API --> LLM
    API --> DB
    API --> FS
```

---

## 6. E-R 图

```mermaid
erDiagram
    recordings ||--o{ detection_frames : "1 : N"

    recordings {
        int id PK
        string filename
        string status
        int total_frames
        real duration
    }

    detection_frames {
        int id PK
        int recording_id FK
        int frame_index
        text result_json
    }
```

---

## 7. 部署拓扑图

```mermaid
graph TB
    subgraph 单机["单台 PC / 工作站"]
        Browser["浏览器<br/>家属监护面板"]
        Flask["Flask :5000<br/>ThreadPoolExecutor"]
        GPU["NVIDIA GPU<br/>YOLO ×3"]
        SQLite["SQLite<br/>recordings.db"]
    end
    DeepSeek["DeepSeek API<br/>云端"]

    Browser -->|localhost:5000| Flask
    Flask -->|CUDA| GPU
    Flask --> SQLite
    Flask -->|HTTPS| DeepSeek
```

---

## 8. 用户界面

```mermaid
graph LR
    subgraph 页面["家属监护面板"]
        Left["左栏: 视频画面<br/>+ Canvas 叠加层<br/>+ 控制按钮"]
        Right["右栏: 状态卡片<br/>红绿灯 | 盲道 | 障碍物<br/>+ AI 建议文本"]
    end
    History["底部: 历史记录列表<br/>可展开/回放/删除"]
    Left --- Right
    Right --- History
```

---

## 9. 接口定义

| 端点 | 方法 | 说明 |
|------|------|------|
| `/api/detect` | POST | 单帧检测 (base64 图片 → 三模型并行推理) |
| `/api/advice` | POST | 获取导航建议 (场景文本 → DeepSeek) |
| `/api/upload` | POST | 上传视频 + 触发后台逐帧处理 |
| `/api/config` | GET/POST | 读写 system_prompt |
| `/api/recordings` | GET | 录像历史列表 |
| `/api/recordings/<id>` | GET/DELETE | 录像详情 / 删除 (级联) |
| `/api/recordings/<id>/frames` | GET | 录像所有检测帧 JSON |
| `/api/recordings/<id>/video` | GET | 录像原始视频文件 |

对外服务: **DeepSeek Chat API** (`api.deepseek.com/chat/completions`)

---

## 10. 数据流图

```mermaid
flowchart LR
    A[摄像头采集] --> B[截帧压缩]
    B --> C[后端 YOLO 检测]
    C --> D[前端 Canvas 渲染]
    C --> E[构建场景描述]
    E --> F[DeepSeek 生成建议]
    F --> G[TTS 语音输出]
    C --> H[(SQLite 存储)]
    H --> I[历史回放]
```

---

## 11. 核心类图

```mermaid
classDiagram
    class ObjectTracker {
        +update(detections) tracked[]
        +reset()
    }
    class FlaskApp {
        +models dict
        +executor ThreadPoolExecutor
    }
    class Database {
        +init_db()
        +create_recording()
        +get_detection_frames()
    }
    class DeepSeek {
        +call_deepseek(scenario) advice
    }

    FlaskApp --> Database
    FlaskApp --> DeepSeek
    ObjectTracker --> FlaskApp : 消费检测结果
```

> 后端为函数式风格，仅列出核心模块。`ObjectTracker` 是前端唯一自定义类（IoU 多目标追踪）。

---

## 技术栈

| 层级 | 技术 |
|------|------|
| 前端 | HTML5 · CSS3 · Vanilla JS · Web Speech API · MediaRecorder |
| 后端 | Flask · ThreadPoolExecutor |
| AI | Ultralytics YOLO/YOLOE (CUDA FP16) · DeepSeek Chat API |
| 图像 | OpenCV |
| 存储 | SQLite (WAL) |
