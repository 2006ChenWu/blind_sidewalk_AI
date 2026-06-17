# 盲人视觉导航助手

AI 视觉辅助 · 实时语音引导 — 基于 YOLO + DeepSeek 的视障人士安全出行系统。

---
## 项目结构

```
.
├── app/                    # Flask 后端包
│   ├── __init__.py         # App 工厂 (create_app)
│   ├── config.py           # 配置、路径、常量、system_prompt
│   ├── models.py           # YOLO 模型加载 (红绿灯 / 盲道分割 / 障碍物)
│   ├── routes.py           # 全部 REST API 路由
│   ├── pipeline.py         # 离线视频处理、掩码轮廓提取、样条平滑
│   └── deepseek.py         # DeepSeek API 调用封装
├── models/                 # YOLO 权重文件 (.pt)
├── static/                 # 前端静态资源 (JS / CSS)
├── templates/              # Jinja2 HTML 模板
├── uploads/                # 上传视频存储
├── run.py                  # 入口: python run.py
├── .env                    # 环境变量 (DEEPSEEK_API_KEY)
└── requirements.txt
```

---

## 1. 功能框图

```mermaid
graph TB
    subgraph 输入层 ["输入层 - 图像采集"]
        direction LR
        HW[硬件摄像头<br/>眼镜 / 胸针 / 项链]
        WC[电脑摄像头<br/>演示模式]
        VID[视频文件<br/>离线测试]
    end

    subgraph 采集层 ["前端采集层 - capture.js"]
        CAP["帧截取<br/>Canvas drawImage -> base64 JPEG<br/>max 480px - 质量 0.55"]
    end

    HW --> CAP
    WC --> CAP
    VID --> CAP

    CAP --> API1[POST /api/detect<br/>JSON: image: base64]

    subgraph 检测层 ["后端检测层 - Flask + GPU"]
        direction TB
        ROUTE["routes.py - /api/detect"]
        EXEC["ThreadPoolExecutor - max_workers=3"]

        ROUTE --> EXEC

        subgraph 三模型并行推理
            direction LR
            M1["trafficlight.pt<br/>红绿灯检测<br/>imgsz=192 - FP16"]
            M2["yoloe-11l-seg.pt<br/>18类障碍物检测<br/>imgsz=192 - FP16"]
            M3["yolo-seg.pt<br/>盲道分割<br/>imgsz=192 - FP16"]
        end

        EXEC --> M1
        EXEC --> M2
        EXEC --> M3
    end

    API1 --> ROUTE

    M1 --> AGG[聚合 JSON 响应<br/>traffic + obstacles + tactile + infer_ms]
    M2 --> AGG
    M3 --> AGG

    subgraph 场景理解层 [前端场景理解层]
        direction TB
        TRACK["track.js - ObjectTracker<br/>IoU 贪心匹配 - 跨帧追踪<br/>vy 速度计算 - 800ms 老化"]
        DEPTH["detect.js - estimateDepth<br/>边框底部位置 + 高度比<br/>-> 4档距离估算 1~8m+"]
        POS["detect.js - hPosition<br/>x/w 比值 -> 5档方位<br/>左侧 / 偏左 / 正前方 / 偏右 / 右侧"]
        SCENE["detect.js - buildScenario<br/>组装结构化场景描述文本"]
    end

    AGG --> TRACK
    TRACK --> DEPTH
    DEPTH --> POS
    POS --> SCENE

    SCENE --> API2[POST /api/advice<br/>JSON: scenario]

    subgraph 建议层 [AI 建议层]
        DS["deepseek.py - call_deepseek<br/>deepseek-chat - max_tokens=200<br/>system_prompt 运行时可变"]
        CFG["app/config.py<br/>system_prompt 模块级变量<br/>GET/POST /api/config"]
    end

    API2 --> DS
    CFG -.->|读取| DS

    subgraph 输出层 ["输出层 - 三通道"]
        direction LR
        JSON["结构化 JSON<br/>-> 硬件设备消费"]
        TTS["Web Speech API<br/>speech.js - 分句串行播报<br/>-> 视障用户听到建议"]
        VIS["Canvas 叠加渲染<br/>render.js - 圆角包围盒<br/>-> 开发人员可视化调试"]
    end

    DS -->|advice 文本| TTS
    DS -->|advice 文本| VIS
    AGG -->|检测结果| VIS
    AGG -->|检测结果| JSON
    TRACK -->|追踪箭头 ↓↑| VIS
    DEPTH --->|距离标注| VIS
```

> **说明**: 前端 Web 页面是后端 API 的**可视化验证工具**。实际部署时，硬件设备（眼镜/胸针）只需调用 `/api/detect` 和 `/api/advice` 两个接口，接收 JSON 结果和语音文本，不需要浏览器和屏幕。

## 2. 用例图

```plantuml
@startuml
left to right direction
skinparam actorStyle awesome

actor "视障用户" as User
actor "开发者" as Dev

Dev --|> User

rectangle "盲人视觉导航助手" {
  usecase "上传视频文件" as UC1
  usecase "播放视频\n并查看检测叠加" as UC2
  usecase "开启实时\n摄像头检测" as UC3
  usecase "接收语音\n导航建议" as UC4
  usecase "修改AI\n提示词配置" as UC5

  usecase "逐帧图像检测" as UC_Detect
  usecase "保存视频文件" as UC_Save
  usecase "DeepSeek\n生成建议" as UC_DS
  usecase "TTS语音朗读" as UC_TTS
  usecase "更新\nsystem_prompt" as UC_Config
  usecase "异常情况\n紧急报告" as UC_Alert
}

' 关联：Actor 与用例
User --> UC1
User --> UC2
User --> UC3
User --> UC4
User --> UC5

' <<include>>：父用例必定调用子用例
UC1 ..> UC_Save : <<include>>
UC2 ..> UC_Detect : <<include>>
UC3 ..> UC_Detect : <<include>>
UC4 ..> UC_DS : <<include>>
UC4 ..> UC_TTS : <<include>>
UC5 ..> UC_Config : <<include>>

' <<extend>>：可选扩展，在特定条件下触发
UC4 <.. UC_Alert : <<extend>>

@enduml
```

> **三种用例关系**:
> | 关系 | 图示 | 含义 | 示例 |
> |------|------|------|------|
> | `<<include>>` | `--→` 虚线箭头 | 父用例**必定**调用子用例 | "接收语音导航建议"必然调用 DeepSeek 生成和 TTS 朗读 |
> | `<<extend>>` | `←--` 虚线箭头 | 可选扩展，在**特定条件**下插入基用例 | 检测到危险（车辆逼近/跌倒）时扩展"异常情况紧急报告" |
> | 泛化 (Generalization) | `—▷` 实线三角 | Actor/用例间的**继承**关系 | 开发者继承视障用户的所有用例权限 |

> **注意**: PlantUML 需要在 VS Code 安装 PlantUML 插件，或使用 `plantuml.com` 在线渲染。GitHub 原生不支持 PlantUML 渲染。

## 3. 核心流程图

```mermaid
flowchart TD
    A[浏览器加载页面] --> B{选择模式}
    B -->|上传视频| C[拖拽/选择视频文件]
    B -->|实时摄像头| D[请求摄像头权限]

    C --> E[POST /api/upload]
    E --> F[视频加载至 video 元素]
    F --> G[用户点击播放]

    D --> H[getUserMedia 后置摄像头]
    H --> I[用户点击开始检测]

    G --> J[requestAnimationFrame 渲染循环]
    I --> J

    J --> K[从 video 元素截取帧<br/>缩放至 max 480px]
    K --> L["Canvas -> base64 JPEG"]

    L --> M[POST /api/detect]
    M --> N{服务端并行推理<br/>ThreadPoolExecutor}

    N --> O1[红绿灯模型<br/>imgsz=192 FP16]
    N --> O2[障碍物模型<br/>imgsz=192 FP16]
    N --> O3[盲道分割模型<br/>imgsz=192 FP16]

    O1 --> P1[红灯/绿灯/黄灯 + 置信度]
    O2 --> P2[18类障碍物包围盒]
    O3 --> P3["盲道掩码 -> 轮廓 -> 包围盒"]

    P1 --> Q[聚合 JSON 响应]
    P2 --> Q
    P3 --> Q

    Q --> R[前端 Canvas 叠加绘制<br/>绿框盲道  红框障碍物  琥珀框红绿灯]

    Q --> S{场景变化?<br/>且距上次 >3s?}
    S -->|是| T["POST /api/advice<br/>场景摘要 -> DeepSeek"]
    T --> U[返回导航建议文字]
    U --> V[Web Speech API TTS 朗读]
    S -->|否| W[继续循环]

    R --> J
```

## 4. 时序图

```mermaid
sequenceDiagram
    actor U as 用户
    participant B as 浏览器 (JS)
    participant F as Flask 后端
    participant Y as YOLO 模型 (GPU)
    participant D as DeepSeek API

    Note over U,D: === 视频上传模式 ===
    U->>B: 拖拽视频文件
    B->>F: POST /api/upload (FormData)
    F-->>B: {video_id, video_url}
    B->>B: video.src = video_url

    U->>B: 点击播放
    loop 60fps 渲染循环 (120ms 节流)
        B->>B: 从 video 截帧 (480px, JPEG 0.55)
        B->>F: POST /api/detect {image: base64}
        F->>Y: 并行提交 3 个模型推理
        Y-->>F: 红绿灯 + 障碍物 + 盲道 结果
        F-->>B: {traffic, obstacles, tactile, infer_ms}
        B->>B: Canvas 绘制叠加框
        alt 场景变化 & >3s 间隔
            B->>F: POST /api/advice {scenario}
            F->>D: chat/completions
            D-->>F: 导航建议
            F-->>B: {advice}
            B->>B: TTS 朗读
        end
    end

    Note over U,D: === 实时摄像头模式 ===
    U->>B: 切换到摄像头模式
    B->>B: getUserMedia (后置摄像头)
    U->>B: 点击"开始实时检测"
    loop 持续检测
        B->>B: 从 webcam 截帧 (480px)
        B->>F: POST /api/detect
        F->>Y: 并行 3 模型推理
        Y-->>F: 检测结果
        F-->>B: JSON 响应
        B->>B: Canvas 渲染 + TTS
    end
```

## 5. 系统架构图

```mermaid
graph TB
    subgraph 前端层
        HTML[index.html<br/>模式切换 视频播放器 Canvas 叠加]
        JS[6 JS 模块<br/>track  capture  detect<br/>render  speech  app]
        CSS[style.css<br/>浅色主题]
    end

    subgraph 后端层
        direction TB
        FLASK[Flask Application<br/>create_app 工厂]
        ROUTES[routes.py<br/>7 个 REST 端点]
        PIPELINE[pipeline.py<br/>轮廓提取  样条平滑  离线处理]
        DEEPSEEK_W[deepseek.py<br/>DeepSeek API 封装]
    end

    subgraph AI 推理层
        M_TRAFFIC[trafficlight.pt<br/>红绿灯检测  YOLO]
        M_OBSTACLE[yoloe-11l-seg.pt<br/>障碍物分割  YOLOE]
        M_BLIND[yolo-seg.pt<br/>盲道分割  YOLO]
        POOL[ThreadPoolExecutor<br/>max_workers=3  并行推理]
    end

    subgraph 存储层
        UPLOADS[uploads/ 目录]
        MODELS_DIR[models/ 目录]
        ENV[.env 配置]
    end

    subgraph 外部服务
        DS[DeepSeek Chat API<br/>api.deepseek.com]
    end

    HTML --> JS
    JS --> CSS
    JS -->|HTTP POST| FLASK
    FLASK --> ROUTES
    ROUTES --> PIPELINE
    ROUTES --> DEEPSEEK_W
    ROUTES --> POOL
    POOL --> M_TRAFFIC
    POOL --> M_OBSTACLE
    POOL --> M_BLIND
    DEEPSEEK_W -->|HTTPS| DS
    ROUTES --> UPLOADS
    ROUTES --> MODELS_DIR
```

## 6. 部署拓扑图

```mermaid
graph TB
    subgraph 单机部署 [单台 Windows PC / 工作站]
        subgraph GPU [NVIDIA GPU]
            YOLO1[trafficlight.pt]
            YOLO2[yoloe-11l-seg.pt]
            YOLO3[yolo-seg.pt]
        end

        subgraph Python进程 [Python 进程 localhost:5000]
            FLASK[Flask  threaded + debug]
            THREAD[ThreadPoolExecutor  3 workers]
            OPENCV[OpenCV  图像编解码]
        end

        subgraph 浏览器 [用户浏览器]
            CHROME[Chrome / Edge]
            CAM[getUserMedia API]
            TTS[Web Speech API]
        end
    end

    CHROME -->|HTTP · localhost:5000| FLASK
    FLASK --> THREAD
    THREAD -->|CUDA| YOLO1
    THREAD -->|CUDA| YOLO2
    THREAD -->|CUDA| YOLO3
    FLASK --> OPENCV
    FLASK -->|HTTPS| DS[api.deepseek.com<br/>外部云服务]
    CHROME --> CAM
    CHROME --> TTS
```

## 7. 用户界面布局

```mermaid
graph TB
    subgraph 页面布局
        direction TB
        H[Header: 标题  副标题]
        MT[模式切换: 上传视频  实时摄像头]
        VA[视频区域]
        SP[状态面板: 红绿灯  障碍物  盲道  语音建议]
        CP[AI 提示词设置  可折叠]
    end

    subgraph 视频区域细节
        direction LR
        UP[拖拽上传区]
        VID[视频播放器]
        WCAM[摄像头画面]
        CANVAS[Canvas 检测叠加层]
    end

    VID --> CANVAS
    WCAM --> CANVAS
```

## 8. 接口定义

### 8.1 内部 REST API

| 端点 | 方法 | 说明 | 请求 | 响应 |
|------|------|------|------|------|
| `/` | GET | 主页面 | — | HTML |
| `/api/upload` | POST | 上传视频 | FormData (video) | `{video_id, video_url}` |
| `/api/detect` | POST | 单帧实时检测 | `{image: "<base64 JPEG>"}` | `{width, height, traffic, obstacles, tactile, infer_ms}` |
| `/api/advice` | POST | 获取导航建议 | `{scenario: "红绿灯：...，有/无障碍物"}` | `{advice: "..."}` |
| `/api/config` | GET/POST | 读写 system prompt | `{system_prompt: "..."}` | `{system_prompt: "..."}` |
| `/api/stream/<id>` | GET | SSE 流式推送 | — | `text/event-stream` (每帧 JSON) |
| `/uploads/<path>` | GET | 静态文件服务 | — | 视频文件 |

### 8.2 外部服务调用

| 服务 | 协议 | 地址 | 数据 |
|------|------|------|------|
| DeepSeek Chat API | HTTPS | `api.deepseek.com/chat/completions` | `{model, messages[{system, user}], max_tokens}` |

### 8.3 API 响应数据结构

```typescript
// POST /api/detect 响应
{
    width: number;           // 原始帧宽度
    height: number;          // 原始帧高度
    infer_ms: number;        // 推理耗时 (ms)
    traffic: {
        status: "红灯，停止" | "绿灯，通行" | "黄灯，注意" | "未知";
        boxes: [[x1, y1, x2, y2], ...];   // 包围盒坐标
        labels: ["类别 置信度", ...];
    };
    obstacles: {
        has_obstacle: boolean;
        boxes: [[x1, y1, x2, y2], ...];
        labels: ["person 0.95", ...];
    };
    tactile: {
        contours: [[[x, y], [x, y], ...], ...];  // 盲道轮廓点集
    };
}
```

## 9. 数据流图

```mermaid
flowchart LR
    subgraph 视频数据流
        A1["视频源<br/>文件 / 摄像头"] -->|原始帧| A2["Canvas 截取<br/>缩放到 480px"]
        A2 -->|base64 JPEG| A3[POST /api/detect]
        A3 -->|"解码 - OpenCV"| A4["GPU 并行推理"]
        A4 -->|检测结果 JSON| A5[前端 Canvas<br/>包围盒 + 标签叠加]
    end

    subgraph 语音数据流
        B1[检测结果] -->|提取状态文本| B2[场景摘要<br/>红绿灯绿灯有障碍物]
        B2 -->|POST /api/advice| B3[DeepSeek API<br/>system_prompt + scenario]
        B3 -->|导航建议文本| B4[TTS 引擎<br/>SpeechSynthesis]
        B4 -->|音频| B5[用户听到建议]
    end

    subgraph 配置数据流
        C1[用户编辑 prompt] -->|POST /api/config| C2[config.system_prompt]
        C2 -->|读取| C3[call_deepseek]
    end
```

## 10. 技术栈

| 层级 | 技术 | 说明 |
|------|------|------|
| 前端 | HTML5 · CSS3 · Vanilla JS | Canvas 2D 叠加渲染、Web Speech TTS |
| 后端 | Flask (Python) | REST API、SSE 流式、ThreadPoolExecutor |
| AI 推理 | Ultralytics YOLO / YOLOE | CUDA FP16、imgsz=192、三模型并行 |
| LLM | DeepSeek Chat API | 场景摘要 → 导航建议（非推理模型，响应 < 2s） |
| 图像处理 | OpenCV (cv2) | 编解码、轮廓提取、Catmull-Rom 样条平滑 |
| 语音 | Web Speech API | 中文 TTS 实时朗读 |
```

> E-R 图不适用 — 项目无数据库，不使用 ORM。核心类图不适用 — 项目采用函数式/过程式风格，无自定义类继承体系。
