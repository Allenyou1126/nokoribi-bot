/* oxlint-disable max-lines -- 配置 schema/迁移、规范化与读写集中在一个插件 store */

import type { Kysely } from "kysely";

import type { DatabaseSchema, SchemaRegistry } from "@/libs/database";

import { JoinApprovalConfigError, JoinApprovalConflictError } from "./errors";
import { JOIN_APPROVAL_DEFAULTS, JOIN_APPROVAL_LIMITS } from "./types";
import type {
    JoinApprovalConfig,
    JoinApprovalConfigInput,
    JoinApprovalGroupRow,
    JoinApprovalKnownGroupRow,
} from "./types";

const SCHEMA_NAME = "join-approval";
const MIGRATION_NAME = "001_create_join_approval_tables";
const GROUPS_TABLE = "join_approval_groups";
const KNOWN_GROUPS_TABLE = "join_approval_known_groups";

declare module "@/libs/database" {
    // oxlint-disable-next-line typescript/consistent-type-definitions -- 声明合并必须使用 interface
    interface DatabaseSchema {
        join_approval_groups: JoinApprovalGroupRow;
        join_approval_known_groups: JoinApprovalKnownGroupRow;
    }
}

/** 注册插件所需的数据库表。 */
export function registerJoinApprovalSchema(schemas: SchemaRegistry): void {
    schemas.register({
        name: SCHEMA_NAME,
        migrations: {
            [MIGRATION_NAME]: {
                async up(db) {
                    await db.schema
                        .createTable(GROUPS_TABLE)
                        .addColumn("group_id", "text", (column) =>
                            column.primaryKey()
                        )
                        .addColumn("enabled", "integer", (column) =>
                            column.notNull()
                        )
                        .addColumn("keywords_enabled", "integer", (column) =>
                            column.notNull()
                        )
                        .addColumn("keywords", "text", (column) =>
                            column.notNull()
                        )
                        .addColumn("created_at", "text", (column) =>
                            column.notNull()
                        )
                        .addColumn("updated_at", "text", (column) =>
                            column.notNull()
                        )
                        .execute();

                    await db.schema
                        .createTable(KNOWN_GROUPS_TABLE)
                        .addColumn("group_id", "text", (column) =>
                            column.primaryKey()
                        )
                        .addColumn("group_name", "text")
                        .addColumn("last_seen_at", "text", (column) =>
                            column.notNull()
                        )
                        .addColumn("name_updated_at", "text")
                        .execute();
                },
            },
        },
    });
}

function parseKeywords(raw: string): readonly string[] {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return [];
    }

    if (!Array.isArray(parsed)) {
        return [];
    }

    return parsed
        .filter((keyword): keyword is string => typeof keyword === "string")
        .map((keyword) => keyword.trim())
        .filter((keyword) => keyword !== "");
}

function normalizeGroupId(value: string): string {
    const groupId = value.trim();
    if (groupId === "") {
        throw new JoinApprovalConfigError("group_id must not be empty.");
    }
    return groupId;
}

function normalizeKeyword(value: string): string | undefined {
    const trimmed = value.trim();
    if (trimmed === "") {
        return undefined;
    }
    if (trimmed.length > JOIN_APPROVAL_LIMITS.maxKeywordLength) {
        throw new JoinApprovalConfigError(
            `Keyword must be at most ${JOIN_APPROVAL_LIMITS.maxKeywordLength} characters.`
        );
    }
    return trimmed;
}

function normalizeKeywords(keywords: readonly string[]): readonly string[] {
    const normalized: string[] = [];
    const seen = new Set<string>();

    for (const keyword of keywords) {
        const trimmed = normalizeKeyword(keyword);
        if (trimmed === undefined) {
            continue;
        }

        const key = trimmed.toLowerCase();
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        normalized.push(trimmed);
    }

    if (normalized.length > JOIN_APPROVAL_LIMITS.maxKeywords) {
        throw new JoinApprovalConfigError(
            `A group can have at most ${JOIN_APPROVAL_LIMITS.maxKeywords} keywords.`
        );
    }

    return normalized;
}

function assertActiveCondition(
    enabled: boolean,
    keywordsEnabled: boolean,
    keywords: readonly string[]
): void {
    if (!enabled) {
        return;
    }
    if (!keywordsEnabled || keywords.length === 0) {
        throw new JoinApprovalConfigError(
            "Auto approval requires the keyword condition with at least one keyword."
        );
    }
}

function toConfig(row: JoinApprovalGroupRow): JoinApprovalConfig {
    return {
        groupId: row.group_id,
        enabled: row.enabled !== 0,
        keywordsEnabled: row.keywords_enabled !== 0,
        keywords: parseKeywords(row.keywords),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}

type NormalizedConfig = {
    readonly groupId: string;
    readonly enabled: boolean;
    readonly keywordsEnabled: boolean;
    readonly keywords: readonly string[];
};

function normalizeInput(input: {
    readonly groupId: string;
    readonly enabled: boolean;
    readonly keywordsEnabled: boolean;
    readonly keywords: readonly string[];
}): NormalizedConfig {
    const groupId = normalizeGroupId(input.groupId);
    const keywords = normalizeKeywords(input.keywords);
    assertActiveCondition(input.enabled, input.keywordsEnabled, keywords);
    return {
        groupId,
        enabled: input.enabled,
        keywordsEnabled: input.keywordsEnabled,
        keywords,
    };
}

function mergeInput(
    input: JoinApprovalConfigInput,
    existing: JoinApprovalConfig | undefined
): NormalizedConfig {
    const enabled =
        input.enabled ?? existing?.enabled ?? JOIN_APPROVAL_DEFAULTS.enabled;
    const keywordsEnabled =
        input.keywordsEnabled ??
        existing?.keywordsEnabled ??
        JOIN_APPROVAL_DEFAULTS.keywordsEnabled;
    const keywords =
        input.keywords === undefined
            ? (existing?.keywords ?? [])
            : normalizeKeywords(input.keywords);

    return normalizeInput({
        groupId: input.groupId,
        enabled,
        keywordsEnabled,
        keywords,
    });
}

/** 群配置的读取与写入；API 与运行时共用。 */
export class JoinApprovalStore {
    readonly #db: Kysely<DatabaseSchema>;

    constructor(db: Kysely<DatabaseSchema>) {
        this.#db = db;
    }

    async get(groupId: string): Promise<JoinApprovalConfig | undefined> {
        const row = await this.#db
            .selectFrom(GROUPS_TABLE)
            .selectAll()
            .where("group_id", "=", groupId)
            .executeTakeFirst();

        return row === undefined ? undefined : toConfig(row);
    }

    async upsert(input: JoinApprovalConfigInput): Promise<JoinApprovalConfig> {
        const groupId = normalizeGroupId(input.groupId);
        const existing = await this.get(groupId);
        if (
            input.expectedUpdatedAt !== undefined &&
            (existing === undefined ||
                existing.updatedAt !== input.expectedUpdatedAt)
        ) {
            throw new JoinApprovalConflictError();
        }
        const config = mergeInput(input, existing);
        const now = new Date().toISOString();
        const createdAt = existing?.createdAt ?? now;
        await (input.expectedUpdatedAt === undefined
            ? this.#write(config, createdAt, now)
            : this.#update(config, input.expectedUpdatedAt, now));

        const saved = await this.get(groupId);
        if (saved === undefined) {
            throw new Error(
                `Failed to read back join approval config for "${groupId}".`
            );
        }
        return saved;
    }

    async #write(
        config: NormalizedConfig,
        createdAt: string,
        updatedAt: string
    ): Promise<void> {
        const keywords = JSON.stringify(config.keywords);
        await this.#db
            .insertInto(GROUPS_TABLE)
            .values({
                group_id: config.groupId,
                enabled: config.enabled ? 1 : 0,
                keywords_enabled: config.keywordsEnabled ? 1 : 0,
                keywords,
                created_at: createdAt,
                updated_at: updatedAt,
            })
            .onConflict((conflict) =>
                conflict.column("group_id").doUpdateSet({
                    enabled: config.enabled ? 1 : 0,
                    keywords_enabled: config.keywordsEnabled ? 1 : 0,
                    keywords,
                    updated_at: updatedAt,
                })
            )
            .execute();
    }

    async #update(
        config: NormalizedConfig,
        expectedUpdatedAt: string,
        updatedAt: string
    ): Promise<void> {
        const result = await this.#db
            .updateTable(GROUPS_TABLE)
            .set({
                enabled: config.enabled ? 1 : 0,
                keywords_enabled: config.keywordsEnabled ? 1 : 0,
                keywords: JSON.stringify(config.keywords),
                updated_at: updatedAt,
            })
            .where("group_id", "=", config.groupId)
            .where("updated_at", "=", expectedUpdatedAt)
            .executeTakeFirst();

        if (result.numUpdatedRows === 0n) {
            throw new JoinApprovalConflictError();
        }
    }
}
