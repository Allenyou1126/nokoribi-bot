import type { Kysely } from "kysely";

import type { DatabaseSchema, SchemaRegistry } from "@/libs/database";

import { KeywordBombConfigError } from "./errors";
import { KEYWORD_BOMB_DEFAULTS, KEYWORD_BOMB_LIMITS } from "./types";
import type {
    KeywordBombConfig,
    KeywordBombConfigInput,
    KeywordBombGroupRow,
} from "./types";

const SCHEMA_NAME = "keyword-bomb";
const MIGRATION_NAME = "001_create_keyword_bomb_tables";
const TABLE_NAME = "keyword_bomb_groups";
const KNOWN_GROUPS_TABLE = "keyword_bomb_known_groups";
const LEGACY_TABLE_NAME = "keyword_mute_groups";

declare module "@/libs/database" {
    // oxlint-disable-next-line typescript/consistent-type-definitions -- 声明合并必须使用 interface
    interface DatabaseSchema {
        keyword_bomb_groups: KeywordBombGroupRow;
        keyword_bomb_known_groups: KeywordBombKnownGroupRow;
    }
}

export type KeywordBombKnownGroupRow = {
    group_id: string;
    group_name: string | null;
    last_seen_at: string;
    name_updated_at: string | null;
};

async function createTable(db: Kysely<DatabaseSchema>): Promise<void> {
    await db.schema
        .createTable(TABLE_NAME)
        .addColumn("group_id", "text", (column) => column.primaryKey())
        .addColumn("keywords", "text", (column) => column.notNull())
        .addColumn("delay_min_seconds", "integer", (column) => column.notNull())
        .addColumn("delay_max_seconds", "integer", (column) => column.notNull())
        .addColumn("mute_seconds", "integer", (column) => column.notNull())
        .addColumn("created_at", "text", (column) => column.notNull())
        .addColumn("updated_at", "text", (column) => column.notNull())
        .execute();
}

/** 注册插件所需的数据库表；旧版 keyword_mute_groups 会原地改名复用。 */
export function registerKeywordBombSchema(schemas: SchemaRegistry): void {
    schemas.register({
        name: SCHEMA_NAME,
        migrations: {
            [MIGRATION_NAME]: {
                async up(db) {
                    const attachedTables = await db.introspection.getTables();
                    const tables = new Set(
                        attachedTables.map((table) => table.name)
                    );
                    if (
                        tables.has(LEGACY_TABLE_NAME) &&
                        !tables.has(TABLE_NAME)
                    ) {
                        await db.schema
                            .alterTable(LEGACY_TABLE_NAME)
                            .renameTo(TABLE_NAME)
                            .execute();
                        return;
                    }
                    if (tables.has(TABLE_NAME)) {
                        return;
                    }
                    await createTable(db);
                },
            },
            "002_create_keyword_bomb_known_groups": {
                async up(db) {
                    const attachedTables = await db.introspection.getTables();
                    const tables = attachedTables.map((table) => table.name);
                    if (tables.includes(KNOWN_GROUPS_TABLE)) {
                        return;
                    }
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

function normalizeKeyword(keyword: string): string | undefined {
    const trimmed = keyword.trim();
    if (trimmed === "") {
        return undefined;
    }
    if (trimmed.length > KEYWORD_BOMB_LIMITS.maxKeywordLength) {
        throw new KeywordBombConfigError(
            `Keyword must be at most ${KEYWORD_BOMB_LIMITS.maxKeywordLength} characters.`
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

    if (normalized.length > KEYWORD_BOMB_LIMITS.maxKeywords) {
        throw new KeywordBombConfigError(
            `A group can have at most ${KEYWORD_BOMB_LIMITS.maxKeywords} keywords.`
        );
    }

    return normalized;
}

function assertDelayRange(min: number, max: number): void {
    if (
        !Number.isInteger(min) ||
        !Number.isInteger(max) ||
        min < 0 ||
        max > KEYWORD_BOMB_LIMITS.maxDelaySeconds ||
        min > max
    ) {
        throw new KeywordBombConfigError(
            `Delay range must satisfy 0 <= min <= max <= ${KEYWORD_BOMB_LIMITS.maxDelaySeconds}.`
        );
    }
}

function assertMuteSeconds(seconds: number): void {
    if (
        !Number.isInteger(seconds) ||
        seconds < KEYWORD_BOMB_LIMITS.minMuteSeconds ||
        seconds > KEYWORD_BOMB_LIMITS.maxMuteSeconds
    ) {
        throw new KeywordBombConfigError(
            `Mute duration must be an integer between ${KEYWORD_BOMB_LIMITS.minMuteSeconds} and ${KEYWORD_BOMB_LIMITS.maxMuteSeconds} seconds.`
        );
    }
}

function toConfig(row: KeywordBombGroupRow): KeywordBombConfig {
    return {
        groupId: row.group_id,
        keywords: parseKeywords(row.keywords),
        delayMinSeconds: row.delay_min_seconds,
        delayMaxSeconds: row.delay_max_seconds,
        muteSeconds: row.mute_seconds,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}

type NormalizedConfig = {
    readonly groupId: string;
    readonly keywords: readonly string[];
    readonly delayMinSeconds: number;
    readonly delayMaxSeconds: number;
    readonly muteSeconds: number;
};

function normalizeInput(input: KeywordBombConfigInput): NormalizedConfig {
    const groupId = input.groupId.trim();
    if (groupId === "") {
        throw new KeywordBombConfigError("group_id must not be empty.");
    }

    const keywords = normalizeKeywords(input.keywords);
    const delayMinSeconds =
        input.delayMinSeconds ?? KEYWORD_BOMB_DEFAULTS.delayMinSeconds;
    const delayMaxSeconds =
        input.delayMaxSeconds ?? KEYWORD_BOMB_DEFAULTS.delayMaxSeconds;
    const muteSeconds = input.muteSeconds ?? KEYWORD_BOMB_DEFAULTS.muteSeconds;
    assertDelayRange(delayMinSeconds, delayMaxSeconds);
    assertMuteSeconds(muteSeconds);

    return {
        groupId,
        keywords,
        delayMinSeconds,
        delayMaxSeconds,
        muteSeconds,
    };
}

/** 群配置的读取与写入；API 与运行时共用。 */
export class KeywordBombStore {
    readonly #db: Kysely<DatabaseSchema>;

    constructor(db: Kysely<DatabaseSchema>) {
        this.#db = db;
    }

    async get(groupId: string): Promise<KeywordBombConfig | undefined> {
        const row = await this.#db
            .selectFrom(TABLE_NAME)
            .selectAll()
            .where("group_id", "=", groupId)
            .executeTakeFirst();

        return row === undefined ? undefined : toConfig(row);
    }

    async upsert(input: KeywordBombConfigInput): Promise<KeywordBombConfig> {
        const config = normalizeInput(input);
        const now = new Date().toISOString();
        await this.#write(config, now);

        const saved = await this.get(config.groupId);
        if (saved === undefined) {
            throw new Error(
                `Failed to read back keyword bomb config for "${config.groupId}".`
            );
        }
        return saved;
    }

    async remove(groupId: string): Promise<boolean> {
        const result = await this.#db
            .deleteFrom(TABLE_NAME)
            .where("group_id", "=", groupId)
            .executeTakeFirst();

        return result.numDeletedRows > 0n;
    }

    async #write(config: NormalizedConfig, now: string): Promise<void> {
        const serializedKeywords = JSON.stringify(config.keywords);
        await this.#db
            .insertInto(TABLE_NAME)
            .values({
                group_id: config.groupId,
                keywords: serializedKeywords,
                delay_min_seconds: config.delayMinSeconds,
                delay_max_seconds: config.delayMaxSeconds,
                mute_seconds: config.muteSeconds,
                created_at: now,
                updated_at: now,
            })
            .onConflict((conflict) =>
                conflict.column("group_id").doUpdateSet({
                    keywords: serializedKeywords,
                    delay_min_seconds: config.delayMinSeconds,
                    delay_max_seconds: config.delayMaxSeconds,
                    mute_seconds: config.muteSeconds,
                    updated_at: now,
                })
            )
            .execute();
    }
}
