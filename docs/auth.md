# 认证与授权设计：Token-only

> 状态：已实现（2026-12-04，含 Dashboard 用户与角色页）
>
> 范围：移除 OIDC；QQ 私聊签发 Token；Dashboard 输入 Token 登录；API 使用 Bearer；用户 Role 与群权限两种守卫；Dashboard 用户与角色管理页。
>
> 实现位置：`apps/server/src/libs/auth/`、`apps/dashboard/src/auth/`、`apps/dashboard/src/pages/UsersPage.tsx`。

## 1. 目标

1. 移除 OIDC 依赖、配置与回调，认证只保留 QQ Token。
2. 用户私聊 Bot 通过命令签发 Token；一个 QQ 用户最多持有一个 Token。
3. Dashboard 通过输入 Token 登录，Token 保存在浏览器本地。
4. API 通过 `Authorization: Bearer` 认证。
5. 用户可以被授予一个或多个 Role；API 可以要求用户具有指定 Role。
6. API 也可以要求用户在指定群聊中具有指定群权限（Member / Admin / Owner）。
7. 角色通过管理 API 授予；第一个登录的用户自动成为 super user。

## 2. 非目标

- 不做 OIDC、多 IdP、SSO。
- 不做“OIDC 用户绑定 QQ OpenID”；Token 本身就是 QQ 身份的凭据。
- 不做一人多 Token、按设备签发 Token。
- 不做 token scope；权限由 Role 与群权限表达。
- 不做多实例共享缓存；当前按单实例 SQLite 设计。
- 不做用户创建/删除、按 openid 预创建用户或多 Token；Dashboard 只管理已有用户的角色与 SuperUser。
- 不做 QQ 群号到 `group_openid` 的解析。

## 3. 术语

| 术语            | 含义                                                |
| --------------- | --------------------------------------------------- |
| User            | 一个 QQ 用户，由 `(qq_app_id, openid, source)` 标识 |
| Token           | 私聊签发的 Bearer 凭据，与 User 1:1                 |
| Role            | 授予 User 的字符串权限，如 `auth-role-manage`       |
| GroupPermission | 用户在群内的权限枚举：Member / Admin / Owner        |
| AuthContext     | Token 认证后的 `{ user, roles, token }`             |
| group_openid    | QQ 群 OpenID，群权限查询使用的群标识                |

## 4. 总体模型

```text
QQ 用户 (app_id + openid)
   │ 1:1
   ▼
 User ── 1:N ── Role
   │ 1:1
   ▼
 Token
```

- Token 认证得到 User 与 Roles。
- 角色守卫只检查 Roles。
- 群权限守卫检查 User 在目标群的 `member_role`。
- 两种守卫二选一；需要“全局管理员绕过群权限”时用组合守卫显式表达。

## 5. 数据模型

### 5.1 auth_users

| 列           | 类型                            | 说明                     |
| ------------ | ------------------------------- | ------------------------ |
| `id`         | `text` PK                       | UUID                     |
| `qq_app_id`  | `text` not null                 | 机器人 AppID             |
| `openid`     | `text` not null                 | 私聊 `user_openid`       |
| `source`     | `text` not null default `'c2c'` | 预留 `group` / `union`   |
| `super_user` | `integer` not null default `0`  | `1` 表示跳过所有权限校验 |
| `created_at` | `text` not null                 | ISO 时间                 |
| `updated_at` | `text` not null                 | ISO 时间                 |

- 唯一约束：`(qq_app_id, openid, source)`。
- 用户行在首次签发 Token 时创建；角色授予针对已有用户。需要“先授予、后登录”时，后续再增加按 openid 创建用户的管理端点。
- AppID 变化后旧用户与 Token 自然失效，因为查询始终带 `qq_app_id`。

### 5.2 auth_user_roles

| 列           | 类型            | 说明                                                            |
| ------------ | --------------- | --------------------------------------------------------------- |
| `user_id`    | `text` not null | FK `auth_users(id)` ON DELETE CASCADE                           |
| `role`       | `text` not null | 小写字符串                                                      |
| `granted_by` | `text` null     | FK `auth_users(id)` ON DELETE SET NULL；NULL 表示引导或迁移授予 |
| `granted_at` | `text` not null | ISO 时间                                                        |

- 主键：`(user_id, role)`。
- 一个用户可有多个角色；`requireRole` 默认 ANY 语义。
- 角色格式：`^[a-z][a-z0-9_-]{0,63}$`；管理角色使用 `auth-*` 前缀。
- 删除角色会丢失 `granted_by` 历史；需要完整审计时后续增加事件表。

### 5.3 auth_tokens

| 列             | 类型            | 说明                                  |
| -------------- | --------------- | ------------------------------------- |
| `user_id`      | `text` PK       | FK `auth_users(id)` ON DELETE CASCADE |
| `token_hash`   | `text` not null | SHA-256 hex，唯一                     |
| `token_hint`   | `text` not null | `nkb_` + 前 8 字符                    |
| `created_at`   | `text` not null | ISO 时间                              |
| `expires_at`   | `text` null     | NULL 表示永久                         |
| `last_used_at` | `text` null     | 节流更新                              |

- `user_id` 作为主键，强制“一人一 Token”。
- 重签：对同一 `user_id` 做 UPSERT，旧 Token 立即失效。
- 吊销：删除该行；用户与角色保留。
- 只存哈希，不存明文。

### 5.4 auth_system_state

| 列           | 类型            | 说明     |
| ------------ | --------------- | -------- |
| `key`        | `text` PK       | 状态键   |
| `value`      | `text` not null | 状态值   |
| `updated_at` | `text` not null | ISO 时间 |

- 使用一行 `bootstrap_admin_user_id`（历史 key 名）保证“首个登录用户成为 super user”只发生一次。
- marker 插入与角色授予必须在同一事务中完成。

### 5.5 不变量

1. 一个 `(qq_app_id, openid, source)` 只有一个用户。
2. 一个用户最多一个 Token。
3. 一个用户可有多个 Role。
4. 系统中至少保留一个 `super_user = 1` 的用户；管理 API 拒绝取消最后一个 super user。
5. 数据库只存 Token 哈希；日志不出现明文 Token。
6. `super_user = 1` 只绕过授权检查，不绕过 `tokenAuth`；用户仍必须持有有效 Token。

## 6. Token 生命周期

### 6.1 格式

- `nkb_` + `base64url(randomBytes(32))`，约 47 字符。
- `token_hash = sha256(token)`，以 hex 存储。
- `token_hint = token.slice(0, 12)`，用于列表与审计。
- 明文只在签发消息中出现一次。

### 6.2 命令

仅私聊可用；群聊与频道 DM 不签发。

| 命令            | 行为                                                                    |
| --------------- | ----------------------------------------------------------------------- |
| `/token`        | 没有 Token 则签发；已有则返回状态（hint、签发时间、过期时间、最后使用） |
| `/token new`    | 重签；旧 Token 立即失效                                                 |
| `/token revoke` | 吊销当前 Token                                                          |
| `/whoami`       | 返回当前私聊 openid，便于配置与排障                                     |

- 只处理 `message.private`，且拒绝 `sub_type === "direct"`（频道私信，openid 作用域不同）。
- 群聊发这些命令只回复“请私聊”，不签发、不回显。
- 签发/重签限流：例如每用户每小时 5 次。
- 回复包含 Token、Dashboard 登录说明、重签会使旧 Token 失效、不要转发。
- 日志只记录 `openidHint` 与动作，不记录 Token。

### 6.3 签发流程

1. 从 `session.sender.user_openid` 读取 openid；缺失则记录错误并回复失败。
2. 生成 Token，计算 hash 与 hint。
3. `INSERT auth_users ... ON CONFLICT DO NOTHING`（或先查后插）。
4. `INSERT auth_tokens ... ON CONFLICT(user_id) DO UPDATE` 覆盖 hash、hint、`created_at`、`expires_at`。
5. 回复明文 Token。

- 新用户默认没有角色；角色由管理 API 授予。
- `expires_at = now + tokenTtlDays`；配置 `0` 表示永久（NULL）。
- 默认 `tokenTtlDays = 90`。

### 6.4 认证流程

- 只读取 `Authorization: Bearer nkb_...`。
- 计算 hash，查 `auth_tokens`、`auth_users`、`auth_user_roles`。
- 校验 `expires_at`；更新 `last_used_at`（例如 5 分钟内不重复写）。
- 失败返回 401；成功设置 `c.var.auth`。
- 不认 query、cookie；避免 Token 进入日志与 Referer。

## 7. 首个 Super User 引导

- Dashboard 登录调用 `POST /api/auth/login`，携带 Bearer Token。
- Token 认证成功后执行 `ensureBootstrapSuperUser(userId)`：
    1. 在事务中尝试插入 `auth_system_state('bootstrap_admin_user_id', userId)`，使用 `ON CONFLICT DO NOTHING RETURNING key`。
    2. 只有插入成功的请求，才把对应用户的 `super_user` 设为 `1`。
    3. 两步在同一事务中完成，失败回滚 marker 与标记。
- 并发时只有一个请求能插入 marker，另一个不会获得 super user。
- 第一个登录的用户成为 super user；之后登录的用户不会自动获得该标记。
- 不存在单独的 `admin` role；管理权限由 `auth-user-read`、`auth-role-read`、`auth-role-manage`、`auth-superuser-manage` 等细粒度角色表达。
- 管理 API 拒绝取消最后一个 super user，避免锁死。
- 迁移 `003_align_superuser_and_roles` 会把历史首个 Admin/marker 用户升级为 super user，并把历史 `admin` role 拆成上述细粒度角色。
- 运维注意：任何持有有效 Token 的 QQ 用户都可能成为“首个登录者”；部署后应由所有者先登录。需要更强引导时，后续可增加配置白名单。
- `GET /api/auth/me` 只读，不触发引导；Dashboard 启动时也调用 `POST /api/auth/login`，幂等完成引导。

## 8. Dashboard 登录

### 8.1 路由

- `/login`：公开页面，输入 Token。
- 受保护布局：无 Token 时重定向到 `/login`。
- 登录成功后回到来源路径或 `/`。

### 8.2 登录流程

1. 用户粘贴 Token；可去掉可选的 `Bearer ` 前缀与首尾空白。
2. `POST /api/auth/login`，请求头 `Authorization: Bearer <token>`。
3. 200：保存 Token 到 `localStorage`，写入 AuthContext，跳转。
4. 401：提示“Token 无效或已过期”，不保存。
5. 网络错误：提示重试。

### 8.3 会话恢复

- 启动时读取 `localStorage`。
- 无 Token：anonymous。
- 有 Token：调用 `POST /api/auth/login` 验证；401 时清除并转为 anonymous。
- 通过后设置 user、roles、token。

### 8.4 API 客户端

- 统一添加 `Authorization: Bearer <token>`。
- 收到 401：清除 Token、跳转 `/login`、提示“Token 已失效”。
- 登录校验本身的 401 不触发全局跳转，避免 `/login` 与 `/` 之间循环。
- 跨标签页：监听 `storage` 事件同步登录/退出。

### 8.5 退出与吊销

- “退出登录”：只清除 `localStorage`，Token 继续有效。
- “吊销 Token”：调用 `DELETE /api/auth/token`，成功后清除 `localStorage`；所有使用该 Token 的浏览器与脚本失效。
- 在 QQ 侧重签会使所有已登录 Dashboard 失效。

### 8.6 存储与安全

- 存储键：`nokoribi.auth.token.v1`。
- 使用 `localStorage`；读写加 try/catch（隐私模式下可能不可用）。
- XSS 可读取 Token：增加 CSP、不引入第三方脚本、不把 Token 放入 URL 或日志。
- 生产必须 HTTPS。

### 8.7 用户与角色管理页

- 路由 `/users`；导航入口仅对 SuperUser 或 `auth-user-read` 显示；无权限直接访问时显示「权限不足」门禁。
- 页面展示用户、角色、Token hint、创建/最近使用与用户/角色/超级用户统计；支持搜索与角色筛选。
- 角色编辑：SuperUser 或 `auth-role-manage`；整体替换 `PUT /api/auth/users/:id/roles`。角色名允许自由输入，建议来自 `/api/auth/roles` 与已加载用户角色并集，页面不硬编码角色词典。
- SuperUser 编辑：SuperUser 或 `auth-superuser-manage`；最后一个 SuperUser 的取消按钮禁用，服务端仍以 409 `cannot_remove_last_superuser` 兜底。
- 自身角色/SuperUser 变更保存后刷新 AuthContext；失去读权限时页面进入门禁。
- 403/404/409 与网络错误有明确反馈；筛选无结果使用居中空状态；门禁与错误文案不暴露接口路径或内部角色细节。

## 9. API 鉴权

### 9.1 认证是显式 opt-in

- 默认不认证：没有调用 `tokenAuth()` 的 API 就是公开 API。
- 需要认证的路由显式添加 `tokenAuth()`；需要角色/群权限的再追加 `requireRole()` / `requireGroupPermission()`。
- 公开 API 不需要注册到另一个 router；私有 API 通过中间件声明。
- 风险：忘记 `tokenAuth()` 会暴露 API。敏感路由建议收进子 router，并在子 router 上统一 `use("*", tokenAuth(), requireRole("auth-user-read"))`；同时用测试枚举敏感路径，确认无 Token 时 401。
- 公开 API 仍需输入校验、限流、审计；不要返回敏感数据。

示例：

```ts
api.get("/health", handler); // public
api.get("/auth/me", tokenAuth(), handler);
api.get("/admin/users", tokenAuth(), requireRole("auth-user-read"), handler);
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

### 9.2 tokenAuth

- 显式添加到需要认证的路由，例如 `api.get("/auth/me", tokenAuth(), handler)`。
- 解析 `Authorization: Bearer`；缺失、格式错误、未知、过期均返回 401 JSON + `WWW-Authenticate: Bearer`。
- 成功后设置：
    - `c.set("openId", user.openid)`：Token 对应的 QQ openid。
    - `c.set("auth", { user, roles, token })`：供守卫与 handler 使用。
- 类型上通过 `ContextVariableMap` 声明 `openId: string` 与 `auth: AuthContext`，避免裸字符串。
- 只认 Bearer，不认 query/cookie。
- 401 与 403 分离：`tokenAuth` 只负责 401；403 由 `requireRole` / `requireGroupPermission` 产生。
- 如果 `requireRole` / `requireGroupPermission` 发现 `c.var.auth` 不存在，返回 401 并记录“tokenAuth missing”警告，避免误以为已认证。
- `auth.user.superUser` 为 `true` 时，后续的角色与群权限守卫直接放行；`tokenAuth` 仍然必须通过。

### 9.3 requireRole

```ts
requireRole("auth-user-read");
requireRole("auth-user-read", "auth-role-read"); // ANY
requireAllRoles("auth-user-read", "auth-role-read"); // 可选
```

- 必须放在 `tokenAuth()` 之后；读取 `c.var.auth.user.roles`；满足则 `next()`，否则 403。
- `auth.user.superUser` 为 `true` 时直接 `next()`，不再检查角色。
- 角色实时查库；授权/撤权在下一个请求生效。
- 细粒度角色不自动绕过群权限；需要时组合：

```ts
requireAny(requireRole("auth-user-read"), requireGroupPermission({ ... }));
// 组合守卫同样要先加 tokenAuth()：
// api.get("/...", tokenAuth(), requireAny(...), handler);
```

### 9.4 requireGroupPermission

```ts
export enum GroupPermission {
    Member = "member",
    Admin = "admin",
    Owner = "owner",
}

requireGroupPermission({
    source: { kind: "path", name: "groupOpenId" },
    min: GroupPermission.Admin,
});
```

- 必须放在 `tokenAuth()` 之后；读取 `c.var.auth.user.openid`（按实测作为 member_openid）。
- `auth.user.superUser` 为 `true` 时直接 `next()`，不解析群 ID、不查询群成员。
- 等级：`Member 0 < Admin 1 < Owner 2`。
- `min` 默认“至少”语义：`Admin` 允许 Admin 与 Owner；`mode: "exact"` 可选精确匹配。
- `source` 支持三种变体：
    - `{ kind: "path", name }`：`c.req.param(name)`。
    - `{ kind: "query", name }`：`c.req.query(name)`。
    - `{ kind: "body", name }`：`await c.req.raw.clone().json()` 读取顶层字段；缺失或非字符串返回 400。
- body 变体通过 clone 读取，不消费原请求；应放在其他 body 解析之前。大 body 或上传接口改用 handler 内的 `assertGroupPermission(c, groupOpenId, min)`。
- 群 ID 缺失或非法：400；权限不足或非群成员：403。
- QQ API 失败、机器人不在群、平台权限不足：403 fail closed，并记录原因。
- 群 ID 使用 `group_openid`；当前没有“群号 → group_openid”的查询接口。

### 9.5 群成员身份解析

- 必须放在 `tokenAuth()` 之后；Token 用户来自私聊 `user_openid`；`getGroupMemberInfo` 需要 `member_openid`。
- 先按实测：同一 QQ 号分别私聊与群聊发消息，比较 SDK 的 `sender.user_openid`（私聊 `user_openid` / 群聊 `member_openid`）与 `union_openid`。
- 若实测相等：直接 `getGroupMemberInfo(groupOpenId, auth.user.openid)`。
- 若不等：启用 `auth_group_members` 映射表与群内绑定流程（本设计预留，不在首批实现）。

`auth_group_members` 备选结构：

| 列              | 类型            | 说明                |
| --------------- | --------------- | ------------------- |
| `group_openid`  | `text` not null | 群标识              |
| `member_openid` | `text` not null | 群成员标识          |
| `user_id`       | `text` not null | FK `auth_users(id)` |
| `updated_at`    | `text` not null | ISO 时间            |

- 主键：`(group_openid, member_openid)`。
- 由群消息事件填充；通过 `union_openid` 或同值与 User 关联。
- 没有映射时群权限守卫 fail closed。
- 必要时增加群内 `/bindgroup <code>` 流程。

### 9.6 缓存与失败

- 内存缓存 key `(group_openid, member_openid)` → `{ permission, expiresAt }`。
- TTL 60 秒；single-flight 合并并发查询。
- 群内权限变更最多延迟一个 TTL；需要实时可把 TTL 设为 0。
- 查询失败不缓存为成功；fail closed。
- 单实例内存缓存；多实例需要 Redis/DB 共享，暂不在范围内。

### 9.7 路由组合与中间件顺序

```ts
app.use("/api/*", withBot(bot)); // 所有 API 都能拿到 bot
app.route("/api", api);

// api 内部按路由声明认证：
api.get("/health", handler); // public
api.get("/auth/me", tokenAuth(), handler);
api.get("/admin/users", tokenAuth(), requireRole("auth-user-read"), handler);
```

- 没有全局 `tokenAuth`；认证按路由显式声明。
- `withBot` 仍在父 app 上、`app.route` 之前挂载，以覆盖插件路由（修复现状中 `withBot` 注册过晚的问题）。
- 插件只拿到 `api`；公开路由默认不加 `tokenAuth()`，需要认证的插件路由自行加。

## 10. 角色管理 API

| 方法     | 路径                             | 权限                                                | 说明                                                 |
| -------- | -------------------------------- | --------------------------------------------------- | ---------------------------------------------------- |
| `GET`    | `/api/health`                    | 公开                                                | 健康检查                                             |
| `POST`   | `/api/auth/login`                | `tokenAuth`                                         | 校验 Token；首个登录引导 super user；返回 user/token |
| `GET`    | `/api/auth/me`                   | `tokenAuth`                                         | 当前用户、角色、Token 元信息                         |
| `DELETE` | `/api/auth/token`                | `tokenAuth`                                         | 吊销当前 Token                                       |
| `GET`    | `/api/auth/users`                | `tokenAuth` + `auth-user-read`                      | 用户列表（脱敏 openid、角色、Token hint）            |
| `GET`    | `/api/auth/users/:id`            | `tokenAuth` + `auth-user-read`                      | 用户详情                                             |
| `PUT`    | `/api/auth/users/:id/roles`      | `tokenAuth` + `auth-role-manage`                    | 替换用户角色数组                                     |
| `PUT`    | `/api/auth/users/:id/super-user` | `tokenAuth` + `auth-superuser-manage`               | 设置/取消 `superUser`                                |
| `GET`    | `/api/auth/roles`                | `tokenAuth` + `auth-role-read` / `auth-role-manage` | 已有角色去重列表（可选）                             |

- 管理 API 用 `tokenAuth()` + 对应细粒度角色保护；super user 直接绕过角色检查。
- 细粒度角色：`auth-user-read`、`auth-role-read`、`auth-role-manage`、`auth-superuser-manage`。
- `PUT` body：`{ roles: string[] }`；校验格式；替换差异；记录 `granted_by` / `granted_at`。
- `PUT /super-user` body：`{ superUser: boolean }`；返回包含 `superUser` 的用户摘要。
- 拒绝取消最后一个 super user：返回 409 `cannot_remove_last_superuser`。
- 返回脱敏 openid（`openidHint`），不返回 Token 或 hash。
- 角色名允许任意小写字符串；管理角色使用 `auth-*` 前缀；不存在单独的 `admin` role。
- 管理 API 与 Dashboard 用户与角色页均已实现；页面入口与编辑能力按上述细粒度角色控制，SuperUser 直接绕过。

## 11. OIDC 清理

- 依赖：移除根 `package.json` 的 `@hono/oidc-auth`；执行 `pnpm install`；更新 `pnpm-lock.yaml` 与 `nix/deps.nix` hash（实现时）。
- 删除 `apps/server/src/middlewares/oidc.ts`。
- `app.ts`：移除 `processOAuthCallback`、`revokeSession`、`/logout`、`/auth/callback`、`oidc()`、`requireAuth`。
- `config.ts`：移除 `oidc` schema；新增 `auth.tokenTtlDays` 等配置。
- 配置：删除 `nokoribi.config.json` 中的 `oidc` 段；注意 `${VAR}` 插值发生在 schema 校验之前，残留 OIDC 模板会因缺少环境变量报错。
- `nix/module.nix`：移除 `oidc.*` 选项与断言；新增 auth 选项。
- README：移除 OIDC 环境变量与配置说明；补充 Token 登录、API Bearer、角色与群权限。
- 无 OIDC 数据迁移；新增 auth 表迁移。
- 旧 `/api/logout` 改为客户端清除 Token；吊销使用 `DELETE /api/auth/token`。

## 12. 安全

- Token 是 bearer 凭据：生产必须 HTTPS；不要发到群聊；提示用户删除消息；泄露后 `/token new` 或 `/token revoke`。
- 256-bit 随机 + SHA-256 哈希；不存明文；日志不打印。
- 签发/重签限流；登录接口不做角色绕过。
- 首个 super user 引导的并发由 marker 原子插入保证；运维上先由所有者登录。
- 管理 API 防止最后一个 super user 被取消。
- `localStorage` 的 XSS 风险：CSP、无第三方脚本、无 `dangerouslySetInnerHTML`、Token 不进 URL/日志。
- 群权限缓存最多 60 秒陈旧；失败 fail closed。
- body 变体 clone 增加内存开销；大请求用 handler helper。
- QQ 群成员 API 需要机器人在群，且可能有白名单/权限要求；不可用时 403。
- CORS：Dashboard 同源；外部客户端用 Bearer 做服务端调用，不需要浏览器 CORS。未来跨域浏览器调用时单独加 CORS。
- CSRF：不使用 cookie 认证，Bearer 不会被浏览器自动附带；风险低。
- 默认不认证：没有 `tokenAuth()` 的 API 就是公开 API。敏感路由必须显式加 `tokenAuth()`；建议把管理路由收进子 router，并在子 router 上统一 `use("*", tokenAuth(), requireRole("auth-role-manage"))`，同时用测试枚举敏感路径，确认无 Token 时 401。

## 13. 验证计划

| 场景                                           | 预期                                               |
| ---------------------------------------------- | -------------------------------------------------- |
| `/token` 首次                                  | 返回 Token；DB 有 hash/hint；用户无角色            |
| `/token` 再次                                  | 返回状态，不重签                                   |
| `/token new`                                   | 新 Token 可用；旧 Token 401                        |
| `/token revoke`                                | 当前 Token 401；用户/角色保留                      |
| 群聊 `/token`                                  | 回复“请私聊”；不签发                               |
| Dashboard 无 Token                             | 跳转 `/login`                                      |
| Dashboard 错误 Token                           | 提示无效；不写 localStorage                        |
| Dashboard 正确 Token                           | 进入；刷新仍登录                                   |
| 401 处理                                       | 清除 Token；跳转 `/login`                          |
| 首个登录                                       | 自动 super user；第二个用户非 super user           |
| 管理 API 授权                                  | 无对应细粒度角色 403；有角色可操作                 |
| 最后一个 super user                            | 拒绝取消                                           |
| `requireRole`                                  | 有角色通过；无角色 403                             |
| `superUser = true` 的 `requireRole`            | 无角色也通过                                       |
| `superUser = true` 的 `requireGroupPermission` | 不解析群 ID/不查群成员也通过                       |
| `superUser` 撤销后                             | 恢复角色/群权限检查                                |
| `PUT /super-user` 无 `auth-superuser-manage`   | 403                                                |
| 群权限 path/query/body                         | 正确解析；缺失 400；不足 403                       |
| 群权限等级                                     | Member/Admin/Owner 按 min 判断                     |
| QQ API 失败                                    | 403 fail closed                                    |
| `/api/health`                                  | 无 Token 200                                       |
| 未加 `tokenAuth()` 的 API                      | 无 Token 200（默认公开）                           |
| 显式 `tokenAuth()` 的 API                      | 无 Token 401                                       |
| 漏加 `tokenAuth()` 但使用 `requireRole`        | 401 + 缺少 tokenAuth 警告                          |
| Dashboard `/users` 有读权限                    | 显示用户、角色、Token hint、最近使用与统计         |
| Dashboard `/users` 无 `auth-user-read`         | 导航不显示；直接访问显示「权限不足」门禁           |
| Dashboard `/users` 仅读                        | 无角色编辑与 SuperUser 操作；弹窗为只读            |
| Dashboard `/users` 角色/SuperUser 编辑         | 按 `auth-role-manage` / `auth-superuser-manage`    |
| Dashboard `/users` 最后一个 SuperUser          | 取消按钮禁用；API 409                              |
| Dashboard `/users` 筛选无结果                  | 居中空状态；清除筛选恢复列表                       |
| Dashboard `/users` 请求失败                    | 「请求 API 失败，请稍后重试。」；无内部路径        |
| Dashboard `/users` 自身权限变更                | 保存后刷新会话；失去读权限时进入门禁               |
| OIDC 清理                                      | 无 `@hono/oidc-auth` / `oidc` 配置；旧路由 404     |
| 构建                                           | `pnpm typecheck` / `pnpm lint` / `pnpm build` 通过 |

- openid 实测：同一 QQ 号私聊 + 群聊，比较 `sender.user_openid` 与 `union_openid`，记录脱敏哈希；决定直接查询或启用映射。
- 群成员 API 实测：机器人在目标群、不同权限下调用 `getGroupMemberInfo`，确认可用性。

## 14. 实施顺序

1. **基础认证**：auth 表迁移、Token 服务与命令、路由级 `tokenAuth` 与 `openId` 上下文、移除 OIDC、修 `withBot` 顺序。
2. **角色与登录**：首个 super user 引导、角色管理 API、Dashboard `/login` 与 AuthContext。
3. **群权限**：`GroupPermission` 枚举、`requireGroupPermission` 的 path/query/body 变体、缓存、fail closed。
4. **Dashboard 角色感知与管理页**：按能力隐藏管理入口；`/users` 用户与角色管理页（已实现）。
5. **收尾**：Nix/README、OIDC 清理清单、验证矩阵、提交。

## 15. 待定与风险

- `user_openid` 与 `member_openid` 是否同值：按实测；不等则启用 `auth_group_members` 与 `/bindgroup`。
- QQ 群成员信息 API 的权限/白名单：需实测；不可用则群权限守卫无法工作。
- 角色名是否固定：管理角色固定为 `auth-*`；其他角色允许任意小写字符串。
- Dashboard 用户与角色页已实现；用户创建/删除、分页与审计仍待后续。
- Token TTL 与命令名：默认 90 天、`/token` 命令族；实现前可调整。
- 多实例缓存与审计事件表：后续。
