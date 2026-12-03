import { Hono } from "hono";
import type { Bot } from "qq-official-bot";

import { registerAuthRoutes } from "@/libs/auth";
import { isApiPath } from "@/libs/http";
import { serveDashboard } from "@/middlewares/dashboard";
import { logger as httpLogger } from "@/middlewares/logger";
import { api } from "@/routes/api";

import { withBot } from "./middlewares/bot";

export function createApp(bot: Bot): Hono {
    const app = new Hono();

    app.use(httpLogger());

    registerAuthRoutes(api);

    app.use("/api/*", withBot(bot));
    app.route("/api", api);
    serveDashboard(app);

    app.notFound((c) => {
        if (isApiPath(c.req.path)) {
            return c.json({ error: "Not Found" }, 404);
        }
        return c.text("Not Found", 404);
    });

    return app;
}
