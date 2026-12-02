import { Hono } from "hono";

import { isApiPath } from "@/libs/http";
import { serveDashboard } from "@/middlewares/dashboard";
import { logger as httpLogger } from "@/middlewares/logger";
import { api } from "@/routes/api";

export function createApp(): Hono {
    const app = new Hono();

    app.use(httpLogger());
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
