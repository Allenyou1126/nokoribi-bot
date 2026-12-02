# AGENTS.md

对于库的用法，优先在 AGENTS.md 中的链接里寻找文档，找不到再在项目中寻找已有的写法作为参考，最后再尝试阅读库的源码。

常用库文档：

- [qq-official-bot](https://github.com/zhinjs/qq-official-bot#readme) — QQ 官方 Bot SDK（npm 包名同为 `qq-official-bot`，内部也使用 log4js）
- [log4js](https://log4js-node.github.io/log4js-node/) — 本项目日志库
- [zod](https://zod.dev/) — 配置 schema 与校验
- [Hono](https://hono.dev/docs/) — HTTP 服务

## 命令

只能通过 `pnpm run <script>` 执行 package.json 中定义的脚本，**禁止直接执行 node_modules 下的工具**（如 `./node_modules/.bin/oxlint`）。

- `pnpm typecheck` — `tsc --noEmit`
- `pnpm lint` / `pnpm lint:fix` — oxlint
- `pnpm format` — oxfmt
- `pnpm build` — tsdown 打包 `src/main.ts` → `dist/main.mjs`（minify、无 dts）
- `pnpm dev` — tsdown watch 模式
- `pnpm start` — 通过 prestart 自动构建后运行 `node dist/main.mjs`
- 没有测试框架。

## 结构

- 入口 `src/main.ts`
- `src/libs/config.ts`：读取 `nokoribi.config.json`，展开 `${VAR}` / `${VAR:-default}` 环境变量模板后用 zod 校验，导出 `AppConfig`
- `src/libs/logger.ts`：配置 log4js 控制台日志并按 `logLevel` 过滤；需在创建 Bot 前调用，SDK 内部日志会复用同一份配置
- `src/middlewares/logger.ts`：Hono 请求日志中间件，按 `-->` / `<--` / `xxx` 记录请求、响应与异常请求（分类 `http`，4xx 记 warn、5xx 记 error）
- 路径别名 `@/*` → `src/*`（tsconfig paths + tsdown alias 双配置）

## 配置

默认读取根目录 `nokoribi.config.json`（已被 gitignore，可参考 `nokoribi.config.json.example`；文件不存在时使用 schema 默认值）。字符串值支持 `${VAR}` 与 `${VAR:-default}` 模板，展开后由 zod schema 校验。

## 约定

- tsconfig 开启 `verbatimModuleSyntax` + `isolatedModules`：类型导入必须使用 `import type`
- 每次完成一次完整修改后提交到 Git，使用语义化提交（conventional commits），Commit Message 末尾以 `Assisted-By: [Agent Name]:[Model Name]` 注明所用 Agent
