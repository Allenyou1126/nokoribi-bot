import type { Logger } from "log4js";
import type { Bot } from "qq-official-bot";

import type { CommandRegistry } from "./command";
import { resolveCommandInput } from "./message-input";
import type { DispatchableMessageEvent } from "./message-input";

/** 命令分发器所需的最小依赖。 */
export type CommandDispatcherOptions = {
    readonly bot: Bot;
    readonly cmd: CommandRegistry;
    readonly logger: Logger;
};

/**
 * 把群聊与私聊消息接入命令注册表。
 *
 * SDK 会按层级依次触发 `message.group.at` → `message.group`，因此监听
 * `message.group` 就能覆盖 @ 消息且不会重复处理；私聊同理。
 * EventEmitter 不会等待异步监听器，异常必须在这里捕获，避免未处理拒绝。
 */
export function attachCommandDispatcher(
    options: CommandDispatcherOptions
): void {
    const { bot, cmd, logger } = options;

    async function handleMessage(
        event: DispatchableMessageEvent
    ): Promise<void> {
        const input = resolveCommandInput(event);
        if (input === undefined) {
            return;
        }

        try {
            const matched = await cmd.dispatch(input, event);
            if (matched !== undefined) {
                logger.debug(`Command "${matched.command}" handled.`);
            }
        } catch (error) {
            logger.error(
                `Command dispatch failed for "${input}".`,
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    bot.on("message.group", handleMessage);
    bot.on("message.private", handleMessage);
    logger.debug("Command dispatcher attached.");
}
