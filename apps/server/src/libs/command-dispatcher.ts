import type { Logger } from "log4js";
import type {
    Bot,
    GroupMessageEvent,
    MessageElem,
    PrivateMessageEvent,
    Sendable,
} from "qq-official-bot";

import type { CommandRegistry } from "./command";

/** 命令分发器所需的最小依赖。 */
export type CommandDispatcherOptions = {
    readonly bot: Bot;
    readonly cmd: CommandRegistry;
    readonly logger: Logger;
};

/** 会参与命令分发的消息事件。频道与审核事件不在范围内。 */
type DispatchableMessageEvent = GroupMessageEvent | PrivateMessageEvent;

const COMMAND_PREFIX = "/";

function isMessageElem(value: unknown): value is MessageElem {
    return (
        typeof value === "object" &&
        value !== null &&
        "type" in value &&
        "data" in value
    );
}

/**
 * 从消息中提取纯文本输入。
 *
 * 只拼接文本段，忽略引用、@、表情与媒体段：QQ 官方 Bot 的群 @ 前缀与
 * 引用消息在原始文本中会表现为额外片段，直接读取会污染命令输入。
 */
function readTextContent(message: Sendable): string {
    if (typeof message === "string") {
        return message;
    }

    const elements: readonly unknown[] = Array.isArray(message)
        ? message
        : [message];
    let text = "";
    for (const element of elements) {
        if (typeof element === "string") {
            text += element;
        } else if (isMessageElem(element) && element.type === "text") {
            text += element.data.text;
        }
    }
    return text;
}

/**
 * 把消息转换成命令注册表可直接匹配的输入。
 *
 * 与旧版激活规则一致：群聊 @ 消息可以省略 `/`，其余场景必须带 `/`；
 * 输入为空或只有 `/` 时返回 `undefined`。
 */
function resolveCommandInput(
    event: DispatchableMessageEvent
): string | undefined {
    const text = readTextContent(event.message).trim();
    if (text === "") {
        return undefined;
    }

    const isMention = event.message_type === "group" && event.sub_type === "at";
    if (!text.startsWith(COMMAND_PREFIX)) {
        return isMention ? text : undefined;
    }

    const input = text.slice(COMMAND_PREFIX.length).trimStart();
    return input === "" ? undefined : input;
}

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
