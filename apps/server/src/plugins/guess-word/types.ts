/** `guess_word_banks` 表的一行。 */
export type GuessWordBankRow = {
    id: string;
    name: string;
    /** 0 = 普通词库，1 = 提示词库。 */
    is_hint_bank: number;
    created_at: string;
    updated_at: string;
};

/** `guess_word_bank_vectors` 表的一行；预计算并持久化的词向量。 */
export type GuessWordBankVectorRow = {
    bank_id: string;
    word: string;
    model_key: string;
    /** 归一化 float32 向量的原始字节。 */
    vector: Uint8Array;
    created_at: string;
};

/** `guess_word_bank_words` 表的一行。 */
export type GuessWordBankWordRow = {
    bank_id: string;
    word: string;
    created_at: string;
};

/** `guess_word_daily_words` 表的一行；同群同天已选目标词。 */
export type GuessWordDailyWordRow = {
    group_id: string;
    selected_date: string;
    word: string;
    created_at: string;
};

/** `guess_word_groups` 表的一行。 */
export type GuessWordGroupRow = {
    group_id: string;
    /** 0 = 关闭，1 = 开启。 */
    enabled: number;
    /** 0 = 定时提示关闭，1 = 开启。 */
    hints_enabled: number;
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
    readonly isHintBank: boolean;
    readonly createdAt: string;
    readonly updatedAt: string;
};

/** 词库详情。 */
export type GuessWordBankDetail = {
    readonly id: string;
    readonly name: string;
    readonly words: readonly string[];
    readonly isHintBank: boolean;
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
    readonly isHintBank?: boolean;
};

/** 更新词库的输入；省略字段表示不改。 */
export type GuessWordBankUpdate = {
    readonly name?: string;
    readonly words?: readonly string[];
    readonly isHintBank?: boolean;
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

/** 抽词候选：词与来源词库。 */
export type GuessWordWordCandidate = {
    readonly word: string;
    readonly bankId: string;
};

/** 下一轮的插入数据；由 game 选好词后交给 store 事务写入。 */
export type GuessWordNextRoundInput = {
    readonly id: string;
    readonly bankId: string;
    readonly word: string;
    readonly roundNo: number;
    readonly startedAt: string;
};

/** 猜中结算：结束当前轮、记分、写成员，并插入下一轮（或暂停游戏）。 */
export type GuessWordSettleWinInput = {
    readonly groupId: string;
    readonly roundId: string;
    readonly userOpenid: string;
    readonly userName: string;
    readonly wonAt: string;
    readonly wonDate: string;
    readonly nextRound?: GuessWordNextRoundInput;
};

/** 榜单一行；rank 由同分并列计算。 */
export type GuessWordLeaderboardEntry = {
    readonly rank: number;
    readonly userOpenid: string;
    readonly userName: string;
    readonly score: number;
};

/** 个人今日/累计分数。 */
export type GuessWordUserTotals = {
    readonly today: number;
    readonly total: number;
};
