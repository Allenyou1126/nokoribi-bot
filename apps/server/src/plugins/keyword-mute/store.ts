import type { Kysely } from "kysely";

import type { DatabaseSchema, SchemaRegistry } from "@/libs/database";

import { KEYWORD_MUTE_DEFAULTS, KEYWORD_MUTE_LIMITS } from "./types";
import type {
    KeywordMuteConfig,
    KeywordMuteConfigInput,
    KeywordMuteGroupRow,
} from "./types";

const SCHEMA_NAME = "keyword-mute";
const MIGRATION_NAME = "001_create_keyword_mute_tables";

declare module "@/libs/database" {
    // oxlint-disable-next-line typescript/consistent-type-definitions -- 声明合并必须使用 interface
    interface DatabaseSchema {
        keyword_mute_groups: KeywordMuteGroupRow;
    }
}

/** 注册插件所需的数据库表。 */
export function registerKeywordMuteSchema(schemas: SchemaRegistry): void {
    schemas.register({
        name: SCHEMA_NAME,
        migrations: {
            [MIGRATION_NAME]: {
                async up(db) {
                    await db.schema
                        .createTable("keyword_mute_groups")
                        .addColumn("group_id", "text", (column) =>
                            column.primaryKey()
                        )
                        .addColumn("keywords", "text", (column) =>
                            column.notNull()
                        )
                        .addColumn("delay_min_seconds", "integer", (column) =>
                            column.notNull()
                        )
                        .addColumn("delay_max_seconds", "integer", (column) =>
                            column.notNull()
                        )
                        .addColumn("mute_seconds", "integer", (column) =>
                            column.notNull()
                        )
                        .addColumn("created_at", "text", (column) =>
                            column.notNull()
                        )
                        .addColumn("updated_at", "text", (column) =>
                            column.notNull()
                        )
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

function normalizeKeyword(keyword: string): string | undefined {
    const trimmed = keyword.trim();
    if (trimmed === "") {
        return undefined;
    }
    if (trimmed.length > KEYWORD_MUTE_LIMITS.maxKeywordLength) {
        throw new Error(
            `Keyword must be at most ${KEYWORD_MUTE_LIMITS.maxKeywordLength} characters.`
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

    if (normalized.length > KEYWORD_MUTE_LIMITS.maxKeywords) {
        throw new Error(
            `A group can have at most ${KEYWORD_MUTE_LIMITS.maxKeywords} keywords.`
        );
    }

    return normalized;
}

function assertDelayRange(min: number, max: number): void {
    if (
        !Number.isInteger(min) ||
        !Number.isInteger(max) ||
        min < 0 ||
        max > KEYWORD_MUTE_LIMITS.maxDelaySeconds ||
        min > max
    ) {
        throw new Error(
            `Delay range must satisfy 0 <= min <= max <= ${KEYWORD_MUTE_LIMITS.maxDelaySeconds}.`
        );
    }
}

function assertMuteSeconds(seconds: number): void {
    if (
        !Number.isInteger(seconds) ||
        seconds < KEYWORD_MUTE_LIMITS.minMuteSeconds ||
        seconds > KEYWORD_MUTE_LIMITS.maxMuteSeconds
    ) {
        throw new Error(
            `Mute duration must be an integer between ${KEYWORD_MUTE_LIMITS.minMuteSeconds} and ${KEYWORD_MUTE_LIMITS.maxMuteSeconds} seconds.`
        );
    }
}

function toConfig(row: KeywordMuteGroupRow): KeywordMuteConfig {
    return {
        groupId: row.group_id,
        keywords: parseKeywords(row.keywords),
        delayMinSeconds: row.delay_min_seconds,
        delayMaxSeconds: row.delay_max_seconds,
        muteSeconds: row.mute_seconds,
    };
}

/** 群配置的读取与写入；后续管理 API 可以直接复用。 */
export class KeywordMuteStore {
    readonly #db: Kysely<DatabaseSchema>;

    constructor(db: Kysely<DatabaseSchema>) {
        this.#db = db;
    }

    async get(groupId: string): Promise<KeywordMuteConfig | undefined> {
        const row = await this.#db
            .selectFrom("keyword_mute_groups")
            .selectAll()
            .where("group_id", "=", groupId)
            .executeTakeFirst();

        return row === undefined ? undefined : toConfig(row);
    }

    async upsert(input: KeywordMuteConfigInput): Promise<KeywordMuteConfig> {
        const groupId = input.groupId.trim();
        if (groupId === "") {
            throw new Error("group_id must not be empty.");
        }

        const keywords = normalizeKeywords(input.keywords);
        const delayMinSeconds =
            input.delayMinSeconds ?? KEYWORD_MUTE_DEFAULTS.delayMinSeconds;
        const delayMaxSeconds =
            input.delayMaxSeconds ?? KEYWORD_MUTE_DEFAULTS.delayMaxSeconds;
        const muteSeconds =
            input.muteSeconds ?? KEYWORD_MUTE_DEFAULTS.muteSeconds;
        assertDelayRange(delayMinSeconds, delayMaxSeconds);
        assertMuteSeconds(muteSeconds);

        const now = new Date().toISOString();
        const serializedKeywords = JSON.stringify(keywords);
        await this.#db
            .insertInto("keyword_mute_groups")
            .values({
                group_id: groupId,
                keywords: serializedKeywords,
                delay_min_seconds: delayMinSeconds,
                delay_max_seconds: delayMaxSeconds,
                mute_seconds: muteSeconds,
                created_at: now,
                updated_at: now,
            })
            .onConflict((conflict) =>
                conflict.column("group_id").doUpdateSet({
                    keywords: serializedKeywords,
                    delay_min_seconds: delayMinSeconds,
                    delay_max_seconds: delayMaxSeconds,
                    mute_seconds: muteSeconds,
                    updated_at: now,
                })
            )
            .execute();

        return {
            groupId,
            keywords,
            delayMinSeconds,
            delayMaxSeconds,
            muteSeconds,
        };
    }

    async remove(groupId: string): Promise<boolean> {
        const result = await this.#db
            .deleteFrom("keyword_mute_groups")
            .where("group_id", "=", groupId)
            .executeTakeFirst();

        return result.numDeletedRows > 0n;
    }
}
