/* oxlint-disable max-statements, import/no-namespace -- 命令集中注册与文案映射；文案命名空间便于调用点可读 */

import type { Logger } from "log4js";
import type { GroupMessageEvent } from "qq-official-bot";

import type { CommandRegistry, CommandSession } from "@/libs/command";
import { param } from "@/libs/command";

import type { GuessWordGame } from "./game";
import * as messages from "./messages";
import { isGroupManager } from "./roles";
import type { GuessWordBankListItem } from "./types";

export type GuessWordCommandDependencies = {
    readonly cmd: CommandRegistry;
    readonly game: GuessWordGame;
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
    return (
        session.sender.member_nickname ??
        session.sender.user_name ??
        "群友"
    );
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
    if (action !== "开启" && action !== "关闭") {
        return false;
    }
    if (!isGroupManager(session)) {
        await session.reply(messages.NO_PERMISSION);
        return true;
    }

    if (action === "开启") {
        if (rest === "") {
            const result = await game.enable(session.group_id);
            await session.reply(
                result.status === "no-banks"
                    ? messages.NO_JOINED_BANKS
                    : messages.enabledMessage(result.bankCount)
            );
            return true;
        }

        const banks = await game.listBanks(session.group_id);
        const bank = findBank(banks, rest);
        if (bank === undefined) {
            await session.reply(messages.notFoundBankMessage(rest));
            return true;
        }
        const group = await game.getGroup(session.group_id);
        if (bank.joined && group?.enabled === 1) {
            await session.reply(messages.alreadyJoinedMessage(bank.name));
            return true;
        }
        const result = await game.addBank(session.group_id, bank.id);
        await session.reply(
            result.status === "empty-bank"
                ? messages.emptyBankMessage(bank.name)
                : messages.joinedBankMessage(result.bankName)
        );
        return true;
    }

    if (rest === "") {
        const result = await game.disable(session.group_id);
        await session.reply(messages.closedMessage(result.wasEnabled));
        return true;
    }

    const banks = await game.listBanks(session.group_id);
    const bank = findBank(banks, rest);
    if (bank === undefined) {
        await session.reply(messages.notFoundBankMessage(rest));
        return true;
    }
    const result = await game.removeBank(session.group_id, bank.id);
    if (result.status === "not-joined") {
        await session.reply(messages.bankNotJoinedMessage(bank.name));
        return true;
    }
    await session.reply(
        messages.removedBankMessage(
            bank.name,
            result.disabled,
            result.nextWordLength
        )
    );
    return true;
}

// oxlint-disable-next-line max-params -- 命令解析与 game/logger 需要一起传递
async function handleGuessWordCommand(
    session: CommandSession,
    input: string | undefined,
    game: GuessWordGame,
    logger?: Logger
): Promise<void> {
    if (!isGroupMessageEvent(session)) {
        await session.reply(messages.NOT_GROUP);
        return;
    }
    if (session.sub_type === "at") {
        await session.reply(messages.SLASH_ONLY);
        return;
    }

    const { action, rest } = parseInput(input);
    if (action === "开启" || action === "关闭") {
        const handled = await handleAdminAction(session, action, rest, game);
        if (handled) {
            return;
        }
    }

    switch (action) {
        case "词库": {
            const [banks, group] = await Promise.all([
                game.listBanks(session.group_id),
                game.getGroup(session.group_id),
            ]);
            await session.reply(
                messages.bankListText(banks, group?.enabled === 1)
            );
            return;
        }
        case "日榜":
        case "总榜": {
            const scope = action === "日榜" ? "daily" : "total";
            const entries = await game.getLeaderboard(
                session.group_id,
                scope
            );
            await messages.sendLeaderboard({
                session,
                scope,
                entries,
                logger,
            });
            return;
        }
        default: {
            await session.reply(messages.usageText());
        }
    }
}

async function handleGuessCommand(
    session: CommandSession,
    guess: string | undefined,
    game: GuessWordGame
): Promise<void> {
    if (!isGroupMessageEvent(session)) {
        await session.reply(messages.NOT_GROUP);
        return;
    }
    const openId = openIdOf(session);
    if (openId === undefined) {
        await session.reply(messages.MISSING_MEMBER);
        return;
    }
    const text = guess?.trim() ?? "";
    if (text === "") {
        await session.reply(messages.EMPTY_GUESS);
        return;
    }

    const result = await game.guess(
        session.group_id,
        openId,
        nameOf(session),
        text
    );
    switch (result.status) {
        case "correct": {
            await session.reply(
                messages.winMessage(
                    result.word,
                    result.nextWordLength,
                    result.paused
                )
            );
            return;
        }
        case "wrong": {
            await session.reply(messages.WRONG_GUESS);
            return;
        }
        case "disabled": {
            await session.reply(messages.NOT_ENABLED);
            return;
        }
        case "stale": {
            await session.reply(messages.STALE_ROUND);
        }
    }
}

/** 注册 /猜词 与玩家查询命令。 */
export function registerGuessWordCommands(
    dependencies: GuessWordCommandDependencies
): void {
    const { cmd, game, logger } = dependencies;

    cmd.command("猜词")
        .describe("开启/关闭猜词、选择词库、查看榜单")
        .arg("input", param.greedy().optional())
        .execute(async (session, { input }) => {
            await handleGuessWordCommand(session, input, game, logger);
        });

    cmd.command("分数")
        .describe("查看自己在本群的今日与累计积分")
        .execute(async (session) => {
            if (!isGroupMessageEvent(session)) {
                await session.reply(messages.NOT_GROUP);
                return;
            }
            const openId = openIdOf(session);
            if (openId === undefined) {
                await session.reply(messages.MISSING_MEMBER);
                return;
            }
            const totals = await game.getUserScore(session.group_id, openId);
            await session.reply(messages.scoreText(totals));
        });

    cmd.command("字数")
        .describe("查看当前轮词语的字数")
        .execute(async (session) => {
            if (!isGroupMessageEvent(session)) {
                await session.reply(messages.NOT_GROUP);
                return;
            }
            const round = await game.getCurrentRound(session.group_id);
            await session.reply(
                round === undefined
                    ? messages.NO_ROUND
                    : messages.wordCountText([...round.word].length)
            );
        });

    cmd.command("猜")
        .describe("显式提交一个猜词")
        .arg("guess", param.greedy().optional())
        .execute(async (session, { guess }) => {
            await handleGuessCommand(session, guess, game);
        });
}
