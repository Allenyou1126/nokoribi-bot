export type GuessWordTopKEntry = {
    readonly text: string;
    readonly score: number;
};

export type GuessWordTopKUpdate = {
    readonly entries: readonly GuessWordTopKEntry[];
    readonly entered: boolean;
};

export const DEFAULT_TOP_K = 10;
const DISPLAY_LENGTH = 24;

function normalizedText(text: string): string {
    return text.normalize("NFKC").replaceAll(/\s+/gu, " ").trim();
}

export function candidateKey(text: string): string {
    return normalizedText(text).toLocaleLowerCase();
}

function displayText(text: string): string {
    const cleaned = normalizedText(text);
    const chars = [...cleaned];
    if (chars.length <= DISPLAY_LENGTH) {
        return cleaned;
    }
    return `${chars.slice(0, DISPLAY_LENGTH).join("")}…`;
}

export function topKContainsText(
    entries: readonly GuessWordTopKEntry[],
    text: string
): boolean {
    const key = candidateKey(text);
    return entries.some((entry) => candidateKey(entry.text) === key);
}

export type InsertTopKInput = {
    readonly entries: readonly GuessWordTopKEntry[];
    readonly text: string;
    readonly score: number;
    readonly minScore: number;
    readonly k: number;
};

export function insertTopK(input: InsertTopKInput): GuessWordTopKUpdate {
    const { entries, text, score, minScore } = input;
    const limit = Math.max(0, input.k);
    const trimmed = normalizedText(text);
    if (limit === 0 || trimmed === "" || score < minScore) {
        return { entries, entered: false };
    }
    const key = candidateKey(text);
    if (entries.some((entry) => candidateKey(entry.text) === key)) {
        return { entries, entered: false };
    }

    const candidate = { text: trimmed, score };
    if (entries.length < limit) {
        return {
            entries: [...entries, candidate].toSorted(
                (left, right) => right.score - left.score
            ),
            entered: true,
        };
    }

    const lowest = entries.at(-1);
    if (lowest === undefined || score <= lowest.score) {
        return { entries, entered: false };
    }
    return {
        entries: [...entries.slice(0, -1), candidate].toSorted(
            (left, right) => right.score - left.score
        ),
        entered: true,
    };
}

export function formatTopK(
    entries: readonly GuessWordTopKEntry[],
    k: number
): string {
    if (entries.length === 0) {
        return "本轮还没有相近词记录。";
    }
    const rows = entries.map(
        (entry, index) =>
            `${index + 1}. ${entry.score.toFixed(1)} · ${displayText(entry.text)}`
    );
    return [`本轮相近词 Top${k}：`, ...rows].join("\n");
}
