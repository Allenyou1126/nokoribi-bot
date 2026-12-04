/** 猜词分数阈值；全部可在 plugins.guess-word 中覆盖。 */
export type GuessWordThresholds = {
    readonly minTopScore: number;
    readonly hintScore: number;
    readonly ideaScore: number;
    readonly fireScore: number;
};

export const DEFAULT_GUESS_WORD_THRESHOLDS: GuessWordThresholds = {
    minTopScore: 20,
    hintScore: 50,
    ideaScore: 60,
    fireScore: 70,
};

export function emojiFor(
    score: number,
    thresholds: GuessWordThresholds
): string {
    if (score < thresholds.ideaScore) {
        return "👀";
    }
    if (score < thresholds.fireScore) {
        return "💡";
    }
    return "🔥";
}

/** 构造分数提示；不判断 hintScore，TopK 入榜时也可用。 */
export function formatScoreHint(
    score: number,
    wordLength: number,
    thresholds: GuessWordThresholds
): string {
    const emoji = emojiFor(score, thresholds);
    return `${emoji}${score.toFixed(1)}分${emoji}（答案是${wordLength}个字）`;
}

/** 低于 hintScore 但进入 TopK 时的提示；固定 🧊，表示“相对接近但未达提示线”。 */
export function formatColdScoreHint(
    score: number,
    wordLength: number
): string {
    return `🧊${score.toFixed(1)}分🧊（答案是${wordLength}个字）`;
}

/** 普通消息的提示；低于 hintScore 返回 null。 */
export function feedbackFor(
    score: number,
    wordLength: number,
    thresholds: GuessWordThresholds
): string | null {
    if (score < thresholds.hintScore) {
        return null;
    }
    return formatScoreHint(score, wordLength, thresholds);
}
