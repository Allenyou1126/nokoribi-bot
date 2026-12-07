/* oxlint-disable max-lines, max-statements -- 游戏状态机集中处理队列、轮次、结算与查询 */

import { randomInt as cryptoRandomInt, randomUUID } from "node:crypto";

import type { Logger } from "log4js";

import { GUESS_WORD_VECTOR_MODEL_KEY } from "./bank-vectorizer";
import {
    selectHintWord,
    vectorSimilarity,
} from "./hint-selection";
import type { HintCandidate } from "./hint-selection";
import type { GuessWordStore } from "./store";
import {
    DEFAULT_GUESS_WORD_THRESHOLDS,
    feedbackFor,
    formatColdScoreHint,
} from "./thresholds";
import type { GuessWordThresholds } from "./thresholds";
import {
    candidateKey,
    DEFAULT_TOP_K,
    formatTopK,
    insertTopK,
} from "./topk";
import type { GuessWordTopKEntry } from "./topk";
import { GUESS_WORD_LIMITS } from "./types";
import type {
    GuessWordGroupRow,
    GuessWordLeaderboardEntry,
    GuessWordNextRoundInput,
    GuessWordRoundRow,
    GuessWordUserTotals,
    GuessWordWordCandidate,
} from "./types";

const BEIJING_DATE = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});

export function beijingDate(date: Date): string {
    return BEIJING_DATE.format(date);
}

/** 评分器最小接口；测试可以注入 stub。 */
export type GuessWordRoundLike = {
    readonly word: string;
    readonly wordLength: number;
    readonly score: (text: string) => Promise<number>;
    readonly feedback: (text: string) => Promise<string | null>;
};

export type GuessWordScorerLike = {
    readonly newRound: (word: string) => Promise<GuessWordRoundLike>;
};

export type GuessWordGameOptions = {
    readonly store: GuessWordStore;
    readonly scorer: GuessWordScorerLike;
    readonly logger?: Logger;
    readonly now?: () => Date;
    readonly randomInt?: (maxExclusive: number) => number;
    readonly thresholds?: GuessWordThresholds;
    readonly topK?: number;
    readonly onTopKFull?: (groupId: string, roundId: string) => void;
    readonly onTop1Updated?: (groupId: string, roundId: string) => void;
    readonly onRoundDiscarded?: (groupId: string, roundId: string) => void;
};

export type AddBankResult =
    | {
          readonly status: "enabled";
          readonly bankName: string;
          readonly roundId: string;
          readonly wordLength: number;
      }
    | { readonly status: "empty-bank"; readonly bankName: string };

export type RemoveBankResult =
    | {
          readonly status: "removed";
          readonly bankName: string;
          readonly disabled: boolean;
          readonly nextWordLength?: number;
      }
    | { readonly status: "not-joined"; readonly bankName: string };

export type EnableResult =
    | {
          readonly status: "enabled";
          readonly roundId: string;
          readonly wordLength: number;
          readonly bankCount: number;
      }
    | { readonly status: "no-banks" };

export type GuessResult =
    | {
          readonly status: "correct";
          readonly word: string;
          readonly nextWordLength: number | null;
          readonly paused: boolean;
      }
    | { readonly status: "wrong" }
    | { readonly status: "disabled" }
    | { readonly status: "stale" };

export type SkipResult =
    | {
          readonly status: "skipped";
          readonly word: string;
          readonly nextWordLength: number | null;
          readonly paused: boolean;
      }
    | { readonly status: "disabled" }
    | { readonly status: "no-round" };

export type HintRecordResult = {
    readonly entries: readonly GuessWordTopKEntry[];
    readonly entered: boolean;
    readonly top1Changed: boolean;
};

export type HintToggleResult =
    | { readonly status: "disabled" }
    | { readonly status: "enabled"; readonly enabled: boolean };

export type GuessWordGameStatus = {
    readonly group: GuessWordGroupRow | undefined;
    readonly round: GuessWordRoundRow | undefined;
    readonly bankIds: readonly string[];
};

/** 群级猜词状态机；所有会改变群/轮次的操作都走同一队列。 */
export class GuessWordGame {
    readonly #store: GuessWordStore;
    readonly #scorer: GuessWordScorerLike;
    readonly #logger: Logger | undefined;
    readonly #now: () => Date;
    readonly #randomInt: (maxExclusive: number) => number;
    readonly #thresholds: GuessWordThresholds;
    readonly #topK: number;
    readonly #queues = new Map<string, Promise<unknown>>();
    readonly #topKEntries = new Map<
        string,
        readonly GuessWordTopKEntry[]
    >();
    readonly #scorerRounds = new Map<
        string,
        Promise<GuessWordRoundLike>
    >();
    readonly #hintCandidates = new Map<
        string,
        Promise<readonly HintCandidate[]>
    >();
    readonly #onTopKFull:
        | ((groupId: string, roundId: string) => void)
        | undefined;
    readonly #onTop1Updated:
        | ((groupId: string, roundId: string) => void)
        | undefined;
    readonly #onRoundDiscarded:
        | ((groupId: string, roundId: string) => void)
        | undefined;

    constructor(options: GuessWordGameOptions) {
        this.#store = options.store;
        this.#scorer = options.scorer;
        this.#logger = options.logger;
        this.#now = options.now ?? (() => new Date());
        this.#thresholds =
            options.thresholds ?? DEFAULT_GUESS_WORD_THRESHOLDS;
        this.#topK = options.topK ?? DEFAULT_TOP_K;
        this.#randomInt =
            options.randomInt ??
            ((maxExclusive) => cryptoRandomInt(0, maxExclusive));
        this.#onTopKFull = options.onTopKFull;
        this.#onTop1Updated = options.onTop1Updated;
        this.#onRoundDiscarded = options.onRoundDiscarded;
    }

    getGroup(groupId: string): Promise<GuessWordGroupRow | undefined> {
        return this.#store.getGroup(groupId);
    }

    get topK(): number {
        return this.#topK;
    }

    getCurrentRound(groupId: string): Promise<GuessWordRoundRow | undefined> {
        return this.#store.getCurrentRound(groupId);
    }

    async getTopK(
        groupId: string
    ): Promise<readonly GuessWordTopKEntry[] | undefined> {
        const round = await this.#store.getCurrentRound(groupId);
        if (round === undefined) {
            return undefined;
        }
        return this.#topKEntries.get(round.id) ?? [];
    }

    ensureRound(groupId: string): Promise<GuessWordRoundRow | undefined> {
        return this.#withGroup(groupId, async () => {
            const group = await this.#store.getGroup(groupId);
            if (group === undefined || group.enabled !== 1) {
                return;
            }
            const current = await this.#store.getCurrentRound(groupId);
            if (current !== undefined) {
                return current;
            }
            return this.#startRound(groupId);
        });
    }

    async getStatus(groupId: string): Promise<GuessWordGameStatus> {
        const [group, round, bankIds] = await Promise.all([
            this.#store.getGroup(groupId),
            this.#store.getCurrentRound(groupId),
            this.#store.getGroupBankIds(groupId),
        ]);
        return { group, round, bankIds };
    }

    toggleHints(groupId: string): Promise<HintToggleResult> {
        return this.#withGroup(groupId, async () => {
            const group = await this.#store.getGroup(groupId);
            if (group === undefined || group.enabled !== 1) {
                return { status: "disabled" };
            }
            const enabled = group.hints_enabled !== 1;
            await this.#store.setGroupHintsEnabled(groupId, enabled);
            return { status: "enabled", enabled };
        });
    }

    // oxlint-disable-next-line max-params -- 游戏提示需要群、轮次、Top1 与排除集合
    async pickHintWord(
        groupId: string,
        roundId: string,
        top1Score: number,
        excludedWords: ReadonlySet<string>
    ): Promise<HintCandidate | null> {
        const current = await this.#store.getCurrentRound(groupId);
        if (current === undefined || current.id !== roundId) {
            return null;
        }
        let candidates = this.#hintCandidates.get(roundId);
        if (candidates === undefined) {
            candidates = this.#prepareHintCandidates(groupId, current);
        }
        const entries = this.#topKEntries.get(roundId) ?? [];
        const excluded = new Set<string>();
        for (const word of excludedWords) {
            excluded.add(candidateKey(word));
        }
        for (const entry of entries) {
            excluded.add(candidateKey(entry.text));
        }
        return selectHintWord({
            candidates: await candidates,
            top1Score,
            excludedWords: excluded,
        });
    }

    // oxlint-disable-next-line max-params -- 回写需要群、轮次、词与分数
    recordHintInTopK(
        groupId: string,
        roundId: string,
        word: string,
        score: number
    ): Promise<HintRecordResult | null> {
        return this.#withGroup(groupId, async () => {
            const current = await this.#store.getCurrentRound(groupId);
            if (current === undefined || current.id !== roundId) {
                return null;
            }
            const previous = this.#topKEntries.get(roundId) ?? [];
            const updated = insertTopK({
                entries: previous,
                text: word,
                score,
                minScore: this.#thresholds.minTopScore,
                k: this.#topK,
            });
            if (updated.entered) {
                this.#topKEntries.set(roundId, updated.entries);
            }
            const [previousTop] = previous;
            const [nextTop] = updated.entries;
            const top1Changed =
                previousTop !== undefined &&
                nextTop !== undefined &&
                (previousTop.score !== nextTop.score ||
                    previousTop.text !== nextTop.text);
            return {
                entries: updated.entries,
                entered: updated.entered,
                top1Changed,
            };
        });
    }

    addBank(groupId: string, bankId: string): Promise<AddBankResult> {
        return this.#withGroup(groupId, async () => {
            const bank = await this.#store.getBank(bankId);
            if (bank.words.length === 0) {
                return { status: "empty-bank", bankName: bank.name };
            }

            const joined = await this.#store.getGroupBankIds(groupId);
            const alreadyJoined = joined.includes(bankId);
            if (!alreadyJoined) {
                await this.#store.addGroupBank(groupId, bankId);
            }
            await this.#store.setGroupEnabled(groupId, true);

            if (alreadyJoined) {
                const current = await this.#store.getCurrentRound(groupId);
                if (current !== undefined) {
                    return {
                        status: "enabled",
                        bankName: bank.name,
                        roundId: current.id,
                        wordLength: [...current.word].length,
                    };
                }
            }

            await this.#deleteCurrentRound(groupId);
            const round = await this.#startRound(groupId);
            if (round === undefined) {
                return { status: "empty-bank", bankName: bank.name };
            }
            return {
                status: "enabled",
                bankName: bank.name,
                roundId: round.id,
                wordLength: [...round.word].length,
            };
        });
    }

    removeBank(groupId: string, bankId: string): Promise<RemoveBankResult> {
        return this.#withGroup(groupId, async () => {
            const bank = await this.#store.getBank(bankId);
            const joined = await this.#store.getGroupBankIds(groupId);
            if (!joined.includes(bankId)) {
                return { status: "not-joined", bankName: bank.name };
            }

            await this.#store.removeGroupBank(groupId, bankId);
            const remaining = await this.#store.getGroupBankIds(groupId);
            const group = await this.#store.getGroup(groupId);
            const wasEnabled = group?.enabled === 1;

            if (remaining.length === 0) {
                await this.#store.setGroupEnabled(groupId, false);
                await this.#deleteCurrentRound(groupId);
                return {
                    status: "removed",
                    bankName: bank.name,
                    disabled: true,
                };
            }
            if (!wasEnabled) {
                return {
                    status: "removed",
                    bankName: bank.name,
                    disabled: false,
                };
            }

            await this.#deleteCurrentRound(groupId);
            const round = await this.#startRound(groupId);
            return {
                status: "removed",
                bankName: bank.name,
                disabled: false,
                nextWordLength:
                    round === undefined ? undefined : [...round.word].length,
            };
        });
    }

    enable(groupId: string): Promise<EnableResult> {
        return this.#withGroup(groupId, async () => {
            const bankIds = await this.#store.getGroupBankIds(groupId);
            if (bankIds.length === 0) {
                return { status: "no-banks" };
            }
            await this.#store.setGroupEnabled(groupId, true);
            const current = await this.#store.getCurrentRound(groupId);
            if (current !== undefined) {
                return {
                    status: "enabled",
                    roundId: current.id,
                    wordLength: [...current.word].length,
                    bankCount: bankIds.length,
                };
            }
            const round = await this.#startRound(groupId);
            if (round === undefined) {
                return { status: "no-banks" };
            }
            return {
                status: "enabled",
                roundId: round.id,
                wordLength: [...round.word].length,
                bankCount: bankIds.length,
            };
        });
    }

    disable(groupId: string): Promise<{ wasEnabled: boolean }> {
        return this.#withGroup(groupId, async () => {
            const group = await this.#store.getGroup(groupId);
            if (group === undefined) {
                return { wasEnabled: false };
            }
            await this.#deleteCurrentRound(groupId);
            await this.#store.setGroupEnabled(groupId, false);
            return { wasEnabled: group.enabled === 1 };
        });
    }

    skip(groupId: string): Promise<SkipResult> {
        return this.#withGroup(groupId, async () => {
            const group = await this.#store.getGroup(groupId);
            if (group === undefined || group.enabled !== 1) {
                return { status: "disabled" };
            }
            const current = await this.#store.getCurrentRound(groupId);
            if (current === undefined) {
                return { status: "no-round" };
            }
            await this.#deleteCurrentRound(groupId);
            const next = await this.#startRound(groupId);
            return {
                status: "skipped",
                word: current.word,
                nextWordLength:
                    next === undefined ? null : [...next.word].length,
                paused: next === undefined,
            };
        });
    }

    // oxlint-disable-next-line max-params -- 命令/listener 直接传群、用户、昵称与文本
    guess(
        groupId: string,
        userOpenid: string,
        userName: string,
        text: string
    ): Promise<GuessResult> {
        return this.#withGroup(groupId, async () => {
            const group = await this.#store.getGroup(groupId);
            if (group === undefined || group.enabled !== 1) {
                return { status: "disabled" };
            }

            let round = await this.#store.getCurrentRound(groupId);
            if (round === undefined) {
                round = await this.#startRound(groupId);
            }
            if (round === undefined) {
                return { status: "disabled" };
            }
            if (text.trim() !== round.word) {
                return { status: "wrong" };
            }

            const nextRound = await this.#pickNextRound(groupId);
            const wonAt = this.#now();
            const settled = await this.#store.settleWin({
                groupId,
                roundId: round.id,
                userOpenid,
                userName: normalizeUserName(userName),
                wonAt: wonAt.toISOString(),
                wonDate: beijingDate(wonAt),
                nextRound,
            });
            if (!settled) {
                return { status: "stale" };
            }
            this.#scorerRounds.delete(round.id);
            this.#topKEntries.delete(round.id);
            this.#hintCandidates.delete(round.id);
            this.#emit(this.#onRoundDiscarded, groupId, round.id);
            const nextCurrent = await this.#store.getCurrentRound(groupId);
            if (nextCurrent !== undefined) {
                await this.#prepareHintCandidates(groupId, nextCurrent);
            }
            return {
                status: "correct",
                word: round.word,
                nextWordLength:
                    nextRound === undefined
                        ? null
                        : [...nextRound.word].length,
                paused: nextRound === undefined,
            };
        });
    }

    async feedback(
        groupId: string,
        roundId: string,
        text: string
    ): Promise<string | null> {
        const current = await this.#store.getCurrentRound(groupId);
        if (current === undefined || current.id !== roundId) {
            return null;
        }

        let roundPromise = this.#scorerRounds.get(roundId);
        if (roundPromise === undefined) {
            roundPromise = this.#scorer.newRound(current.word);
            this.#scorerRounds.set(roundId, roundPromise);
        }
        let score: number;
        try {
            const round = await roundPromise;
            score = await round.score(text);
        } catch (error) {
            this.#logger?.warn(
                "Guess word feedback failed.",
                error instanceof Error ? error.message : String(error)
            );
            this.#scorerRounds.delete(roundId);
            return null;
        }

        const after = await this.#store.getCurrentRound(groupId);
        if (after?.id !== roundId) {
            return null;
        }

        const previousEntries = this.#topKEntries.get(roundId) ?? [];
        const [previousTop] = previousEntries;
        const wasFull =
            this.#topK > 0 && previousEntries.length >= this.#topK;
        const updated = insertTopK({
            entries: previousEntries,
            text,
            score,
            minScore: this.#thresholds.minTopScore,
            k: this.#topK,
        });
        if (updated.entered) {
            this.#topKEntries.set(roundId, updated.entries);
            const nowFull =
                this.#topK > 0 && updated.entries.length >= this.#topK;
            if (!wasFull && nowFull) {
                this.#emit(this.#onTopKFull, groupId, roundId);
            }
            const [nextTop] = updated.entries;
            if (
                wasFull &&
                previousTop !== undefined &&
                nextTop !== undefined &&
                (previousTop.score !== nextTop.score ||
                    previousTop.text !== nextTop.text)
            ) {
                this.#emit(this.#onTop1Updated, groupId, roundId);
            }
        }
        let feedback = feedbackFor(
            score,
            [...current.word].length,
            this.#thresholds
        );
        if (updated.entered) {
            feedback ??= formatColdScoreHint(
                score,
                [...current.word].length
            );
            feedback = `${feedback}\n${formatTopK(updated.entries, this.#topK)}`;
        }
        return feedback;
    }

    getLeaderboard(
        groupId: string,
        scope: "daily" | "total"
    ): Promise<GuessWordLeaderboardEntry[]> {
        const date = scope === "daily" ? beijingDate(this.#now()) : undefined;
        return this.#store.getLeaderboard(groupId, date);
    }

    getUserScore(
        groupId: string,
        userOpenid: string
    ): Promise<GuessWordUserTotals> {
        return this.#store.getUserTotals(
            groupId,
            userOpenid,
            beijingDate(this.#now())
        );
    }

    listBanks(groupId: string) {
        return this.#store.listBanksForGroup(groupId);
    }

    #emit(
        callback:
            | ((groupId: string, roundId: string) => void)
            | undefined,
        groupId: string,
        roundId: string
    ): void {
        if (callback === undefined) {
            return;
        }
        try {
            callback(groupId, roundId);
        } catch (error) {
            this.#logger?.warn(
                "Guess word callback failed.",
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    #prepareHintCandidates(
        groupId: string,
        round: GuessWordRoundRow
    ): Promise<readonly HintCandidate[]> {
        const existing = this.#hintCandidates.get(round.id);
        if (existing !== undefined) {
            return existing;
        }
        const promise = this.#computeHintCandidates(
            groupId,
            round.word
        ).catch((error: unknown) => {
            this.#logger?.warn(
                "Guess word hint precomputation failed.",
                error instanceof Error ? error.message : String(error)
            );
            return [];
        });
        this.#hintCandidates.set(round.id, promise);
        return promise;
    }

    async #computeHintCandidates(
        groupId: string,
        hiddenWord: string
    ): Promise<readonly HintCandidate[]> {
        const vectors = await this.#store.listHintCandidateVectors(
            groupId,
            GUESS_WORD_VECTOR_MODEL_KEY
        );
        const hidden = vectors.get(hiddenWord);
        if (hidden === undefined) {
            return [];
        }
        const candidates: HintCandidate[] = [];
        const hiddenKey = candidateKey(hiddenWord);
        for (const [word, vector] of vectors) {
            const wordKey = candidateKey(word);
            if (
                wordKey.includes(hiddenKey) ||
                hiddenKey.includes(wordKey)
            ) {
                continue;
            }
            candidates.push({
                word,
                score: vectorSimilarity(hidden, vector),
            });
        }
        return candidates.toSorted(
            (left, right) =>
                left.score - right.score ||
                compareWord(left.word, right.word)
        );
    }

    #withGroup<T>(groupId: string, task: () => Promise<T>): Promise<T> {
        const previous = this.#queues.get(groupId) ?? Promise.resolve();
        const run = previous.catch(() => null).then(task);
        this.#queues.set(
            groupId,
            run.then(
                () => null,
                () => null
            )
        );
        return run;
    }

    async #deleteCurrentRound(groupId: string): Promise<void> {
        const current = await this.#store.getCurrentRound(groupId);
        if (current !== undefined) {
            this.#scorerRounds.delete(current.id);
            this.#topKEntries.delete(current.id);
            this.#hintCandidates.delete(current.id);
        }
        await this.#store.deleteCurrentRound(groupId);
        if (current !== undefined) {
            this.#emit(
                this.#onRoundDiscarded,
                groupId,
                current.id
            );
        }
    }

    async #startRound(groupId: string): Promise<GuessWordRoundRow | undefined> {
        await this.#store.ensureGroup(groupId);
        const candidate = await this.#pickWord(groupId);
        if (candidate === undefined) {
            await this.#store.setGroupEnabled(groupId, false);
            return undefined;
        }
        const round = await this.#store.createRound({
            id: randomUUID(),
            groupId,
            bankId: candidate.bankId,
            word: candidate.word,
            roundNo: await this.#store.nextRoundNumber(groupId),
            startedAt: this.#now().toISOString(),
        });
        await this.#prepareHintCandidates(groupId, round);
        return round;
    }

    async #pickNextRound(
        groupId: string
    ): Promise<GuessWordNextRoundInput | undefined> {
        const candidate = await this.#pickWord(groupId);
        if (candidate === undefined) {
            return undefined;
        }
        return {
            id: randomUUID(),
            bankId: candidate.bankId,
            word: candidate.word,
            roundNo: await this.#store.nextRoundNumber(groupId),
            startedAt: this.#now().toISOString(),
        };
    }

    async #pickWord(
        groupId: string
    ): Promise<GuessWordWordCandidate | undefined> {
        const selectedDate = beijingDate(this.#now());
        const [words, recentWords, todayWords] = await Promise.all([
            this.#store.listGroupWords(groupId),
            this.#store.listRecentWords(
                groupId,
                GUESS_WORD_LIMITS.recentRounds
            ),
            this.#store.listDailyWords(groupId, selectedDate),
        ]);
        if (words.length === 0) {
            return undefined;
        }
        const recent = new Set(recentWords);
        const today = new Set(todayWords);
        let pool = words.filter(
            (word) => !recent.has(word.word) && !today.has(word.word)
        );
        if (pool.length === 0) {
            pool = words.filter((word) => !today.has(word.word));
        }
        if (pool.length === 0) {
            const [latest] = recentWords;
            const withoutLatest =
                latest === undefined
                    ? words
                    : words.filter((word) => word.word !== latest);
            pool = withoutLatest.length > 0 ? withoutLatest : words;
        }
        const index = Math.min(
            Math.max(0, this.#randomInt(pool.length)),
            pool.length - 1
        );
        const selected = pool[index];
        await this.#store.addDailyWord(
            groupId,
            selectedDate,
            selected.word
        );
        return selected;
    }
}

function compareWord(left: string, right: string): number {
    if (left < right) {
        return -1;
    }
    if (left > right) {
        return 1;
    }
    return 0;
}

function normalizeUserName(userName: string): string {
    const trimmed = userName.trim();
    const name = trimmed === "" ? "群友" : trimmed;
    return [...name].slice(0, 40).join("");
}
