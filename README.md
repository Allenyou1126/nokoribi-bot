# Nokoribi-bot

基于 Hono 的 QQ Bot 程序，适配 QQ 官方 Bot 框架。

仓库以 pnpm workspace 的 Monorepo 形式管理两个应用：

- `apps/server`：Hono HTTP 服务与 Bot 运行时
- `apps/dashboard`：Vite + React + React Router 的 SPA Dashboard（当前为占位页面）

## 依赖

- Node.js 24
- pnpm 12.22.0

## 技术栈

**Server**

- [Hono](https://hono.dev/) + `@hono/node-server`：HTTP 服务与静态资源托管
- [qq-official-bot](https://github.com/zhinjs/qq-official-bot)：QQ 官方 Bot SDK
- [log4js](https://log4js-node.github.io/log4js-node/)：日志
- [zod](https://zod.dev/)：配置校验

**Dashboard**

- [Vite](https://vite.dev/)：开发服务器与构建
- [React](https://react.dev/)：UI
- [React Router](https://reactrouter.com/)：SPA 路由

## 目录结构

```text
.
├── apps/
│   ├── server/                 # Hono 服务端
│   │   ├── scripts/            # 构建时拷贝 Dashboard 产物
│   │   ├── src/
│   │   │   ├── app.ts          # Hono 应用组装
│   │   │   ├── main.ts         # 进程入口
│   │   │   ├── libs/           # 配置、日志、插件契约与加载器
│   │   │   ├── middlewares/    # 请求日志、Dashboard 静态资源
│   │   │   ├── plugins/        # 插件（<id>/index.ts）
│   │   │   └── routes/         # API 路由
│   │   └── tsdown.config.ts
│   └── dashboard/              # React SPA
│       ├── public/
│       ├── src/
│       │   ├── hooks/
│       │   ├── layouts/
│       │   ├── lib/
│       │   ├── pages/
│       │   ├── styles/
│       │   ├── main.tsx
│       │   └── router.tsx
│       └── vite.config.ts
├── nokoribi.config.json.example
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── package.json                # workspace 根命令
```

## 安装

```bash
pnpm install
```

## 开发

同时启动 Hono 服务端与 Vite Dashboard：

```bash
pnpm dev
```

- Server：<http://localhost:15156>
- Dashboard：<http://localhost:5173>

Vite 会把 `/api` 请求代理到 `http://127.0.0.1:15156`，占位页面通过
`GET /api/health` 显示 API 连接状态。也可以用 `pnpm dev:server` 或
`pnpm dev:dashboard` 单独启动任一应用。

## 构建与运行

```bash
pnpm build
pnpm start
```

`pnpm build` 先构建 Dashboard，再把产物拷贝到
`apps/server/dist/public`，最后由 tsdown 以 `unbundle` 模式构建服务端，保留
`libs/`、`plugins/` 等目录结构；`pnpm start` 会在构建后通过 Hono 同时提供
API 与 Dashboard。访问
<http://localhost:15156> 即可打开页面。

React Router 使用 Browser History，生产环境由 Hono 对接受 `text/html` 的
非 `/api` GET 请求回退到 `index.html`；缺失的静态资源与 `/api/*` 不会参与回退。

也可以单独构建：

```bash
pnpm build:dashboard
pnpm build:server
```

## 配置

复制示例配置并按需修改（`nokoribi.config.json` 已被 gitignore）：

```bash
cp nokoribi.config.json.example nokoribi.config.json
```

配置加载时会从启动目录逐级向上查找 `nokoribi.config.json`，因此在仓库根目录
或 `apps/server` 内启动都能读到同一份配置；不存在时使用默认值。启动日志会
打印实际使用的配置文件路径。

```json
{
    "logLevel": "${NOKORIBI_LOG_LEVEL:-info}",
    "server": {
        "listen": "${NOKORIBI_LISTEN:-0.0.0.0}",
        "port": "${NOKORIBI_PORT:-15156}"
    }
}
```

字段说明：

- `logLevel`：控制台最低日志级别，可选 `error` / `warn` / `info` / `debug`
- `server.listen`：监听地址，默认 `0.0.0.0`
- `server.port`：监听端口，默认 `15156`
- `plugins`：按插件 id 保存的配置对象，默认 `{}`，预留给后续插件配置

字符串值支持环境变量模板，展开后由 zod 校验：

- `${VAR}`：变量缺失时报错
- `${VAR:-default}`：变量缺失或为空时使用默认值

## API

```http
GET /api/health
```

```json
{
    "status": "ok",
    "service": "nokoribi-bot",
    "version": "0.2.0",
    "uptime": 42,
    "timestamp": "2026-12-02T14:00:00.000Z"
}
```

## 插件

插件位于 `apps/server/src/plugins/<id>/index.ts`，默认导出 `definePlugin()`：

```ts
import { definePlugin } from "@/libs/plugin";

export default definePlugin({
    id: "vv-pic",
    async setup({ cmd, api, bot, logger }) {
        // 注册命令、API 路由或 Bot 事件
    },
});
```

- 启动时自动扫描 `src/plugins` 的一级子目录，按目录名升序串行初始化；
  以 `.` 或 `_` 开头的目录会被忽略。
- 入口按 `index.ts` → `index.mjs` → `index.js` 查找，其他文件属于该插件的
  私有模块；入口必须默认导出 `definePlugin()` 的返回值。
- `setup` 会在 `createApp()` 之前执行，`api` 是挂载在 `/api` 下的 Hono
  实例，因此在 `setup` 中注册的路由可以正常生效。
- 插件 id 必须非空且唯一；模块导入、结构校验或 `setup` 抛错都会终止启动。
- 新增插件目录或修改入口后需要重启 `pnpm dev`。
- 构建使用 tsdown 的 `unbundle` 模式，插件输出为
  `apps/server/dist/plugins/<id>/index.mjs`；不要改回单文件打包，否则运行时
  无法发现插件。

## 命令

| 命令             | 说明                                    |
| ---------------- | --------------------------------------- |
| `pnpm dev`       | 并行启动 Server 与 Dashboard 开发服务器 |
| `pnpm build`     | 构建 Dashboard 与服务端                 |
| `pnpm start`     | 构建并由 Hono 托管 Dashboard 与 API     |
| `pnpm typecheck` | 对两个应用执行 `tsc --noEmit`           |
| `pnpm lint`      | oxlint 检查整个仓库                     |
| `pnpm lint:fix`  | oxlint 自动修复                         |
| `pnpm format`    | oxfmt 格式化整个仓库                    |

当前没有测试框架。
