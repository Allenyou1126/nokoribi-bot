/* oxlint-disable max-lines, no-await-in-loop -- 数据层集中声明 schema、迁移与 CRUD，分批写入避免 SQLite 变量上限 */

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
    GuessWordBankWordRow,
    GuessWordGroupBankRow,
    GuessWordGroupRow,
    GuessWordMemberRow,
    GuessWordRoundRow,
    GuessWordScoreRow,
} from "./types";

const SCHEMA_NAME = "guess-word";
const MIGRATION_NAME = "001_create_guess_word_tables";
const BANKS_TABLE = "guess_word_banks";
const BANK_WORDS_TABLE = "guess_word_bank_words";
const GROUPS_TABLE = "guess_word_groups";
const GROUP_BANKS_TABLE = "guess_word_group_banks";
const ROUNDS_TABLE = "guess_word_rounds";
const SCORES_TABLE = "guess_word_scores";
const MEMBERS_TABLE = "guess_word_members";
const WORD_INSERT_CHUNK = 200;

declare module "@/libs/database" {
    // oxlint-disable-next-line typescript/consistent-type-definitions -- 声明合并必须使用 interface
    interface DatabaseSchema {
        guess_word_banks: GuessWordBankRow;
        guess_word_bank_words: GuessWordBankWordRow;
        guess_word_groups: GuessWordGroupRow;
        guess_word_group_banks: GuessWordGroupBankRow;
        guess_word_rounds: GuessWordRoundRow;
        guess_word_scores: GuessWordScoreRow;
        guess_word_members: GuessWordMemberRow;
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

function normalizeWords(words: readonly string[]): string[] {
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

    if (normalized.length > GUESS_WORD_LIMITS.maxWordsPerBank) {
        throw new GuessWordValidationError(
            `A bank can contain at most ${GUESS_WORD_LIMITS.maxWordsPerBank} words.`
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
        },
    });
}

/** 词库、词表与群-词库关系的存储层。 */
export class GuessWordStore {
    readonly #db: Kysely<DatabaseSchema>;

    constructor(db: Kysely<DatabaseSchema>) {
        this.#db = db;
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
            createdAt: bank.createdAt,
            updatedAt: bank.updatedAt,
            joined: joinedSet.has(bank.id),
        }));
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
            createdAt: bank.created_at,
            updatedAt: bank.updated_at,
        };
    }

    async createBank(input: GuessWordBankInput): Promise<GuessWordBankDetail> {
        const name = normalizeBankName(input.name);
        const words = normalizeWords(input.words);
        await this.#assertNameAvailable(name);

        const id = randomUUID();
        const now = nowIso();
        await this.#db.transaction().execute(async (trx) => {
            await trx
                .insertInto(BANKS_TABLE)
                .values({
                    id,
                    name,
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
            input.words === undefined ? undefined : normalizeWords(input.words);
        if (words?.length === 0) {
            const used = await this.countGroupsUsingBank(bankId);
            if (used > 0) {
                throw new GuessWordInUseError(
                    "Cannot empty a bank that is still joined by groups."
                );
            }
        }

        const now = nowIso();
        await this.#db.transaction().execute(async (trx) => {
            await trx
                .updateTable(BANKS_TABLE)
                .set({ name, updated_at: now })
                .where("id", "=", bankId)
                .execute();
            if (words !== undefined) {
                await trx
                    .deleteFrom(BANK_WORDS_TABLE)
                    .where("bank_id", "=", bankId)
                    .execute();
                await insertWords({
                    db: trx,
                    bankId,
                    words,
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
