import { serve } from "@hono/node-server";
import { Hono } from "hono";

import { getConfig } from "@/libs/config";
import { getLogger, setupLogger } from "@/libs/logger";

const config = await getConfig().catch((error: unknown) => {
    setupLogger("info");
    const message = error instanceof Error ? error.message : String(error);
    getLogger("config").fatal(`Failed to load config: ${message}`);
    process.exit(1);
});

setupLogger(config.logLevel);

const logger = getLogger("main");
const app = new Hono();

const server = serve(app, (info) => {
    logger.info(`Server listening on port ${info.port} (${info.address})`);
});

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
