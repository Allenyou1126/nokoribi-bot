import type { Logger } from "log4js";
import { segment } from "qq-official-bot";
import type { GroupMessageEvent } from "qq-official-bot";

import type { CommandRegistry, CommandSession } from "@/libs/command";
import { param } from "@/libs/command";

import type { AnswerGameResult, KeywordBombGame } from "./game";
import {
    buildCorrectMarkdown,
    buildPlainCorrect,
    buildPlainRules,
    buildRulesMarkdown,
    buildSubmitAnswerButton,
} from "./messages";
import { isGroupManager } from "./roles";
import type { KeywordBombConfig } from "./types";

const NOT_GROUP = "该命令只能在群聊中使用。";
const NO_PERMISSION = "只有群主或管理员可以开启猜词炸弹。";
const NO_CONFIG = "本群还没有可用的炸弹词，请先在控制台/API 配置后再开启。";
const NOT_STARTED = "本群猜词炸弹未开启。";
const EMPTY_GUESS = "请提供猜测的词：/keyword-bomb-answer <你的猜测>";
const MANAGER_WRONG = "猜错了；群主/管理员不会被禁言。";
const WRONG_MUTED = "猜错了，禁言 1 分钟。";
const WRONG_MUTE_FAILED = "猜错了，但禁言失败，请管理员检查机器人权限。";
const MISSING_MEMBER = "无法识别发送者身份，暂时无法提交答案。";

export type KeywordBombCommandDependencies = {
    readonly cmd: CommandRegistry;
    readonly game: KeywordBombGame;
    readonly logger: Logger;
};

function isGroupMessageEvent(
    session: CommandSession
): session is GroupMessageEvent {
    return "message_type" in session && session.message_type === "group";
}

async function sendRules(
    session: CommandSession,
    config: KeywordBombConfig,
    logger: Logger
): Promise<boolean> {
    try {
        await session.reply([
            segment.markdown(buildRulesMarkdown(config)),
            buildSubmitAnswerButton(),
        ]);
        return true;
    } catch (error) {
        logger.warn(
            "Failed to send keyword bomb Markdown rules; falling back to text.",
            error instanceof Error ? error.message : String(error)
        );
    }

    try {
        await session.reply(buildPlainRules(config));
        return true;
    } catch (error) {
        logger.error(
            "Failed to send keyword bomb rules.",
            error instanceof Error ? error.message : String(error)
        );
        return false;
    }
}

async function replyToAnswerResult(
    session: CommandSession,
    result: AnswerGameResult,
    logger: Logger
): Promise<void> {
    switch (result.status) {
        case "not-configured": {
            await session.reply(NOT_STARTED);
            return;
        }
        case "empty-guess": {
            await session.reply(EMPTY_GUESS);
            return;
        }
        case "manager-wrong": {
            await session.reply(MANAGER_WRONG);
            return;
        }
        case "wrong": {
            if (result.muted) {
                await session.reply(WRONG_MUTED);
                return;
            }
            logger.warn(
                "Failed to mute a wrong keyword bomb guess.",
                result.error
            );
            await session.reply(WRONG_MUTE_FAILED);
            return;
        }
        case "correct": {
            await replyCorrect(session, result.keyword, logger);
        }
    }
}

async function replyCorrect(
    session: CommandSession,
    keyword: string,
    logger: Logger
): Promise<void> {
    try {
        await session.reply(
            segment.markdown(buildCorrectMarkdown(keyword))
        );
        return;
    } catch (error) {
        logger.warn(
            "Failed to send keyword bomb congratulations as Markdown; falling back to text.",
            error instanceof Error ? error.message : String(error)
        );
    }
    await session.reply(buildPlainCorrect(keyword));
}

/** 注册猜词命令；start 重复执行时静默返回。 */
export function registerKeywordBombCommands(
    dependencies: KeywordBombCommandDependencies
): void {
    const { cmd, game, logger } = dependencies;

    cmd.command("keyword-bomb-start")
        .describe("开启猜词炸弹并发送游戏规则")
        .execute(async (session) => {
            if (!isGroupMessageEvent(session)) {
                await session.reply(NOT_GROUP);
                return;
            }
            if (!isGroupManager(session)) {
                await session.reply(NO_PERMISSION);
                return;
            }

            const result = await game.start(session.group_id);
            if (result.status === "not-configured") {
                await session.reply(NO_CONFIG);
                return;
            }
            if (result.status === "already-running") {
                return;
            }

            const sent = await sendRules(session, result.config, logger);
            if (!sent) {
                game.resetAnnouncement(session.group_id);
            }
        });

    cmd.command("keyword-bomb-answer")
        .describe("提交猜词炸弹的答案")
        .arg("guess", param.greedy().describe("你猜的炸弹词"))
        .execute(async (session, { guess }) => {
            if (!isGroupMessageEvent(session)) {
                await session.reply(NOT_GROUP);
                return;
            }

            const memberOpenid =
                session.sender.user_openid ?? session.user_id;
            if (!memberOpenid) {
                logger.warn(
                    `Cannot resolve member openid for keyword bomb answer in group "${session.group_id}".`
                );
                await session.reply(MISSING_MEMBER);
                return;
            }

            const result = await game.answer({
                groupId: session.group_id,
                memberOpenid,
                guess,
                isManager: isGroupManager(session),
            });
            await replyToAnswerResult(session, result, logger);
        });
}
