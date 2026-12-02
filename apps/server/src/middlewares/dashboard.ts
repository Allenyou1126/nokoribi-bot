import { existsSync } from "node:fs";
import path from "node:path";

import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";

import { isApiPath } from "@/libs/http";
import { getLogger } from "@/libs/logger";

/** 依次尝试生产构建目录与开发时的 Dashboard 构建产物。 */
function findStaticRoot(): string | undefined {
    const candidates = [
        process.env.NOKORIBI_DASHBOARD_DIR,
        path.join(import.meta.dirname, "public"),
        path.resolve(import.meta.dirname, "../public"),
        path.resolve(import.meta.dirname, "../../dashboard/dist"),
    ].filter((candidate): candidate is string => Boolean(candidate));

    return candidates.find(
        // oxlint-disable-next-line node/no-sync -- 启动时一次性探测静态目录，同步检查成本可忽略
        (root) => existsSync(path.join(root, "index.html"))
    );
}

/**
 * 托管 Dashboard 的静态资源，并为 React Router 提供 index.html 回退。
 *
 * 没有构建产物时直接跳过，开发阶段由 Vite Dev Server 提供页面。
 */
export function serveDashboard(app: Hono): void {
    const root = findStaticRoot();
    const logger = getLogger("dashboard");
    if (root === undefined) {
        logger.info("Dashboard build not found, static serving disabled");
        return;
    }

    const assets = serveStatic({ root });
    const fallback = serveStatic({ root, path: "index.html" });

    app.use("*", async (c, next) => {
        if (isApiPath(c.req.path)) {
            return await next();
        }
        return await assets(c, next);
    });
    app.get("*", async (c, next) => {
        const acceptsHtml =
            c.req.header("Accept")?.includes("text/html") ?? false;
        if (isApiPath(c.req.path) || !acceptsHtml) {
            return await next();
        }
        return await fallback(c, next);
    });

    logger.info(`Serving dashboard from ${root}`);
}
