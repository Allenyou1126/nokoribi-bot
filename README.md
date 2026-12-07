# Nokoribi-bot

基于 Hono 的 QQ Bot 程序，适配 QQ 官方 Bot 框架。

仓库以 pnpm workspace 的 Monorepo 形式管理两个应用：

- `apps/server`：Hono HTTP 服务与 Bot 运行时
- `apps/dashboard`：Vite + React + React Router 的 SPA Dashboard

## 依赖

- Node.js 24
- pnpm 12.22.0

## 技术栈

**Server**

- [Hono](https://hono.dev/) + `@hono/node-server`：HTTP 服务与静态资源托管
- [qq-official-bot](https://github.com/zhinjs/qq-official-bot)：QQ 官方 Bot SDK
- [log4js](https://log4js-node.github.io/log4js-node/)：日志
- [zod](https://zod.dev/)：配置校验
- [Kysely](https://kysely.dev/) + [better-sqlite3](https://github.com/WiseLibs/better-sqlite3)：类型安全的 SQLite 查询与迁移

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
│   │   │   ├── libs/           # 配置、日志、插件契约、加载器与数据库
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

## Nix

仓库提供 `flake.nix`，导出：

- `packages.<system>.default` / `packages.<system>.nokoribi-bot`：服务端、Dashboard 与生产依赖
- `overlays.default`：`nokoribi-bot`
- `nixosModules.default` / `nixosModules.nokoribi-bot`：NixOS systemd 服务模块
- `checks`：包冒烟与模块求值检查

当前支持 `x86_64-linux` 与 `aarch64-linux`。

`nix flake check` 会导入构建产物里的 `ConfigSchema`，校验 NixOS 模块生成的
`nokoribi.config.json` 与仓库配置 schema 的键完全一致；配置 schema 变更后
如果模块没有同步更新，检查会失败。

### 构建与运行

```bash
nix build .#nokoribi-bot
nix flake check
```

产物在 `result/`，二进制为 `result/bin/nokoribi-bot`。运行时仍会从当前工作
目录向上查找 `nokoribi.config.json`，因此请在配置文件所在目录启动：

```bash
cd /path/to/config
/path/to/result/bin/nokoribi-bot
```

Dashboard 已打包进 `result/lib/nokoribi-bot/apps/server/dist/public`，无需额外
的静态文件目录。

### NixOS 模块

```nix
{
  inputs.nokoribi-bot.url = "github:Allenyou1126/nokoribi-bot";

  outputs = { self, nixpkgs, nokoribi-bot, ... }: {
    nixosConfigurations.host = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [
        nokoribi-bot.nixosModules.default
        {
          services.nokoribi-bot = {
            enable = true;
            qq = {
              appId = "123456789";
              appSecret = "…";
            };
            auth = {
              tokenTtlDays = 90;
            };

            openFirewall = true;
          };
        }
      ];
    };
  };
}
```

模块会创建 `nokoribi-bot` 用户/组与 `/var/lib/nokoribi-bot` 数据目录，并生成
`/etc/nokoribi-bot/nokoribi.config.json`。服务以 `/var/lib/nokoribi-bot` 为
工作目录，数据库默认位于 `/var/lib/nokoribi-bot/data/nokoribi.db`。

常用选项：

| 选项                            | 默认值                  | 说明                                |
| ------------------------------- | ----------------------- | ----------------------------------- |
| `user` / `group`                | `nokoribi-bot`          | 专用系统用户/组                     |
| `dataDir`                       | `/var/lib/nokoribi-bot` | 状态目录，也是服务工作目录          |
| `environmentFile`               | `null`                  | 可选的 systemd EnvironmentFile      |
| `openFirewall`                  | `false`                 | 开放 `server.port`                  |
| `logLevel`                      | `info`                  | `error` / `warn` / `info` / `debug` |
| `server.listen` / `server.port` | `0.0.0.0` / `15156`     | 监听地址与端口                      |
| `database.file`                 | `./data/nokoribi.db`    | 相对路径相对 `dataDir`              |
| `qq.appId` / `qq.appSecret`     | 无默认                  | 启用时必填                          |
| `auth.tokenTtlDays`             | `90`                    | API Token 有效期；`0` 表示永久      |
| `plugins`                       | `{}`                    | 按插件 id 的配置对象                |

完整说明可直接阅读 [`nix/module.nix`](nix/module.nix)。

### 秘密值

`qq.appSecret` 默认会作为明文写入 Nix store（模块会给出 warning）。如果不想
让秘密进入 store，可以把它写成环境变量模板，并通过 `environmentFile`
提供实际值：

```nix
{
  services.nokoribi-bot.environmentFile = "/run/secrets/nokoribi-bot.env";
  services.nokoribi-bot.qq.appSecret = "\${NOKORIBI_QQ_APP_SECRET}";
}
```

`/run/secrets/nokoribi-bot.env` 示例：

```dotenv
NOKORIBI_QQ_APP_SECRET=...
```

模板值在求值期不会做长度检查，运行时才由 zod 校验。

> Nix 包使用 `nix/deps.nix` 中固定的 pnpm store 哈希。修改 `pnpm-lock.yaml`
> 或 `package.json` 后需要重新生成该哈希，步骤见 `AGENTS.md`。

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
    },
    "database": {
        "file": "${NOKORIBI_DB_FILE:-./data/nokoribi.db}"
    },
    "qq": {
        "appId": "${NOKORIBI_QQ_APP_ID}",
        "appSecret": "${NOKORIBI_QQ_APP_SECRET}"
    },
    "auth": {
        "tokenTtlDays": 90
    },
    "plugins": {}
}
```

字段说明：

- `logLevel`：控制台最低日志级别，可选 `error` / `warn` / `info` / `debug`
- `server.listen`：监听地址，默认 `0.0.0.0`
- `server.port`：监听端口，默认 `15156`
- `database.file`：SQLite 文件路径，默认 `./data/nokoribi.db`；相对路径相对配置文件目录解析，`:memory:` 表示内存数据库
- `qq.appId` / `qq.appSecret`：QQ 官方 Bot 凭据，必填；可用环境变量模板提供
- `auth.tokenTtlDays`：API Token 有效期（天），默认 `90`；`0` 表示永久
- `plugins`：按插件 id 保存的配置对象，默认 `{}`，预留给后续插件配置

字符串值支持环境变量模板，展开后由 zod 校验：

- `${VAR}`：变量缺失时报错
- `${VAR:-default}`：变量缺失或为空时使用默认值

## 数据库

服务端当前只支持 SQLite，使用 [Kysely](https://kysely.dev/) 查询构建器与
[better-sqlite3](https://github.com/WiseLibs/better-sqlite3) 驱动。数据库文件
默认位于配置文件目录下的 `./data/nokoribi.db`，启动时自动创建目录，并启用
WAL、`synchronous = NORMAL`、外键约束与 5 秒 busy timeout。

### 模块化 Schema 与迁移

参考 Fraq.js 的设计，每个模块负责注册自己的 schema 与迁移；等所有插件的
`setup` 完成后，框架再统一执行迁移：

```ts
// src/plugins/vv-pic/index.ts
import type { DatabaseSchema } from "@/libs/database";
import { definePlugin } from "@/libs/plugin";

declare module "@/libs/database" {
    // oxlint-disable-next-line typescript/consistent-type-definitions -- 声明合并需要 interface
    interface DatabaseSchema {
        vv_pic_items: {
            id: number;
            url: string;
            created_at: number;
        };
    }
}

export default definePlugin({
    id: "vv-pic",
    setup({ database }) {
        database.schemas.register({
            name: "vv-pic",
            migrations: {
                "001_create_vv_pic_items": {
                    async up(db) {
                        await db.schema
                            .createTable("vv_pic_items")
                            .addColumn("id", "integer", (column) =>
                                column.primaryKey().autoIncrement()
                            )
                            .addColumn("url", "text", (column) =>
                                column.notNull()
                            )
                            .addColumn("created_at", "integer", (column) =>
                                column.notNull()
                            )
                            .execute();
                    },
                },
            },
        });
    },
});
```

要点：

- `setup` 只负责注册 schema、命令、路由等；迁移完成前不要查询数据表。
- 迁移名按对象书写顺序执行，建议使用 `001_`、`002_` 前缀；迁移记录写入
  `nokoribi_schema_migrations`，以 `schema_name + migration_name` 为主键，
  因此不同模块可以使用同名迁移。
- 表名建议加上模块前缀（如 `vv_pic_items`），避免不同模块声明同名表。
- 每条迁移在独立事务中执行，失败会回滚该条迁移并终止启动。
- 已发布的迁移不可修改或删除，只能追加新迁移。
- 表结构与查询统一使用 Kysely 的 schema builder / query builder，不要手写 SQL。
- 通过 `database.schemas.getStatus()` 可以查看各模块的已应用与待应用迁移。
- 模块通过 `declare module "@/libs/database"` 声明合并表结构，查询时直接使用
  `database.db`，无需类型断言。

## API

公开 API 默认不认证；需要认证的路由必须显式添加 `tokenAuth()`。认证使用
`Authorization: Bearer <token>`，Token 由 QQ 私聊命令签发，不依赖 OIDC 或
浏览器会话 Cookie。

### 健康检查

```http
GET /api/health
```

```json
{
    "status": "ok",
    "service": "nokoribi-bot",
    "version": "0.2.0",
    "uptime": 42,
    "timestamp": "2026-12-02T14:00:00.000Z",
    "database": {
        "driver": "sqlite",
        "status": "ok",
        "latencyMs": 0.02
    }
}
```

数据库 ping 失败时返回 HTTP 503，响应中的 `status` 与 `database.status` 均为
`error`。

### 认证与角色

| 方法     | 路径                             | 说明                                                          |
| -------- | -------------------------------- | ------------------------------------------------------------- |
| `POST`   | `/api/auth/login`                | 校验 Bearer Token；首个登录用户自动成为 super user            |
| `GET`    | `/api/auth/me`                   | 当前用户、角色与 Token 元信息                                 |
| `DELETE` | `/api/auth/token`                | 吊销当前 Token                                                |
| `GET`    | `/api/auth/users`                | 列出用户与角色（需 `auth-user-read`）                         |
| `GET`    | `/api/auth/users/:id`            | 用户详情（需 `auth-user-read`）                               |
| `PUT`    | `/api/auth/users/:id/roles`      | 替换角色数组（需 `auth-role-manage`）                         |
| `PUT`    | `/api/auth/users/:id/super-user` | 设置/取消 super user（需 `auth-superuser-manage`）            |
| `GET`    | `/api/auth/roles`                | 已有角色去重列表（需 `auth-role-read` 或 `auth-role-manage`） |

- 401 表示没有、无效或已过期的 Token；403 表示 Token 有效但角色/群权限不足。
- 首个登录用户自动成为 super user；系统至少保留一个 super user，管理 API
  拒绝取消最后一个 super user。
- 用户对象包含 `superUser` 字段；为 `true` 时跳过所有 Role 与群权限校验，但仍
  必须持有有效 Token。
- 不存在单独的 `admin` role；管理权限由以下细粒度角色表达：

| Role                    | 用途                 |
| ----------------------- | -------------------- |
| `auth-user-read`        | 查看用户列表与详情   |
| `auth-role-read`        | 查看角色列表         |
| `auth-role-manage`      | 修改用户角色         |
| `auth-superuser-manage` | 设置/取消 super user |

- Dashboard 在 `/login` 输入 Token，校验成功后保存到 `localStorage`；收到 401
  会清除本地 Token 并回到登录页。
- Dashboard 的「用户与角色」页（`/users`）：
    - 导航入口仅对 SuperUser 或 `auth-user-read` 显示；无权限直接访问时提示权限不足。
    - 查看用户、角色、Token hint 与最近使用；支持搜索与角色筛选。
    - 角色编辑需要 SuperUser 或 `auth-role-manage`；SuperUser 编辑需要 SuperUser 或
      `auth-superuser-manage`。
    - 角色候选来自 `/api/auth/roles` 与已加载用户角色并集；页面不硬编码角色词典。

### 角色与群权限守卫

路由可以显式声明认证与授权：

```ts
import {
    GroupPermission,
    requireGroupPermission,
    requireRole,
    tokenAuth,
} from "@/libs/auth";

api.get("/users", tokenAuth(), requireRole("auth-user-read"), handler);
api.get(
    "/groups/:groupOpenId/settings",
    tokenAuth(),
    requireGroupPermission({
        source: { kind: "path", name: "groupOpenId" },
        min: GroupPermission.Admin,
    }),
    handler
);
```

- `tokenAuth()` 成功后通过 `c.get("openId")` 与 `c.get("auth")` 读取当前用户。
- `requireRole(...)` 默认 ANY；`requireAllRoles(...)` 要求全部角色。
- `superUser` 为 `true` 时，`requireRole`、`requireAllRoles` 与
  `requireGroupPermission` 直接放行；`tokenAuth()` 仍然必需。
- `requireGroupPermission` 的群 ID 支持 path / query / body 三种来源；群成员
  查询失败或机器人不在群时 fail closed。
- 未加 `tokenAuth()` 的路由默认公开；敏感路由务必显式加守卫。

### Token 命令

QQ 私聊：

| 命令            | 说明                              |
| --------------- | --------------------------------- |
| `/token`        | 没有 Token 则签发；已有则显示状态 |
| `/token new`    | 重签；旧 Token 立即失效           |
| `/token revoke` | 吊销当前 Token                    |
| `/whoami`       | 返回当前私聊 openid，便于配置     |

- 一个 QQ 用户最多持有一个 Token；群聊不会签发。
- Token 只在签发消息中显示一次；泄露后立即重签。

### guess-word 词库管理

所有路由都需要 Bearer Token，并要求用户拥有 `guess-word` 角色（SuperUser 放行）。
群开关与选库走群命令，不通过 HTTP；HTTP 只管理全局词库。

| 方法     | 路径                          | 说明                                       |
| -------- | ----------------------------- | ------------------------------------------ |
| `GET`    | `/api/guess-word/banks`       | 词库列表，含词数与使用群数                 |
| `POST`   | `/api/guess-word/banks`       | 新建词库，body `{ name, words: string[] }` |
| `GET`    | `/api/guess-word/banks/:id`   | 词库详情，含完整词表                       |
| `PUT`    | `/api/guess-word/banks/:id`   | 更新名称/词表；使用中清空返回 400          |
| `DELETE` | `/api/guess-word/banks/:id`   | 删除词库；仍被群加入时返回 409             |
| `POST`   | `/api/guess-word/banks/import` | 导入词库，body `{ mode, data, name? }`     |

- 名称 1–50 字符，按 trim 后大小写不敏感查重；单个词 1–64 字符，每库最多 `maxWordsPerBank` 词（默认 5000，设为 0 不限制），重复词自动去掉。
- `import` 的 `data` 可以是 `{ "分类": ["词", ...] }` 或 `["词", ...]`；`mode` 为 `split` 时每个分类建一个词库，为 `merge` 时全部合并进 `name` 指定的词库（默认「导入词库」）。
- 同名词库会被覆盖词表；已加入该词库的群不受影响，下一轮使用新词表。
- 词库支持 `isHintBank` 全局开关：打开后该词库进入所有群的定时提示候选；`PUT` 可只更新该字段，导入覆盖已有词库时保留原值。
- 创建/更新/导入成功后会在后台补算词向量，不阻塞 HTTP 响应；接口返回结构不变，向量化失败只记日志。
- 词库列表/详情返回 `isHintBank`；Dashboard 的“猜词”页提供提示词库开关。
- 缺少/无效 Token 返回 401；没有 `guess-word` 角色返回 403；请求体非法返回 400；词库不存在返回 404；使用中删除返回 409。

### join-approval 群配置

所有路由都需要 Bearer Token，并要求 Token 对应用户是目标群的群主或管理员。
`:groupId` 是 QQ 群 `group_openid`，不是群号。等级条件当前只有 Dashboard
占位，不参与 API 或审批判定。

| 方法  | 路径                          | 说明                                                                    |
| ----- | ----------------------------- | ----------------------------------------------------------------------- |
| `GET` | `/api/join-approval/groups`   | 返回当前用户可管理的已知群；普通用户逐群校验群主/管理员，超级用户看全部 |
| `GET` | `/api/join-approval/:groupId` | 读取该群配置；未配置返回 404                                            |
| `PUT` | `/api/join-approval/:groupId` | 创建或部分更新配置；字段均可选，省略时沿用已有值                        |

`GET /groups` 返回：

```json
{
    "groups": [
        {
            "groupId": "group-openid",
            "name": "群名或群 …掩码",
            "configured": true,
            "enabled": true,
            "updatedAt": "2026-12-04T00:00:00.000Z"
        }
    ],
    "permissionErrors": 0
}
```

`permissionErrors` 是逐群权限查询失败的群数；失败的群不会出现在 `groups`
中（fail closed），Dashboard 会显示「部分群的权限读取失败」提示，而不是只显示空态。

`PUT` 请求体：

```json
{
    "enabled": true,
    "keywordsEnabled": true,
    "keywords": ["ICPC", "XCPC"],
    "expectedUpdatedAt": "2026-12-04T00:00:00.000Z"
}
```

`expectedUpdatedAt` 可选：带上读取配置时的 `updatedAt` 时，服务端只在版本仍一致时
写入，否则返回 409，避免多管理员或多标签页用旧表单覆盖新配置。Dashboard 的总开关
只发送 `enabled`，保存条件只发送 `keywordsEnabled` / `keywords`，服务端合并省略字段，
并自动带上版本。

响应为完整配置：

```json
{
    "groupId": "group-openid",
    "enabled": true,
    "keywordsEnabled": true,
    "keywords": ["ICPC", "XCPC"],
    "createdAt": "2026-12-04T00:00:00.000Z",
    "updatedAt": "2026-12-04T00:00:00.000Z"
}
```

- `keywords` 会被 trim、去空并按大小写不敏感去重；单群最多 200 个，单个最多 100 字符。
- `enabled=true` 时必须 `keywordsEnabled=true` 且至少有一个关键词，否则返回 400。
- `enabled=false` 时允许保存空关键词，便于先准备条件再开启。
- 缺少或无效 Token 返回 401；不是该群群主/管理员返回 403；未配置返回 404；请求体非法返回 400。
- `expectedUpdatedAt` 与当前配置不一致时返回 409；Dashboard 会提示并重新读取最新配置。
- 不提供 DELETE；关闭开关保留配置，重新开启即可恢复。
- 等级条件没有数据源：API 不接收等级字段，Dashboard 中的阈值输入框仅为禁用占位。

### furry-image 管理

所有路由都需要 Bearer Token，并要求 Token 对应用户拥有 `furry-image` 角色；
super user 自动放行。角色可通过 `PUT /api/auth/users/:id/roles` 分配（需要
`auth-role-manage`）。

| 方法     | 路径                                   | 说明                                                        |
| -------- | -------------------------------------- | ----------------------------------------------------------- |
| `GET`    | `/api/furry-image/furries`             | 列出毛毛、别名与图片数量                                    |
| `POST`   | `/api/furry-image/furries`             | 新增毛毛；请求体 `{"name":"俊杰"}`                          |
| `GET`    | `/api/furry-image/furries/:id`         | 毛毛详情，包含别名与图片数量（不含图片列表）                |
| `PATCH`  | `/api/furry-image/furries/:id`         | 重命名毛毛；请求体 `{"name":"新名称"}`                      |
| `DELETE` | `/api/furry-image/furries/:id`         | 删除毛毛、别名、图片记录及图片文件                          |
| `PUT`    | `/api/furry-image/furries/:id/aliases` | 绑定别名；请求体 `{"alias":"JJ"}`，已存在时移动到该毛毛     |
| `DELETE` | `/api/furry-image/furries/:id/aliases` | 解绑别名；请求体 `{"alias":"JJ"}`                           |
| `POST`   | `/api/furry-image/furries/:id/images`  | 上传图片；`multipart/form-data`，字段 `file`                |
| `GET`    | `/api/furry-image/furries/:id/images`  | 分页列出图片；`page` 默认 1，`pageSize` 默认 24（上限 100） |
| `GET`    | `/api/furry-image/images/:id/file`     | 读取图片二进制，需要同样的 Bearer Token                     |
| `DELETE` | `/api/furry-image/images/:id`          | 删除图片记录及文件                                          |

上传限制：png / jpeg / gif / webp / bmp，单张不超过 10MB。文件名由服务端生成，
图片写入配置目录下的 `data/furimg/<furryId>/`。

图片响应形如：

```json
{
    "id": 1,
    "furryId": 1,
    "path": "1/<uuid>.png",
    "url": "/api/furry-image/images/1/file"
}
```

`url` 是相对路径，读取时仍需携带 Bearer Token。例如：

图片列表按页返回，`page` 超出范围时会夹到最后一页：

```json
{
    "images": [ ... ],
    "page": 2,
    "pageSize": 24,
    "total": 87,
    "totalPages": 4
}
```

图片文件响应带 `Cache-Control: private, max-age=31536000, immutable`，图片 id
不会复用。

```bash
curl -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:15156/api/furry-image/furries

curl -H "Authorization: Bearer $TOKEN" \
  "http://127.0.0.1:15156/api/furry-image/furries/1/images?page=2&pageSize=24"

curl -H "Authorization: Bearer $TOKEN" \
  -F "file=@./fur.png" \
  http://127.0.0.1:15156/api/furry-image/furries/1/images
```

- 缺少/无效 Token 返回 401；无 `furry-image` 角色返回 403。
- 名称重复返回 409；毛毛、别名或图片不存在返回 404；请求体或图片格式非法返回 400；上传超限返回 413。
- 删除毛毛会级联删除别名与图片记录，并尽力删除对应图片文件。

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
  实例，因此在 `setup` 中注册的路由可以正常生效。数据库迁移在全部插件的
  `setup` 完成后、`createApp()` 之前执行，模块 schema 的注册方式见「数据库」。
- 插件注册的 API 默认公开；需要认证的路由显式加 `tokenAuth()`，角色或群权限
  守卫从 `@/libs/auth` 引入。
- 插件 id 必须非空且唯一；模块导入、结构校验或 `setup` 抛错都会终止启动。
- 新增插件目录或修改入口后需要重启 `pnpm dev`。
- 构建使用 tsdown 的 `unbundle` 模式，插件输出为
  `apps/server/dist/plugins/<id>/index.mjs`；不要改回单文件打包，否则运行时
  无法发现插件。

### furry-image

迁移自上游 `main` 分支的 Fraq.js 版 `src/plugins/furry-image`，读取现有
`furimg_furries` / `furimg_aliases` / `furimg_images` 三张表，以及配置目录
下的 `data/furimg/` 图片。旧库无需重新导入。

| 命令             | 说明                                                          |
| ---------------- | ------------------------------------------------------------- |
| `/来只毛 [名称]` | 随机发送一张毛毛图片；省略名称时从全部毛毛中随机              |
| `/来只<名称>`    | 按名称或别名随机发送一张指定毛毛的图片，也兼容 `/来只 <名称>` |

本地图片通过 QQ 素材管理上传为临时 `qqbot-media://` 素材，再以
`![毛毛图片](qqbot-media://...)` 嵌入 Markdown，与“再来一张”按钮在同一条
消息发送。发送完成后删除临时素材，避免占用单机器人 100 张素材配额；发送时
开启 `force_verify_image_resource`，确保平台完成图片转存后再删除。按钮是
指令按钮，点击后直接发送 `/来只毛 <规范化名称>`。发送前会读取图片尺寸并写入
Markdown，兼容手机 QQ 的图片渲染。

素材 API 仅支持 png / jpeg / gif / webp 且单张不超过 10MB。其他格式、超大
文件或素材上传失败时，降级为普通图片消息 + 无图 Markdown 按钮卡片。自定义
按钮需要机器人具备平台的自定义按钮权限。

管理通过 HTTP API 完成，见「API → furry-image 管理」；需要 `furry-image`
角色。旧版的 `/furimg furry|alias|image` 聊天命令不再提供。

Dashboard 的「毛毛图库」页面（`/furry-image`）覆盖同一套管理操作：搜索与选择
毛毛、增删改、别名维护、图片上传/预览/删除。图集按每页 24 张分页，翻页只请求
目标页；tile 进入视口后才拉取图片，上传按钮在图集头，整块图集也接受拖放文件。

### guess-word

群聊猜词玩法：每群一轮一个隐藏词，机器人用 BGE-small 对普通消息做整句相似度，按默认 50/60/70 分档回复线索；猜中 +1 分并立即换词。每群默认关闭，由群主/管理员开启并选择词库。

- 一个群可以同时加入多个词库，抽词池是这些库的并集；同一群最近 20 轮的词不重复，且同一北京时间自然日内不重复；当天词池耗尽时允许复用，并优先避开最近一轮；并集为空时自动暂停。已选目标词写入 `guess_word_daily_words`，跳过/关闭也会保留，重启不丢。
- 标准线索只回复 50 分以上的普通消息：50–59.9 👀、60–69.9 💡、70+ 🔥，格式为「表情 + 一位小数 + 表情 +（答案是 N 个字）」；低于 50 且没有进入 TopK 时静默。纯图片/表情、命令消息、机器人自己的消息不参与评分；卡片/聊天记录/并行消息等不支持的消息类型会直接忽略。过滤只按消息类型，不按文本内容——普通文本即使恰好是「暂不能查看该消息内容」也照常参与评分。
- 每轮维护相似度 TopK（默认 10，最低入榜分数默认 20）；低于 50 但进入 TopK 的消息也会收到 🧊 提示，并在提示后附新的 TopK 列表；同一消息（NFKC、空白和大小写归一后）只占一个位置。纯聊天不需要 @，TopK 只是相对接近度，不改变猜中判定。
- 直接发词、或 `@机器人 /提交猜词 候选词` 算猜中；`@机器人 /提交猜词` 猜错回复「没猜中，再试试。」。胜利回复总是公布本轮答案与新轮字数。
- 每轮开始的回复（开启/加库/移库/胜利/跳过/懒启动）都带 `参与方式：直接发词，或 @机器人 /提交猜词 候选词`；所有由群消息触发的回复引用原消息（`message_id + msg_idx`），找不到引用索引时退化为普通回复。
- 每群独立计分；日榜按北京时间 00:00–24:00，累计分跨日保留；重启后静默恢复开关、已加入词库、当前轮与积分。
- 旧 `keyword_bomb_*` 表保留但不迁移；旧玩法不再注册。

群命令（`/猜词` 仅接受斜杠形式；发送 `/猜词` 查看 Markdown 详细帮助）：

| 命令                        | 权限        | 说明                                       |
| --------------------------- | ----------- | ------------------------------------------ |
| `/猜词 开启 [词库名]`       | 群主/管理员 | 加入词库并开启；不带库名时用已加入的集合   |
| `/猜词 关闭 [词库名]`       | 群主/管理员 | 移出词库；不带库名时关闭游戏并保留集合     |
| `/猜词 跳过`                | 群主/管理员 | 跳过当前轮、公布答案，不积分，立即开始下一轮 |
| `/猜词 提示`                | 群主/管理员 | 开关 TopK 满后的定时提示；间隔由 `hintIntervalMinutes` 决定 |
| `/猜词 词库`                | 所有群友    | 列出词库名、词数与是否已加入；不显示词表   |
| `/猜词 分数`                | 所有群友    | 查看自己的今日/累计分                      |
| `/猜词 字数`                | 所有群友    | 查看本轮答案字数                           |
| `/猜词 topk`                | 所有群友    | 查询本轮相近词 TopK；按分数降序、去重       |
| `/猜词 日榜` / `/猜词 总榜` | 所有群友    | Markdown 前 10、同分并列；失败降级纯文本   |

独立命令：`/提交猜词 <答案>`（也可 `@机器人 /提交猜词 <答案>`）；直接发词也可猜中。想猜的词本身是「分数/字数/日榜/总榜」时用 `/提交猜词`。

定时提示（默认开启，群主可用 `/猜词 提示` 关闭）：TopK 满后每 `hintIntervalMinutes` 分钟一次。每轮开始时用“群内已加入词库并集 + 所有提示词库并集”预计算候选相似度；提示词库只进入提示候选，隐藏词仍只从群已加入词库抽取；目标分 `max(50, 当前 Top1 + 2)`，优先取达到目标分的最低分，找不到就向下取低于目标分的最高分。候选排除隐藏词、与隐藏词互相包含的词（双向子串重叠）、已提示词和 TopK 中已经猜过的词。提示词分数能进入 TopK 时回写 TopK，并把更新后的 TopK 一起发出；不能进入时只发提示词和分数。Top1 更新会重置计时。提示成功发出后需要至少 `hintGuessAttempts` 次猜测尝试（普通猜词或 `/提交猜词`，`/猜词` 命令不计）才会开始下一个间隔；一直没人猜就不计时。

插件配置（`plugins.guess-word`，全局生效）：

```json
{
    "plugins": {
        "guess-word": {
            "topK": 10,
            "maxWordsPerBank": 5000,
            "hintIntervalMinutes": 10,
            "hintGuessAttempts": 5,
            "minTopScore": 20,
            "hintScore": 50,
            "ideaScore": 60,
            "fireScore": 70
        }
    }
}
```

- `topK`：每轮保留的相近词数，1–50，默认 10；会同时影响自动提示里的列表和 `/猜词 topk`。
- `maxWordsPerBank`：每个词库最多词数，默认 5000；设为 0 表示不限制（创建/更新/导入都会走同一个校验）。
- `hintIntervalMinutes`：TopK 满后定时提示的间隔分钟数，1–1440，默认 10。
- `hintGuessAttempts`：提示发出后至少需要多少次猜测尝试才开始计时，1–100，默认 5；普通猜词与 `/提交猜词` 计入，`/猜词` 命令不计。
- `minTopScore`：进入 TopK 的最低分数，0–100，默认 20。
- `hintScore` / `ideaScore` / `fireScore`：普通提示下界、💡 档下界、🔥 档下界，默认 50/60/70；必须满足 `minTopScore <= hintScore <= ideaScore <= fireScore`。
- 低于 `hintScore` 但进入 TopK 的消息用 🧊 提示（带新 TopK）；低于 `hintScore` 且没进 TopK 的消息静默。

评分器在 Node 内运行（`onnxruntime-node` + `@huggingface/tokenizers`），使用与 Python demo 相同的 `Xenova/bge-small-zh-v1.5` int8 ONNX 与 tokenizer：

- 模型首次缺失时下载到 `data/models/bge-small-zh-v1.5/`；可用 `GUESS_WORD_MODEL_DIR` 指向已有目录。下载不做 SHA-256 校验。
- 长消息按 510 个内容 token 分块，取 CLS 向量加权平均；与 Python demo 的 overflow 行为一致。
- 推理在 `worker_threads` 的 `scorer-worker` 中执行；主线程只做消息与结果编排，长消息评分不阻塞 Bot 事件循环（模型 smoke 断言主循环最大间隔低于 25ms）。
- `onnxruntime-node` 的 postinstall 在 `pnpm-workspace.yaml` 用 `allowBuilds: onnxruntime-node: false` 关闭，直接使用包内 CPU 二进制；不要允许 postinstall，否则可能触发 CUDA 下载并破坏离线构建。
- 模型加载失败时仅线索不可用，猜中/查询仍可用；不会阻塞 Bot 启动。
- 词库词的归一化向量在后台预计算并持久化到 `guess_word_bank_vectors`（模型 key `bge-small-zh-v1.5-int8`）：启动时回填缺失向量，词库创建/更新/导入后自动补算；`embedWords` 批量走 scorer worker，不阻塞主事件循环。5000 词约 10 MB/库；更换模型需按新 key 重新向量化。向量尚未就绪不影响现有猜词。

词库表：`guess_word_banks`、`guess_word_bank_words`、`guess_word_bank_vectors`、`guess_word_groups`、`guess_word_group_banks`、`guess_word_rounds`、`guess_word_daily_words`、`guess_word_scores`、`guess_word_members`。词库通过 `/api/guess-word/banks` 管理，需要 `guess-word` 角色；Dashboard「猜词」页（`/guess-word`）提供表格列表、提示词库开关、双栏编辑器（搜索/勾选/删除 + 批量粘贴追加/替换）、导入拆分/合并与使用中删除提示。

### join-approval

按群自动审批入群申请：机器人收到 `GROUP_JOIN_REQUEST` 事件后，满足该群已启用条件时调用审批接口通过；未命中的申请保持待处理，**不会自动拒绝**。

- 只有 `join_approval_groups.enabled=1` 的群会处理；关闭总开关保留配置。
- 当前可用条件只有「加群备注关键词」：`verify_info.verify_message` 与 `review_qa_list[].answer` 中任意一个关键词命中即通过，大小写不敏感。
- 开启自动审批前必须启用关键词条件并至少有一个关键词；否则 API 返回 400，Dashboard 阻止开启并提示。
- 收到带 `auto_approved` 的事件时跳过；审批失败记 warn，不重试、不影响进程。
- 运行前提：机器人是群管理员，并已订阅 `GROUP_MEMBER_EVENT`（当前 `main.ts` 已包含）。
- 官方入群申请事件不提供 QQ 等级，SDK 也没有查询接口；Dashboard 中的等级条件为禁用占位，不读取、不保存、不参与判定。
- 已知群来自 `message.group`、机器人入群事件和入群申请；群名通过 `bot.getGroupInfo` 读取（白名单能力），失败回退为 `群 <掩码 openid>`，刷新节流 24 小时。
- 逐群权限查询失败不会被当成“无权限”静默丢掉：`GET /api/join-approval/groups` 返回 `permissionErrors`，Dashboard 显示部分读取失败并允许刷新重试。
- 配置保存使用 `expectedUpdatedAt` 条件更新；并发修改返回 409，Dashboard 提示并重新读取。总开关只更新 `enabled`，保存条件只更新条件字段，服务端合并，避免旧表单覆盖关键词。
- 关键词匹配是弱校验，备注可被伪造；`risk_tips` 本版不参与判定，不应把本插件当作唯一安全措施。
- Dashboard 页面为 `/join-approval`，入口在左侧「入群审批」。

配置表 `join_approval_groups`：

| 列                          | 说明                                    |
| --------------------------- | --------------------------------------- |
| `group_id`                  | QQ 群 `group_openid`，主键              |
| `enabled`                   | 自动审批总开关，0/1                     |
| `keywords_enabled`          | 关键词条件开关，0/1                     |
| `keywords`                  | JSON 字符串数组，例如 `["ICPC","省赛"]` |
| `created_at` / `updated_at` | ISO 时间                                |

已知群表 `join_approval_known_groups`：

| 列                | 说明                             |
| ----------------- | -------------------------------- |
| `group_id`        | QQ 群 `group_openid`，主键       |
| `group_name`      | 最近一次从 QQ 读到的群名，可为空 |
| `last_seen_at`    | 最近一次收到群消息/入群事件      |
| `name_updated_at` | 最近一次群名刷新时间，可为空     |

单群最多 200 个关键词，单个关键词最多 100 字符。群列表首次可能为空，需要机器人收到目标群的消息、入群事件或入群申请后才会出现。

## Bot 消息与命令

插件与框架统一使用上游 `qq-official-bot` 的消息段能力，本项目不再自定义
消息结构：

- 用 `segment` 工厂构建消息段，例如 `segment.text()`、`segment.image()`、
  `segment.at()`、`segment.markdown()`。
- 消息内容类型为上游的 `Sendable`：字符串、单个消息段或消息段数组。
- 命令处理函数的 `session.reply` 直接接受 `Sendable`；主动发送使用
  `ctx.bot` 上的上游方法，例如 `bot.sendGroupMessage(groupId, content)`。
- `MessageBuilder` 仅供 SDK 内部的 `MessageService` 使用，业务代码请使用
  `segment`。

```ts
import { segment } from "qq-official-bot";

import { definePlugin } from "@/libs/plugin";

export default definePlugin({
    id: "example",
    setup({ cmd }) {
        cmd.command("ping")
            .describe("回复文本与图片")
            .execute(async (session) => {
                await session.reply([
                    segment.text("pong "),
                    segment.image("./assets/pong.png"),
                ]);
            });
    },
});
```

命令注册表按注册顺序分发消息。命令名不带 `/`，前缀由分发器统一处理：

| 场景                 | 文本示例 | 是否触发 |
| -------------------- | -------- | -------- |
| 群聊 @机器人         | `ping`   | 是       |
| 群聊 @机器人         | `/ping`  | 是       |
| 群聊非 @（全量模式） | `/ping`  | 是       |
| 群聊非 @（全量模式） | `ping`   | 否       |
| 私聊                 | `/ping`  | 是       |
| 私聊                 | `ping`   | 否       |

命令输入只从文本消息段提取，引用、@ 与媒体段会被忽略，因此引用回复命令也
能正常触发。处理函数抛出的异常由分发器记录日志，不会再作为未处理的 Promise
拒绝上抛。具体业务命令由插件注册；框架内置 `/token`、`/token new`、
`/token revoke` 与 `/whoami` 等认证命令。

## 常用命令

| 命令             | 说明                                    |
| ---------------- | --------------------------------------- |
| `pnpm dev`       | 并行启动 Server 与 Dashboard 开发服务器 |
| `pnpm build`     | 构建 Dashboard 与服务端                 |
| `pnpm start`     | 构建并由 Hono 托管 Dashboard 与 API     |
| `pnpm typecheck` | 对两个应用执行 `tsc --noEmit`           |
| `pnpm lint`      | oxlint 检查整个仓库                     |
| `pnpm lint:fix`  | oxlint 自动修复                         |
| `pnpm format`    | oxfmt 格式化整个仓库                    |

当前没有测试框架；认证相关改动可运行 `test:auth`，guess-word 相关改动可运行
`test:guess-word`（数据层、游戏、命令与监听）、`test:guess-word-api`（词库管理 API）
与 `test:guess-word-model`（真实 BGE 模型分档/分块），join-approval 相关改动可运行
`test:join-approval`（配置 API、群组列表、目录、判定与审批处理器）：

```bash
pnpm --filter @nokoribi/server run test:auth
pnpm --filter @nokoribi/server run test:guess-word
pnpm --filter @nokoribi/server run test:guess-word-api
pnpm --filter @nokoribi/server run test:guess-word-model
pnpm --filter @nokoribi/server run test:join-approval
```
