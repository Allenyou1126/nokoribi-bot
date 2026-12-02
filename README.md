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
- [zod](https://zod.dev/) / [zod-config](https://github.com/alexmarqs/zod-config)：配置校验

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
