import { serve } from "@hono/node-server";
import { Hono } from "hono";

import { getConfig, initConfig } from "@/libs/config";
import { getLogger, setupLogger } from "@/libs/logger";
import { logger as httpLogger } from "@/middlewares/logger";

// Load config
await initConfig();
const config = getConfig();

// setupLogger
setupLogger();
const logger = getLogger("main");

const app = new Hono();
app.use(httpLogger());

const server = serve(
    {
        fetch: app.fetch,
        port: config.server.port,
        hostname: config.server.listen,
    },
    (info) => {
        logger.info(`Server listening on ${info.address}:${info.port}`);
    }
);

process.on("SIGINT", () => {
    logger.info("Received SIGINT, shutting down");
    server.close();
    process.exit(0);
});
process.on("SIGTERM", () => {
    logger.info("Received SIGTERM, shutting down");
    server.close((error) => {
        if (error) {
            logger.error("Failed to close server", error);
            process.exit(1);
        }
        process.exit(0);
    });
});
