import type { Logger } from "log4js";
import { segment } from "qq-official-bot";
import type { Sendable } from "qq-official-bot";

import type { CommandSession } from "@/libs/command";

import { helpMarkdown, helpPlain } from "./help";
import type { HintCandidate } from "./hint-selection";
import { formatTopK } from "./topk";
import type { GuessWordTopKEntry } from "./topk";

import type {
    GuessWordBankListItem,
    GuessWordLeaderboardEntry,
    GuessWordUserTotals,
} from "./types";

export const NOT_GROUP = "该命令只能在群聊中使用。";
export const NO_PERMISSION = "只有群主或管理员可以操作猜词。";
export const NOT_ENABLED =
    "本群还没开启猜词。群主/管理员可以用 /猜词 开启 词库名 开启。";
export const WRONG_GUESS = "没猜中，再试试。";
export const STALE_ROUND = "这一轮已经结束了，看看新一轮吧。";
export const EMPTY_GUESS = "用法：@机器人 /提交猜词 你猜的词";
export const MISSING_MEMBER = "无法识别发送者身份，暂时无法提交答案。";
export const NO_ROUND = "本群现在没有正在进行的猜词。";
export const NO_BANKS = "后台还没有词库，请先在 Dashboard 添加或导入。";
export const NO_JOINED_BANKS =
    "本群还没有加入词库。用 /猜词 开启 词库名 先加入一个。";
export const SLASH_ONLY = "请用 /猜词 … 执行这个操作。";
export const EMPTY_LEADERBOARD = "今天还没人猜中。";
export const EMPTY_TOTAL_LEADERBOARD = "还没有人猜中过。";

export function hintToggleMessage(
    enabled: boolean,
    minutes: number
): string {
    return enabled
        ? `定时提示已开启：TopK 满后每 ${minutes} 分钟提示一次。`
        : "定时提示已关闭。";
}

// oxlint-disable-next-line max-params -- 提示词、条目、K 与是否附带列表
export function hintMessage(
    hint: HintCandidate,
    entries: readonly GuessWordTopKEntry[],
    k: number,
    includeTopK: boolean
): string {
    const line = `⏰ 本轮提示：「${hint.word}」（相似度 ${hint.score.toFixed(1)} 分）`;
    return includeTopK ? `${line}\n\n${formatTopK(entries, k)}` : line;
}

const PARTICIPATION_HINT =
    "参与方式：直接发词，或 @机器人 /提交猜词 候选词；普通聊天越接近，提示分越高。";

export function winMessage(
    word: string,
    nextWordLength: number | null,
    paused: boolean
): string {
    if (paused || nextWordLength === null) {
        return `猜对了，+1 分！本轮答案是「${word}」。词库为空，游戏已暂停。`;
    }
    return `猜对了，+1 分！本轮答案是「${word}」，下一轮答案是${nextWordLength}个字。\n${PARTICIPATION_HINT}`;
}

export function skipMessage(
    word: string,
    nextWordLength: number | null,
    paused: boolean
): string {
    if (paused || nextWordLength === null) {
        return `已跳过本轮。本轮答案是「${word}」。词库为空，游戏已暂停。`;
    }
    return `已跳过本轮。本轮答案是「${word}」，下一轮答案是${nextWordLength}个字。\n${PARTICIPATION_HINT}`;
}

export function roundStartText(wordLength: number): string {
    return `新一轮开始：答案是${wordLength}个字。\n${PARTICIPATION_HINT}`;
}

export function scoreText(totals: GuessWordUserTotals): string {
    return `你今天 ${totals.today} 分，累计 ${totals.total} 分。`;
}

export function wordCountText(wordLength: number): string {
    return `本轮词语有 ${wordLength} 个字。`;
}

export function enabledMessage(bankCount: number, wordLength: number): string {
    return `已开启猜词，使用已加入的 ${bankCount} 个词库。本轮答案是${wordLength}个字。\n${PARTICIPATION_HINT}`;
}

export function joinedBankMessage(
    bankName: string,
    wordLength: number
): string {
    return `已加入词库「${bankName}」，开始新一轮，答案是${wordLength}个字。\n${PARTICIPATION_HINT}`;
}

export function alreadyJoinedMessage(bankName: string): string {
    return `词库「${bankName}」已经在使用中。`;
}

export function removedBankMessage(
    bankName: string,
    disabled: boolean,
    nextWordLength: number | null | undefined
): string {
    if (disabled) {
        return `已移出词库「${bankName}」，猜词已关闭。`;
    }
    if (nextWordLength !== undefined && nextWordLength !== null) {
        return `已移出词库「${bankName}」，开始新一轮，答案是${nextWordLength}个字。\n${PARTICIPATION_HINT}`;
    }
    return `已移出词库「${bankName}」。`;
}

export function closedMessage(wasEnabled: boolean): string {
    return wasEnabled ? "猜词已关闭。" : "本群还没开启猜词。";
}

export function notFoundBankMessage(bankName: string): string {
    return `没有找到词库「${bankName}」。发 /猜词 词库 查看可用词库。`;
}

export function emptyBankMessage(bankName: string): string {
    return `词库「${bankName}」是空的，不能开启。`;
}

export function bankNotJoinedMessage(bankName: string): string {
    return `词库「${bankName}」还没有加入本群。`;
}

export function bankListText(
    banks: readonly GuessWordBankListItem[],
    enabled: boolean
): string {
    if (banks.length === 0) {
        return NO_BANKS;
    }
    const rows = banks.map(
        (bank) =>
            `- ${bank.name}（${bank.wordCount} 词${
                bank.joined ? "，已加入" : ""
            }）`
    );
    return [
        "可用词库：",
        ...rows,
        "",
        `当前游戏：${enabled ? "开启" : "未开启"}`,
    ].join("\n");
}

/** 先发 Markdown 帮助；失败时降级纯文本。 */
export async function sendHelp(
    session: CommandSession,
    logger?: Logger
): Promise<void> {
    try {
        await replyQuoted(session, segment.markdown(helpMarkdown()));
        return;
    } catch (error) {
        logger?.warn(
            "Failed to send guess-word help as Markdown; falling back to text.",
            error instanceof Error ? error.message : String(error)
        );
    }
    await replyQuoted(session, helpPlain());
}

export function leaderboardEmptyText(scope: "daily" | "total"): string {
    return scope === "daily" ? EMPTY_LEADERBOARD : EMPTY_TOTAL_LEADERBOARD;
}

type QuotableSession = CommandSession & {
    readonly message_id?: string;
    readonly msg_idx?: string;
};

/** 统一用事件消息的 msg_idx 生成 QQ 引用回复；没有引用索引时退化为普通回复。 */
export async function replyQuoted(
    session: CommandSession,
    message: Sendable
): Promise<void> {
    const candidate = session as QuotableSession;
    if (candidate.message_id === undefined || candidate.msg_idx === undefined) {
        await session.reply(message);
        return;
    }
    const quote = segment.reply({
        id: candidate.message_id,
        ref_idx: candidate.msg_idx,
    });
    await session.reply(
        Array.isArray(message) ? [quote, ...message] : [quote, message]
    );
}

const MARKDOWN_CHARS = new Set([
    "\\",
    "`",
    "*",
    "_",
    "{",
    "}",
    "[",
    "]",
    "(",
    ")",
    "#",
    "+",
    ".",
    "!",
    "|",
    ">",
    "~",
    "-",
]);

function sanitizeName(name: string): string {
    const cleaned = [...name]
        .filter((char) => {
            const code = char.codePointAt(0) ?? 0;
            return code >= 0x20 && code !== 0x7f;
        })
        .filter((char) => !MARKDOWN_CHARS.has(char))
        .join("")
        .trim();
    return [...(cleaned === "" ? "群友" : cleaned)].slice(0, 20).join("");
}

function topEntries(
    entries: readonly GuessWordLeaderboardEntry[]
): readonly GuessWordLeaderboardEntry[] {
    return entries.filter((entry) => entry.rank <= 10);
}

export function leaderboardMarkdown(
    scope: "daily" | "total",
    entries: readonly GuessWordLeaderboardEntry[]
): string {
    const title = scope === "daily" ? "日榜" : "总榜";
    const rows = topEntries(entries).map(
        (entry) =>
            `${entry.rank}. ${sanitizeName(entry.userName)} — ${entry.score} 分`
    );
    return [`## ${title}`, "", ...rows].join("\n");
}

export function leaderboardPlain(
    scope: "daily" | "total",
    entries: readonly GuessWordLeaderboardEntry[]
): string {
    const title = scope === "daily" ? "日榜" : "总榜";
    const rows = topEntries(entries).map(
        (entry) =>
            `${entry.rank}. ${sanitizeName(entry.userName)} — ${entry.score} 分`
    );
    return [`${title}`, ...rows].join("\n");
}

export type SendLeaderboardOptions = {
    readonly session: CommandSession;
    readonly scope: "daily" | "total";
    readonly entries: readonly GuessWordLeaderboardEntry[];
    readonly logger?: Logger;
};

/** 先发 Markdown；失败时降级纯文本。空榜直接发纯文本。 */
export async function sendLeaderboard(
    options: SendLeaderboardOptions
): Promise<void> {
    const { session, scope, entries, logger } = options;
    if (entries.length === 0) {
        await replyQuoted(session, leaderboardEmptyText(scope));
        return;
    }

    try {
        await replyQuoted(
            session,
            segment.markdown(leaderboardMarkdown(scope, entries))
        );
        return;
    } catch (error) {
        logger?.warn(
            "Failed to send guess-word leaderboard as Markdown; falling back to text.",
            error instanceof Error ? error.message : String(error)
        );
    }
    await replyQuoted(session, leaderboardPlain(scope, entries));
}
