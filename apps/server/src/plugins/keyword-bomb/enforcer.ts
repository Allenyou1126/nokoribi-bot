import { randomInt } from "node:crypto";

import type { Logger } from "log4js";
import type { Bot, GroupMessageEvent } from "qq-official-bot";

import { readMessageText, resolveCommandInput } from "@/libs/message-input";

import { isGroupManager } from "./roles";
import type { KeywordBombStore } from "./store";
import type { KeywordBombConfig } from "./types";

/** 一条等待执行的禁言任务。 */
type PendingMute = {
    readonly key: string;
    readonly groupId: string;
    readonly memberOpenid: string;
    readonly keyword: string;
    readonly muteSeconds: number;
};

type MatchResult = {
    readonly config: KeywordBombConfig;
    readonly keyword: string;
};

export type KeywordBombEnforcerOptions = {
    readonly bot: Bot;
    readonly store: KeywordBombStore;
    readonly logger: Logger;
};

const MILLISECONDS_PER_SECOND = 1000;

function findMatchedKeyword(
    text: string,
    keywords: readonly string[]
): string | undefined {
    const normalizedText = text.toLowerCase();
    return keywords.find((keyword) =>
        normalizedText.includes(keyword.toLowerCase())
    );
}

/** 把配置中的秒数区间转成随机整数秒；非法值向安全方向收敛。 */
function pickDelaySeconds(config: KeywordBombConfig): number {
    const min = Number.isFinite(config.delayMinSeconds)
        ? Math.max(0, Math.ceil(config.delayMinSeconds))
        : 0;
    const max = Number.isFinite(config.delayMaxSeconds)
        ? Math.max(min, Math.floor(config.delayMaxSeconds))
        : min;

    return randomInt(min, max + 1);
}

function pendingKey(groupId: string, memberOpenid: string): string {
    return `${groupId}\u0000${memberOpenid}`;
}

/** 关键词命中的检测与延迟禁言执行。 */
export class KeywordBombEnforcer {
    readonly #bot: Bot;
    readonly #store: KeywordBombStore;
    readonly #logger: Logger;
    readonly #pending = new Map<string, NodeJS.Timeout>();

    constructor(options: KeywordBombEnforcerOptions) {
        this.#bot = options.bot;
        this.#store = options.store;
        this.#logger = options.logger;
    }

    async handle(event: GroupMessageEvent): Promise<void> {
        try {
            await this.#handle(event);
        } catch (error) {
            this.#logger.error(
                "Keyword bomb handler failed.",
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    /** 取消某个群所有等待中的禁言任务。配置变更或停用时调用。 */
    cancelGroup(groupId: string): void {
        const prefix = `${groupId}\u0000`;
        for (const [key, timer] of this.#pending) {
            if (!key.startsWith(prefix)) {
                continue;
            }
            clearTimeout(timer);
            this.#pending.delete(key);
        }
    }

    async #handle(event: GroupMessageEvent): Promise<void> {
        if (resolveCommandInput(event) !== undefined) {
            return;
        }

        const match = await this.#match(event);
        if (match === undefined) {
            return;
        }

        this.#schedule(event, match);
    }

    async #match(event: GroupMessageEvent): Promise<MatchResult | undefined> {
        const config = await this.#store.get(event.group_id);
        if (config === undefined || config.keywords.length === 0) {
            return undefined;
        }

        const text = readMessageText(event.message);
        if (text === "") {
            return undefined;
        }

        const keyword = findMatchedKeyword(text, config.keywords);
        return keyword === undefined ? undefined : { config, keyword };
    }

    #schedule(event: GroupMessageEvent, match: MatchResult): void {
        const memberOpenid = this.#resolveTarget(event);
        if (memberOpenid === undefined) {
            return;
        }

        const key = pendingKey(event.group_id, memberOpenid);
        if (this.#pending.has(key)) {
            this.#logger.debug(
                `Keyword bomb already scheduled for member "${memberOpenid}" in group "${event.group_id}".`
            );
            return;
        }

        this.#startTimer(event, match, memberOpenid);
    }

    #resolveTarget(event: GroupMessageEvent): string | undefined {
        if (isGroupManager(event)) {
            this.#logger.debug(
                `Skip muting group manager in group "${event.group_id}".`
            );
            return undefined;
        }

        const memberOpenid = event.sender.user_openid ?? event.user_id;
        if (!memberOpenid) {
            this.#logger.warn(
                `Cannot resolve member openid for keyword bomb in group "${event.group_id}".`
            );
            return undefined;
        }
        return memberOpenid;
    }

    #startTimer(
        event: GroupMessageEvent,
        match: MatchResult,
        memberOpenid: string
    ): void {
        const key = pendingKey(event.group_id, memberOpenid);
        const delaySeconds = pickDelaySeconds(match.config);
        const job: PendingMute = {
            key,
            groupId: event.group_id,
            memberOpenid,
            keyword: match.keyword,
            muteSeconds: match.config.muteSeconds,
        };
        const timer = setTimeout(() => {
            void this.#apply(job);
        }, delaySeconds * MILLISECONDS_PER_SECOND);
        this.#pending.set(key, timer);
        this.#logger.info(
            `Scheduled mute for member "${memberOpenid}" in group "${event.group_id}" in ${delaySeconds}s (keyword "${match.keyword}").`
        );
    }

    async #apply(job: PendingMute): Promise<void> {
        try {
            const expireAt = new Date(
                Date.now() + job.muteSeconds * MILLISECONDS_PER_SECOND
            ).toISOString();
            await this.#bot.setGroupMemberMute(job.groupId, [
                {
                    op: "add",
                    member_openid: job.memberOpenid,
                    mute_expire_at: expireAt,
                },
            ]);
            this.#logger.info(
                `Muted member "${job.memberOpenid}" in group "${job.groupId}" until ${expireAt} (keyword "${job.keyword}").`
            );
        } catch (error) {
            this.#logger.warn(
                `Failed to mute member "${job.memberOpenid}" in group "${job.groupId}".`,
                error instanceof Error ? error.message : String(error)
            );
        } finally {
            this.#pending.delete(job.key);
        }
    }
}
