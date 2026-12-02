import { serve } from "@hono/node-server";
import { Bot, ReceiverMode } from "qq-official-bot";
import type { Intent } from "qq-official-bot";

import { createApp } from "@/app";
import { getConfig, getConfigFile, initConfig } from "@/libs/config";
import { getLogger, setupLogger } from "@/libs/logger";

// Load config
await initConfig();
const config = getConfig();

// Setup logger
setupLogger();
const logger = getLogger("main");

const configFile = getConfigFile();
logger.info(
    configFile === undefined
        ? "No config file found, using defaults"
        : `Loaded config from ${configFile}`
);

// Setup Hono
const app = createApp();

// Setup QQBot
const bot = new Bot({
    appid: config.qq.appId,
    secret: config.qq.appSecret,
    intents: ["GROUP_AND_C2C_EVENT", "GROUP_MEMBER_EVENT"] satisfies Intent[],
    mode: ReceiverMode.WEBSOCKET,

    handleProcessErrors: false,
    groupMemberCache: true,
    logLevel: config.logLevel,
    removeAt: true,
});

// Register modules.
// TODO: 实现模块注册逻辑

// Start up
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
bot.start();
logger.info("Bot started.");

// Print prompt
logger.info("");
logger.info("Nokoribi-Bot start up finished. Press Ctrl-C to exit.");

// Exit Handler
function stopHono(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
        server.close((error) => {
            if (!error) {
                resolve();
                return;
            }
            reject(error);
        });
    });
}
function terminateApp(reason?: string) {
    return async () => {
        if (reason !== undefined) {
            logger.info(reason);
        }
        await Promise.all([stopHono(), bot.stop()])
            .catch((error) => {
                if (error instanceof Error) {
                    logger.error("Failed to terminate APP.", error.message);
                } else {
                    logger.error("Unknown error occured during terminating.");
                }
                process.exit(1);
            })
            .then(() => {
                process.exit(0);
            });
    };
}
process.on("SIGINT", terminateApp("Received SIGINT, shutting down"));
process.on("SIGTERM", terminateApp("Received SIGTERM, shutting down"));
