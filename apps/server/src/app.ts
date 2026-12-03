import { processOAuthCallback, revokeSession } from "@hono/oidc-auth";
import { Hono } from "hono";

import { isApiPath } from "@/libs/http";
import { serveDashboard } from "@/middlewares/dashboard";
import { logger as httpLogger } from "@/middlewares/logger";
import { api } from "@/routes/api";

import { oidc } from "./middlewares/oidc";

export function createApp(): Hono {
    const app = new Hono();

    app.use(httpLogger());

    api.get("/logout", async (c) => {
        await revokeSession(c);
        return c.text("You have been successfully logged out!");
    });
    api.get("/auth/callback", processOAuthCallback);
    api.use("*", oidc());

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
