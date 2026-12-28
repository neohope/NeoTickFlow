# NeoTickFlow (TickFlow)

<p align="left">
  <img src="build/appicon.svg" width="72" height="72" alt="NeoTickFlow Logo" />
</p>

一款参考滴答清单（TickTick）任务管理模块设计的**本地优先、跨平台独立桌面待办工具**。基于 **Go + Wails v2** 构建原生桌面壳并内嵌全量前端资源，数据完全存储在本地，零云端依赖。

---

## 核心特性

### 1. 经典三栏布局与智能清单
- **智能清单**：今天（含逾期提示）、最近 7 天、收集箱、所有任务、已完成、垃圾桶。
- **自定义清单与标签**：支持自定义颜色与图标点、左侧拖拽任务归类、按清单/标签快速筛选。

### 2. 自然语言快速添加（Smart Quick Add）
输入时自动解析语义并实时预览识别标签：
- **日期与时间**：`今天`、`明天`、`后天`、`大后天`、`下周三`、`2026-12-31`、`12月31日`、`下午3点半`、`15:30`
- **优先级**：`!高` / `!中` / `!低` / `!3` / `!2` / `!1`
- **标签与清单**：`#标签名`、`~清单名`
- **重复周期**：`每天`、`工作日`、`每周`、`每月`

示例：`明天下午3点半 提交季度总结 !高 #重要 #汇报 ~工作项目`

### 3. 多视图切换与拖拽
- **列表视图**：按置顶、已过期、今天、明天、后续安排、未设日期自动分组折叠，勾选框按优先级着色。
- **看板视图**：支持按「日程 / 清单 / 优先级」分组，支持跨列拖拽更新任务属性。
- **四象限视图（艾森豪威尔矩阵）**：按重要/紧急程度分为四个象限，支持跨象限拖拽与象限内直接快速新建。

### 4. 任务详情、循环任务与番茄专注
- **右侧详情面板**：编辑标题、到期日期/时间、重复周期、子任务检查清单（含进度条）、描述笔记、置顶、复制、软删除撤销与彻底删除。
- **循环任务顺延**：完成 `每天 / 工作日 / 每周 / 每月` 周期任务时，自动推进到期日到下一周期并重置子任务状态。
- **内置番茄钟**：支持 15 / 25 / 45 / 5 分钟预设，可绑定具体任务并累计专注时长。
- **效率增强**：`Ctrl+K` 全局搜索、`N` / `/` 快速聚焦新建、浅色/深色主题切换、JSON 备份导出与合并/覆盖导入。

---

## 技术架构

| 层级 | 说明 |
| --- | --- |
| 桌面容器 | **Go 1.26 + Wails v2**（Windows WebView2 / macOS WKWebView / Linux WebKitGTK），纯 Go 编译无需 .NET 或外部运行库 |
| 前后端通信 | 通过 Wails 绑定方法 `window.go.main.App.HandleApi` 进行进程内 RPC 调用，**不监听本地 TCP 端口** |
| 前端界面 | 原生 HTML5 + CSS3（CSS 变量主题）+ 模块化 Vanilla JS，通过 `//go:embed all:public` 内嵌到二进制中 |
| 本地持久化 | 纯 Go `TaskStore` 采用互斥锁 + `.tmp` 临时文件原子替换写入 JSON |
| 伴随 Web 模式 | 保留 `server.js`（Node.js 22 内置 `node:http` + `node:sqlite`）用于浏览器运行与回归测试 |

### 数据存储路径
- **桌面端**：优先保存在可执行文件同级目录 `data/tickflow-data.json`（便携模式）；若目录只读则回退至系统标准配置目录（`os.UserConfigDir()/TickFlow/tickflow-data.json`）。
- **Node.js Web 模式**：存储于 `data/tickflow.db`（SQLite）。两种模式导出的 JSON 备份格式可互通导入。

---

## 构建与运行

### 前置依赖
- **Go 1.24+**（推荐 Go 1.26+）
- 运行平台系统 WebView：
  - **Windows**：Edge WebView2 Runtime（Windows 10/11 通常已预装）
  - **macOS**：Xcode Command Line Tools（系统内置 WKWebView）
  - **Linux**：`libgtk-3-dev`、`libwebkit2gtk-4.0-dev`（或 `4.1`）

### 编译独立可执行程序

#### Windows（零 CGO 单文件 GUI）
```bash
# 可选：更新 Windows 图标资源（仓库已附带 rsrc_windows_amd64.syso）
CGO_ENABLED=0 go run github.com/akavel/rsrc@latest -ico build/windows/icon.ico -arch amd64 -o rsrc_windows_amd64.syso

# 编译为独立无命令行窗口的 TickFlow.exe
CGO_ENABLED=0 go build -tags production -ldflags="-s -w -H windowsgui" -o dist/TickFlow.exe .
```

#### macOS / Linux（使用 Wails CLI 或 Go 原生构建）
```bash
# 使用 Wails CLI（推荐打包 .app / 二进制）
wails build

# 或直接使用 go build
go build -tags production -o dist/TickFlow .
```

### 可选：Node.js 本地 Web 模式（开发调试）
```bash
# 需要 Node.js >= 22（使用内置 node:sqlite）
npm start
# 访问 http://127.0.0.1:3456
```

---

## 测试验证

```bash
# 运行 Go 后端与持久化测试
CGO_ENABLED=0 go test -v ./...

# 运行前端自然语言解析器与 Node API 集成测试
npm test
```

---

## 快捷键与目录结构

| 快捷键 | 功能 |
| --- | --- |
| `N` / `/` | 聚焦顶部快速添加框 |
| `Ctrl + K` / `Cmd + K` | 打开全局搜索面板 |
| `Esc` | 关闭弹窗或任务详情面板 |

```text
NeoTickFlow/
├── main.go                    # Wails v2 应用入口与资源嵌入
├── app.go                     # Wails 前端绑定 RPC 接口
├── store.go                   # 跨平台本地存储、CRUD、循环任务与导入导出
├── store_test.go              # Go 单元测试与生命周期测试
├── wails.json                 # Wails 跨平台构建配置
├── build/
│   ├── appicon.svg            # 矢量主图标
│   ├── appicon.png            # 512x512 跨平台 PNG 图标
│   └── windows/icon.ico       # Windows 多分辨率图标
├── public/
│   ├── index.html             # 主界面结构
│   ├── favicon.svg            # 页面图标
│   ├── css/style.css          # 浅色/深色主题与三栏/看板/四象限样式
│   └── js/
│       ├── api.js             # Wails RPC / Fetch 双模式适配层
│       ├── parser.js          # 自然语言快速添加解析器
│       └── app.js             # 状态管理、视图渲染与交互逻辑
├── server.js                  # 可选 Node.js + node:sqlite 本地服务
├── start.bat                  # Windows 一键启动 Web 模式脚本
└── tests/api.test.js          # 解析器与 HTTP/SQLite 集成测试
```

## License

[MIT](LICENSE)
