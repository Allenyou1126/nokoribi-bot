import type {
    GroupMessageEvent,
    MessageElem,
    PrivateMessageEvent,
    Sendable,
} from "qq-official-bot";

/** 会参与命令分发的消息事件。频道与审核事件不在范围内。 */
export type DispatchableMessageEvent = GroupMessageEvent | PrivateMessageEvent;

const COMMAND_PREFIX = "/";
/** QQ 对当前 Bot 不可读的消息类型给出的占位文本。 */
const UNSUPPORTED_PLACEHOLDER = "暂不能查看该消息内容";
/** v2 消息类型：0 文本、103 引用；其余卡片/聊天记录/并行消息不参与。 */
const SUPPORTED_CONTENT_TYPES = new Set([0, 103]);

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
export function readMessageText(
    message: Sendable,
    contentType?: number
): string {
    if (
        contentType !== undefined &&
        !SUPPORTED_CONTENT_TYPES.has(contentType)
    ) {
        return "";
    }
    if (typeof message === "string") {
        return message.trim() === UNSUPPORTED_PLACEHOLDER ? "" : message;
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
    return text.trim() === UNSUPPORTED_PLACEHOLDER ? "" : text;
}

/**
 * 把消息转换成命令注册表可直接匹配的输入。
 *
 * 与旧版激活规则一致：群聊 @ 消息可以省略 `/`，其余场景必须带 `/`；
 * 输入为空或只有 `/` 时返回 `undefined`。
 */
export function resolveCommandInput(
    event: DispatchableMessageEvent
): string | undefined {
    const text = readMessageText(event.message, event.content_type).trim();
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
