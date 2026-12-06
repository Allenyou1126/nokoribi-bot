/* oxlint-disable max-statements, max-lines-per-function, import/no-namespace -- 监听器集中处理命令优先级、去重与回复；文案命名空间便于调用点可读 */

import type { Logger } from "log4js";
import type { Bot, GroupMessageEvent, Sendable } from "qq-official-bot";

import type { CommandRegistry } from "@/libs/command";
import { readMessageText } from "@/libs/message-input";

import type { GuessWordGame } from "./game";
import * as messages from "./messages";

const DEDUPE_LIMIT = 2000;

export type GuessWordListenerOptions = {
    readonly bot: Bot;
    readonly cmd: CommandRegistry;
    readonly game: GuessWordGame;
    readonly hints: {
        readonly onGuessAttempt: (groupId: string) => void;
    };
    readonly logger?: Logger;
};

function openIdOf(event: GroupMessageEvent): string | undefined {
    return event.sender.user_openid ?? event.user_id;
}

function nameOf(event: GroupMessageEvent): string {
    return (
        event.sender.member_nickname ?? event.sender.user_name ?? "群友"
    );
}

/**
 * 监听普通群消息：猜词、线索、@ 猜词与去重。
 *
 * 命令消息（cmd.match 命中的 @ 查询、/ 开头的命令）交给 command-dispatcher；
 * 本监听器不处理，避免同一消息被两边各算一次。
 */
export function attachGuessWordListener(
    options: GuessWordListenerOptions
): (event: GroupMessageEvent) => Promise<void> {
    const { bot, cmd, game, hints, logger } = options;
    const seen = new Map<string, true>();

    async function safeReply(
        event: GroupMessageEvent,
        message: Sendable
    ): Promise<void> {
        try {
            await messages.replyQuoted(event, message);
        } catch (error) {
            logger?.warn(
                "Failed to send guess-word message.",
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    function remember(messageId: string): boolean {
        if (messageId === "") {
            return false;
        }
        if (seen.has(messageId)) {
            return true;
        }
        seen.set(messageId, true);
        if (seen.size > DEDUPE_LIMIT) {
            const oldest = seen.keys().next().value;
            if (oldest !== undefined) {
                seen.delete(oldest);
            }
        }
        return false;
    }

    async function handleAtGuess(
        event: GroupMessageEvent,
        text: string
    ): Promise<void> {
        const openId = openIdOf(event);
        if (openId === undefined) {
            return;
        }
        hints.onGuessAttempt(event.group_id);
        const result = await game.guess(
            event.group_id,
            openId,
            nameOf(event),
            text
        );
        switch (result.status) {
            case "correct": {
                await safeReply(
                    event,
                    messages.winMessage(
                        result.word,
                        result.nextWordLength,
                        result.paused
                    )
                );
                return;
            }
            case "wrong": {
                await safeReply(event, messages.WRONG_GUESS);
                return;
            }
            case "disabled": {
                await safeReply(event, messages.NOT_ENABLED);
                return;
            }
            case "stale": {
                await safeReply(event, messages.STALE_ROUND);
            }
        }
    }

    async function handleNormal(
        event: GroupMessageEvent,
        text: string
    ): Promise<void> {
        const group = await game.getGroup(event.group_id);
        if (group === undefined || group.enabled !== 1) {
            return;
        }
        let round = await game.getCurrentRound(event.group_id);
        let started = false;
        if (round === undefined) {
            round = await game.ensureRound(event.group_id);
            started = true;
        }
        if (round === undefined) {
            return;
        }

        const openId = openIdOf(event);
        if (openId === undefined) {
            return;
        }
        if (started) {
            await safeReply(
                event,
                messages.roundStartText([...round.word].length)
            );
            return;
        }
        hints.onGuessAttempt(event.group_id);
        if (text === round.word) {
            const result = await game.guess(
                event.group_id,
                openId,
                nameOf(event),
                text
            );
            if (result.status === "correct") {
                await safeReply(
                    event,
                    messages.winMessage(
                        result.word,
                        result.nextWordLength,
                        result.paused
                    )
                );
            }
            return;
        }

        const feedback = await game.feedback(event.group_id, round.id, text);
        if (feedback !== null) {
            await safeReply(event, feedback);
        }
    }

    async function handler(event: GroupMessageEvent): Promise<void> {
        try {
            const text = readMessageText(
                event.message,
                event.content_type
            ).trim();
            if (text === "") {
                return;
            }
            if (remember(event.message_id)) {
                return;
            }

            if (event.sub_type === "at") {
                const commandText = text.startsWith("/")
                    ? text.slice(1).trimStart()
                    : text;
                if (cmd.match(commandText) !== undefined) {
                    return;
                }
                await handleAtGuess(event, text);
                return;
            }
            if (text.startsWith("/")) {
                return;
            }
            await handleNormal(event, text);
        } catch (error) {
            logger?.error(
                "Guess word listener failed.",
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    bot.on("message.group", (event) => {
        void handler(event);
    });

    return handler;
}
