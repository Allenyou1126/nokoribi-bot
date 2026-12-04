/* oxlint-disable no-console, max-statements, max-lines-per-function, no-await-expression-member -- 冒烟脚本集中验证数据层与游戏逻辑，按主线顺序断言 */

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
import { GuessWordGame } from "../src/plugins/guess-word/game";
import type { GuessWordScorerLike } from "../src/plugins/guess-word/game";
import {
    GuessWordStore,
    registerGuessWordSchema,
} from "../src/plugins/guess-word/store";

const GROUP_ID = "group-openid";
const GAME_GROUP_ID = "game-group-openid";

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

const stubScorer: GuessWordScorerLike = {
    newRound(word) {
        const wordLength = [...word].length;
        return Promise.resolve({
            word,
            wordLength,
            score: (text: string) => Promise.resolve(text.trim() === "" ? 0 : 50),
            feedback: (text: string) =>
                Promise.resolve(
                    text.trim() === ""
                        ? null
                        : `💡50.0分💡（答案是${wordLength}个字）`
                ),
        });
    },
};

async function testGame(store: GuessWordStore): Promise<void> {
    let clock = new Date("2026-12-04T10:00:00.000Z");
    const game = new GuessWordGame({
        store,
        scorer: stubScorer,
        now: () => clock,
        randomInt: () => 0,
    });

    assert.equal(
        (await game.guess(GAME_GROUP_ID, "u1", "群友A", "苹果")).status,
        "disabled"
    );
    assert.deepEqual(await game.enable(GAME_GROUP_ID), { status: "no-banks" });

    const bankA = await store.createBank({
        name: "游戏 A",
        words: ["苹果", "香蕉", "橘子"],
    });
    const bankB = await store.createBank({
        name: "游戏 B",
        words: ["猫娘", "苹果"],
    });
    const emptyBank = await store.createBank({
        name: "空词库",
        words: [],
    });

    assert.equal(
        (await game.addBank(GAME_GROUP_ID, emptyBank.id)).status,
        "empty-bank"
    );
    assert.equal((await game.getGroup(GAME_GROUP_ID))?.enabled ?? 0, 0);

    const addedA = await game.addBank(GAME_GROUP_ID, bankA.id);
    assert.equal(addedA.status, "enabled");
    const group = await game.getGroup(GAME_GROUP_ID);
    assert.equal(group?.enabled, 1);
    const round1 = await game.getCurrentRound(GAME_GROUP_ID);
    assert.ok(round1 !== undefined, "adding a bank should start a round");
    assert.equal(
        await game.feedback(GAME_GROUP_ID, round1.id, "随便说点什么"),
        `💡50.0分💡（答案是${[...round1.word].length}个字）`
    );

    const addedB = await game.addBank(GAME_GROUP_ID, bankB.id);
    assert.equal(addedB.status, "enabled");
    const round2 = await game.getCurrentRound(GAME_GROUP_ID);
    assert.ok(round2 !== undefined);
    assert.notEqual(round2.id, round1.id, "adding a bank starts a new round");
    assert.equal(
        await game.feedback(GAME_GROUP_ID, round1.id, "随便说点什么"),
        null,
        "old round feedback must be dropped"
    );

    const removedA = await game.removeBank(GAME_GROUP_ID, bankA.id);
    assert.equal(removedA.status, "removed");
    assert.equal(removedA.disabled, false);
    const round3 = await game.getCurrentRound(GAME_GROUP_ID);
    assert.ok(round3 !== undefined);
    assert.notEqual(round3.id, round2.id, "removing a bank starts a new round");
    const removedB = await game.removeBank(GAME_GROUP_ID, bankB.id);
    assert.equal(removedB.status, "removed");
    assert.equal(removedB.disabled, true);
    assert.equal(await game.getCurrentRound(GAME_GROUP_ID), undefined);
    assert.deepEqual(await game.enable(GAME_GROUP_ID), { status: "no-banks" });

    const reAdded = await game.addBank(GAME_GROUP_ID, bankA.id);
    assert.equal(reAdded.status, "enabled");
    const round4 = await game.getCurrentRound(GAME_GROUP_ID);
    assert.ok(round4 !== undefined);
    const win = await game.guess(
        GAME_GROUP_ID,
        "u1",
        "群友A",
        round4.word
    );
    assert.equal(win.status, "correct");
    assert.equal((await game.getLeaderboard(GAME_GROUP_ID, "total")).length, 1);
    assert.equal(
        (await game.getLeaderboard(GAME_GROUP_ID, "total"))[0].score,
        1
    );

    const round5 = await game.getCurrentRound(GAME_GROUP_ID);
    assert.ok(round5 !== undefined);
    assert.notEqual(round5.id, round4.id);
    assert.equal(
        (await game.guess(GAME_GROUP_ID, "u1", "群友A", round4.word)).status,
        "wrong"
    );

    const [first, second] = await Promise.all([
        game.guess(GAME_GROUP_ID, "u2", "群友B", round5.word),
        game.guess(GAME_GROUP_ID, "u2", "群友B", round5.word),
    ]);
    assert.equal(
        [first.status, second.status].filter((status) => status === "correct")
            .length,
        1,
        "two simultaneous guesses may only settle once"
    );

    const total = await game.getLeaderboard(GAME_GROUP_ID, "total");
    assert.equal(total.length, 2);
    assert.equal(total[0].rank, 1);
    assert.equal(total[1].rank, 1);
    assert.deepEqual(
        await game.getUserScore(GAME_GROUP_ID, "u1"),
        { today: 1, total: 1 }
    );

    clock = new Date("2026-12-05T10:00:00.000Z");
    assert.deepEqual(await game.getLeaderboard(GAME_GROUP_ID, "daily"), []);
    assert.equal((await game.getLeaderboard(GAME_GROUP_ID, "total")).length, 2);
    assert.deepEqual(
        await game.getUserScore(GAME_GROUP_ID, "u1"),
        { today: 0, total: 1 }
    );

    const restarted = new GuessWordGame({
        store,
        scorer: stubScorer,
        now: () => clock,
        randomInt: () => 0,
    });
    assert.ok(await restarted.getCurrentRound(GAME_GROUP_ID));
    assert.equal(
        (await restarted.getLeaderboard(GAME_GROUP_ID, "total")).length,
        2
    );

    const disabled = await game.disable(GAME_GROUP_ID);
    assert.equal(disabled.wasEnabled, true);
    assert.equal(await game.getCurrentRound(GAME_GROUP_ID), undefined);
    assert.equal((await game.getLeaderboard(GAME_GROUP_ID, "total")).length, 2);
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

    await testGame(store);

    console.log("guess-word smoke test passed");
}

await main();
