# 入群自动审批插件（join-approval）

状态：已确认。视觉方案见本地 Artideck 画板 `artboard/join-approval-settings`（Check 已通过）。

## 目标

新增 `join-approval` 插件与 Dashboard 设置页：按群保存「自动审批总开关 + 条件」，当入群申请满足全部已启用条件时，通过 QQ Bot SDK 自动通过；不满足的申请保持待处理，**不自动拒绝**。

成功标准：

- 每个群独立保存总开关、关键词条件开关与关键词列表。
- 机器人收到 `notice.group.join_request` 时，满足条件即调用审批接口通过。
- 等级条件只做占位：UI 保留禁用开关、禁用的等级阈值输入框和「暂不可用」说明；不参与判定，不写入数据库、不调用任何等级接口。
- Dashboard `/join-approval` 页面与已确认画板一致；群主/管理员可配置，普通成员被 403 拦截。
- `pnpm typecheck`、`pnpm lint`、`pnpm build`、新增 smoke 脚本全部通过；浏览器在 1280 与 390 宽度下验证主要状态。
- 不修改 `nokoribi.config.json`、Bot intents、`main.ts`、`app.ts`、`plugin-loader.ts`；插件自动发现，Bot 已有 `GROUP_MEMBER_EVENT` intent。

## 已确认的决定

### 等级条件

[QQ 官方入群申请事件](https://bot.q.qq.com/wiki/develop/api-v2/autogen/event/group_join_request.html)只提供 `group_openid`、`join_request_id`、`member_openid`、`username`、`apply_at`、`apply_source`、`invited_by`、`bot`、`verify_info`、`risk_tips`、`auto_approved`，没有 QQ 等级；SDK 也没有查询 QQ 等级的接口。因此本版不实现等级查询。画板中等级卡片保留：

- 禁用的条件开关；
- 「暂不可用」徽标；
- 禁用的等级阈值输入框（仅作占位，不读取、不保存）；
- 原因说明文案。

审批使用 `bot.approveGroupJoinRequest(groupId, memberOpenid, { op: "approve", join_request_id })`。

### 条件语义

- 已启用条件之间是 AND；关键词列表内部是 OR（命中任意一个即通过），大小写不敏感。
- 匹配文本为 `verify_info.verify_message` 加上 `review_qa_list[].answer`。
- 空备注/无答案不通过。
- 仅自动通过，从不自动拒绝；`risk_tips`、`bot`、`apply_source` 本版不参与判定。
- 收到带 `auto_approved` 的事件时跳过，避免重复审批。
- 关键词匹配是弱校验，备注可被伪造，不能当作唯一安全措施。

### 安全默认

- 至少一个条件启用才允许开启自动审批：当前必须 `keywordsEnabled === true` 且至少有一个关键词；否则 `PUT enabled=true` 返回 400，UI 阻止并提示。
- 关闭群开关只修改 `enabled=false`，保留条件配置；不提供 DELETE。
- 不实现「无条件全部放行」模式。

## 后端

### 文件

`apps/server/src/plugins/join-approval/`

| 文件           | 职责                                                                                                |
| -------------- | --------------------------------------------------------------------------------------------------- |
| `index.ts`     | `definePlugin({ id: "join-approval" })`；注册 schema、store、directory、processor、routes；挂监听器 |
| `types.ts`     | 行类型、解析后配置、输入、默认值、上限常量                                                          |
| `errors.ts`    | `JoinApprovalConfigError`                                                                           |
| `store.ts`     | schema 注册与迁移、配置读写、关键词规范化与校验                                                     |
| `directory.ts` | 已知群记录、群名补全与节流                                                                          |
| `evaluator.ts` | 纯函数：提取备注、判定是否通过                                                                      |
| `processor.ts` | 查配置、调用审批、异常与日志                                                                        |
| `api.ts`       | `/api/join-approval/*` 路由                                                                         |

### 数据库

schema 名 `join-approval`，迁移 `001_create_join_approval_tables`。

`join_approval_groups`：

| 列                          | 类型             | 说明                |
| --------------------------- | ---------------- | ------------------- |
| `group_id`                  | text PK          | QQ `group_openid`   |
| `enabled`                   | integer not null | 自动审批总开关，0/1 |
| `keywords_enabled`          | integer not null | 关键词条件开关，0/1 |
| `keywords`                  | text not null    | JSON 字符串数组     |
| `created_at` / `updated_at` | text not null    | ISO 时间            |

`join_approval_known_groups`：

| 列                | 类型          | 说明                        |
| ----------------- | ------------- | --------------------------- |
| `group_id`        | text PK       | QQ `group_openid`           |
| `group_name`      | text nullable | `getGroupInfo` 成功时写入   |
| `last_seen_at`    | text not null | 最近一次收到群消息/入群事件 |
| `name_updated_at` | text nullable | 群名刷新节流时间            |

- 在 `store.ts` 用 `declare module "@/libs/database"` 合并两张表，声明合并使用 `interface` 并加 lint 说明。
- 不新增 `level_*` 列；不读取或复用 `keyword_bomb_known_groups`。

### 运行时

`index.ts` 挂三个监听器：

- `message.group` → `directory.observe(event.group_id)`
- `notice.group.increase` → `directory.observe(event.group_id)`
- `notice.group.join_request` → `directory.observe(event.group_id)` + `processor.handle(event)`

`processor.handle`：

1. 若 `event.auto_approved` 存在，debug 日志后返回。
2. 读取该群配置；无配置或 `enabled=false` 时 debug 返回。
3. 调用 `evaluateJoinRequest(config, event)`：
    - 关键词条件未启用或关键词为空 → 防御性跳过并记 debug。
    - 备注为空 → 跳过。
    - 大小写不敏感子串匹配任意关键词 → 通过，返回命中的原始关键词。
4. 通过时调用 `approveGroupJoinRequest`，带 `join_request_id`。
5. 日志：通过 info，跳过 debug，审批失败 warn；ID 用掩码，不记录备注原文。
6. 所有异常在 `handle` 内捕获；不重试、不建队列。

已知群目录：

- upsert 更新 `last_seen_at`；群名最多每 24 小时刷新一次，并做进行中请求去重。
- `bot.getGroupInfo` 失败时保留旧名或空名，API 回退为 `群 <掩码 openid>`。
- 现有群需要机器人收到一条群消息、加入群事件或入群申请后才会出现在列表；页面空态会说明。

### API

所有路由在 `tokenAuth()` 之后；配置路由使用 `requireGroupPermission({ source: { kind: "path", name: "groupId" }, min: GroupPermission.Admin })`，超级用户直接放行。

| 方法  | 路径                          | 行为                                                                                   |
| ----- | ----------------------------- | -------------------------------------------------------------------------------------- |
| `GET` | `/api/join-approval/groups`   | 返回当前用户可管理的已知群；普通用户逐群查 `admin`/`owner`，并发上限 6；超级用户看全部 |
| `GET` | `/api/join-approval/:groupId` | 读取配置；未配置返回 404                                                               |
| `PUT` | `/api/join-approval/:groupId` | 创建或部分更新配置；返回完整配置                                                       |

`GET /groups` 响应：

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
    ]
}
```

`PUT` 请求体字段均可选，省略时沿用已有值；新群默认 `{ enabled: false, keywordsEnabled: true, keywords: [] }`：

```json
{
    "enabled": true,
    "keywordsEnabled": true,
    "keywords": ["ICPC", "XCPC"]
}
```

响应：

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

校验：

- `keywords` 逐项 trim、去空、按小写去重并保留首次大小写；单群最多 200 个，单个最多 100 字符。
- `enabled=true` 时必须 `keywordsEnabled=true` 且关键词非空，否则 400。
- `enabled=false` 时允许任意条件组合（可先保存空关键词，准备好再开启）。
- 非法 JSON/字段类型 400；无 Token 401；非群主/管理员 403；未配置 404。
- 不提供 DELETE；关闭开关保留配置。

## WebUI

视觉基准：本地 Artideck 画板 `artboard/join-approval-settings`，Check 已通过；实现时沿用画板中的 `ja-*` 命名与布局，复用现有 Cyber Ice tokens 与 shell，不新增设计 token。

### 路由与导航

- 新路由 `/join-approval`，页面组件 `JoinApprovalPage`。
- 左侧导航新增「入群审批」，图标 `UserCheck`；`AppLayout.pageLabel` 同步。
- 页面标题「入群自动审批」，简介「符合条件的加群申请自动通过，其余保持待处理。」
- 页头右侧「刷新群组」按钮。

### 页面结构

1. 群组上下文条：当前群组标签、群组选择器（真实群名 + `group_openid`）、状态 chip（已开启/已关闭/未配置；读取中显示「读取中…」）、总开关「自动审批」。
2. 状态横幅：
    - 已关闭：「自动审批已关闭。条件会保留，开启后生效。」
    - 未配置：「这个群还没有配置。设置条件并保存后，即可打开自动审批。」
    - 开启但表单无有效条件：「开启自动审批前，请先启用关键词条件并至少添加一个关键词。」
3. 审批条件面板：标题「审批条件」+ 徽标「1 个条件启用」+ 右侧「仅群主 / 管理员可修改」；顶部说明「满足全部已开启条件时自动通过；未命中的申请不会自动拒绝。」
    - 加群备注关键词（可用）：条件开关「启用」、关键词 chips、`n / 200` 计数、输入框 + 「添加」按钮、提示「验证消息或入群问答答案中包含任意一个关键词（不区分大小写）即通过。」
    - QQ 等级下限（占位）：禁用的条件开关、`暂不可用` 徽标、禁用的等级阈值输入框（占位）、说明「官方 Bot 接口暂不提供申请人 QQ 等级，此条件暂不可用。接入等级数据后再开放。」
    - 底部保存栏：左侧「保存后立即生效；关闭总开关不会删除条件。」右侧主按钮「保存条件」。
4. 空态与无权限门槛：
    - 空群：「还没有可管理的群」「机器人加入群、收到群消息或入群申请后，群会出现在这里。」+「刷新群组」。
    - 无权限：「无法查看这个群的自动审批」「只有群主或管理员可以查看和修改入群自动审批。换一个你管理的群后再试。」
5. 窄屏：上下文条换行，群组选择器占满一行，状态 + 总开关在下一行；条件卡单列；保存说明与按钮上下排列、按钮全宽；390 宽度无横向溢出。1280 两列条件卡；浅色/深色均使用 tokens。

### 交互与校验

- 选择群组后 `GET` 配置：200 填充表单并显示已开启/已关闭；404 使用默认表单（`enabled=false, keywordsEnabled=true, keywords=[]`）并显示未配置；403 进入无权限门槛。
- 表单在关闭/未配置状态下仍可编辑；总开关只控制是否执行审批，不清空条件。
- 总开关打开：先校验当前表单至少有一个关键词；不满足则通知并保持关闭；满足则 `PUT { ...form, enabled: true }`。
- 总开关关闭：`PUT { ...form, enabled: false }`，保留条件，不弹确认。
- 保存条件：`PUT { ...form, enabled: 当前开关状态 }`。当前已开启但表单被改成无条件时禁用保存并提示；关闭状态下允许保存空关键词。
- 关键词：回车/按钮添加；trim；大小写不敏感去重；单个最多 100 字符、最多 200 个；chips 可移除；条件关闭时字段禁用但保留内容。
- 群组切换丢弃未保存编辑；请求中禁用群组选择、开关与保存。
- 403 统一进入无权限门槛；401 沿用现有全局登出；其他错误用 Mantine notification 提示。
- 页面不提供群 ID 粘贴、群号输入或聊天命令。

### 样式与 API 客户端

- 新增 `apps/dashboard/src/styles/join-approval.css`，使用 `ja-*` 前缀，以画板 `pages/ja.css` 为基准；复用全局 `tokens.css`、`shell.css` 的 `.panel`、`.btn`、`.input`、`.page-*` 与颜色变量，不修改 keyword-bomb 页面。
- `apps/dashboard/src/lib/api.ts` 新增：
    - 类型 `JoinApprovalGroup`、`JoinApprovalGroupsResponse`、`JoinApprovalConfig`、`JoinApprovalConfigInput`
    - `fetchJoinApprovalGroups()`、`fetchJoinApprovalConfig(groupId)`（404 返回 null）、`saveJoinApprovalConfig(groupId, input)`
- `main.tsx` 引入新 CSS；`router.tsx` 注册页面；`AppLayout` 增加导航项。

## 边界与失败模式

- 群关闭/无配置：跳过，不审批。
- 备注为空（如被邀请入群且无验证消息）：关键词条件不通过，保持待处理。
- 关键词未命中：保持待处理。
- 配置被并发修改：事件处理时读最新配置，不缓存。
- `auto_approved` 事件：跳过，避免重复审批。
- 审批失败（申请已撤回、机器人不是管理员、平台接口报错）：warn 日志，不重试、不影响进程。
- 群名读取失败：掩码回退，不影响配置。
- 数据库异常：捕获并记录，不产生未处理 rejection。
- 关键词伪造、`risk_tips` 未参与判定、等级条件不可用：作为已知限制写入 README；不把本插件当安全边界。
- 已知群表会随使用增长，本版不做清理/上限。

## 测试与验收

### smoke 脚本

`apps/server/scripts/join-approval-smoke.ts`，并加 `apps/server/package.json` 脚本 `test:join-approval`。使用临时目录 + `:memory:` SQLite + fake Bot，覆盖：

- 认证：无 Token 401、普通成员 403、群主/超级用户可读写、未配置 404。
- 配置：默认值、部分更新、关键词 trim/去空/大小写去重、超长/超量 400、非法 JSON/类型 400。
- 启用校验：无关键词时 `enabled=true` 400；`keywordsEnabled=false` 时 400；关闭状态下允许空关键词保存。
- 群组列表：普通用户只看到自己管理的群；超级用户看到全部；群名 fallback。
- 判定：禁用、无配置、空备注、未命中、命中（含英文大小写）、问答答案命中。
- 处理器：命中时调用 `approveGroupJoinRequest` 且参数正确；`auto_approved` 不调用；审批抛错时 `handle` 正常 resolve。
- 目录：首次 observe 写群名、二次 observe 不重复刷新、群名读取失败不抛错。

### 命令验收

```bash
pnpm typecheck
pnpm lint
pnpm --filter @nokoribi/server run test:join-approval
pnpm build
```

### 浏览器验收

- 用临时配置/临时数据库 + 种子超级用户 Token 启动，或使用等价 mock。
- 1280×800 与 390×844 检查：已开启、已关闭、未配置、空群列表、加载失败、关键词增删与校验、等级占位卡禁用态、保存/开关反馈、无横向溢出、浅色/深色可读。
- 与已确认画板逐项对照：群组上下文、状态 chip、两条横幅、条件卡、保存栏、空态/无权限门槛、窄屏顺序。
- 403 门槛由 smoke API 覆盖；若浏览器环境无法稳定模拟真实群权限，在验证报告中注明。

### 已知限制

- 本环境没有真实 QQ 群/管理员凭据，无法端到端验证真实 `GROUP_JOIN_REQUEST` 与审批接口；smoke 使用 fake Bot。需要你在真实群中做一次最终确认。
- 等级条件未实现，原因是官方接口无数据；将来接入外部等级源或官方字段时再补迁移与判定。

## 非目标

- 不实现 QQ 等级查询、外部等级服务或等级条件判定。
- 不自动拒绝、不自动拉黑、不做审批历史/审计页面。
- 不提供 DELETE 配置接口（关闭开关保留配置）。
- 不修改 keyword-bomb、Bot intents、`nokoribi.config.json` 或插件加载机制。
- 不在本环境做真实 QQ 端到端验证。

## 实现结论

- 后端数据层与判定：`2932a05`；处理器、群组目录与 API：`328d647`；Dashboard：`8fb766b`。
- `test:join-approval` 覆盖配置 schema/读写、关键词规范化与上限、启用校验、判定、API 认证/权限/配置、群组列表、目录群名回退、审批处理器与 `auto_approved` 去重。
- 浏览器用临时静态 Dashboard + Mock API 验证：1280 的开启、关闭、未配置、空群、加载失败、深色；390 的单列布局、无横向溢出、保存按钮全宽；创建配置、开启、关闭关键词条件后的警告与保存禁用。
- 403 无权限门槛由 smoke API 覆盖；真实 QQ 群/管理员凭据下的 `GROUP_JOIN_REQUEST` 与审批接口未在本环境验证。
- 已知限制：等级条件只有禁用占位；关键词匹配可被伪造；群列表首次可能为空；没有自动化前端测试框架。

### 评审后修复

- `5840880` 修复 Important-1：权限查询失败不再当成「无权限」静默丢弃。新增 `getGroupPermissionQuery` 区分 unknown；groups API 返回 `permissionErrors`；Dashboard 显示「N 个群的权限读取失败」提示；smoke 增加 `getGroupMemberInfo` reject 用例。
- `5840880` 修复 Important-2：配置保存使用 `expectedUpdatedAt` 条件更新，冲突返回 409；Dashboard 提示并重新读取；总开关只发送 `enabled`，保存只发送条件字段，服务端合并。smoke 增加旧版本 409 用例。
- 暂缓 Minor：开关横幅插入/移除导致的 CLS（已回复画板评论）、API 400 错误详情、群名读取失败仍写 `name_updated_at`、evaluator 对 null 备注的加固、smoke 覆盖与 tsconfig 范围、切换群组不清空关键词输入、总开关禁用态外观。
- 实现后验证：`pnpm typecheck`、变更文件 lint、`pnpm build`、`test:join-approval` 通过；Artideck Verify 页新增「主状态对照」组与「窄屏下半页/权限失败/加载失败」边界组，截图在实现构建 + Mock API 下重拍。
