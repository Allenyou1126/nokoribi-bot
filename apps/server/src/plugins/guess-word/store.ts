/* oxlint-disable max-lines, max-statements, no-await-in-loop -- 数据层集中声明 schema、迁移与 CRUD，分批写入避免 SQLite 变量上限 */

import { randomUUID } from "node:crypto";

import type { Kysely, Transaction } from "kysely";

import type { DatabaseSchema, SchemaRegistry } from "@/libs/database";

import {
    GuessWordInUseError,
    GuessWordNotFoundError,
    GuessWordValidationError,
} from "./errors";
import { GUESS_WORD_LIMITS } from "./types";
import type {
    GuessWordBankDetail,
    GuessWordBankInput,
    GuessWordBankListItem,
    GuessWordBankRow,
    GuessWordBankSummary,
    GuessWordBankUpdate,
    GuessWordBankVectorRow,
    GuessWordBankWordRow,
    GuessWordGroupBankRow,
    GuessWordDailyWordRow,
    GuessWordGroupRow,
    GuessWordLeaderboardEntry,
    GuessWordMemberRow,
    GuessWordRoundRow,
    GuessWordSettleWinInput,
    GuessWordScoreRow,
    GuessWordUserTotals,
    GuessWordWordCandidate,
} from "./types";

const SCHEMA_NAME = "guess-word";
const MIGRATION_NAME = "001_create_guess_word_tables";
const VECTOR_MIGRATION_NAME = "002_create_bank_vectors";
const HINTS_MIGRATION_NAME = "003_add_hints_enabled";
const HINT_BANK_MIGRATION_NAME = "004_add_hint_bank_flag";
const DAILY_WORDS_MIGRATION_NAME = "005_create_daily_words";
const BANKS_TABLE = "guess_word_banks";
const BANK_WORDS_TABLE = "guess_word_bank_words";
const VECTORS_TABLE = "guess_word_bank_vectors";
const GROUPS_TABLE = "guess_word_groups";
const GROUP_BANKS_TABLE = "guess_word_group_banks";
const ROUNDS_TABLE = "guess_word_rounds";
const SCORES_TABLE = "guess_word_scores";
const MEMBERS_TABLE = "guess_word_members";
const DAILY_WORDS_TABLE = "guess_word_daily_words";
const WORD_INSERT_CHUNK = 200;
const VECTOR_INSERT_CHUNK = 100;

declare module "@/libs/database" {
    // oxlint-disable-next-line typescript/consistent-type-definitions -- 声明合并必须使用 interface
    interface DatabaseSchema {
        guess_word_banks: GuessWordBankRow;
        guess_word_bank_words: GuessWordBankWordRow;
        guess_word_bank_vectors: GuessWordBankVectorRow;
        guess_word_groups: GuessWordGroupRow;
        guess_word_group_banks: GuessWordGroupBankRow;
        guess_word_rounds: GuessWordRoundRow;
        guess_word_scores: GuessWordScoreRow;
        guess_word_members: GuessWordMemberRow;
        guess_word_daily_words: GuessWordDailyWordRow;
    }
}

function nowIso(): string {
    return new Date().toISOString();
}

function normalizeBankName(name: string): string {
    const trimmed = name.trim();
    if (trimmed === "") {
        throw new GuessWordValidationError("Bank name must not be empty.");
    }
    if ([...trimmed].length > GUESS_WORD_LIMITS.maxBankNameLength) {
        throw new GuessWordValidationError(
            `Bank name must be at most ${GUESS_WORD_LIMITS.maxBankNameLength} characters.`
        );
    }
    return trimmed;
}

function normalizeWords(
    words: readonly string[],
    maxWordsPerBank: number
): string[] {
    const normalized: string[] = [];
    const seen = new Set<string>();

    for (const raw of words) {
        const word = raw.trim();
        if (word === "") {
            continue;
        }
        if ([...word].length > GUESS_WORD_LIMITS.maxWordLength) {
            throw new GuessWordValidationError(
                `Word must be at most ${GUESS_WORD_LIMITS.maxWordLength} characters.`
            );
        }
        if (seen.has(word)) {
            continue;
        }
        seen.add(word);
        normalized.push(word);
    }

    if (
        maxWordsPerBank > 0 &&
        normalized.length > maxWordsPerBank
    ) {
        throw new GuessWordValidationError(
            `A bank can contain at most ${maxWordsPerBank} words.`
        );
    }
    return normalized;
}

function normalizeGroupId(groupId: string): string {
    const trimmed = groupId.trim();
    if (trimmed === "") {
        throw new GuessWordValidationError("Group id must not be empty.");
    }
    return trimmed;
}

type InsertWordsInput = {
    readonly db: Kysely<DatabaseSchema> | Transaction<DatabaseSchema>;
    readonly bankId: string;
    readonly words: readonly string[];
    readonly createdAt: string;
};

function vectorToBytes(vector: Float32Array): Uint8Array {
    return new Uint8Array(
        vector.buffer.slice(
            vector.byteOffset,
            vector.byteOffset + vector.byteLength
        )
    );
}

function bytesToVector(bytes: Uint8Array): Float32Array {
    const copy = new Uint8Array(bytes);
    if (copy.byteLength % 4 !== 0) {
        throw new Error("Stored guess-word vector has an invalid byte length.");
    }
    return new Float32Array(
        copy.buffer,
        copy.byteOffset,
        copy.byteLength / 4
    );
}

async function insertWords(input: InsertWordsInput): Promise<void> {
    const { db, bankId, words, createdAt } = input;
    for (let index = 0; index < words.length; index += WORD_INSERT_CHUNK) {
        const chunk = words.slice(index, index + WORD_INSERT_CHUNK);
        await db
            .insertInto(BANK_WORDS_TABLE)
            .values(
                chunk.map((word) => ({
                    bank_id: bankId,
                    word,
                    created_at: createdAt,
                }))
            )
            .execute();
    }
}

// oxlint-disable-next-line max-lines-per-function -- 单一迁移集中建表，拆分会打散表关系
async function createTables(db: Kysely<DatabaseSchema>): Promise<void> {
    await db.schema
        .createTable(BANKS_TABLE)
        .ifNotExists()
        .addColumn("id", "text", (column) => column.primaryKey())
        .addColumn("name", "text", (column) => column.notNull().unique())
        .addColumn("created_at", "text", (column) => column.notNull())
        .addColumn("updated_at", "text", (column) => column.notNull())
        .execute();

    await db.schema
        .createTable(BANK_WORDS_TABLE)
        .ifNotExists()
        .addColumn("bank_id", "text", (column) =>
            column
                .notNull()
                .references(`${BANKS_TABLE}.id`)
                .onDelete("cascade")
        )
        .addColumn("word", "text", (column) => column.notNull())
        .addColumn("created_at", "text", (column) => column.notNull())
        .addPrimaryKeyConstraint("guess_word_bank_words_pkey", [
            "bank_id",
            "word",
        ])
        .execute();

    await db.schema
        .createTable(GROUPS_TABLE)
        .ifNotExists()
        .addColumn("group_id", "text", (column) => column.primaryKey())
        .addColumn("enabled", "integer", (column) =>
            column.notNull().defaultTo(0)
        )
        .addColumn("created_at", "text", (column) => column.notNull())
        .addColumn("updated_at", "text", (column) => column.notNull())
        .execute();

    await db.schema
        .createTable(GROUP_BANKS_TABLE)
        .ifNotExists()
        .addColumn("group_id", "text", (column) =>
            column
                .notNull()
                .references(`${GROUPS_TABLE}.group_id`)
                .onDelete("cascade")
        )
        .addColumn("bank_id", "text", (column) =>
            column
                .notNull()
                .references(`${BANKS_TABLE}.id`)
                .onDelete("restrict")
        )
        .addColumn("created_at", "text", (column) => column.notNull())
        .addPrimaryKeyConstraint("guess_word_group_banks_pkey", [
            "group_id",
            "bank_id",
        ])
        .execute();

    await db.schema
        .createTable(ROUNDS_TABLE)
        .ifNotExists()
        .addColumn("id", "text", (column) => column.primaryKey())
        .addColumn("group_id", "text", (column) =>
            column
                .notNull()
                .references(`${GROUPS_TABLE}.group_id`)
                .onDelete("cascade")
        )
        .addColumn("bank_id", "text", (column) =>
            column.references(`${BANKS_TABLE}.id`).onDelete("set null")
        )
        .addColumn("word", "text", (column) => column.notNull())
        .addColumn("round_no", "integer", (column) => column.notNull())
        .addColumn("started_at", "text", (column) => column.notNull())
        .addColumn("ended_at", "text")
        .addColumn("winner_openid", "text")
        .addColumn("winner_name", "text")
        .execute();

    await db.schema
        .createTable(SCORES_TABLE)
        .ifNotExists()
        .addColumn("id", "text", (column) => column.primaryKey())
        .addColumn("group_id", "text", (column) => column.notNull())
        .addColumn("user_openid", "text", (column) => column.notNull())
        .addColumn("user_name", "text", (column) => column.notNull())
        .addColumn("round_id", "text", (column) =>
            column
                .notNull()
                .unique()
                .references(`${ROUNDS_TABLE}.id`)
                .onDelete("cascade")
        )
        .addColumn("score", "integer", (column) =>
            column.notNull().defaultTo(1)
        )
        .addColumn("won_at", "text", (column) => column.notNull())
        .addColumn("won_date", "text", (column) => column.notNull())
        .execute();

    await db.schema
        .createTable(MEMBERS_TABLE)
        .ifNotExists()
        .addColumn("group_id", "text", (column) =>
            column
                .notNull()
                .references(`${GROUPS_TABLE}.group_id`)
                .onDelete("cascade")
        )
        .addColumn("user_openid", "text", (column) => column.notNull())
        .addColumn("user_name", "text", (column) => column.notNull())
        .addColumn("updated_at", "text", (column) => column.notNull())
        .addPrimaryKeyConstraint("guess_word_members_pkey", [
            "group_id",
            "user_openid",
        ])
        .execute();

    await db.schema
        .createIndex("guess_word_bank_words_bank_id_index")
        .ifNotExists()
        .on(BANK_WORDS_TABLE)
        .column("bank_id")
        .execute();
    await db.schema
        .createIndex("guess_word_group_banks_bank_id_index")
        .ifNotExists()
        .on(GROUP_BANKS_TABLE)
        .column("bank_id")
        .execute();
    await db.schema
        .createIndex("guess_word_rounds_group_ended_index")
        .ifNotExists()
        .on(ROUNDS_TABLE)
        .columns(["group_id", "ended_at"])
        .execute();
    await db.schema
        .createIndex("guess_word_rounds_group_started_index")
        .ifNotExists()
        .on(ROUNDS_TABLE)
        .columns(["group_id", "started_at"])
        .execute();
    await db.schema
        .createIndex("guess_word_scores_group_date_index")
        .ifNotExists()
        .on(SCORES_TABLE)
        .columns(["group_id", "won_date"])
        .execute();
    await db.schema
        .createIndex("guess_word_scores_group_user_index")
        .ifNotExists()
        .on(SCORES_TABLE)
        .columns(["group_id", "user_openid"])
        .execute();
}

async function createVectorTable(db: Kysely<DatabaseSchema>): Promise<void> {
    await db.schema
        .createTable(VECTORS_TABLE)
        .ifNotExists()
        .addColumn("bank_id", "text", (column) => column.notNull())
        .addColumn("word", "text", (column) => column.notNull())
        .addColumn("model_key", "text", (column) => column.notNull())
        .addColumn("vector", "blob", (column) => column.notNull())
        .addColumn("created_at", "text", (column) => column.notNull())
        .addPrimaryKeyConstraint("guess_word_bank_vectors_pkey", [
            "bank_id",
            "word",
            "model_key",
        ])
        .addForeignKeyConstraint(
            "guess_word_bank_vectors_bank_word_fk",
            ["bank_id", "word"],
            BANK_WORDS_TABLE,
            ["bank_id", "word"],
            (constraint) => constraint.onDelete("cascade")
        )
        .execute();

    await db.schema
        .createIndex("guess_word_bank_vectors_bank_model_index")
        .ifNotExists()
        .on(VECTORS_TABLE)
        .columns(["bank_id", "model_key"])
        .execute();
}

async function addHintsEnabledColumn(
    db: Kysely<DatabaseSchema>
): Promise<void> {
    await db.schema
        .alterTable(GROUPS_TABLE)
        .addColumn("hints_enabled", "integer", (column) =>
            column.notNull().defaultTo(1)
        )
        .execute();
}

async function addHintBankColumn(
    db: Kysely<DatabaseSchema>
): Promise<void> {
    await db.schema
        .alterTable(BANKS_TABLE)
        .addColumn("is_hint_bank", "integer", (column) =>
            column.notNull().defaultTo(0)
        )
        .execute();
}

async function createDailyWordsTable(
    db: Kysely<DatabaseSchema>
): Promise<void> {
    await db.schema
        .createTable(DAILY_WORDS_TABLE)
        .ifNotExists()
        .addColumn("group_id", "text", (column) =>
            column
                .notNull()
                .references(`${GROUPS_TABLE}.group_id`)
                .onDelete("cascade")
        )
        .addColumn("selected_date", "text", (column) =>
            column.notNull()
        )
        .addColumn("word", "text", (column) => column.notNull())
        .addColumn("created_at", "text", (column) => column.notNull())
        .addPrimaryKeyConstraint("guess_word_daily_words_pkey", [
            "group_id",
            "selected_date",
            "word",
        ])
        .execute();
}

/** 注册 guess-word 的 schema 与迁移。 */
export function registerGuessWordSchema(schemas: SchemaRegistry): void {
    schemas.register({
        name: SCHEMA_NAME,
        migrations: {
            [MIGRATION_NAME]: {
                async up(db) {
                    await createTables(db);
                },
            },
            [VECTOR_MIGRATION_NAME]: {
                async up(db) {
                    await createVectorTable(db);
                },
            },
            [HINTS_MIGRATION_NAME]: {
                async up(db) {
                    await addHintsEnabledColumn(db);
                },
            },
            [HINT_BANK_MIGRATION_NAME]: {
                async up(db) {
                    await addHintBankColumn(db);
                },
            },
            [DAILY_WORDS_MIGRATION_NAME]: {
                async up(db) {
                    await createDailyWordsTable(db);
                },
            },
        },
    });
}

export type GuessWordStoreOptions = {
    /** 每库最多词数；0 表示不限制。 */
    readonly maxWordsPerBank?: number;
};

/** 词库、词表与群-词库关系的存储层。 */
export class GuessWordStore {
    readonly #db: Kysely<DatabaseSchema>;
    readonly #maxWordsPerBank: number;

    constructor(
        db: Kysely<DatabaseSchema>,
        options: GuessWordStoreOptions = {}
    ) {
        this.#db = db;
        this.#maxWordsPerBank =
            options.maxWordsPerBank ?? GUESS_WORD_LIMITS.maxWordsPerBank;
    }

    async listBanks(): Promise<GuessWordBankSummary[]> {
        const [banks, wordCounts, usageCounts] = await Promise.all([
            this.#db.selectFrom(BANKS_TABLE).selectAll().execute(),
            this.#db
                .selectFrom(BANK_WORDS_TABLE)
                .select("bank_id")
                .select((expression) =>
                    expression.fn.countAll<number>().as("count")
                )
                .groupBy("bank_id")
                .execute(),
            this.#db
                .selectFrom(GROUP_BANKS_TABLE)
                .select("bank_id")
                .select((expression) =>
                    expression.fn.countAll<number>().as("count")
                )
                .groupBy("bank_id")
                .execute(),
        ]);

        const words = new Map(
            wordCounts.map((row) => [row.bank_id, Number(row.count)])
        );
        const groups = new Map(
            usageCounts.map((row) => [row.bank_id, Number(row.count)])
        );

        return banks
            .map((bank) => ({
                id: bank.id,
                name: bank.name,
                wordCount: words.get(bank.id) ?? 0,
                usedByGroups: groups.get(bank.id) ?? 0,
                isHintBank: bank.is_hint_bank === 1,
                createdAt: bank.created_at,
                updatedAt: bank.updated_at,
            }))
            .toSorted((left, right) =>
                left.name.localeCompare(right.name, "zh-CN")
            );
    }

    async listBanksForGroup(groupId: string): Promise<GuessWordBankListItem[]> {
        const [banks, joined] = await Promise.all([
            this.listBanks(),
            this.getGroupBankIds(groupId),
        ]);
        const joinedSet = new Set(joined);
        return banks.map((bank) => ({
            id: bank.id,
            name: bank.name,
            wordCount: bank.wordCount,
            usedByGroups: bank.usedByGroups,
            isHintBank: bank.isHintBank,
            createdAt: bank.createdAt,
            updatedAt: bank.updatedAt,
            joined: joinedSet.has(bank.id),
        }));
    }

    async listHintCandidateVectors(
        groupId: string,
        modelKey: string
    ): Promise<Map<string, Float32Array>> {
        const rows = await this.#db
            .selectFrom("guess_word_bank_words as bank_words")
            .innerJoin(
                "guess_word_banks as banks",
                "banks.id",
                "bank_words.bank_id"
            )
            .leftJoin(
                "guess_word_group_banks as group_banks",
                (join) =>
                    join
                        .onRef(
                            "group_banks.bank_id",
                            "=",
                            "bank_words.bank_id"
                        )
                        .on("group_banks.group_id", "=", groupId)
            )
            .innerJoin(
                "guess_word_bank_vectors as vectors",
                (join) =>
                    join
                        .onRef(
                            "vectors.bank_id",
                            "=",
                            "bank_words.bank_id"
                        )
                        .onRef("vectors.word", "=", "bank_words.word")
            )
            .select(["bank_words.word", "vectors.vector"])
            .where((expression) =>
                expression.or([
                    expression("group_banks.group_id", "=", groupId),
                    expression("banks.is_hint_bank", "=", 1),
                ])
            )
            .where("vectors.model_key", "=", modelKey)
            .execute();
        const vectors = new Map<string, Float32Array>();
        for (const row of rows) {
            if (!vectors.has(row.word)) {
                vectors.set(row.word, bytesToVector(row.vector));
            }
        }
        return vectors;
    }

    async listBankWordVectors(
        bankId: string,
        modelKey: string
    ): Promise<Map<string, Float32Array>> {
        const rows = await this.#db
            .selectFrom(VECTORS_TABLE)
            .select(["word", "vector"])
            .where("bank_id", "=", bankId)
            .where("model_key", "=", modelKey)
            .execute();
        const vectors = new Map<string, Float32Array>();
        for (const row of rows) {
            vectors.set(row.word, bytesToVector(row.vector));
        }
        return vectors;
    }

    async insertBankWordVectors(
        bankId: string,
        modelKey: string,
        vectors: ReadonlyMap<string, Float32Array>
    ): Promise<void> {
        if (vectors.size === 0) {
            return;
        }
        const now = nowIso();
        const entries = [...vectors].map(([word, vector]) => ({
            bank_id: bankId,
            word,
            model_key: modelKey,
            vector: vectorToBytes(vector),
            created_at: now,
        }));
        await this.#db.transaction().execute(async (trx) => {
            for (
                let offset = 0;
                offset < entries.length;
                offset += VECTOR_INSERT_CHUNK
            ) {
                const chunk = entries.slice(
                    offset,
                    offset + VECTOR_INSERT_CHUNK
                );
                await trx
                    .deleteFrom(VECTORS_TABLE)
                    .where("bank_id", "=", bankId)
                    .where("model_key", "=", modelKey)
                    .where(
                        "word",
                        "in",
                        chunk.map((entry) => entry.word)
                    )
                    .execute();
                await trx
                    .insertInto(VECTORS_TABLE)
                    .values(chunk)
                    .execute();
            }
        });
    }

    async getBank(bankId: string): Promise<GuessWordBankDetail> {
        const bank = await this.#db
            .selectFrom(BANKS_TABLE)
            .selectAll()
            .where("id", "=", bankId)
            .executeTakeFirst();
        if (bank === undefined) {
            throw new GuessWordNotFoundError(`Bank "${bankId}" not found.`);
        }

        const words = await this.#db
            .selectFrom(BANK_WORDS_TABLE)
            .select("word")
            .where("bank_id", "=", bankId)
            .orderBy("word", "asc")
            .execute();

        return {
            id: bank.id,
            name: bank.name,
            words: words.map((row) => row.word),
            isHintBank: bank.is_hint_bank === 1,
            createdAt: bank.created_at,
            updatedAt: bank.updated_at,
        };
    }

    async createBank(input: GuessWordBankInput): Promise<GuessWordBankDetail> {
        const name = normalizeBankName(input.name);
        const words = normalizeWords(
            input.words,
            this.#maxWordsPerBank
        );
        await this.#assertNameAvailable(name);

        const id = randomUUID();
        const now = nowIso();
        await this.#db.transaction().execute(async (trx) => {
            await trx
                .insertInto(BANKS_TABLE)
                .values({
                    id,
                    name,
                    is_hint_bank: input.isHintBank === true ? 1 : 0,
                    created_at: now,
                    updated_at: now,
                })
                .execute();
            await insertWords({
                db: trx,
                bankId: id,
                words,
                createdAt: now,
            });
        });

        return this.getBank(id);
    }

    async updateBank(
        bankId: string,
        input: GuessWordBankUpdate
    ): Promise<GuessWordBankDetail> {
        const existing = await this.#db
            .selectFrom(BANKS_TABLE)
            .selectAll()
            .where("id", "=", bankId)
            .executeTakeFirst();
        if (existing === undefined) {
            throw new GuessWordNotFoundError(`Bank "${bankId}" not found.`);
        }

        const name =
            input.name === undefined
                ? existing.name
                : normalizeBankName(input.name);
        if (name !== existing.name) {
            await this.#assertNameAvailable(name, bankId);
        }

        const words =
            input.words === undefined
                ? undefined
                : normalizeWords(input.words, this.#maxWordsPerBank);
        if (words?.length === 0) {
            const used = await this.countGroupsUsingBank(bankId);
            if (used > 0) {
                throw new GuessWordInUseError(
                    "Cannot empty a bank that is still joined by groups."
                );
            }
        }

        const nextHintBank =
            input.isHintBank === undefined
                ? existing.is_hint_bank
                : Number(input.isHintBank);
        const now = nowIso();
        await this.#db.transaction().execute(async (trx) => {
            await trx
                .updateTable(BANKS_TABLE)
                .set({
                    name,
                    is_hint_bank: nextHintBank,
                    updated_at: now,
                })
                .where("id", "=", bankId)
                .execute();
            if (words !== undefined) {
                const currentRows = await trx
                    .selectFrom(BANK_WORDS_TABLE)
                    .select("word")
                    .where("bank_id", "=", bankId)
                    .execute();
                const currentWords = new Set(
                    currentRows.map((row) => row.word)
                );
                const nextWords = new Set(words);
                const removed = [...currentWords].filter(
                    (word) => !nextWords.has(word)
                );
                for (
                    let offset = 0;
                    offset < removed.length;
                    offset += WORD_INSERT_CHUNK
                ) {
                    await trx
                        .deleteFrom(BANK_WORDS_TABLE)
                        .where("bank_id", "=", bankId)
                        .where(
                            "word",
                            "in",
                            removed.slice(
                                offset,
                                offset + WORD_INSERT_CHUNK
                            )
                        )
                        .execute();
                }
                const added = words.filter(
                    (word) => !currentWords.has(word)
                );
                await insertWords({
                    db: trx,
                    bankId,
                    words: added,
                    createdAt: now,
                });
            }
        });

        return this.getBank(bankId);
    }

    async deleteBank(bankId: string): Promise<boolean> {
        const existing = await this.#db
            .selectFrom(BANKS_TABLE)
            .select("id")
            .where("id", "=", bankId)
            .executeTakeFirst();
        if (existing === undefined) {
            return false;
        }

        const used = await this.countGroupsUsingBank(bankId);
        if (used > 0) {
            throw new GuessWordInUseError(
                "Cannot delete a bank that is still joined by groups."
            );
        }

        await this.#db
            .deleteFrom(BANKS_TABLE)
            .where("id", "=", bankId)
            .execute();
        return true;
    }

    async countGroupsUsingBank(bankId: string): Promise<number> {
        const row = await this.#db
            .selectFrom(GROUP_BANKS_TABLE)
            .select((expression) => expression.fn.countAll<number>().as("count"))
            .where("bank_id", "=", bankId)
            .executeTakeFirstOrThrow();
        return Number(row.count);
    }

    getGroup(groupId: string): Promise<GuessWordGroupRow | undefined> {
        return this.#db
            .selectFrom(GROUPS_TABLE)
            .selectAll()
            .where("group_id", "=", groupId)
            .executeTakeFirst();
    }

    async ensureGroup(groupId: string): Promise<GuessWordGroupRow> {
        const id = normalizeGroupId(groupId);
        const now = nowIso();
        await this.#db
            .insertInto(GROUPS_TABLE)
            .values({
                group_id: id,
                enabled: 0,
                hints_enabled: 1,
                created_at: now,
                updated_at: now,
            })
            .onConflict((conflict) => conflict.column("group_id").doNothing())
            .execute();

        const group = await this.getGroup(id);
        if (group === undefined) {
            throw new GuessWordNotFoundError(`Group "${id}" not found.`);
        }
        return group;
    }

    async setGroupEnabled(groupId: string, enabled: boolean): Promise<void> {
        await this.ensureGroup(groupId);
        await this.#db
            .updateTable(GROUPS_TABLE)
            .set({ enabled: enabled ? 1 : 0, updated_at: nowIso() })
            .where("group_id", "=", groupId)
            .execute();
    }

    async setGroupHintsEnabled(
        groupId: string,
        enabled: boolean
    ): Promise<void> {
        await this.ensureGroup(groupId);
        await this.#db
            .updateTable(GROUPS_TABLE)
            .set({
                hints_enabled: enabled ? 1 : 0,
                updated_at: nowIso(),
            })
            .where("group_id", "=", groupId)
            .execute();
    }

    async listGroupWordVectors(
        groupId: string,
        modelKey: string
    ): Promise<Map<string, Float32Array>> {
        const rows = await this.#db
            .selectFrom("guess_word_group_banks as group_banks")
            .innerJoin(
                "guess_word_bank_words as bank_words",
                "bank_words.bank_id",
                "group_banks.bank_id"
            )
            .innerJoin(
                "guess_word_bank_vectors as vectors",
                (join) =>
                    join
                        .onRef(
                            "vectors.bank_id",
                            "=",
                            "bank_words.bank_id"
                        )
                        .onRef("vectors.word", "=", "bank_words.word")
            )
            .select(["bank_words.word", "vectors.vector"])
            .where("group_banks.group_id", "=", groupId)
            .where("vectors.model_key", "=", modelKey)
            .execute();
        const vectors = new Map<string, Float32Array>();
        for (const row of rows) {
            if (!vectors.has(row.word)) {
                vectors.set(row.word, bytesToVector(row.vector));
            }
        }
        return vectors;
    }

    async getGroupBankIds(groupId: string): Promise<string[]> {
        const rows = await this.#db
            .selectFrom(GROUP_BANKS_TABLE)
            .select("bank_id")
            .where("group_id", "=", groupId)
            .orderBy("created_at", "asc")
            .orderBy("bank_id", "asc")
            .execute();
        return rows.map((row) => row.bank_id);
    }

    async addGroupBank(groupId: string, bankId: string): Promise<void> {
        const bank = await this.#db
            .selectFrom(BANKS_TABLE)
            .select("id")
            .where("id", "=", bankId)
            .executeTakeFirst();
        if (bank === undefined) {
            throw new GuessWordNotFoundError(`Bank "${bankId}" not found.`);
        }

        await this.ensureGroup(groupId);
        await this.#db
            .insertInto(GROUP_BANKS_TABLE)
            .values({
                group_id: groupId,
                bank_id: bankId,
                created_at: nowIso(),
            })
            .onConflict((conflict) =>
                conflict.columns(["group_id", "bank_id"]).doNothing()
            )
            .execute();
    }

    async removeGroupBank(groupId: string, bankId: string): Promise<void> {
        await this.#db
            .deleteFrom(GROUP_BANKS_TABLE)
            .where("group_id", "=", groupId)
            .where("bank_id", "=", bankId)
            .execute();
    }

    getCurrentRound(
        groupId: string
    ): Promise<GuessWordRoundRow | undefined> {
        return this.#db
            .selectFrom(ROUNDS_TABLE)
            .selectAll()
            .where("group_id", "=", groupId)
            .where("ended_at", "is", null)
            .orderBy("started_at", "desc")
            .executeTakeFirst();
    }

    getRound(roundId: string): Promise<GuessWordRoundRow | undefined> {
        return this.#db
            .selectFrom(ROUNDS_TABLE)
            .selectAll()
            .where("id", "=", roundId)
            .executeTakeFirst();
    }

    async deleteCurrentRound(groupId: string): Promise<number> {
        const result = await this.#db
            .deleteFrom(ROUNDS_TABLE)
            .where("group_id", "=", groupId)
            .where("ended_at", "is", null)
            .executeTakeFirst();
        return Number(result.numDeletedRows);
    }

    async listRecentWords(
        groupId: string,
        limit: number
    ): Promise<string[]> {
        const rows = await this.#db
            .selectFrom(ROUNDS_TABLE)
            .select("word")
            .where("group_id", "=", groupId)
            .orderBy("started_at", "desc")
            .limit(limit)
            .execute();
        return rows.map((row) => row.word);
    }

    async addDailyWord(
        groupId: string,
        selectedDate: string,
        word: string
    ): Promise<void> {
        await this.ensureGroup(groupId);
        await this.#db
            .insertInto(DAILY_WORDS_TABLE)
            .values({
                group_id: groupId,
                selected_date: selectedDate,
                word,
                created_at: nowIso(),
            })
            .onConflict((conflict) =>
                conflict
                    .columns(["group_id", "selected_date", "word"])
                    .doNothing()
            )
            .execute();
    }

    async listDailyWords(
        groupId: string,
        selectedDate: string
    ): Promise<string[]> {
        const rows = await this.#db
            .selectFrom(DAILY_WORDS_TABLE)
            .select("word")
            .where("group_id", "=", groupId)
            .where("selected_date", "=", selectedDate)
            .execute();
        return [...new Set(rows.map((row) => row.word))];
    }

    async listGroupWords(groupId: string): Promise<GuessWordWordCandidate[]> {
        const rows = await this.#db
            .selectFrom("guess_word_group_banks as group_banks")
            .innerJoin(
                "guess_word_bank_words as bank_words",
                "bank_words.bank_id",
                "group_banks.bank_id"
            )
            .select(["bank_words.word", "bank_words.bank_id"])
            .where("group_banks.group_id", "=", groupId)
            .orderBy("bank_words.bank_id", "asc")
            .orderBy("bank_words.word", "asc")
            .execute();

        const seen = new Set<string>();
        const candidates: GuessWordWordCandidate[] = [];
        for (const row of rows) {
            if (seen.has(row.word)) {
                continue;
            }
            seen.add(row.word);
            candidates.push({ word: row.word, bankId: row.bank_id });
        }
        return candidates;
    }

    async nextRoundNumber(groupId: string): Promise<number> {
        const row = await this.#db
            .selectFrom(ROUNDS_TABLE)
            .select("round_no")
            .where("group_id", "=", groupId)
            .orderBy("round_no", "desc")
            .executeTakeFirst();
        return (row?.round_no ?? 0) + 1;
    }

    async createRound(input: {
        readonly id: string;
        readonly groupId: string;
        readonly bankId: string;
        readonly word: string;
        readonly roundNo: number;
        readonly startedAt: string;
    }): Promise<GuessWordRoundRow> {
        await this.#db
            .insertInto(ROUNDS_TABLE)
            .values({
                id: input.id,
                group_id: input.groupId,
                bank_id: input.bankId,
                word: input.word,
                round_no: input.roundNo,
                started_at: input.startedAt,
                ended_at: null,
                winner_openid: null,
                winner_name: null,
            })
            .execute();
        const round = await this.getRound(input.id);
        if (round === undefined) {
            throw new GuessWordNotFoundError(
                `Round "${input.id}" was not created.`
            );
        }
        return round;
    }

    settleWin(input: GuessWordSettleWinInput): Promise<boolean> {
        return this.#db.transaction().execute(async (trx) => {
            const update = await trx
                .updateTable(ROUNDS_TABLE)
                .set({
                    ended_at: input.wonAt,
                    winner_openid: input.userOpenid,
                    winner_name: input.userName,
                })
                .where("id", "=", input.roundId)
                .where("ended_at", "is", null)
                .executeTakeFirst();
            if (Number(update.numUpdatedRows) === 0) {
                return false;
            }

            await trx
                .insertInto(SCORES_TABLE)
                .values({
                    id: randomUUID(),
                    group_id: input.groupId,
                    user_openid: input.userOpenid,
                    user_name: input.userName,
                    round_id: input.roundId,
                    score: 1,
                    won_at: input.wonAt,
                    won_date: input.wonDate,
                })
                .execute();
            await trx
                .insertInto(MEMBERS_TABLE)
                .values({
                    group_id: input.groupId,
                    user_openid: input.userOpenid,
                    user_name: input.userName,
                    updated_at: input.wonAt,
                })
                .onConflict((conflict) =>
                    conflict
                        .columns(["group_id", "user_openid"])
                        .doUpdateSet({
                            user_name: input.userName,
                            updated_at: input.wonAt,
                        })
                )
                .execute();

            // oxlint-disable-next-line prefer-ternary -- 两个分支都包含事务写入
            if (input.nextRound === undefined) {
                await trx
                    .updateTable(GROUPS_TABLE)
                    .set({ enabled: 0, updated_at: input.wonAt })
                    .where("group_id", "=", input.groupId)
                    .execute();
            } else {
                await trx
                    .insertInto(ROUNDS_TABLE)
                    .values({
                        id: input.nextRound.id,
                        group_id: input.groupId,
                        bank_id: input.nextRound.bankId,
                        word: input.nextRound.word,
                        round_no: input.nextRound.roundNo,
                        started_at: input.nextRound.startedAt,
                        ended_at: null,
                        winner_openid: null,
                        winner_name: null,
                    })
                    .execute();
            }
            return true;
        });
    }

    async getLeaderboard(
        groupId: string,
        date?: string
    ): Promise<GuessWordLeaderboardEntry[]> {
        const scoresQuery = this.#db
            .selectFrom(SCORES_TABLE)
            .selectAll()
            .where("group_id", "=", groupId);
        const [scores, members] = await Promise.all([
            date === undefined
                ? scoresQuery.execute()
                : scoresQuery.where("won_date", "=", date).execute(),
            this.#db
                .selectFrom(MEMBERS_TABLE)
                .select(["user_openid", "user_name"])
                .where("group_id", "=", groupId)
                .execute(),
        ]);
        const memberNames = new Map(
            members.map((member) => [member.user_openid, member.user_name])
        );
        const totals = new Map<
            string,
            { score: number; userName: string; latest: string }
        >();
        for (const row of scores) {
            const current = totals.get(row.user_openid);
            const userName =
                memberNames.get(row.user_openid) ?? row.user_name;
            if (current === undefined) {
                totals.set(row.user_openid, {
                    score: row.score,
                    userName,
                    latest: row.won_at,
                });
                continue;
            }
            current.score += row.score;
            if (row.won_at > current.latest) {
                current.latest = row.won_at;
                current.userName = userName;
            }
        }

        const sorted = [...totals.entries()]
            .map(([userOpenid, value]) => ({
                userOpenid,
                userName: value.userName,
                score: value.score,
            }))
            .toSorted(
                (left, right) =>
                    right.score - left.score ||
                    left.userName.localeCompare(right.userName, "zh-CN")
            );

        let rank = 0;
        let previousScore = Number.NaN;
        return sorted.map((entry, index) => {
            if (entry.score !== previousScore) {
                rank = index + 1;
                previousScore = entry.score;
            }
            return {
                userOpenid: entry.userOpenid,
                userName: entry.userName,
                score: entry.score,
                rank,
            };
        });
    }

    async getUserTotals(
        groupId: string,
        userOpenid: string,
        date: string
    ): Promise<GuessWordUserTotals> {
        const rows = await this.#db
            .selectFrom(SCORES_TABLE)
            .select(["score", "won_date"])
            .where("group_id", "=", groupId)
            .where("user_openid", "=", userOpenid)
            .execute();
        let today = 0;
        let total = 0;
        for (const row of rows) {
            total += row.score;
            if (row.won_date === date) {
                today += row.score;
            }
        }
        return { today, total };
    }

    async #assertNameAvailable(
        name: string,
        exceptBankId?: string
    ): Promise<void> {
        const rows = await this.#db
            .selectFrom(BANKS_TABLE)
            .select(["id", "name"])
            .execute();
        const key = name.toLocaleLowerCase();
        const conflict = rows.find(
            (row) =>
                row.id !== exceptBankId &&
                row.name.trim().toLocaleLowerCase() === key
        );
        if (conflict !== undefined) {
            throw new GuessWordValidationError(
                `A bank named "${name}" already exists.`
            );
        }
    }
}
