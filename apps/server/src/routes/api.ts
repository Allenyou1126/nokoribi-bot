import { Hono } from "hono";

import packageJson from "../../package.json";

const startedAt = Date.now();

export const api = new Hono();

api.get("/health", (c) =>
    c.json({
        status: "ok",
        service: "nokoribi-bot",
        version: packageJson.version,
        uptime: Math.round((Date.now() - startedAt) / 1000),
        timestamp: new Date().toISOString(),
    })
);
