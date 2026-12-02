# Nokoribi-bot

基于 Hono 的 QQ Bot 程序，适配 QQ 官方 Bot 框架。

为 Nokoribi Bot 提供支持。

## 依赖

- Node.js 24
- pnpm 12.22.0

## 技术栈

- [Hono](https://hono.dev/) + `@hono/node-server`：HTTP 服务
- [qq-official-bot](https://github.com/zhinjs/qq-official-bot)：QQ 官方 Bot SDK
- [log4js](https://log4js-node.github.io/log4js-node/)：日志
- [zod](https://zod.dev/)：配置校验

## 配置

复制示例配置并按需修改（`nokoribi.config.json` 已被 gitignore）：

```bash
cp nokoribi.config.json.example nokoribi.config.json
```

默认读取根目录 `nokoribi.config.json`（不存在时使用默认值）。字符串支持环境变量模板，展开后由 zod schema 校验：

```json
{
    "logLevel": "${NOKORIBI_LOG_LEVEL:-info}"
}
```

- `${VAR}`：变量缺失时报错
- `${VAR:-default}`：变量缺失或为空时使用默认值

## 命令

- 安装依赖：

```bash
pnpm install
```

- 构建：

```bash
pnpm build
```

- 运行：

```bash
pnpm start
```

- 开发环境：

```bash
pnpm dev
```
