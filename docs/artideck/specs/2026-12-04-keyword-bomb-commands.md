# keyword-bomb 猜词命令设计

> 状态：已批准（2026-12-04）
>
> 范围：在现有 `keyword-bomb` 插件中增加 `/keyword-bomb-start` 与 `/keyword-bomb-answer` 两条群聊命令。沿用原有数据模型，不新增数据库字段或迁移，不修改 API 请求/响应结构，不修改 Dashboard。

## 1. 目标

1. 群主/管理员可用 `/keyword-bomb-start` 开局，机器人发送 Markdown 游戏规则与「提交答案」按钮。
2. 群成员可用 `/keyword-bomb-answer <猜测>` 提交答案：猜错立即禁言 1 分钟，猜中发送 Markdown 恭喜并关闭本群猜词炸弹。
3. 规则必须说明延迟禁言，并填入当前群配置的真实延迟区间与禁言时长。
4. 重复 start 直接忽略，不重复公告。

## 2. 沿用原有设计

`keyword_bomb_groups` 行存在且 `keywords` 非空即表示猜词炸弹开启。答对后删除该群配置，游戏关闭。

不新增：

- `enabled` / `started` 持久字段；
- 数据表或迁移；
- API 请求/响应字段；
- Dashboard 的开关语义（关闭仍是删除配置）。

## 3. 公告标记

为满足“重复 start 忽略”，插件进程内维护 `announcedGroups: Set<string>`：

- `start` 检查配置存在且关键词非空后，若群已在集合中，返回 `already-running`，命令处理器不回复。
- 首次 start 把群加入集合，然后发送规则。
- 规则发送的 Markdown/按钮与纯文本兜底都失败时，从集合移除，允许重试。
- 答案猜中时删除配置、从集合移除并取消等待中的延迟禁言。
- 通过 API PUT 更新配置、API DELETE 删除配置时，同时清除该群的公告标记。
- 标记只在内存中；机器人重启后丢失，重启后第一次 start 会重新公告。这与现有待执行禁言只在内存中的设计一致。

## 4. 命令行为

### `/keyword-bomb-start`

1. 非群聊：回复「该命令只能在群聊中使用」。
2. 非群主/管理员：回复权限提示。
3. 查询配置；不存在或 `keywords` 为空：清除公告标记并提示先配置炸弹词。
4. 已在公告集合中：直接返回，不发送任何消息。
5. 否则加入集合，用配置中的 `delay_min_seconds`、`delay_max_seconds`、`mute_seconds` 生成 Markdown 规则，发送规则 + 按钮。
6. Markdown/按钮发送失败：记录 warn，发送纯文本规则兜底；两种都失败时清除标记。

### `/keyword-bomb-answer <猜测>`

1. 非群聊：回复仅群聊可用。
2. 读取 `sender.user_openid ?? user_id`；缺失时记录 warn 并回复失败提示。
3. 查询配置；不存在或关键词为空：回复「猜词炸弹未开启」。
4. 猜测 trim 后为空：回复用法，不禁言。
5. 大小写不敏感**完全匹配**任意一个关键词即猜中。
6. 猜中：删除配置、清除公告标记、调用 `enforcer.cancelGroup(groupId)`、回复 Markdown 恭喜。
7. 猜错：
    - 群主/管理员：跳过禁言，回复提示。
    - 普通成员：立即调用 `setGroupMemberMute` 禁言 60 秒；成功回复「猜错了，禁言 1 分钟」；失败记录 warn 并回复失败提示。
8. answer 不要求先执行 start；配置存在时即可提交。

## 5. Markdown 模板

规则中的数值来自当前群配置；示例中的 5、15、600 只是配置值示例。

```markdown
## 💣 猜词炸弹已开启

本群已经埋下炸弹词，猜中任意一个即可拆除。

**直接触发**
在群里说出炸弹词会触发炸弹：随机等待 {delayMin}–{delayMax} 秒后，禁言 {muteSeconds} 秒。

**提交猜测**
点击下方「提交答案」按钮，或发送 `/keyword-bomb-answer <你猜的词>`。

- 猜错：禁言 1 分钟
- 猜中：拆弹成功，本群猜词炸弹关闭

群主/管理员不会被禁言；提交答案时只填写猜测的词。
```

- `muteSeconds` 同时展示可读形式，例如 `600 秒（10 分钟）`。
- 正确 Markdown：

```markdown
## 🎉 拆弹成功

恭喜！你猜中了炸弹词 **{keyword}**，本群猜词炸弹已关闭。
```

- 按钮：`segment.button()`，label「提交答案」，`action.data = "/keyword-bomb-answer "`，`enter: false`；沿用 furry-image 的 `permission: { type: 2 }` 与 `unsupport_tips`。
- 纯文本兜底包含同样的规则数值和命令用法。

## 6. 实现结构

新增：

- `apps/server/src/plugins/keyword-bomb/game.ts`
    - `KeywordBombGame`：`start`、`answer`、`resetAnnouncement`；构造参数 `store`、`cancelGroup`、`muteMember`。
    - `start` → `ready`（含配置）/ `already-running` / `not-configured`。
    - `answer` → `correct` / `wrong`（含 `muted`）/ `manager-wrong` / `empty-guess` / `not-configured`。
    - 常量 `WRONG_GUESS_MUTE_SECONDS = 60`。
- `apps/server/src/plugins/keyword-bomb/messages.ts`
    - `buildRulesMarkdown(config)`、`buildPlainRules(config)`、`buildCorrectMarkdown(keyword)`、`buildSubmitAnswerButton()`。
- `apps/server/src/plugins/keyword-bomb/commands.ts`
    - `registerKeywordBombCommands({ cmd, game, logger })`。
    - 群聊/群主管理员守卫；重复 start 静默返回；结果到消息的映射。
- `apps/server/scripts/keyword-bomb-game-smoke.ts`
    - 使用内存 SQLite、真实 `KeywordBombStore`、伪 `muteMember`/`cancelGroup`、伪 CommandSession。
    - 覆盖 game、messages、commands 的主要分支。
- `apps/server/package.json` 增加 `test:keyword-bomb-game`。

修改：

- `apps/server/src/plugins/keyword-bomb/index.ts`
    - 创建 `KeywordBombGame`，`muteMember` 使用 `bot.setGroupMemberMute`；注册命令；把 `resetAnnouncement` 传给 API 依赖。
- `apps/server/src/plugins/keyword-bomb/api.ts`
    - 依赖增加 `resetAnnouncement`；PUT 与 DELETE 时调用；不改变请求/响应。
- `apps/server/scripts/keyword-bomb-smoke.ts`
    - 补充 `resetAnnouncement` 桩，并断言 PUT/DELETE 触发。
- `README.md`
    - 命令表、规则数值、延迟禁言、重复 start 忽略、答对删除配置、公告标记重启丢失。
- `AGENTS.md`
    - 插件说明补充命令。
- `docs/artideck/specs/2026-12-03-keyword-bomb-settings.md`
    - 末尾补「后续变更」：新增这两条聊天命令；关闭仍为删除配置。

## 7. 边界与失败处理

- 未配置或关键词为空时 start 只提示配置，不创建空配置。
- 公告集合过期：start 发现无配置时清除；API PUT/DELETE 清除；answer 猜中清除。
- 两种规则发送都失败：清除公告标记，允许重试。
- 答错禁言 60 秒，不读取配置中的随机引信/禁言时长。
- 群主/管理员答错跳过禁言；缺少 member openid 时不调用禁言并回复失败。
- 禁言失败不改变配置与公告标记。
- 答对取消该群等待中的随机延迟禁言；已执行的不受影响。
- 真实 QQ Markdown/按钮填充需人工验证。

## 8. 验证

1. `pnpm lint`、`pnpm typecheck`、`pnpm build`。
2. `pnpm --filter @nokoribi/server run test:keyword-bomb-game`。
3. `pnpm --filter @nokoribi/server run test:keyword-bomb`。
4. `pnpm --filter @nokoribi/server run test:auth`。
5. 启动冒烟确认插件 setup 注册命令不报错。
6. 提交后 `nix build --no-link .#nokoribi-bot`。
7. 真实 QQ 群人工确认按钮、Markdown 与禁言权限。

## 9. 不在本次范围

- 不新增持久化 enabled/started 状态。
- 不改 Dashboard 关闭时删除配置的语义。
- 不实现多轮历史、排行榜、提示词、难度选择、申诉或撤回。
- 不实现真实 QQ 端到端自动化。

## 10. 实现结论

- 实现提交：`ef83ddf`、`1181586`、`6ed013a`、`f1dda78`、`8663ef2`；审查修复 `a9feea7`；Nix 依赖哈希 `c2ecace`。
- 验证通过：`test:keyword-bomb-game`、`test:keyword-bomb`、`test:auth`、功能文件 lint、server typecheck、server build；干净 worktree 中的 `nix build --no-link .#nokoribi-bot` 通过。
- 审查后补充：答对 Markdown 发送失败时降级纯文本；start 两层兜底/重试、缺 member openid、禁言失败、API 公告重置均新增测试。
- 未验证：真实 QQ 群的 Markdown 渲染、按钮自动填充与禁言权限，需要人工在测试群确认。
