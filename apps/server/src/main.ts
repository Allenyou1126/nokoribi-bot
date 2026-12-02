import { serve } from "@hono/node-server";

import { createApp } from "@/app";
import { getConfig, getConfigFile, initConfig } from "@/libs/config";
import { getLogger, setupLogger } from "@/libs/logger";

// Load config
await initConfig();
const config = getConfig();

// setupLogger
setupLogger();
const logger = getLogger("main");

const configFile = getConfigFile();
logger.info(
    configFile === undefined
        ? "No config file found, using defaults"
        : `Loaded config from ${configFile}`
);

const app = createApp();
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
