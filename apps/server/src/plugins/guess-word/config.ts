import { z } from "zod";

import {
    DEFAULT_GUESS_WORD_THRESHOLDS,
} from "./thresholds";
import type { GuessWordThresholds } from "./thresholds";
import { DEFAULT_TOP_K } from "./topk";
import { GUESS_WORD_LIMITS } from "./types";

export type GuessWordSettings = GuessWordThresholds & {
    readonly topK: number;
    readonly maxWordsPerBank: number;
    readonly hintIntervalMinutes: number;
    readonly hintGuessAttempts: number;
};

export const DEFAULT_GUESS_WORD_CONFIG: GuessWordSettings = {
    ...DEFAULT_GUESS_WORD_THRESHOLDS,
    topK: DEFAULT_TOP_K,
    maxWordsPerBank: GUESS_WORD_LIMITS.maxWordsPerBank,
    hintIntervalMinutes: 10,
    hintGuessAttempts: 5,
};

const score = z.coerce.number().int().min(0).max(100);

export const GuessWordConfigSchema = z
    .object({
        /** 每个词库最多包含的词数；0 表示不限制。 */
        maxWordsPerBank: z.coerce
            .number()
            .int()
            .min(0)
            .describe(
                "Maximum words per bank; 0 means unlimited."
            )
            .default(GUESS_WORD_LIMITS.maxWordsPerBank),
        /** TopK 满后定时提示的间隔分钟数。 */
        hintIntervalMinutes: z.coerce
            .number()
            .int()
            .min(1)
            .max(1440)
            .describe("Minutes between timed hints once TopK is full.")
            .default(10),
        /** 提示发出后至少需要多少次猜测尝试才开始计时。 */
        hintGuessAttempts: z.coerce
            .number()
            .int()
            .min(1)
            .max(100)
            .describe("Guess attempts required after a hint before restarting the timer.")
            .default(5),
        /** 每轮保留的相近词条数。 */
        topK: z.coerce
            .number()
            .int()
            .min(1)
            .max(50)
            .describe("Number of similar messages kept per round.")
            .default(DEFAULT_TOP_K),
        /** 进入每轮 TopK 的最低分数。 */
        minTopScore: score
            .describe("Minimum score to enter the per-round TopK.")
            .default(DEFAULT_GUESS_WORD_THRESHOLDS.minTopScore),
        /** 普通消息获得提示的最低分数（👀 档下界）。 */
        hintScore: score
            .describe("Minimum score for a normal-chat hint.")
            .default(DEFAULT_GUESS_WORD_THRESHOLDS.hintScore),
        /** 💡 档下界；低于它但进入 TopK 的消息也会提示。 */
        ideaScore: score
            .describe("Lower bound of the idea tier.")
            .default(DEFAULT_GUESS_WORD_THRESHOLDS.ideaScore),
        /** 🔥 档下界。 */
        fireScore: score
            .describe("Lower bound of the fire tier.")
            .default(DEFAULT_GUESS_WORD_THRESHOLDS.fireScore),
    })
    .strict()
    .refine(
        (value) =>
            value.minTopScore <= value.hintScore &&
            value.hintScore <= value.ideaScore &&
            value.ideaScore <= value.fireScore,
        "Thresholds must satisfy minTopScore <= hintScore <= ideaScore <= fireScore."
    )
    .default(DEFAULT_GUESS_WORD_CONFIG);

export function parseGuessWordConfig(raw?: unknown): GuessWordSettings {
    return GuessWordConfigSchema.parse(raw);
}
