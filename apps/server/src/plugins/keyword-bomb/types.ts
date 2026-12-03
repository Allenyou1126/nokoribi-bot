/** `keyword_bomb_groups` 表的一行。 */
export type KeywordBombGroupRow = {
    group_id: string;
    /** JSON 字符串数组，例如 `["广告","加群"]`。 */
    keywords: string;
    delay_min_seconds: number;
    delay_max_seconds: number;
    mute_seconds: number;
    created_at: string;
    updated_at: string;
};

/** 解析后的群配置，插件运行时只依赖这个结构。 */
export type KeywordBombConfig = {
    readonly groupId: string;
    readonly keywords: readonly string[];
    readonly delayMinSeconds: number;
    readonly delayMaxSeconds: number;
    readonly muteSeconds: number;
    readonly createdAt: string;
    readonly updatedAt: string;
};

/** 写入群配置时的输入；延时与禁言时长省略时使用默认值。 */
export type KeywordBombConfigInput = {
    readonly groupId: string;
    readonly keywords: readonly string[];
    readonly delayMinSeconds?: number;
    readonly delayMaxSeconds?: number;
    readonly muteSeconds?: number;
};

/** 新建群配置时的默认值。 */
export const KEYWORD_BOMB_DEFAULTS = {
    delayMinSeconds: 5,
    delayMaxSeconds: 15,
    muteSeconds: 600,
} as const;

/** 存储层校验使用的边界值。 */
export const KEYWORD_BOMB_LIMITS = {
    maxKeywords: 200,
    maxKeywordLength: 100,
    maxDelaySeconds: 3600,
    minMuteSeconds: 1,
    maxMuteSeconds: 2_592_000,
} as const;
