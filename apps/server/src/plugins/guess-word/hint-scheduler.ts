/* oxlint-disable max-statements, max-lines -- 调度器集中处理 generation、等待猜测次数、校验、发送与重排 */
import type { Logger } from "log4js";

import type { Bot } from "qq-official-bot";

import type { HintCandidate } from "./hint-selection";
import { hintMessage } from "./messages";
import { topKContainsText } from "./topk";
import type { GuessWordTopKEntry } from "./topk";
import type { GuessWordGroupRow, GuessWordRoundRow } from "./types";

type HintRecord = {
    readonly entries: readonly GuessWordTopKEntry[];
    readonly entered: boolean;
    readonly top1Changed: boolean;
};

export type HintSchedulerGame = {
    readonly topK: number;
    readonly getGroup: (
        groupId: string
    ) => Promise<GuessWordGroupRow | undefined>;
    readonly getCurrentRound: (
        groupId: string
    ) => Promise<GuessWordRoundRow | undefined>;
    readonly getTopK: (
        groupId: string
    ) => Promise<readonly GuessWordTopKEntry[] | undefined>;
    // oxlint-disable-next-line max-params -- 提示选择需要群、轮次、Top1 与排除集合
    readonly pickHintWord: (
        groupId: string,
        roundId: string,
        top1Score: number,
        excludedWords: ReadonlySet<string>
    ) => Promise<HintCandidate | null>;
    // oxlint-disable-next-line max-params -- 回写需要群、轮次、词与分数
    readonly recordHintInTopK: (
        groupId: string,
        roundId: string,
        word: string,
        score: number
    ) => Promise<HintRecord | null>;
};

export type HintSchedulerBot = Pick<Bot, "sendGroupMessage">;

export type GuessWordHintSchedulerOptions = {
    readonly bot: HintSchedulerBot;
    readonly game: HintSchedulerGame;
    readonly logger?: Logger;
    readonly intervalMinutes: number;
    readonly attemptsRequired: number;
    readonly setTimeoutFn?: (
        callback: () => void,
        delay: number
    ) => unknown;
    readonly clearTimeoutFn?: (handle: unknown) => void;
};

type TimerEntry = {
    readonly handle: unknown;
    readonly roundId: string;
    readonly generation: number;
};

type WaitingEntry = {
    readonly roundId: string;
    readonly attempts: number;
};

/**
 * TopK 满后的定时提示调度器。
 *
 * 每群一个计时器；Top1 更新、关闭提示、换轮都会使旧 generation 失效。
 */
export class GuessWordHintScheduler {
    readonly #bot: HintSchedulerBot;
    readonly #game: HintSchedulerGame;
    readonly #logger: Logger | undefined;
    readonly #intervalMs: number;
    readonly #attemptsRequired: number;
    readonly #setTimeoutFn: (
        callback: () => void,
        delay: number
    ) => unknown;
    readonly #clearTimeoutFn: (handle: unknown) => void;
    readonly #timers = new Map<string, TimerEntry>();
    readonly #generations = new Map<string, number>();
    readonly #hinted = new Map<string, Set<string>>();
    readonly #waiting = new Map<string, WaitingEntry>();

    constructor(options: GuessWordHintSchedulerOptions) {
        this.#bot = options.bot;
        this.#game = options.game;
        this.#logger = options.logger;
        this.#intervalMs = options.intervalMinutes * 60_000;
        this.#attemptsRequired = Math.max(1, options.attemptsRequired);
        this.#setTimeoutFn =
            options.setTimeoutFn ??
            ((callback, delay) => setTimeout(callback, delay));
        this.#clearTimeoutFn =
            options.clearTimeoutFn ??
            ((handle) =>
                clearTimeout(
                    handle as ReturnType<typeof setTimeout>
                ));
    }

    get intervalMinutes(): number {
        return this.#intervalMs / 60_000;
    }

    onTopKFull(groupId: string, roundId: string): void {
        void this.#scheduleIfActive(groupId, roundId);
    }

    onTop1Updated(groupId: string, roundId: string): void {
        const waiting = this.#waiting.get(groupId);
        if (waiting !== undefined) {
            if (waiting.roundId === roundId) {
                return;
            }
            this.#waiting.delete(groupId);
        }
        this.#invalidate(groupId);
        void this.#scheduleIfActive(groupId, roundId);
    }

    refresh(groupId: string): void {
        this.#waiting.delete(groupId);
        this.#invalidate(groupId);
        void this.#scheduleIfActive(groupId);
    }

    /** 提示发出后收到一次猜测尝试；达到 N 次后才启动计时。 */
    onGuessAttempt(groupId: string): void {
        const waiting = this.#waiting.get(groupId);
        if (waiting === undefined) {
            return;
        }
        const attempts = waiting.attempts + 1;
        if (attempts < this.#attemptsRequired) {
            this.#waiting.set(groupId, {
                roundId: waiting.roundId,
                attempts,
            });
            return;
        }
        this.#waiting.delete(groupId);
        void this.#scheduleIfActive(groupId, waiting.roundId);
    }

    onRoundDiscarded(groupId: string, roundId: string): void {
        this.#waiting.delete(groupId);
        this.#invalidate(groupId);
        this.#hinted.delete(roundId);
    }

    #bumpGeneration(groupId: string): number {
        const next = (this.#generations.get(groupId) ?? 0) + 1;
        this.#generations.set(groupId, next);
        return next;
    }

    #clearTimer(groupId: string): void {
        const entry = this.#timers.get(groupId);
        if (entry === undefined) {
            return;
        }
        this.#clearTimeoutFn(entry.handle);
        this.#timers.delete(groupId);
    }

    #invalidate(groupId: string): void {
        this.#bumpGeneration(groupId);
        this.#clearTimer(groupId);
    }

    #schedule(groupId: string, roundId: string): void {
        const existing = this.#timers.get(groupId);
        if (existing?.roundId === roundId) {
            return;
        }
        if (existing !== undefined) {
            this.#clearTimer(groupId);
        }
        const generation = this.#bumpGeneration(groupId);
        const handle = this.#setTimeoutFn(() => {
            const current = this.#timers.get(groupId);
            if (
                current === undefined ||
                current.generation !== generation
            ) {
                return;
            }
            this.#timers.delete(groupId);
            void this.#fire(groupId, roundId, generation);
        }, this.#intervalMs);
        this.#timers.set(groupId, {
            handle,
            roundId,
            generation,
        });
    }

    async #scheduleIfActive(
        groupId: string,
        expectedRoundId?: string
    ): Promise<void> {
        const group = await this.#game.getGroup(groupId);
        if (
            group === undefined ||
            group.enabled !== 1 ||
            group.hints_enabled !== 1
        ) {
            return;
        }
        const round = await this.#game.getCurrentRound(groupId);
        if (
            round === undefined ||
            (expectedRoundId !== undefined &&
                round.id !== expectedRoundId)
        ) {
            return;
        }
        const entries = await this.#game.getTopK(groupId);
        if (
            entries === undefined ||
            entries.length < this.#game.topK
        ) {
            return;
        }
        this.#schedule(groupId, round.id);
    }

    async #fire(
        groupId: string,
        roundId: string,
        generation: number
    ): Promise<void> {
        if (this.#generations.get(groupId) !== generation) {
            return;
        }
        const group = await this.#game.getGroup(groupId);
        if (
            group === undefined ||
            group.enabled !== 1 ||
            group.hints_enabled !== 1
        ) {
            return;
        }
        const round = await this.#game.getCurrentRound(groupId);
        if (round === undefined || round.id !== roundId) {
            return;
        }
        const entries = await this.#game.getTopK(groupId);
        if (
            entries === undefined ||
            entries.length < this.#game.topK
        ) {
            return;
        }
        const [top1] = entries;
        if (top1 === undefined) {
            return;
        }
        const hinted = this.#hinted.get(roundId) ?? new Set<string>();
        const hint = await this.#game.pickHintWord(
            groupId,
            roundId,
            top1.score,
            hinted
        );
        if (this.#generations.get(groupId) !== generation) {
            return;
        }
        if (hint === null) {
            void this.#scheduleIfActive(groupId, roundId);
            return;
        }
        const record = await this.#game.recordHintInTopK(
            groupId,
            roundId,
            hint.word,
            hint.score
        );
        if (this.#generations.get(groupId) !== generation) {
            return;
        }
        if (record === null) {
            return;
        }
        const includeTopK =
            record.entered ||
            topKContainsText(record.entries, hint.word);
        const message = hintMessage(
            hint,
            record.entries,
            this.#game.topK,
            includeTopK
        );
        let sent = false;
        try {
            await this.#bot.sendGroupMessage(groupId, message);
            sent = true;
        } catch (error) {
            this.#logger?.warn(
                "Failed to send guess-word timed hint.",
                error instanceof Error ? error.message : String(error)
            );
        }
        hinted.add(hint.word);
        this.#hinted.set(roundId, hinted);
        if (this.#generations.get(groupId) !== generation) {
            return;
        }
        if (!sent) {
            void this.#scheduleIfActive(groupId, roundId);
            return;
        }
        this.#waiting.set(groupId, { roundId, attempts: 0 });
    }
}
