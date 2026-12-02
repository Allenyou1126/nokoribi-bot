import type { MiddlewareHandler } from "hono";

import { getLogger } from "@/libs/logger";

function formatElapsed(start: number): string {
    const elapsed = Date.now() - start;
    return elapsed < 1000 ? `${elapsed}ms` : `${Math.round(elapsed / 1000)}s`;
}

/**
 * Hono 请求日志中间件，参考官方 logger 的 `-->` / `<--` / `xxx` 格式。
 *
 * 通过 log4js 的 `http` 分类输出：2xx/3xx 为 info，4xx 为 warn，
 * 5xx 与请求处理异常为 error。
 */
export function logger(): MiddlewareHandler {
    const httpLogger = getLogger("http");

    return async function requestLogger(c, next) {
        const { method, url } = c.req;
        const path = url.slice(url.indexOf("/", 8));
        const start = Date.now();

        await next();

        const status = c.res.status;
        const elapsed = formatElapsed(start);

        const message = `${method} ${path} ${status} ${elapsed}`;

        if (c.error || status >= 500) {
            httpLogger.error(message);
        } else if (status >= 400) {
            httpLogger.warn(message);
        } else {
            httpLogger.info(message);
        }
    };
}
