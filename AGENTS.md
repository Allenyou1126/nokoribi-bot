# AGENTS.md

对于库的用法，优先在 AGENTS.md 中的链接里寻找文档，找不到再在项目中寻找已有的写法作为参考，最后再尝试阅读库的源码。

常用库文档：

- [qq-official-bot](https://github.com/zhinjs/qq-official-bot#readme) — QQ 官方 Bot SDK（npm 包名同为 `qq-official-bot`，内部也使用 log4js）
- [log4js](https://log4js-node.github.io/log4js-node/) — 本项目日志库
- [zod](https://zod.dev/) — 配置 schema 与校验
- [Hono](https://hono.dev/docs/) — HTTP 服务
- [Kysely](https://kysely.dev/) — SQLite 查询构建与迁移
- [better-sqlite3](https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md) — SQLite 驱动
- [Vite](https://vite.dev/guide/) — Dashboard 构建与开发服务器
- [React Router](https://reactrouter.com/) — Dashboard 路由

## 命令

只能通过 `pnpm run <script>` 执行 package.json 中定义的脚本，**禁止直接执行 node_modules 下的工具**（如 `./node_modules/.bin/oxlint`）。Monorepo 根目录与各应用目录都可以执行脚本。

根目录（聚合两个应用）：

- `pnpm dev` — 并行启动 Server（`tsx watch`）与 Dashboard（`vite`）
- `pnpm build` — 先构建 Dashboard，再构建 Server（含静态资源拷贝）
- `pnpm start` — 构建后由 Hono 托管 Dashboard 与 API
- `pnpm typecheck` — 对两个应用执行 `tsc --noEmit`
- `pnpm lint` / `pnpm lint:fix` — oxlint
- `pnpm format` — oxfmt

应用目录（如 `apps/server`、`apps/dashboard`）：

- Server：`pnpm build`（tsdown `unbundle` → `dist/main.mjs` 与 `dist/plugins/**`）、`pnpm dev`、`pnpm start`、`pnpm typecheck`
- Dashboard：`pnpm build`（`tsc --noEmit` + `vite build`）、`pnpm dev`、`pnpm preview`、`pnpm typecheck`
- 没有测试框架。

Nix：

- `nix build .#nokoribi-bot` — 构建包含 Dashboard 与生产依赖的包
- `nix flake check` — 包冒烟、NixOS 模块求值，以及模块生成配置与 `ConfigSchema` 的键同步检查
- `nix fmt flake.nix nix/*.nix` — 使用 nixfmt 格式化 Nix 文件

## 结构

- `flake.nix`：导出 `packages`、`overlays`、`nixosModules`、`checks` 与 `formatter`
- `nix/source.nix` / `nix/deps.nix` / `nix/package.nix`：源码过滤、pnpm store 固定与包构建
- `nix/check-config.mjs`：`nix flake check` 导入构建产物中的 `ConfigSchema`，校验模块生成的配置键与 schema 一致
- `nix/module.nix`：`services.nokoribi-bot` NixOS 模块；配置写入 `/etc/nokoribi-bot/nokoribi.config.json`，服务工作目录为 `dataDir`
- `apps/server/`：Hono 服务端，入口 `src/main.ts`
- `apps/server/src/app.ts`：组装中间件、`/api` 路由与 Dashboard 静态资源
- `apps/server/src/libs/config.ts`：从 cwd 向上查找 `nokoribi.config.json`，展开 `${VAR}` / `${VAR:-default}` 环境变量模板后用 zod 校验，导出 `AppConfig`
- `apps/server/src/libs/logger.ts`：配置 log4js 控制台日志并按 `logLevel` 过滤；需在创建 Bot 前调用，SDK 内部日志会复用同一份配置
- `apps/server/src/libs/command.ts`：链式命令注册表、参数解析与触发匹配
- `apps/server/src/libs/command-dispatcher.ts`：监听群聊/私聊消息，从文本段提取命令输入并交给命令注册表分发
- `apps/server/src/libs/plugin.ts`：插件契约（`PluginContext` / `PluginDefinition` / `definePlugin`）
- `apps/server/src/libs/plugin-loader.ts`：启动时扫描 `src/plugins`（构建后为 `dist/plugins`），动态导入、校验并串行初始化插件
- `apps/server/src/libs/database/index.ts`：打开 SQLite 连接（better-sqlite3 + Kysely），配置 WAL/外键/忙等待，导出 `initDatabase()` / `getDatabase()` / `closeDatabase()`
- `apps/server/src/libs/database/schema.ts`：`DatabaseSchema` 声明合并入口与 `SchemaRegistry`；各模块注册自己的 schema 和迁移
- `apps/server/src/middlewares/logger.ts`：Hono 请求日志中间件，按 `-->` / `<--` / `xxx` 记录请求、响应与异常请求（分类 `http`，4xx 记 warn、5xx 记 error）
- `apps/server/src/middlewares/dashboard.ts`：托管 Dashboard 构建产物，接受 `text/html` 的非 `/api` GET 请求回退到 `index.html`
- `apps/server/src/plugins/`：插件目录，每个插件为 `<id>/index.ts` 并默认导出 `definePlugin()`；启动时自动发现，新增插件后需重启 dev 进程
- `apps/server/src/plugins/furry-image/`：读取上游 `furimg_*` 表与配置目录 `data/furimg/` 图片，注册 `/来只毛 [名称]`、`/来只<名称>`；本地图片经素材管理上传为 `qqbot-media://` 后嵌入 Markdown，与“再来一张”按钮同条发送；提供 `/api/furry-image/*` 管理 API（Bearer Token + `furry-image` 角色）
- `apps/server/src/plugins/guess-word/`：用 BGE-small 整句相似度做群聊猜词；`/猜词` 开关/选库/跳过/TopK/榜单，玩家用 `/猜词 分数/字数` 与独立的 `/提交猜词`；`/猜词` 无参数显示 Markdown 帮助；TopK、最低入榜、50/60/70 三档阈值与每库词数由 `plugins.guess-word` 配置（`topK` 默认 10、`minTopScore` 默认 20、`maxWordsPerBank` 默认 5000，0 不限）；注册 `/api/guess-word/banks` 词库管理 API（`guess-word` 角色），模型首次下载到 `data/models/`；推理在 `scorer-worker` 线程，避免阻塞主事件循环；词库词向量后台预计算并持久化到 `guess_word_bank_vectors`（`embedWords` 批量、启动回填）；TopK 满后按 `hintIntervalMinutes` 定时提示，支持群级开关与提示词回写 TopK；词库有 `isHintBank` 全局提示词库开关，候选为群词库并集加提示词库并集；同群同北京时间自然日目标词去重（`guess_word_daily_words`，跳过/关闭保留）；提示发出后等待至少 `hintGuessAttempts`（默认 5）次猜测尝试才启动下一间隔；回复引用触发消息；不支持的消息类型不参与评分（不按文本内容过滤）；旧 `keyword_bomb_*` 表保留
- `apps/server/src/plugins/join-approval/`：监听入群申请，按 `join_approval_groups` 中的每群配置与加群备注关键词自动通过；注册 `/api/join-approval/*` 群级配置与群组列表 API（Token + 群管理员守卫）；QQ 等级条件仅 Dashboard 禁用占位，不参与判定
- `apps/server/src/routes/api.ts`：JSON API，当前提供 `GET /api/health`
- `apps/server/scripts/copy-dashboard.mjs`：构建时把 `apps/dashboard/dist` 复制到 `apps/server/dist/public`
- `apps/dashboard/`：Vite + React SPA，入口 `src/main.tsx`，路由 `src/router.tsx`
- `apps/dashboard/src/styles/`：`tokens.css`、`base.css`、`shell.css`、`ui.css` 为入口样式；`overview.css`、`login.css`、`users.css`、`furry-image.css`、`guess-word.css`、`join-approval.css` 由对应页面模块 import，随路由懒加载
- `apps/dashboard/src/components/ui/`：`Switch`、`Chip`/`ChipList`、`Gate`、`SaveBar` 共享控件，样式集中在 `src/styles/ui.css`，页面只保留布局与状态修饰
- `apps/dashboard/src/pages/FurryImagePage.tsx`：毛毛图库页面，调用 `/api/furry-image/*` 管理毛毛、别名与图片，需要 `furry-image` 角色
- `apps/dashboard/src/pages/JoinApprovalPage.tsx`：入群审批设置页，调用 `/api/join-approval/*` 管理每群开关与关键词条件；等级条件为禁用占位
- `apps/dashboard/src/pages/GuessWordPage.tsx`：猜词词库页，调用 `/api/guess-word/banks` 管理全局词库；表格列表 + 双栏编辑器 + 导入/删除，需要 `guess-word` 角色
- `apps/dashboard/src/pages/UsersPage.tsx`：用户与角色管理页，调用 `/api/auth/users`、`/api/auth/roles` 与角色/超级用户更新接口；查看需 SuperUser 或 `auth-user-read`，角色编辑需 `auth-role-manage`，SuperUser 编辑需 `auth-superuser-manage`
- `apps/dashboard/src/lib/users-api.ts`：用户与角色 API 客户端；`src/lib/guess-word-api.ts`：词库管理 API 客户端；`src/auth/permissions.ts`：前端能力判断；`src/styles/users.css`：用户页与编辑弹窗样式（页面模块懒加载）
- `apps/dashboard/vite.config.ts`：开发端口 5173，`/api` 代理到 `http://127.0.0.1:15156`
- 路径别名 `@/*` → 各自应用内的 `src/*`（tsconfig paths；Server 另有 tsdown alias，Dashboard 另有 Vite alias）

## 配置

默认读取 `nokoribi.config.json`，从启动目录向上查找（仓库根目录或应用目录均可）；已被 gitignore，可参考根目录 `nokoribi.config.json.example`，文件不存在时使用 schema 默认值。字符串值支持 `${VAR}` 与 `${VAR:-default}` 模板，展开后由 zod schema 校验。`server.port` 使用 `z.coerce.number()`，因此可以写成环境变量模板。`database.file` 默认 `./data/nokoribi.db`，相对路径相对配置文件目录解析。

## 约定

- tsconfig 开启 `verbatimModuleSyntax` + `isolatedModules`：类型导入必须使用 `import type`
- 构建必须保留 tsdown 的 `unbundle: true` 与 `root: "src"`，否则 `dist` 中不会保留插件文件，运行时无法发现插件
- 数据库访问统一通过 Kysely，禁止手写 SQL；表结构只能通过模块注册的迁移修改
- 每个模块在 `setup` 中调用 `database.schemas.register({ name, migrations })` 注册自己的 schema；全部插件加载完成后由 `database.migrate()` 执行迁移
- 模块用 `declare module "@/libs/database"` 扩充 `DatabaseSchema`；声明合并必须使用 `interface`，需在对应行加带理由的 `oxlint-disable-next-line typescript/consistent-type-definitions`
- Bot 消息统一使用上游 `qq-official-bot` 的 `segment` 构建 `Sendable`，直接传给 `session.reply` 或 `ctx.bot` 的发送方法，不自定义消息段结构
- Bot 命令注册裸名（不含 `/`）；`command-dispatcher` 统一处理前缀：群聊 @ 消息可省略 `/`，群聊非 @ 与私聊必须带 `/`
- Nix 包通过 `nix/deps.nix` 的 `fetchPnpmDeps` 固定 pnpm store；修改 `pnpm-lock.yaml` 或 `package.json` 后，用 `nix build --no-link .#nokoribi-bot` 触发哈希不匹配并回填新的 hash
- `guess-word` 的 `onnxruntime-node` postinstall 由 `pnpm-workspace.yaml` 的 `allowBuilds` 关闭，使用包内 CPU 二进制；不要打开，否则可能触发 CUDA 下载
- Nix 构建会在安装阶段重装生产依赖；`apps/server/dist/node_modules` 是 tsdown 为未声明依赖复制的产物，不要用会连它一起删除的通配 `find ... -name node_modules`
- 每次完成一次完整修改后提交到 Git，使用语义化提交（conventional commits），Commit Message 末尾以 `Assisted-By: [Agent Name]:[Model Name]` 注明所用 Agent
