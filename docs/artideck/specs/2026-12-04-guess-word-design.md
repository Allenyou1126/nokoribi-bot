# 猜词机器人（guess-word）实现设计

用群聊猜词玩法整体替换 keyword-bomb：多词库并集抽词、BGE 相似度线索、群内计分榜单，加 Dashboard 词库管理与 `/猜词` 群命令。

- Design: `.artideck/artifacts/document/guess-word-redesign/doc.xml`
- Read: `node /home/allenyou/Projects/DeepSeekHarness/artideck/skills/artifacts/app/adeck.cjs get --artifact document/guess-word-redesign --detail --project-dir /home/allenyou/Projects/Nokoribi/nokoribi-bot`
- Boards: `guess-word-ui`（Dashboard 词库页，实施前创建并单独批准）
- Approved: 2026-12-04

UI 门禁：Dashboard 词库页在写 `GuessWordPage.tsx` / `guess-word.css` 之前，先出 `guess-word-ui` 画板并经用户批准；服务端与 API 可并行实现。

实现设计覆盖：玩法与三档线索、默认关闭与多词库并集、`/猜词` 开启/关闭/加库/移库、`guess-word` 角色与词库后台、数据表、Node 评分器与模型下载、per-group mutation 队列、结算幂等、Markdown 榜单、旧 keyword-bomb 清理、Nix 依赖与验证步骤。
