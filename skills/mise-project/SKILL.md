---
name: mise-project
description: mise 项目的通用长期工程规范。用于所有 runtimeStrategy=mise 项目的创建、开发、调试、预览、构建和启动，让 Agent 以根目录 mise.toml 为环境与运行协议，并通过 mise run 执行工程任务。项目可以来自导入，也可以由其他入口创建；不要用于普通 Meoo 脚手架项目。
---

# Mise 项目规范

这是一个采用 Mise 工程协议的项目。来源不影响运行规则：已有源码时保留原技术栈、目录、编码规范和包管理器；空项目则按用户目标创建工程，并同步建立 `mise.toml`。

开发应用内的 Excel/CSV 上传功能时，沿用当前工程的 UI、解析库和业务 API。Mise 项目自行实现页面交互；项目历史数据恢复只用于用户明确指定的迁移任务。

## 平台边界

项目最终必须通过单一 HTTP 端口提供 Web 页面、Web 服务或 HTTP API。CLI/TUI、原生桌面或移动应用、库/SDK、批处理、无 HTTP 入口的 Worker 等非 Web 产物不属于平台可运行范围；不要擅自将其改造成 Web 应用。

项目运行所需的外部依赖必须能从 Sandbox 和正式发布环境通过公网访问。不得依赖企业内网/VPC、VPN、宿主机、局域网、用户电脑上的服务，或并非由项目自身启动的 `localhost`/`127.0.0.1` 服务。新增依赖或修改集成时持续检查这个约束，而不只在首次导入时检查。

正式发布的函数实例无状态且可能横向扩缩容，不建议使用 SQLite 或其他本地文件存储作为正式持久化方案。本地文件不能可靠保留或在实例间共享；持久化、并发写入和多实例共享数据必须使用运行环境可经公网访问的外部托管存储。开发环境已有 SQLite 时，只能将其视为临时或演示数据并明确告知用户。

## 运行协议

根目录 `mise.toml` 是环境和工程命令的权威协议：

- `[tools]`：语言运行时和通用工具版本。
- `tasks.install`：安装项目依赖。
- `tasks.dev`：开发预览。
- `tasks.build`：生产构建。
- `tasks.start`：服务端产物启动，仅服务端项目需要。
- `[meoo.deploy]`：发布模式及静态输出目录或服务端口。

静态发布使用 `mode = "static"` 和 `output`，不配置部署端口。服务端发布使用 `mode = "server"` 和 `port`，不配置静态输出目录。

发布协议必须按模式完整声明任务，且每个已声明 task 的 `run` 命令必须非空、可独立执行：

- 所有可预览项目都必须声明 `tasks.dev`。
- 静态模式必须声明有效的 `[meoo.deploy].output`。源码需要生成静态产物时必须声明 `tasks.build`；只有产物就是原始静态文件（例如纯 HTML，`output = "."` 或现有静态目录）时才可省略。项目存在依赖时必须声明 `tasks.install`。
- 服务端模式必须声明 `tasks.start` 和有效的 `[meoo.deploy].port`。服务启动依赖编译产物时必须声明 `tasks.build`，存在项目依赖时必须声明 `tasks.install`。不得用 `tasks.dev` 代替生产启动任务。
- 不得为了省略任务把安装或构建隐式塞进 `tasks.dev` 或 `tasks.start`；安装、构建、预览和生产启动应各自承担单一职责。只有项目确实没有对应步骤时才允许省略 `tasks.install` 或 `tasks.build`。

任务之间存在前置关系时必须用 Mise task dependency 显式声明，不能只依赖操作者记住执行顺序。例如编译型项目的开发服务需要先生成二进制时，应让 `tasks.dev` 声明 `depends = ["build"]`；生产启动依赖构建产物时，`tasks.start` 同样声明对 `build` 的依赖。使用 `mise tasks deps` 检查依赖图，避免循环依赖；不要在 `run` 中再次手写 `mise run build && ...`。

平台配置的开发预览环境变量由服务端在启动时注入 `mise run dev` 的进程环境，Mise task 及其子进程可直接读取。不得把开发环境变量值，尤其是密钥，写回 `mise.toml`、task 命令或仓库内 `.env` 文件。`mise.toml` 的 task 环境配置只用于不敏感且可提交的固定默认值；正式环境变量由发布平台注入，与开发预览变量分开管理。

开发预览和正式发布的项目根目录不同：Sandbox 预览通常在 `/home/project`，发布镜像内固定在 `/code`。Mise tasks 会以各自环境的项目根目录作为当前工作目录执行，因此 `tasks.install`、`tasks.dev`、`tasks.build`、`tasks.start` 及其调用的项目脚本不得写死 `/home/project` 或 `/code`。项目内文件统一使用相对路径（如 `./dist/server.js`、`./scripts/start.sh`）或基于当前工作目录解析；只有平台系统路径才可以使用绝对路径。

## 开发预览

Sandbox 开发预览统一使用 `3015`：`tasks.dev.run` 必须显式让浏览器入口绑定 `0.0.0.0:3015`。已有项目使用其他开发端口时，保留其技术栈和脚本结构，只做运行所需的最小端口适配；生产服务仍使用 `[meoo.deploy].port` 声明自己的真实端口，不要求与预览端口相同。

每个项目最终只能在 `3015` 暴露一个浏览器预览入口。全栈项目可以在容器内运行多个进程和内部端口，但必须由 `3015` 上的 SSR/全栈服务或反向代理统一承接浏览器请求；内部后端端口不得作为额外的对外预览入口。

`tasks.dev.run` 必须在命令中显式体现 `3015`，启动后的实际浏览器入口也必须监听该端口；不要依赖框架默认端口或平台额外注入 `PORT`。修改启动配置后必须重启 `mise run dev`，再通过 `3015` 执行 HTTP 健康检查，不能沿用旧进程作为验证结果。

Meoo 编辑器通过跨域 iframe 加载预览。健康检查除状态码外，还必须检查入口、重定向最终页和错误页的真实响应头：

- 移除 Sandbox 预览响应中的 `X-Frame-Options: DENY`、`SAMEORIGIN` 和已废弃的 `ALLOW-FROM`。
- `Content-Security-Policy` 的 `frame-ancestors` 不得为 `'none'`、`'self'` 或遗漏实际 Meoo 编辑器父页面来源；没有明确要求时在预览环境省略该指令。
- 优先最小修改 Helmet、框架 headers、Web 服务器或响应钩子，不关闭与 iframe 无关的安全头。
- 修改后重启 `mise run dev`，使用 `curl -sS -D - -o /dev/null http://127.0.0.1:3015/`（需要时加 `-L`）验证真实响应头；只改源码但未验证不能视为预览成功。

纯 HTML 或已有原始静态文件本身就是发布产物的项目，不要引入前端框架或额外 `package.json`。使用 Mise 声明的 Python，通过 `python -m http.server 3015 --bind 0.0.0.0` 提供预览；`[meoo.deploy].output` 指向实际静态目录。单 HTML 入口不是 `index.html` 时补最小入口；多 HTML 保留原目录、页面链接和相对资源关系。验证时枚举并逐一检查入口，以及 HTML 引用的 CSS、JavaScript 和图片资源。

平台镜像会在 `/opt/mise` 预热 Java 17 和 21，并固定提供 Maven 3.9.16 和 Gradle 8.8。项目仍必须根据自身约束在 `[tools]` 明确声明 Java 版本，但不得声明 `maven` 或 `gradle` tool，避免 Mise backend 的远端版本解析和跨用户缓存问题；已有声明时移除它。

- Maven 项目已有 Wrapper 时优先调用 `./mvnw`，没有 Wrapper 时直接使用系统 `mvn`。平台 Maven 只支持 3.9.16，不得要求或尝试切换平台版本。
- Gradle 项目已有 Wrapper 时优先调用 `./gradlew`，没有 Wrapper 时直接使用系统 `gradle`。平台 Gradle 只支持 8.8，不得要求或尝试切换平台版本。
- 不得为了命中缓存篡改项目要求的 Java 版本；其他 Java 版本仍由 `mise install` 按需安装。不得因为依赖下载慢或工具缺失把 Gradle 项目改写成 Maven 项目，反之亦然。

PHP 项目必须使用系统包安装 PHP，避免 Mise PHP backend 源码编译：

- 不在 `[tools]` 中声明 `php`；已有声明时移除。PHP-only 项目可以不声明 `[tools]`。
- `tasks.install` 必须先执行 `apt-get update` 和 `apt-get install ... php-cli`，再执行 `php --version`、`php -m` 验证安装；按项目实际依赖补充 PHP 扩展，不得只打印“环境已就绪”或直接执行版本检查。
- 项目使用 Composer 时，在同一安装任务中安装 Composer、执行 `composer --version` 和项目依赖安装；不从源码编译 PHP。
- 预览、构建和启动写入对应 Mise tasks，并统一通过 `mise run` 执行。

## 工作规则

1. 修改前读取与任务直接相关的项目文件；存在 `mise.toml` 时先读取它。
2. 工具版本缺失或变化时先执行 `mise install`，再使用 `mise run install`、`mise run dev`、`mise run build`、`mise run start` 执行已声明任务。平台已通过系统配置预信任项目根目录，不要先让安装失败再 trust；兼容旧 Sandbox 时，仅在明确报告未信任后执行一次 `mise trust --yes ./mise.toml` 再重试。
3. 修改依赖、运行时版本、命令、端口或输出目录时，同步维护 `mise.toml`。
4. 优先复用原项目脚本。`mise.toml` 应编排现有命令，而不是复制复杂构建逻辑。
5. 遇到环境问题先用 `mise current`、`mise tasks` 和相关任务日志诊断，不依赖 Sandbox 偶然预装的全局工具。
6. 只有用户明确要求发布时才执行构建和发布；普通代码修改只恢复预览并做必要检查。
7. 创建或修改任务后，检查 `mise.toml` 及其调用脚本是否硬编码 `/home/project` 或 `/code`；确保同一任务能分别从预览项目根目录和发布项目根目录执行。
8. 完成修改前按发布模式校验必需 task、部署字段及非空命令，不能只验证 `tasks.dev` 能启动就认定协议完整。
9. 检查 install、build、dev、start 的真实依赖关系；有依赖时使用 task `depends` 明确表达，并实际执行入口 task 验证依赖链。
10. 普通开发和预览不执行数据库迁移、生产发布或云资源开通；只有用户明确要求相应操作时才执行。

## 空项目

- 根据用户需求选择技术栈，不因为 `runtimeStrategy=mise` 固定为 React 或 Node.js。
- 创建代码的同时生成 `mise.toml`，声明真实工具版本和任务，并遵循上述开发预览规则。
- 未明确技术栈时选择满足需求的轻量方案，不复制普通 Meoo 项目的默认脚手架。

## 维护边界

- 对已有工程，不迁移框架、不替换包管理器、不重建脚手架，除非用户明确要求。
- 不加载 `react-design` 规范约束未知项目的路由、组件库、Tailwind 或目录结构。
- 不随意提升运行时大版本；优先遵循项目版本文件和锁文件。
- 不将密钥写入 `mise.toml`。需要运行环境变量时使用平台环境变量配置。
- `mise.toml` 缺失或无法解析时，按本协议重新分析并做最小修复。
- 不删除或覆盖项目已有的 Docker、CI 和运行配置；它们仍是维护和诊断依据。
