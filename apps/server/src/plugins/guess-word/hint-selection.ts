import { candidateKey } from "./topk";

export type HintCandidate = {
    readonly word: string;
    readonly score: number;
};

export type SelectHintWordInput = {
    /** 已按 score asc、word asc 排序。 */
    readonly candidates: readonly HintCandidate[];
    readonly top1Score: number;
    /** 归一化后的排除词 key。 */
    readonly excludedWords: ReadonlySet<string>;
};

export const HINT_TARGET_FLOOR = 50;
export const HINT_TARGET_DELTA = 2;

export function hintTarget(top1Score: number): number {
    return Math.max(HINT_TARGET_FLOOR, top1Score + HINT_TARGET_DELTA);
}

/** 两个归一化向量的相似度，与 scorer 的 0–100 一位小数同尺度。 */
export function vectorSimilarity(
    left: Float32Array,
    right: Float32Array
): number {
    let dot = 0;
    const length = Math.min(left.length, right.length);
    for (let index = 0; index < length; index += 1) {
        dot += left[index] * right[index];
    }
    const clipped = Math.max(-1, Math.min(1, dot));
    return Math.round(clipped * 1000) / 10;
}

/**
 * 主规则取 >= 目标分中分数最低的词；没有时向低找，取 < 目标分中分数最高的词。
 * 输入必须已按分数升序、同分按词面升序排序。
 */
export function selectHintWord(
    input: SelectHintWordInput
): HintCandidate | null {
    const target = hintTarget(input.top1Score);
    for (const candidate of input.candidates) {
        if (candidate.score < target) {
            continue;
        }
        if (input.excludedWords.has(candidateKey(candidate.word))) {
            continue;
        }
        return candidate;
    }
    for (let index = input.candidates.length - 1; index >= 0; index -= 1) {
        const candidate = input.candidates[index];
        if (candidate.score >= target) {
            continue;
        }
        if (input.excludedWords.has(candidateKey(candidate.word))) {
            continue;
        }
        return candidate;
    }
    return null;
}
