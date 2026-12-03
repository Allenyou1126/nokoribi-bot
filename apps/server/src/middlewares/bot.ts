import type { MiddlewareHandler } from "hono";
import type { Bot } from "qq-official-bot";

export function withBot(bot: Bot): MiddlewareHandler {
    return async function requestLogger(c, next) {
        c.set("bot", bot);
        await next();
    };
}
