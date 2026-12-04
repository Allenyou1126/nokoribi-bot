/** `guess_word_banks` 表的一行。 */
export type GuessWordBankRow = {
    id: string;
    name: string;
    created_at: string;
    updated_at: string;
};

/** `guess_word_bank_words` 表的一行。 */
export type GuessWordBankWordRow = {
    bank_id: string;
    word: string;
    created_at: string;
};

/** `guess_word_groups` 表的一行。 */
export type GuessWordGroupRow = {
    group_id: string;
    /** 0 = 关闭，1 = 开启。 */
    enabled: number;
    created_at: string;
    updated_at: string;
};

/** `guess_word_group_banks` 表的一行；群与词库多对多。 */
export type GuessWordGroupBankRow = {
    group_id: string;
    bank_id: string;
    created_at: string;
};

/** `guess_word_rounds` 表的一行；`ended_at` 为 null 表示当前轮。 */
export type GuessWordRoundRow = {
    id: string;
    group_id: string;
    bank_id: string | null;
    word: string;
    round_no: number;
    started_at: string;
    ended_at: string | null;
    winner_openid: string | null;
    winner_name: string | null;
};

/** `guess_word_scores` 表的一行；一轮最多一行。 */
export type GuessWordScoreRow = {
    id: string;
    group_id: string;
    user_openid: string;
    user_name: string;
    round_id: string;
    score: number;
    won_at: string;
    won_date: string;
};

/** `guess_word_members` 表的一行。 */
export type GuessWordMemberRow = {
    group_id: string;
    user_openid: string;
    user_name: string;
    updated_at: string;
};

/** 词库列表项。 */
export type GuessWordBankSummary = {
    readonly id: string;
    readonly name: string;
    readonly wordCount: number;
    readonly usedByGroups: number;
    readonly createdAt: string;
    readonly updatedAt: string;
};

/** 词库详情。 */
export type GuessWordBankDetail = {
    readonly id: string;
    readonly name: string;
    readonly words: readonly string[];
    readonly createdAt: string;
    readonly updatedAt: string;
};

/** 群内查看词库时的列表项。 */
export type GuessWordBankListItem = GuessWordBankSummary & {
    readonly joined: boolean;
};

/** 新建词库的输入。 */
export type GuessWordBankInput = {
    readonly name: string;
    readonly words: readonly string[];
};

/** 更新词库的输入；省略字段表示不改。 */
export type GuessWordBankUpdate = {
    readonly name?: string;
    readonly words?: readonly string[];
};

/** 词库限制。 */
export const GUESS_WORD_LIMITS = {
    maxBankNameLength: 50,
    maxWordLength: 64,
    maxWordsPerBank: 5000,
    /** 抽词时排除本群最近这么多轮。 */
    recentRounds: 20,
} as const;

/** 导入模式：按顶层分类拆库，或全部合并为一个库。 */
export type GuessWordImportMode = "split" | "merge";

/** 词库导入输入；`data` 是尚未校验的 JSON。 */
export type GuessWordBankImport = {
    readonly data: unknown;
    readonly mode: GuessWordImportMode;
    /** merge 模式下的目标词库名。 */
    readonly name?: string;
};
