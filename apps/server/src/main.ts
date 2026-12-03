import { serve } from "@hono/node-server";
import { Bot, ReceiverMode } from "qq-official-bot";
import type { Intent } from "qq-official-bot";

import { createApp } from "@/app";
import { registerAuthCommands, registerAuthSchema } from "@/libs/auth";
import { getConfig, getConfigFile, initConfig } from "@/libs/config";
import { closeDatabase, initDatabase } from "@/libs/database";
import type { Database } from "@/libs/database";
import { getLogger, setupLogger } from "@/libs/logger";
import { loadPlugins } from "@/libs/plugin-loader";
import type { LoadedPlugin } from "@/libs/plugin-loader";

import { createCommandRegistry } from "./libs/command";
import { attachCommandDispatcher } from "./libs/command-dispatcher";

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

// Setup database
let database: Database;
try {
    database = await initDatabase();
} catch (error) {
    if (error instanceof Error) {
        if (error.cause === undefined) {
            logger.fatal(error.message);
        } else {
            logger.fatal(error.message, error.cause);
        }
    } else {
        logger.fatal("Failed to initialize database.", error);
    }
    process.exit(1);
}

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

// Setup command registry
const commandRegistry = createCommandRegistry({ caseSensitive: false });

// Register the core auth schema and commands before plugins.
registerAuthSchema(database.schemas);
registerAuthCommands(commandRegistry);

// Discover and initialize plugins.
let plugins: readonly LoadedPlugin[];
try {
    plugins = await loadPlugins({ bot, cmd: commandRegistry, db: database });
} catch (error) {
    if (error instanceof Error) {
        if (error.cause === undefined) {
            logger.fatal(error.message);
        } else {
            logger.fatal(error.message, error.cause);
        }
    } else {
        logger.fatal("Failed to load plugins.", error);
    }
    process.exit(1);
}
logger.info(
    plugins.length === 0
        ? "No plugins discovered."
        : `Loaded plugins: ${plugins.map((plugin) => plugin.id).join(", ")}`
);

// Apply module schemas after every plugin has registered its migrations.
try {
    await database.migrate();
} catch (error) {
    if (error instanceof Error) {
        if (error.cause === undefined) {
            logger.fatal(error.message);
        } else {
            logger.fatal(error.message, error.cause);
        }
    } else {
        logger.fatal("Failed to migrate database.", error);
    }
    process.exit(1);
}

// Attach command dispatcher after plugins have registered their commands.
attachCommandDispatcher({
    bot,
    cmd: commandRegistry,
    logger: getLogger("commands"),
});

// Setup Hono after plugins so plugin-provided API routes are mounted.
const app = createApp(bot);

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
        try {
            await Promise.all([stopHono(), bot.stop()]);
            await closeDatabase();
        } catch (error) {
            if (error instanceof Error) {
                logger.fatal("Failed to terminate APP.", error.message);
            } else {
                logger.fatal("Unknown error occured during terminating.");
            }
            process.exit(1);
        }
        process.exit(0);
    };
}
process.on("SIGINT", terminateApp("Received SIGINT, shutting down"));
process.on("SIGTERM", terminateApp("Received SIGTERM, shutting down"));
