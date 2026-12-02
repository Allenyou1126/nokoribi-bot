import type { Logger } from "log4js";
import log4js from "log4js";

import { getConfig } from "@/libs/config";

const LOG_PATTERN = "%[[%d{yyyy-MM-dd hh:mm:ss.SSS}] [%p] [%c]%] %m";

/**
 * 配置 log4js 的全局日志输出。
 *
 * qq-official-bot 内部同样使用 log4js，初始化之后再创建 Bot，
 * SDK 的日志就会复用这里的 appender 配置。
 */
export function setupLogger(): void {
    const config = getConfig();
    log4js.configure({
        appenders: {
            console: {
                type: "console",
                layout: {
                    type: "pattern",
                    pattern: LOG_PATTERN,
                },
            },
        },
        categories: {
            default: {
                appenders: ["console"],
                level: config.logLevel,
            },
        },
    });
}

export function getLogger(category: string): Logger {
    return log4js.getLogger(category);
}
