/* oxlint-disable no-console, max-statements -- 冒烟脚本集中验证数据层，按主线顺序断言 */

import assert from "node:assert/strict";

import SQLite from "better-sqlite3";
import { Kysely, SqliteDialect } from "kysely";

import type { DatabaseSchema } from "../src/libs/database/schema";
import { SchemaRegistry } from "../src/libs/database/schema";
import {
    GuessWordInUseError,
    GuessWordNotFoundError,
    GuessWordValidationError,
} from "../src/plugins/guess-word/errors";
import {
    GuessWordStore,
    registerGuessWordSchema,
} from "../src/plugins/guess-word/store";

const GROUP_ID = "group-openid";

async function createStore(): Promise<{
    readonly db: Kysely<DatabaseSchema>;
    readonly store: GuessWordStore;
}> {
    const sqlite = new SQLite(":memory:");
    sqlite.pragma("foreign_keys = ON");
    const db = new Kysely<DatabaseSchema>({
        dialect: new SqliteDialect({ database: sqlite }),
    });
    const schemas = new SchemaRegistry(db);
    registerGuessWordSchema(schemas);
    await schemas.migrateToLatest();
    return { db, store: new GuessWordStore(db) };
}

async function main(): Promise<void> {
    const { db, store } = await createStore();

    const attachedTables = await db.introspection.getTables();
    const tables = new Set(attachedTables.map((table) => table.name));
    for (const table of [
        "guess_word_banks",
        "guess_word_bank_words",
        "guess_word_groups",
        "guess_word_group_banks",
        "guess_word_rounds",
        "guess_word_scores",
        "guess_word_members",
    ]) {
        assert.ok(tables.has(table), `missing table ${table}`);
    }

    const bank = await store.createBank({
        name: "  HSK 高频名词  ",
        words: ["一生", "一辈子", "一生", "  ", "上限"],
    });
    assert.equal(bank.name, "HSK 高频名词");
    assert.deepEqual(bank.words, ["一生", "一辈子", "上限"]);
    assert.equal(bank.id.length > 0, true);

    await assert.rejects(
        () => store.createBank({ name: "hsk 高频名词", words: [] }),
        GuessWordValidationError,
        "names must be unique case-insensitively"
    );
    await assert.rejects(
        () => store.createBank({ name: "x", words: ["一".repeat(65)] }),
        GuessWordValidationError,
        "words must be at most 64 characters"
    );
    await assert.rejects(
        () => store.createBank({ name: " ", words: ["一生"] }),
        GuessWordValidationError,
        "bank name must not be empty"
    );

    const summary = await store.listBanks();
    assert.equal(summary.length, 1);
    assert.equal(summary[0].wordCount, 3);
    assert.equal(summary[0].usedByGroups, 0);

    const updated = await store.updateBank(bank.id, {
        name: "HSK 名词",
        words: ["世界", "东北"],
    });
    assert.equal(updated.name, "HSK 名词");
    assert.deepEqual(updated.words, ["世界", "东北"]);
    const afterUpdate = await store.listBanks();
    assert.equal(afterUpdate[0].wordCount, 2);

    const group = await store.ensureGroup(GROUP_ID);
    assert.equal(group.enabled, 0);
    const groupAfterEnsure = await store.getGroup(GROUP_ID);
    assert.equal(groupAfterEnsure?.enabled, 0);

    await store.addGroupBank(GROUP_ID, bank.id);
    assert.deepEqual(await store.getGroupBankIds(GROUP_ID), [bank.id]);
    const afterJoin = await store.listBanks();
    assert.equal(afterJoin[0].usedByGroups, 1);
    await store.setGroupEnabled(GROUP_ID, 1);
    const groupAfterEnable = await store.getGroup(GROUP_ID);
    assert.equal(groupAfterEnable?.enabled, 1);

    await assert.rejects(
        () => store.updateBank(bank.id, { words: [] }),
        GuessWordInUseError,
        "clearing a bank in use must be rejected"
    );
    await assert.rejects(
        () => store.deleteBank(bank.id),
        GuessWordInUseError,
        "deleting a bank in use must be rejected"
    );

    await store.removeGroupBank(GROUP_ID, bank.id);
    assert.deepEqual(await store.getGroupBankIds(GROUP_ID), []);
    const cleared = await store.updateBank(bank.id, { words: [] });
    assert.deepEqual(cleared.words, []);
    assert.equal(await store.deleteBank(bank.id), true);
    await assert.rejects(() => store.getBank(bank.id), GuessWordNotFoundError);

    console.log("guess-word smoke test passed");
}

await main();
