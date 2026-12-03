import { Hono } from "hono";

import { getDatabase } from "@/libs/database";

import packageJson from "../../package.json";

const startedAt = Date.now();

export const api = new Hono();

api.get("/health", async (c) => {
    const database = getDatabase();
    const base = {
        service: "nokoribi-bot",
        version: packageJson.version,
        uptime: Math.round((Date.now() - startedAt) / 1000),
        timestamp: new Date().toISOString(),
    };

    try {
        const latencyMs = await database.ping();
        return c.json({
            ...base,
            status: "ok",
            database: {
                driver: database.driver,
                status: "ok",
                latencyMs: Math.round(latencyMs * 100) / 100,
            },
        });
    } catch (error) {
        return c.json(
            {
                ...base,
                status: "error",
                database: {
                    driver: database.driver,
                    status: "error",
                    message:
                        error instanceof Error
                            ? error.message
                            : "Unknown database error",
                },
            },
            503
        );
    }
});
