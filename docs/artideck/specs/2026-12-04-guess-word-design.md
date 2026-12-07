# 猜词机器人（guess-word）实现设计

用群聊猜词玩法整体替换 keyword-bomb：多词库并集抽词、BGE 相似度线索、群内计分榜单，加 Dashboard 词库管理与 `/猜词` 群命令。

- Design: `.artideck/artifacts/document/guess-word-redesign/doc.xml`
- Read: `node /home/allenyou/Projects/DeepSeekHarness/artideck/skills/artifacts/app/adeck.cjs get --artifact document/guess-word-redesign --detail --project-dir /home/allenyou/Projects/Nokoribi/nokoribi-bot`
- Boards: `guess-word-ui`（`list-table` 列表 + `editor-split` 编辑，已选定）
- Verify: `.artideck/artifacts/verify/guess-word/verify.xml`
- Approved: 2026-12-04

UI 门禁：画板已选定表格列表 + 弹窗双栏编辑器；Dashboard 按这两个 board 实现。

实现设计覆盖：玩法与三档线索、默认关闭与多词库并集、`/猜词` 开启/关闭/跳过/加库/移库/topk、每轮 TopK 与参与提示、引用回复、`plugins.guess-word` 阈值配置、`guess-word` 角色与词库后台、数据表、Node 评分器与模型下载、per-group mutation 队列、结算幂等、Markdown 榜单、旧 keyword-bomb 清理、Nix 依赖与验证步骤。

## 实现结论

- 实现提交：`acd5e63` 数据层、`94806f2` 评分器、`16c8a27` 游戏状态/结算、`b5670c0` 群命令/监听、`68d4570` 词库 API、`4aa8475` 清理旧 keyword-bomb、`6dfed9d` Dashboard、`2b83b60` 评审修复、`8073d94` 评分器 worker 化、`4958daf` 跳过/参与提示/引用回复、`d1e4c0a` TopK/阈值配置、`271911e` 🧊 提示、`1227611` 词库上限配置、`ce7c114` 命令合并/Markdown 帮助、`677f87d` 不支持消息过滤、`33c57ad` 仅按类型过滤修正、`2db33a0` 词库向量预处理、`fc3882e` 向量过期判断修正、`23e387d` 定时提示、`3e7fc58` 提示后等待发言、`d4f8ed1` 提示词库开关、`8ae2c3a` 排除包含目标词候选、`f881566` 同群同天目标词去重、`922d900` 提示后猜测次数门槛、`8fb2228` 提示候选双向重叠排除；期间按运营调整余弦评分与默认阈值（`b3e99b6`、`f4cdaa6`、`ea8b647`）；Nix 依赖哈希已重新固定。
- 验证通过：`pnpm typecheck`、`pnpm lint`、`pnpm build`、`test:auth`、`test:guess-word`、`test:guess-word-api`、`test:guess-word-model`（含 1.2ms 事件循环断言）、`test:join-approval`、`nix build --no-link .#nokoribi-bot`、`nix flake check`。
- Dashboard 已按 1280/390、浅色/深色核对列表、双栏编辑器、导入、删除确认与角色门槛。
- 偏离：`onnxruntime-node` postinstall 用 `pnpm-workspace.yaml` 的 `allowBuilds: onnxruntime-node: false` 关闭；旧 `keyword_bomb_*` 表保留但不注册，旧插件/API/页面删除；评分器在 `worker_threads` 中运行，避免同步 ONNX 推理阻塞主循环；群消息回复统一引用触发消息。
- 未在真实平台验证：QQ 群全量普通消息推送、Markdown 榜单在 QQ 真机的渲染、生产首次模型下载；Nix 包已构建但未做 NixOS 部署运行。

