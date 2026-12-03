/** `join_approval_groups` 表的一行。 */
export type JoinApprovalGroupRow = {
    group_id: string;
    /** 自动审批总开关，0/1。 */
    enabled: number;
    /** 关键词条件开关，0/1。 */
    keywords_enabled: number;
    /** JSON 字符串数组，例如 `["ICPC","省赛"]`。 */
    keywords: string;
    created_at: string;
    updated_at: string;
};

/** `join_approval_known_groups` 表的一行。 */
export type JoinApprovalKnownGroupRow = {
    group_id: string;
    group_name: string | null;
    last_seen_at: string;
    name_updated_at: string | null;
};

/** 解析后的群配置，插件运行时只依赖这个结构。 */
export type JoinApprovalConfig = {
    readonly groupId: string;
    readonly enabled: boolean;
    readonly keywordsEnabled: boolean;
    readonly keywords: readonly string[];
    readonly createdAt: string;
    readonly updatedAt: string;
};

/** 写入群配置时的输入；省略字段时沿用已有值或默认值。 */
export type JoinApprovalConfigInput = {
    readonly groupId: string;
    readonly enabled?: boolean;
    readonly keywordsEnabled?: boolean;
    readonly keywords?: readonly string[];
    /** 客户端读取到的 updatedAt；用于并发保存的 409 校验。 */
    readonly expectedUpdatedAt?: string;
};

/** 新建群配置时的默认值。 */
export const JOIN_APPROVAL_DEFAULTS = {
    enabled: false,
    keywordsEnabled: true,
} as const;

/** 存储层校验使用的边界值。 */
export const JOIN_APPROVAL_LIMITS = {
    maxKeywords: 200,
    maxKeywordLength: 100,
} as const;
