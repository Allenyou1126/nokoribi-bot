# 猜词炸弹（keyword-bomb）配置页

在现有 Cyber Ice 控制台中新增「猜词炸弹」游戏设置页。它是一项群内娱乐功能：管理员给群埋一个炸弹词，猜中的人随机等待后被禁言；不是群管理工具。

- 视觉方向：单群聚焦 B；画板 `keyword-bomb-settings`（概念、关闭、无权限三态）
- 状态：已选 B，设计评论已处理；等待实现确认
- 前置：只有群主/管理员可以查看和修改；不新增聊天命令

## 交互

1. 进入页面，加载当前用户可管理的 **已知群组**：群名来自 QQ `getGroupInfo`，下方保留 `group_openid`。只列群主/管理员可管理的群；超级用户可看到全部已知群。
2. 选择群组后读取该群配置：
   - 200：游戏开启，显示表单。
   - 404：尚未配置，进入关闭态，表单禁用；打开开关后可设置。
   - 403：无权限门槛，不展示配置。
3. 「游戏开启」开关是游戏状态：
   - 打开：创建/保留配置，表单可编辑。
   - 关闭：确认后删除配置并取消该群等待中的禁言；表单禁用、保存隐藏。
4. 表单字段：
   - 炸弹词：标签输入，上限 200 个、每个 100 字符，大小写不敏感去重。
   - 引信时间：0–3600 秒，最短 ≤ 最长，随机等待后执行禁言。
   - 中招禁言：1 秒–30 天，UI 以分钟输入。
   - 保存会取消该群等待中的禁言；群主/管理员不会被禁言；命令消息不参与检测。
5. 页面不提供群 ID 粘贴、群号输入或聊天命令。群组发现只靠机器人已见到的群消息；无群时展示空态并提示「在目标群发一条普通消息后刷新」。

## 后端

### 已知群组

新增 `keyword_bomb_known_groups` 表（新迁移）：

| 列 | 说明 |
| --- | --- |
| `group_id` | `group_openid`，主键 |
| `group_name` | 最近一次从 QQ 读到的群名，可为空 |
| `last_seen_at` | 最近一次收到群消息的时间 |
| `name_updated_at` | 最近一次群名刷新时间，可为空 |

- keyword-bomb 的群消息监听器在现有 enforcer 之外记录 `group_id` 与 `last_seen_at`；这是普通消息处理，不是新命令。
- 群名通过 `bot.getGroupInfo(groupId)` 读取；该 SDK 能力标注为白名单能力，失败时保留旧名或使用 `群 <masked openid>`，不伪造名称。
- 群名刷新需节流（例如每个群最多每 24 小时一次），避免每条消息都调用 QQ API。
- 已知群组只用于发现，不改变现有 per-group 配置 API 与权限校验。

### `GET /api/keyword-bomb/groups`

- Bearer Token；返回 `{ groups: [{ groupId, name, configured, updatedAt }] }`。
- 超级用户返回全部已知群；普通用户逐群查询群成员权限，只返回 `admin`/`owner` 的群。
- 权限查询复用现有群权限缓存；群多时限制并发，避免 QQ API 压力。
- `configured` 表示该群是否已有 `keyword_bomb_groups` 行；未配置的群也可出现在列表，选中后进入关闭态。
- 不返回未经权限过滤的群名，避免泄露。

## 前端

- 新路由 `/keyword-bomb`；左侧导航新增「猜词炸弹」。导航保留“概览”。
- 页面复用现有壳、token、按钮、开关与面板；不新增设计 token。
- 组件：
  - 群组选择器：真实群名 + `group_openid`；刷新按钮；空态。
  - 游戏开关：开启/关闭；关闭时禁用表单并隐藏保存；关闭需确认。
  - 表单：炸弹词、引信时间、中招禁言；保存后反馈。
- 数据层新增 `fetchKeywordBombGroups()`、`fetchKeywordBombConfig(groupId)`、`saveKeywordBombConfig`、`deleteKeywordBombConfig`。
- 所有写操作以服务端权限为准；403 显示无权限门槛，401 沿用登录失效跳转。
- 响应式：1280 桌面与 390 窄屏均无横向溢出；窄屏字段单列。

## 验证

- `pnpm typecheck`、`pnpm lint`、`pnpm build:dashboard`、`pnpm build:server` 通过。
- 后端：记录已知群、群名读取、权限过滤、未配置群、404/403 路径；无测试框架时用现有 smoke/手工 API 验证。
- 浏览器：1280/390；开启、关闭、无权限、未配置四种状态；开关关闭后字段禁用、保存隐藏；保存/关闭后状态与提示正确。
- 不伪造真实群数据；开发环境可使用本地 API mock 或临时 seed。

## 风险与未决

- `getGroupInfo` 可能是 QQ 白名单能力；不可用时群名回退为掩码 openid，功能仍可用。
- 新群必须先有普通群消息被机器人看到才会出现；这是“不加命令”的代价，空态需要解释清楚。
- 已知群表会随机器人见到的群增长，后续需要清理/上限策略。
- 开关关闭直接 DELETE 配置，属于破坏性操作；实现时需要确认弹窗。
- 没有自动化测试框架；验证以类型检查、构建和浏览器/手工 API 为主。

## 实现结论

- 后端：`5d4fe62` 新增 `keyword_bomb_known_groups` 记录、`GET /api/keyword-bomb/groups`，逐群权限过滤与并发查询；群名通过 `bot.getGroupInfo` 补齐，失败保留旧名。
- 前端：`700e2c6` 新增 `/keyword-bomb` 页面、导航和 API 客户端；`8214343` 修复新群关闭态无法先开启的问题。
- 已验证：`pnpm typecheck`、`pnpm lint`、`pnpm build` 通过；浏览器 mock 验证 1280/390 的正常、关闭、无权限、空态和关闭确认。
- 未验证：真实 QQ 群消息触发 known groups、`getGroupInfo` 白名单能力、真实 Token 下的 groups API 过滤；本地没有可用群/Bot 会话。
- 已知：Dashboard bundle 约 571 KB（gzip 约 178 KB），仍触发 Vite 500 KB 提示；没有自动化测试框架。
