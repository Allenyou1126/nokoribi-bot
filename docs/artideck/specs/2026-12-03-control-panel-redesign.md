# Nokoribi 控制面板 · Cyber Ice

用 Mantine 9.8.3 重建 Nokoribi Dashboard 的左侧菜单控制面板：浅蓝主色、圆角、克制的 Cyber 细节，支持浅色 / 深色 / 跟随系统三态。本文是已确认设计的执行入口。

- Design: `.artideck/artifacts/document/control-panel-redesign-cyber/doc.xml`
- Read: `node /home/allenyou/Projects/DeepSeekHarness/artideck/skills/artifacts/app/adeck.cjs get --artifact document/control-panel-redesign-cyber --detail --project-dir /home/allenyou/Projects/Nokoribi/nokoribi-bot`
- Boards: `control-panel-redesign`（概念 / 设计系统 / 页面；画板未提交）
- Approved: 2026-12-03

## 本轮范围

导航壳、主题系统、概览、登录、响应式抽屉、404/403 与恢复会话加载态。用户与角色页只交付设计，不在本轮注册路由；插件、配置与日志尚未设计，导航不展示。

## 实现约束

- 前端：Mantine 9.8.3 + 自定义主题与浮动外壳；不引入 Tailwind。
- 颜色、字体、圆角、间距按设计 Token 落地；浅色 / 深色 / 跟随系统三态，默认 auto，持久化，首屏不闪。
- 登录、退出、吊销 Token、401 清 Token 与健康检查行为保持现有逻辑。
- 导航只渲染可访问且已上线的入口；无权限路由提示权限不足并返回概览。
- 产品界面不出现章节编号、英文 kicker、纯占位文案；小字只保留真实元数据。
- 验证：`pnpm typecheck`、`pnpm lint`、`pnpm build:dashboard`，以及 1280 / 834 / 390 宽度下的浏览器检查。
