/* oxlint-disable max-lines, max-statements, import/no-namespace -- 命令集中注册与文案映射；文案命名空间便于调用点可读 */

import type { Logger } from "log4js";
import type { GroupMessageEvent } from "qq-official-bot";

import type { CommandRegistry, CommandSession } from "@/libs/command";
import { param } from "@/libs/command";

import type { GuessWordGame } from "./game";
import type { GuessWordHintScheduler } from "./hint-scheduler";
import * as messages from "./messages";
import { isGroupManager } from "./roles";
import { formatTopK } from "./topk";
import type { GuessWordBankListItem } from "./types";

export type GuessWordCommandDependencies = {
    readonly cmd: CommandRegistry;
    readonly game: GuessWordGame;
    readonly hints: Pick<
        GuessWordHintScheduler,
        "intervalMinutes" | "refresh" | "onGuessAttempt"
    >;
    readonly logger?: Logger;
};

function isGroupMessageEvent(
    session: CommandSession
): session is GroupMessageEvent {
    return "message_type" in session && session.message_type === "group";
}

function openIdOf(session: GroupMessageEvent): string | undefined {
    return session.sender.user_openid ?? session.user_id;
}

function nameOf(session: GroupMessageEvent): string {
    return session.sender.member_nickname ?? session.sender.user_name ?? "群友";
}

function parseInput(input: string | undefined): {
    readonly action: string;
    readonly rest: string;
} {
    const trimmed = input?.trim() ?? "";
    if (trimmed === "") {
        return { action: "", rest: "" };
    }
    const separator = trimmed.search(/\s/u);
    if (separator === -1) {
        return { action: trimmed, rest: "" };
    }
    return {
        action: trimmed.slice(0, separator),
        rest: trimmed.slice(separator).trim(),
    };
}

function findBank(
    banks: readonly GuessWordBankListItem[],
    name: string
): GuessWordBankListItem | undefined {
    const key = name.trim().toLocaleLowerCase();
    return banks.find((bank) => bank.name.toLocaleLowerCase() === key);
}

// oxlint-disable-next-line max-params -- 命令解析与 game 需要一起传递
async function handleAdminAction(
    session: GroupMessageEvent,
    action: string,
    rest: string,
    game: GuessWordGame
): Promise<boolean> {
    if (action !== "开启" && action !== "关闭" && action !== "跳过") {
        return false;
    }
    if (!isGroupManager(session)) {
        await messages.replyQuoted(session, messages.NO_PERMISSION);
        return true;
    }

    if (action === "跳过") {
        const result = await game.skip(session.group_id);
        if (result.status === "skipped") {
            await messages.replyQuoted(
                session,
                messages.skipMessage(
                    result.word,
                    result.nextWordLength,
                    result.paused
                )
            );
        } else if (result.status === "disabled") {
            await messages.replyQuoted(session, messages.NOT_ENABLED);
        } else {
            await messages.replyQuoted(session, messages.NO_ROUND);
        }
        return true;
    }

    if (action === "开启") {
        if (rest === "") {
            const result = await game.enable(session.group_id);
            await messages.replyQuoted(session, 
                result.status === "no-banks"
                    ? messages.NO_JOINED_BANKS
                    : messages.enabledMessage(result.bankCount, result.wordLength)
            );
            return true;
        }

        const banks = await game.listBanks(session.group_id);
        const bank = findBank(banks, rest);
        if (bank === undefined) {
            await messages.replyQuoted(session, messages.notFoundBankMessage(rest));
            return true;
        }
        const group = await game.getGroup(session.group_id);
        if (bank.joined && group?.enabled === 1) {
            await messages.replyQuoted(session, messages.alreadyJoinedMessage(bank.name));
            return true;
        }
        const result = await game.addBank(session.group_id, bank.id);
        await messages.replyQuoted(session, 
            result.status === "empty-bank"
                ? messages.emptyBankMessage(bank.name)
                : messages.joinedBankMessage(result.bankName, result.wordLength)
        );
        return true;
    }

    if (rest === "") {
        const result = await game.disable(session.group_id);
        await messages.replyQuoted(session, messages.closedMessage(result.wasEnabled));
        return true;
    }

    const banks = await game.listBanks(session.group_id);
    const bank = findBank(banks, rest);
    if (bank === undefined) {
        await messages.replyQuoted(session, messages.notFoundBankMessage(rest));
        return true;
    }
    const result = await game.removeBank(session.group_id, bank.id);
    if (result.status === "not-joined") {
        await messages.replyQuoted(session, messages.bankNotJoinedMessage(bank.name));
        return true;
    }
    await messages.replyQuoted(session, 
        messages.removedBankMessage(
            bank.name,
            result.disabled,
            result.nextWordLength
        )
    );
    return true;
}

async function handleHintToggle(
    session: GroupMessageEvent,
    game: GuessWordGame,
    hints: Pick<GuessWordHintScheduler, "intervalMinutes" | "refresh">
): Promise<void> {
    if (!isGroupManager(session)) {
        await messages.replyQuoted(session, messages.NO_PERMISSION);
        return;
    }
    const result = await game.toggleHints(session.group_id);
    if (result.status === "disabled") {
        await messages.replyQuoted(session, messages.NOT_ENABLED);
        return;
    }
    hints.refresh(session.group_id);
    await messages.replyQuoted(
        session,
        messages.hintToggleMessage(
            result.enabled,
            hints.intervalMinutes
        )
    );
}

// oxlint-disable-next-line max-params -- 命令解析与 game/logger 需要一起传递
async function handleGuessWordCommand(
    session: CommandSession,
    input: string | undefined,
    game: GuessWordGame,
    hints: Pick<GuessWordHintScheduler, "intervalMinutes" | "refresh">,
    logger?: Logger
): Promise<void> {
    if (!isGroupMessageEvent(session)) {
        await messages.replyQuoted(session, messages.NOT_GROUP);
        return;
    }
    if (session.sub_type === "at") {
        await messages.replyQuoted(session, messages.SLASH_ONLY);
        return;
    }

    const parsed = parseInput(input);
    const action = parsed.action.toLocaleLowerCase();
    const { rest } = parsed;
    if (action === "开启" || action === "关闭" || action === "跳过") {
        const handled = await handleAdminAction(session, action, rest, game);
        if (handled) {
            return;
        }
    }
    if (action === "提示") {
        await handleHintToggle(session, game, hints);
        return;
    }

    switch (action) {
        case "词库": {
            const [banks, group] = await Promise.all([
                game.listBanks(session.group_id),
                game.getGroup(session.group_id),
            ]);
            await messages.replyQuoted(session, 
                messages.bankListText(banks, group?.enabled === 1)
            );
            return;
        }
        case "topk": {
            const group = await game.getGroup(session.group_id);
            if (group === undefined || group.enabled !== 1) {
                await messages.replyQuoted(session, messages.NOT_ENABLED);
                return;
            }
            const entries = await game.getTopK(session.group_id);
            if (entries === undefined) {
                await messages.replyQuoted(session, messages.NO_ROUND);
                return;
            }
            await messages.replyQuoted(session, formatTopK(entries, game.topK));
            return;
        }
        case "分数": {
            const openId = openIdOf(session);
            if (openId === undefined) {
                await messages.replyQuoted(
                    session,
                    messages.MISSING_MEMBER
                );
                return;
            }
            const totals = await game.getUserScore(
                session.group_id,
                openId
            );
            await messages.replyQuoted(
                session,
                messages.scoreText(totals)
            );
            return;
        }
        case "字数": {
            const round = await game.getCurrentRound(session.group_id);
            await messages.replyQuoted(
                session,
                round === undefined
                    ? messages.NO_ROUND
                    : messages.wordCountText([...round.word].length)
            );
            return;
        }
        case "日榜":
        case "总榜": {
            const scope = action === "日榜" ? "daily" : "total";
            const entries = await game.getLeaderboard(session.group_id, scope);
            await messages.sendLeaderboard({
                session,
                scope,
                entries,
                logger,
            });
            return;
        }
        default: {
            await messages.sendHelp(session, logger);
        }
    }
}

// oxlint-disable-next-line max-params -- 提交猜词需要会话、参数、game 与提示尝试计数
async function handleGuessCommand(
    session: CommandSession,
    guess: string | undefined,
    game: GuessWordGame,
    hints: Pick<GuessWordHintScheduler, "onGuessAttempt">
): Promise<void> {
    if (!isGroupMessageEvent(session)) {
        await messages.replyQuoted(session, messages.NOT_GROUP);
        return;
    }
    const openId = openIdOf(session);
    if (openId === undefined) {
        await messages.replyQuoted(session, messages.MISSING_MEMBER);
        return;
    }
    const text = guess?.trim() ?? "";
    if (text === "") {
        await messages.replyQuoted(session, messages.EMPTY_GUESS);
        return;
    }
    hints.onGuessAttempt(session.group_id);

    const result = await game.guess(
        session.group_id,
        openId,
        nameOf(session),
        text
    );
    switch (result.status) {
        case "correct": {
            await messages.replyQuoted(session, 
                messages.winMessage(
                    result.word,
                    result.nextWordLength,
                    result.paused
                )
            );
            return;
        }
        case "wrong": {
            await messages.replyQuoted(session, messages.WRONG_GUESS);
            return;
        }
        case "disabled": {
            await messages.replyQuoted(session, messages.NOT_ENABLED);
            return;
        }
        case "stale": {
            await messages.replyQuoted(session, messages.STALE_ROUND);
        }
    }
}

/** 注册 /猜词 与玩家查询命令。 */
export function registerGuessWordCommands(
    dependencies: GuessWordCommandDependencies
): void {
    const { cmd, game, hints, logger } = dependencies;

    cmd.command("猜词")
        .describe("查看猜词帮助、开关/选库/查询")
        .arg("input", param.greedy().optional())
        .execute(async (session, { input }) => {
            await handleGuessWordCommand(
                session,
                input,
                game,
                hints,
                logger
            );
        });

    cmd.command("提交猜词")
        .describe("显式提交一个猜词")
        .arg("guess", param.greedy().optional())
        .execute(async (session, { guess }) => {
            await handleGuessCommand(session, guess, game, hints);
        });
}
