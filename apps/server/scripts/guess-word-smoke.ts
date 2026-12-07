/* oxlint-disable no-console, max-statements, max-lines, max-lines-per-function, no-await-expression-member, no-await-in-loop, no-promise-executor-return, import/max-dependencies -- 冒烟脚本集中验证数据层、游戏、命令与监听，按主线顺序断言；假计时器测试需要顺序等待 */

import assert from "node:assert/strict";

import SQLite from "better-sqlite3";
import { Kysely, SqliteDialect } from "kysely";
import type { Bot, GroupMessageEvent } from "qq-official-bot";

import { createCommandRegistry } from "../src/libs/command";
import type {
    CommandRegistry,
    CommandSession,
} from "../src/libs/command";
import type { DatabaseSchema } from "../src/libs/database/schema";
import { SchemaRegistry } from "../src/libs/database/schema";
import { registerGuessWordCommands } from "../src/plugins/guess-word/commands";
import {
    GuessWordInUseError,
    GuessWordNotFoundError,
    GuessWordValidationError,
} from "../src/plugins/guess-word/errors";
import { DEFAULT_GUESS_WORD_CONFIG, parseGuessWordConfig } from "../src/plugins/guess-word/config";
import { GuessWordBankVectorizer, GUESS_WORD_VECTOR_MODEL_KEY } from "../src/plugins/guess-word/bank-vectorizer";
import { GuessWordGame } from "../src/plugins/guess-word/game";
import { GuessWordHintScheduler } from "../src/plugins/guess-word/hint-scheduler";
import { selectHintWord } from "../src/plugins/guess-word/hint-selection";
import type { GuessWordScorerLike } from "../src/plugins/guess-word/game";
import { attachGuessWordListener } from "../src/plugins/guess-word/listener";
import { hintMessage, leaderboardMarkdown } from "../src/plugins/guess-word/messages";
import { candidateKey, topKContainsText } from "../src/plugins/guess-word/topk";
import {
    GuessWordStore,
    registerGuessWordSchema,
} from "../src/plugins/guess-word/store";

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
    let resolveFn!: () => void;
    const promise = new Promise<void>((resolve) => {
        resolveFn = resolve;
    });
    return { promise, resolve: resolveFn };
}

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
                        : `👀50.0分👀（答案是${wordLength}个字）`
                ),
        });
    },
};

async function testBankVectors(store: GuessWordStore): Promise<void> {
    const bank = await store.createBank({
        name: "向量测试词库",
        words: ["苹果", "香蕉"],
    });
    const modelKey = "test-model";

    assert.equal((await store.listBankWordVectors(bank.id, modelKey)).size, 0);

    await store.insertBankWordVectors(
        bank.id,
        modelKey,
        new Map([
            ["苹果", new Float32Array([0.25, -0.5, 0.75])],
            ["香蕉", new Float32Array([1, 0, 0])],
        ])
    );
    const vectors = await store.listBankWordVectors(bank.id, modelKey);
    assert.equal(vectors.size, 2);
    assert.deepEqual([...(vectors.get("苹果") ?? [])], [0.25, -0.5, 0.75]);
    assert.deepEqual([...(vectors.get("香蕉") ?? [])], [1, 0, 0]);

    await store.insertBankWordVectors(
        bank.id,
        modelKey,
        new Map([["苹果", new Float32Array([0.5, 0.5, 0])]])
    );
    const upserted = await store.listBankWordVectors(bank.id, modelKey);
    assert.deepEqual([...(upserted.get("苹果") ?? [])], [0.5, 0.5, 0]);

    await store.updateBank(bank.id, { words: ["香蕉", "橘子"] });
    const afterUpdate = await store.listBankWordVectors(bank.id, modelKey);
    assert.equal(afterUpdate.size, 1);
    assert.equal(afterUpdate.has("香蕉"), true);
    assert.equal(afterUpdate.has("苹果"), false);
}

async function testBankVectorizer(
    db: Kysely<DatabaseSchema>,
    store: GuessWordStore
): Promise<void> {
    const calls: string[] = [];
    const scorer = {
        embedWords(words: readonly string[]): Promise<Float32Array[]> {
            calls.push(...words);
            return Promise.resolve(
                words.map((word) => new Float32Array([word.length, 1]))
            );
        },
    };
    const vectorizer = new GuessWordBankVectorizer({
        store,
        scorer,
        modelKey: "vector-model",
    });
    const bank = await store.createBank({
        name: "回填词库",
        words: ["甲", "乙"],
    });

    vectorizer.enqueue(bank.id);
    await vectorizer.whenIdle();
    const vectors = await store.listBankWordVectors(
        bank.id,
        "vector-model"
    );
    assert.equal(vectors.size, 2);
    assert.deepEqual([...(vectors.get("甲") ?? [])], [1, 1]);
    assert.deepEqual([...(vectors.get("乙") ?? [])], [1, 1]);
    assert.ok(calls.includes("甲"));

    const callsBefore = calls.length;
    vectorizer.enqueue(bank.id);
    await vectorizer.whenIdle();
    assert.equal(calls.length, callsBefore, "existing vectors are reused");

    const backfillBank = await store.createBank({
        name: "启动回填词库",
        words: ["丙"],
    });
    await vectorizer.initialize();
    await vectorizer.whenIdle();
    const backfilled = await store.listBankWordVectors(
        backfillBank.id,
        "vector-model"
    );
    assert.equal(backfilled.size, 1);
    assert.deepEqual([...(backfilled.get("丙") ?? [])], [1, 1]);

    const started = createDeferred();
    const gate = createDeferred();
    const staleCalls: string[][] = [];
    const staleScorer = {
        async embedWords(words: readonly string[]): Promise<Float32Array[]> {
            staleCalls.push([...words]);
            started.resolve();
            if (staleCalls.length === 1) {
                await gate.promise;
            }
            return words.map((word) => new Float32Array([word.length]));
        },
    };
    const staleVectorizer = new GuessWordBankVectorizer({
        store,
        scorer: staleScorer,
        modelKey: "stale-model",
    });
    const staleBank = await store.createBank({
        name: "过期词库",
        words: ["旧词"],
    });
    staleVectorizer.enqueue(staleBank.id);
    await started.promise;
    await store.updateBank(staleBank.id, { words: ["新词"] });
    await db
        .updateTable("guess_word_banks")
        .set({ updated_at: staleBank.updatedAt })
        .where("id", "=", staleBank.id)
        .execute();
    gate.resolve();
    await staleVectorizer.whenIdle();
    const staleVectors = await store.listBankWordVectors(
        staleBank.id,
        "stale-model"
    );
    assert.equal(staleVectors.has("旧词"), false);
    assert.equal(staleVectors.has("新词"), true);

    const failingVectorizer = new GuessWordBankVectorizer({
        store,
        scorer: {
            embedWords(): Promise<Float32Array[]> {
                return Promise.reject(new Error("embedding failed"));
            },
        },
        modelKey: "failing-model",
    });
    const failingBank = await store.createBank({
        name: "失败词库",
        words: ["丁"],
    });
    failingVectorizer.enqueue(failingBank.id);
    await failingVectorizer.whenIdle();
    assert.equal(
        (await store.listBankWordVectors(failingBank.id, "failing-model"))
            .size,
        0
    );
}

async function testHintsData(store: GuessWordStore): Promise<void> {
    assert.equal(DEFAULT_GUESS_WORD_CONFIG.hintIntervalMinutes, 10);
    assert.equal(DEFAULT_GUESS_WORD_CONFIG.hintGuessAttempts, 5);
    assert.equal(
        parseGuessWordConfig({ hintIntervalMinutes: 1 }).hintIntervalMinutes,
        1
    );
    assert.equal(
        parseGuessWordConfig({ hintGuessAttempts: 3 }).hintGuessAttempts,
        3
    );
    assert.throws(
        () => parseGuessWordConfig({ hintIntervalMinutes: 0 }),
        /hintIntervalMinutes/u
    );
    assert.throws(
        () => parseGuessWordConfig({ hintIntervalMinutes: 1441 }),
        /hintIntervalMinutes/u
    );
    assert.throws(
        () => parseGuessWordConfig({ hintGuessAttempts: 0 }),
        /hintGuessAttempts/u
    );
    assert.throws(
        () => parseGuessWordConfig({ hintGuessAttempts: 101 }),
        /hintGuessAttempts/u
    );

    const first = await store.createBank({
        name: "提示词库甲",
        words: ["苹果", "香蕉"],
    });
    const second = await store.createBank({
        name: "提示词库乙",
        words: ["香蕉", "橘子"],
    });
    await store.insertBankWordVectors(
        first.id,
        "hint-model",
        new Map([
            ["苹果", new Float32Array([1, 0])],
            ["香蕉", new Float32Array([0, 1])],
        ])
    );
    await store.insertBankWordVectors(
        second.id,
        "hint-model",
        new Map([
            ["香蕉", new Float32Array([0, 1])],
            ["橘子", new Float32Array([0.5, 0.5])],
        ])
    );
    await store.addGroupBank(GAME_GROUP_ID, first.id);
    await store.addGroupBank(GAME_GROUP_ID, second.id);
    const group = await store.ensureGroup(GAME_GROUP_ID);
    assert.equal(group.hints_enabled, 1);
    await store.setGroupHintsEnabled(GAME_GROUP_ID, false);
    assert.equal(
        (await store.getGroup(GAME_GROUP_ID))?.hints_enabled,
        0
    );
    await store.setGroupHintsEnabled(GAME_GROUP_ID, true);
    assert.equal(
        (await store.getGroup(GAME_GROUP_ID))?.hints_enabled,
        1
    );

    const hintBank = await store.createBank({
        name: "提示开关词库",
        words: ["提示一", "提示二"],
        isHintBank: true,
    });
    await store.insertBankWordVectors(
        hintBank.id,
        "hint-model",
        new Map([
            ["提示一", new Float32Array([0.2, 0.8])],
            ["提示二", new Float32Array([0.3, 0.7])],
        ])
    );
    const unjoined = await store.createBank({
        name: "未加入普通词库",
        words: ["普通"],
    });
    await store.insertBankWordVectors(
        unjoined.id,
        "hint-model",
        new Map([["普通", new Float32Array([0.1, 0.9])]])
    );

    const vectors = await store.listGroupWordVectors(
        GAME_GROUP_ID,
        "hint-model"
    );
    assert.equal(vectors.size, 3);
    assert.deepEqual([...(vectors.get("苹果") ?? [])], [1, 0]);
    assert.deepEqual([...(vectors.get("香蕉") ?? [])], [0, 1]);
    assert.deepEqual([...(vectors.get("橘子") ?? [])], [0.5, 0.5]);
    assert.equal(vectors.has("无向量词"), false);
    assert.equal(vectors.has("提示一"), false);

    const hintCandidates = await store.listHintCandidateVectors(
        GAME_GROUP_ID,
        "hint-model"
    );
    assert.equal(hintCandidates.size, 5);
    assert.equal(hintCandidates.has("提示一"), true);
    assert.equal(hintCandidates.has("提示二"), true);
    assert.equal(hintCandidates.has("普通"), false);
}

async function testDailyWords(store: GuessWordStore): Promise<void> {
    const groupA = "daily-query-a";
    const groupB = "daily-query-b";
    await store.ensureGroup(groupA);
    await store.ensureGroup(groupB);
    await store.addDailyWord(groupA, "2026-12-04", "日一");
    await store.addDailyWord(groupA, "2026-12-04", "日二");
    await store.addDailyWord(groupA, "2026-12-04", "日一");
    await store.addDailyWord(groupA, "2026-12-05", "日三");
    await store.addDailyWord(groupB, "2026-12-04", "日二");

    const words = await store.listDailyWords(groupA, "2026-12-04");
    assert.deepEqual(words.toSorted(), ["日一", "日二"].toSorted());
    const nextDay = await store.listDailyWords(groupA, "2026-12-05");
    assert.deepEqual(nextDay, ["日三"]);
    const other = await store.listDailyWords(groupB, "2026-12-04");
    assert.deepEqual(other, ["日二"]);
}

async function testDailySelection(store: GuessWordStore): Promise<void> {
    const bank = await store.createBank({
        name: "每日去重游戏库",
        words: ["甲", "乙", "丙"],
    });
    const group = "daily-game-group";
    await store.addGroupBank(group, bank.id);
    let clock = new Date("2026-12-04T10:00:00.000Z");
    const game = new GuessWordGame({
        store,
        scorer: stubScorer,
        now: () => clock,
        randomInt: () => 0,
    });
    const enabled = await game.enable(group);
    assert.equal(enabled.status, "enabled");
    const first = await game.getCurrentRound(group);
    assert.ok(first !== undefined);
    const seen = [first.word];
    for (let index = 0; index < 2; index += 1) {
        await game.skip(group);
        const round = await game.getCurrentRound(group);
        assert.ok(round !== undefined);
        seen.push(round.word);
    }
    assert.equal(new Set(seen).size, 3, "same-day target words must be unique");
    await game.skip(group);
    const fourth = await game.getCurrentRound(group);
    assert.ok(fourth !== undefined);
    assert.ok(seen.includes(fourth.word), "exhausted pool may reuse");

    clock = new Date("2026-12-05T10:00:00.000Z");
    await game.skip(group);
    const nextDay = await game.getCurrentRound(group);
    assert.ok(nextDay !== undefined);

    const otherGroup = "daily-game-other";
    await store.addGroupBank(otherGroup, bank.id);
    const otherEnabled = await game.enable(otherGroup);
    assert.equal(otherEnabled.status, "enabled");
    const otherRound = await game.getCurrentRound(otherGroup);
    assert.ok(otherRound !== undefined);
    assert.equal(otherRound.word, first.word, "different groups do not share daily history");
}

async function testHintBankData(store: GuessWordStore): Promise<void> {
    const normal = await store.createBank({
        name: "提示开关普通库",
        words: ["甲"],
    });
    assert.equal(normal.isHintBank, false);
    const hint = await store.createBank({
        name: "提示开关提示库",
        words: ["乙"],
        isHintBank: true,
    });
    assert.equal(hint.isHintBank, true);
    const off = await store.updateBank(hint.id, { isHintBank: false });
    assert.equal(off.isHintBank, false);
    const list = await store.listBanks();
    assert.equal(
        list.find((bank) => bank.id === hint.id)?.isHintBank,
        false
    );
    assert.equal((await store.getBank(hint.id)).isHintBank, false);
    const on = await store.updateBank(hint.id, { isHintBank: true });
    assert.equal(on.isHintBank, true);
}

function testHintSelection(): void {
    const primary = selectHintWord({
        candidates: [
            { word: "四十五", score: 45 },
            { word: "五十一", score: 51 },
            { word: "六十", score: 60 },
        ],
        top1Score: 50,
        excludedWords: new Set(),
    });
    assert.deepEqual(primary, { word: "六十", score: 60 });

    const floor = selectHintWord({
        candidates: [
            { word: "四十九", score: 49 },
            { word: "五十", score: 50 },
        ],
        top1Score: 20,
        excludedWords: new Set(),
    });
    assert.deepEqual(floor, { word: "五十", score: 50 });

    const downward = selectHintWord({
        candidates: [
            { word: "四十五", score: 45 },
            { word: "五十一", score: 51 },
        ],
        top1Score: 50,
        excludedWords: new Set(),
    });
    assert.deepEqual(downward, { word: "五十一", score: 51 });

    const belowFloor = selectHintWord({
        candidates: [
            { word: "四十", score: 40 },
            { word: "四十五", score: 45 },
        ],
        top1Score: 20,
        excludedWords: new Set(),
    });
    assert.deepEqual(belowFloor, { word: "四十五", score: 45 });

    const overHundred = selectHintWord({
        candidates: [
            { word: "九十七", score: 97 },
            { word: "九十八", score: 98 },
        ],
        top1Score: 99,
        excludedWords: new Set(),
    });
    assert.deepEqual(overHundred, { word: "九十八", score: 98 });

    const excluded = selectHintWord({
        candidates: [
            { word: "六十", score: 60 },
            { word: "七十", score: 70 },
        ],
        top1Score: 50,
        excludedWords: new Set([candidateKey("六十")]),
    });
    assert.deepEqual(excluded, { word: "七十", score: 70 });

    const tie = selectHintWord({
        candidates: [
            { word: "乙", score: 60 },
            { word: "甲", score: 60 },
        ],
        top1Score: 50,
        excludedWords: new Set(),
    });
    assert.deepEqual(tie, { word: "乙", score: 60 });

    assert.equal(
        selectHintWord({
            candidates: [],
            top1Score: 50,
            excludedWords: new Set(),
        }),
        null
    );

    const entries = [
        { text: "乙", score: 60 },
        { text: "甲", score: 50 },
    ];
    const withList = hintMessage(
        { word: "甲", score: 80 },
        entries,
        2,
        true
    );
    assert.match(withList, /80\.0/u);
    assert.match(withList, /本轮相近词 Top2/u);
    const withoutList = hintMessage(
        { word: "甲", score: 30 },
        entries,
        2,
        false
    );
    assert.match(withoutList, /30\.0/u);
    assert.doesNotMatch(withoutList, /本轮相近词/u);
}

function testTopKHelpers(): void {
    assert.equal(candidateKey("  Ａ  B  "), "a b");
    const entries = [
        { text: "苹果", score: 60 },
        { text: "香蕉", score: 50 },
    ];
    assert.equal(topKContainsText(entries, "苹果"), true);
    assert.equal(topKContainsText(entries, " 苹果 "), true);
    assert.equal(topKContainsText(entries, "苹果好吃"), false);
    assert.equal(topKContainsText(entries, "橘子"), false);
}

async function testHintGame(store: GuessWordStore): Promise<void> {
    const bank = await store.createBank({
        name: "提示游戏词库",
        words: ["答案", "甲", "乙", "丙"],
    });
    const groupId = "hint-game-group";
    await store.addGroupBank(groupId, bank.id);
    await store.setGroupEnabled(groupId, true);
    await store.insertBankWordVectors(
        bank.id,
        GUESS_WORD_VECTOR_MODEL_KEY,
        new Map([
            ["答案", new Float32Array([1, 0])],
            ["甲", new Float32Array([0.8, 0.6])],
            ["乙", new Float32Array([0.6, 0.8])],
            ["丙", new Float32Array([0.7, 0.7141428])],
        ])
    );
    const round = await store.createRound({
        id: "hint-round-1",
        groupId,
        bankId: bank.id,
        word: "答案",
        roundNo: 1,
        startedAt: "2026-12-04T10:00:00.000Z",
    });
    const callbacks = {
        full: 0,
        top1: 0,
        discarded: 0,
    };
    const scores = new Map([
        ["乙", 60],
        ["用户", 50],
        ["丙", 70],
    ]);
    const scorer: GuessWordScorerLike = {
        newRound(word) {
            return Promise.resolve({
                word,
                wordLength: [...word].length,
                score: (text: string) =>
                    Promise.resolve(scores.get(text.trim()) ?? 0),
                feedback: () => Promise.resolve(null),
            });
        },
    };
    const game = new GuessWordGame({
        store,
        scorer,
        topK: 2,
        now: () => new Date("2026-12-04T10:00:00.000Z"),
        randomInt: () => 0,
        onTopKFull: () => {
            callbacks.full += 1;
        },
        onTop1Updated: () => {
            callbacks.top1 += 1;
        },
        onRoundDiscarded: () => {
            callbacks.discarded += 1;
        },
    });

    let queryCount = 0;
    const originalList = store.listHintCandidateVectors.bind(store);
    store.listHintCandidateVectors = (bankGroupId, modelKey) => {
        queryCount += 1;
        return originalList(bankGroupId, modelKey);
    };

    await game.feedback(groupId, round.id, "乙");
    await game.feedback(groupId, round.id, "用户");
    assert.equal(callbacks.full, 1);
    assert.equal(callbacks.top1, 0);
    await game.feedback(groupId, round.id, "丙");
    assert.equal(callbacks.top1, 1);

    const topK = await game.getTopK(groupId);
    assert.deepEqual(
        topK?.map((entry) => entry.text),
        ["丙", "乙"]
    );

    const hint = await game.pickHintWord(groupId, round.id, 70, new Set());
    assert.deepEqual(hint, { word: "甲", score: 80 });
    assert.equal(queryCount, 1);
    const secondHint = await game.pickHintWord(
        groupId,
        round.id,
        70,
        new Set()
    );
    assert.deepEqual(secondHint, { word: "甲", score: 80 });
    assert.equal(queryCount, 1, "hint candidates must be computed once");

    const record = await game.recordHintInTopK(
        groupId,
        round.id,
        "甲",
        80
    );
    assert.ok(record !== null);
    assert.equal(record.entered, true);
    assert.equal(record.top1Changed, true);
    assert.deepEqual(
        (await game.getTopK(groupId))?.map((entry) => entry.text),
        ["甲", "丙"]
    );

    const low = await game.recordHintInTopK(
        groupId,
        round.id,
        "乙",
        10
    );
    assert.ok(low !== null);
    assert.equal(low.entered, false);
    assert.equal(low.top1Changed, false);

    const fallbackHint = await game.pickHintWord(
        groupId,
        round.id,
        80,
        new Set()
    );
    assert.deepEqual(fallbackHint, { word: "乙", score: 60 });

    const off = await game.toggleHints(groupId);
    assert.deepEqual(off, { status: "enabled", enabled: false });
    const on = await game.toggleHints(groupId);
    assert.deepEqual(on, { status: "enabled", enabled: true });

    await game.skip(groupId);
    assert.equal(callbacks.discarded, 1);

    const excludedBank = await store.createBank({
        name: "提示排除词库",
        words: ["答案", "甲", "丁"],
    });
    const excludedGroup = "hint-exclusion-group";
    await store.addGroupBank(excludedGroup, excludedBank.id);
    await store.setGroupEnabled(excludedGroup, true);
    await store.insertBankWordVectors(
        excludedBank.id,
        GUESS_WORD_VECTOR_MODEL_KEY,
        new Map([
            ["答案", new Float32Array([1, 0])],
            ["甲", new Float32Array([0.9, 0.43589])],
            ["丁", new Float32Array([0.8, 0.6])],
        ])
    );
    const excludedRound = await store.createRound({
        id: "hint-exclusion-round",
        groupId: excludedGroup,
        bankId: excludedBank.id,
        word: "答案",
        roundNo: 1,
        startedAt: "2026-12-04T10:00:00.000Z",
    });
    scores.set("丁", 50);
    scores.set("用户2", 40);
    await game.feedback(excludedGroup, excludedRound.id, "丁");
    await game.feedback(excludedGroup, excludedRound.id, "用户2");
    const excludedHint = await game.pickHintWord(
        excludedGroup,
        excludedRound.id,
        50,
        new Set()
    );
    assert.deepEqual(excludedHint, { word: "甲", score: 90 });

    const precomputeBank = await store.createBank({
        name: "提示预计算词库",
        words: ["答案", "甲"],
    });
    const precomputeGroup = "hint-precompute-group";
    await store.addGroupBank(precomputeGroup, precomputeBank.id);
    await store.insertBankWordVectors(
        precomputeBank.id,
        GUESS_WORD_VECTOR_MODEL_KEY,
        new Map([
            ["答案", new Float32Array([1, 0])],
            ["甲", new Float32Array([0.8, 0.6])],
        ])
    );
    const beforeEnable = queryCount;
    const enabled = await game.enable(precomputeGroup);
    assert.equal(enabled.status, "enabled");
    assert.equal(queryCount, beforeEnable + 1);
    const precomputeRound = await game.getCurrentRound(precomputeGroup);
    assert.ok(precomputeRound !== undefined);
    await game.pickHintWord(precomputeGroup, precomputeRound.id, 0, new Set());
    assert.equal(queryCount, beforeEnable + 1, "round start precomputes once");

    store.listHintCandidateVectors = originalList;
}

async function testHintBankGame(store: GuessWordStore): Promise<void> {
    const joined = await store.createBank({
        name: "提示并集主词库",
        words: ["答案", "甲"],
    });
    const hintBank = await store.createBank({
        name: "提示并集提示库",
        words: ["提示", "答案提示", "答"],
        isHintBank: true,
    });
    const groupId = "hint-bank-group";
    await store.addGroupBank(groupId, joined.id);
    await store.setGroupEnabled(groupId, true);
    await store.insertBankWordVectors(
        joined.id,
        GUESS_WORD_VECTOR_MODEL_KEY,
        new Map([
            ["答案", new Float32Array([1, 0])],
            ["甲", new Float32Array([0.8, 0.6])],
        ])
    );
    await store.insertBankWordVectors(
        hintBank.id,
        GUESS_WORD_VECTOR_MODEL_KEY,
        new Map([
            ["提示", new Float32Array([0.75, 0.6614378])],
            ["答案提示", new Float32Array([0.73, 0.683374])],
            ["答", new Float32Array([0.74, 0.672607])],
        ])
    );
    const round = await store.createRound({
        id: "hint-bank-round",
        groupId,
        bankId: joined.id,
        word: "答案",
        roundNo: 1,
        startedAt: "2026-12-04T10:00:00.000Z",
    });
    const game = new GuessWordGame({
        store,
        scorer: stubScorer,
        now: () => new Date("2026-12-04T10:00:00.000Z"),
        randomInt: () => 0,
        topK: 2,
    });
    await game.feedback(groupId, round.id, "用户一");
    await game.feedback(groupId, round.id, "用户二");
    const hint = await game.pickHintWord(
        groupId,
        round.id,
        50,
        new Set()
    );
    // "答案提示" contains "答案"; "答" is contained by "答案".
    assert.deepEqual(hint, { word: "提示", score: 75 });
    await store.updateBank(hintBank.id, { isHintBank: false });
}

async function testHintScheduler(): Promise<void> {
    const group = {
        group_id: "hint-scheduler-group",
        enabled: 1,
        hints_enabled: 1,
        created_at: "2026-12-04T10:00:00.000Z",
        updated_at: "2026-12-04T10:00:00.000Z",
    };
    const round = {
        id: "hint-scheduler-round",
        group_id: group.group_id,
        bank_id: "hint-bank",
        word: "答案",
        round_no: 1,
        started_at: "2026-12-04T10:00:00.000Z",
        ended_at: null,
        winner_openid: null,
        winner_name: null,
    };
    let entries = [
        { text: "乙", score: 60 },
        { text: "甲", score: 50 },
    ];
    let hint: { word: string; score: number } | null = {
        word: "甲",
        score: 80,
    };
    let record: {
        entries: typeof entries;
        entered: boolean;
        top1Changed: boolean;
    } = {
        entries: [
            { text: "甲", score: 80 },
            { text: "乙", score: 60 },
        ],
        entered: true,
        top1Changed: true,
    };
    const sent: string[] = [];
    const timers = new Map<
        number,
        { fn: () => void; delay: number }
    >();
    let nextTimerId = 1;
    let cleared = 0;
    const scheduler = new GuessWordHintScheduler({
        bot: {
            sendGroupMessage: (_groupId: string, message: unknown) => {
                sent.push(String(message));
                return Promise.resolve();
            },
        } as never,
        game: {
            topK: 2,
            getGroup: () => Promise.resolve(group),
            getCurrentRound: () => Promise.resolve(round),
            getTopK: () => Promise.resolve(entries),
            pickHintWord: () => Promise.resolve(hint),
            recordHintInTopK: () => {
                ({ entries } = record);
                return Promise.resolve(record);
            },
        } as never,
        intervalMinutes: 10,
        attemptsRequired: 3,
        setTimeoutFn: (fn, delay) => {
            const id = nextTimerId;
            nextTimerId += 1;
            timers.set(id, { fn, delay });
            return id;
        },
        clearTimeoutFn: (handle) => {
            if (timers.delete(handle as number)) {
                cleared += 1;
            }
        },
    });

    const runOneTimer = async (): Promise<void> => {
        const first = timers.entries().next().value;
        assert.ok(first !== undefined);
        const [id, timer] = first;
        timers.delete(id);
        timer.fn();
        for (let index = 0; index < 4; index += 1) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
    };

    scheduler.onTopKFull(group.group_id, round.id);
    for (let index = 0; index < 3; index += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    assert.equal(timers.size, 1);
    assert.equal(timers.values().next().value?.delay, 600_000);

    await runOneTimer();
    assert.equal(sent.length, 1);
    assert.match(sent[0], /甲/u);
    assert.match(sent[0], /80\.0/u);
    assert.match(sent[0], /本轮相近词 Top2/u);
    assert.equal(timers.size, 0, "after a hint wait for guess attempts");

    scheduler.onTop1Updated(group.group_id, round.id);
    for (let index = 0; index < 3; index += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    assert.equal(timers.size, 0, "Top1 update must not bypass attempt gate");

    scheduler.onGuessAttempt(group.group_id);
    scheduler.onGuessAttempt(group.group_id);
    for (let index = 0; index < 3; index += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    assert.equal(timers.size, 0, "less than N attempts do not start timer");
    scheduler.onGuessAttempt(group.group_id);
    for (let index = 0; index < 3; index += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    assert.equal(timers.size, 1, "Nth guess attempt starts timer");

    scheduler.onTop1Updated(group.group_id, round.id);
    for (let index = 0; index < 3; index += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    assert.ok(cleared >= 1);
    assert.equal(timers.size, 1);

    group.hints_enabled = 0;
    scheduler.refresh(group.group_id);
    for (let index = 0; index < 3; index += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    assert.equal(timers.size, 0);
    scheduler.onGuessAttempt(group.group_id);
    for (let index = 0; index < 3; index += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    assert.equal(timers.size, 0, "attempts must not start while hints are off");

    group.hints_enabled = 1;
    hint = null;
    scheduler.onTopKFull(group.group_id, round.id);
    for (let index = 0; index < 3; index += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    await runOneTimer();
    assert.equal(sent.length, 1, "no hint means no message");
    assert.equal(timers.size, 1, "missing candidate still schedules next tick");

    hint = { word: "丙", score: 30 };
    record = {
        entries,
        entered: false,
        top1Changed: false,
    };
    await runOneTimer();
    assert.equal(sent.length, 2);
    assert.match(sent[1], /30\.0/u);
    assert.doesNotMatch(sent[1], /本轮相近词/u);
    assert.equal(timers.size, 0, "no-list hint also waits for guess attempts");
    scheduler.onGuessAttempt(group.group_id);
    scheduler.onGuessAttempt(group.group_id);
    scheduler.onGuessAttempt(group.group_id);
    for (let index = 0; index < 3; index += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    assert.equal(timers.size, 1);

    scheduler.onRoundDiscarded(group.group_id, round.id);
    for (let index = 0; index < 3; index += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    assert.equal(timers.size, 0);
}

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
    const topKHint = await game.feedback(
        GAME_GROUP_ID,
        round1.id,
        "随便说点什么"
    );
    assert.ok(
        topKHint?.startsWith(
            `👀50.0分👀（答案是${[...round1.word].length}个字）`
        )
    );
    assert.match(topKHint, /本轮相近词 Top10/u);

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

async function testTopK(store: GuessWordStore): Promise<void> {
    const scores = new Map<string, number>();
    const scorer: GuessWordScorerLike = {
        newRound(word) {
            return Promise.resolve({
                word,
                wordLength: [...word].length,
                score: (text: string) =>
                    Promise.resolve(scores.get(text.trim()) ?? 0),
                feedback: () => Promise.resolve(null),
            });
        },
    };
    const game = new GuessWordGame({ store, scorer, topK: 3 });
    const group = "topk-group";
    const bank = await store.createBank({
        name: "TopK 词库",
        words: ["苹果"],
    });
    await game.addBank(group, bank.id);
    const round = await game.getCurrentRound(group);
    assert.ok(round !== undefined);

    const feedback = (text: string, scoreValue: number): Promise<string | null> => {
        scores.set(text.trim(), scoreValue);
        return game.feedback(group, round.id, text);
    };

    assert.equal(await feedback("太远", 10), null);
    assert.deepEqual(await game.getTopK(group), []);

    const near1 = await feedback("近一", 35);
    assert.match(near1 ?? "", /🧊35\.0/u);
    assert.match(near1 ?? "", /本轮相近词 Top3/u);
    assert.deepEqual(
        (await game.getTopK(group))?.map((entry) => [entry.text, entry.score]),
        [["近一", 35]]
    );

    await feedback("近二", 25);
    await feedback("近三", 22);
    assert.equal((await game.getTopK(group))?.length, 3);

    const duplicate = await feedback("近一 ", 45);
    assert.equal(duplicate, null);
    assert.equal((await game.getTopK(group))?.length, 3);

    assert.equal(await feedback("不进", 21), null);
    assert.equal((await game.getTopK(group))?.length, 3);

    const middle = await feedback("中一", 45);
    assert.match(middle ?? "", /🧊45\.0/u);
    assert.match(middle ?? "", /本轮相近词 Top3/u);
    assert.deepEqual(
        (await game.getTopK(group))?.map((entry) => entry.score),
        [45, 35, 25]
    );

    await feedback("高1", 80);
    await feedback("高2", 70);
    await feedback("高3", 60);
    const notEnteredHint = await feedback("中二", 45);
    assert.equal(notEnteredHint, null);
    assert.equal(await feedback("低", 35), null);
    const entered = await feedback("入", 65);
    assert.match(entered ?? "", /💡65\.0/u);
    assert.match(entered ?? "", /本轮相近词 Top3/u);

    await game.skip(group);
    assert.deepEqual(await game.getTopK(group), []);

    const minGroup = "topk-min-group";
    const minBank = await store.createBank({
        name: "TopK 最小分",
        words: ["苹果"],
    });
    await game.addBank(minGroup, minBank.id);
    const minRound = await game.getCurrentRound(minGroup);
    assert.ok(minRound !== undefined);
    scores.set("十九", 19);
    assert.equal(await game.feedback(minGroup, minRound.id, "十九"), null);
    assert.deepEqual(await game.getTopK(minGroup), []);
    scores.set("二十", 20);
    const minHint = await game.feedback(minGroup, minRound.id, "二十");
    assert.match(minHint ?? "", /🧊20\.0/u);
    assert.match(minHint ?? "", /本轮相近词 Top3/u);

    const custom = new GuessWordGame({
        store,
        scorer,
        topK: 3,
        thresholds: {
            minTopScore: 10,
            hintScore: 30,
            ideaScore: 70,
            fireScore: 80,
        },
    });
    const customGroup = "topk-custom-group";
    const customBank = await store.createBank({
        name: "TopK 自定义阈值",
        words: ["苹果"],
    });
    await custom.addBank(customGroup, customBank.id);
    const customRound = await custom.getCurrentRound(customGroup);
    assert.ok(customRound !== undefined);
    scores.set("十五", 15);
    const low = await custom.feedback(customGroup, customRound.id, "十五");
    assert.match(low ?? "", /🧊15\.0/u);
    scores.set("七十五", 75);
    const idea = await custom.feedback(customGroup, customRound.id, "七十五");
    assert.match(idea ?? "", /💡75\.0/u);
    scores.set("八十五", 85);
    const fire = await custom.feedback(customGroup, customRound.id, "八十五");
    assert.match(fire ?? "", /🔥85\.0/u);

    assert.deepEqual(parseGuessWordConfig(), DEFAULT_GUESS_WORD_CONFIG);
    assert.deepEqual(
        parseGuessWordConfig({
            topK: 3,
            minTopScore: 10,
            hintScore: 20,
            ideaScore: 30,
            fireScore: 40,
        }),
        {
            topK: 3,
            minTopScore: 10,
            hintScore: 20,
            ideaScore: 30,
            fireScore: 40,
            maxWordsPerBank: 5000,
            hintIntervalMinutes: 10,
            hintGuessAttempts: 5,
        }
    );
    assert.equal(parseGuessWordConfig({ maxWordsPerBank: 0 }).maxWordsPerBank, 0);
    assert.throws(() => parseGuessWordConfig({ maxWordsPerBank: -1 }));
    assert.throws(() =>
        parseGuessWordConfig({
            topK: 3,
            minTopScore: 50,
            hintScore: 40,
        })
    );
    assert.throws(() => parseGuessWordConfig({ topK: 0 }));
}

async function testBankLimits(db: Kysely<DatabaseSchema>): Promise<void> {
    const limited = new GuessWordStore(db, { maxWordsPerBank: 2 });
    await assert.rejects(
        () =>
            limited.createBank({
                name: "超限词库",
                words: ["甲", "乙", "丙"],
            }),
        GuessWordValidationError
    );
    const exact = await limited.createBank({
        name: "恰好两词",
        words: ["甲", "乙"],
    });
    assert.equal(exact.words.length, 2);

    const unlimited = new GuessWordStore(db, { maxWordsPerBank: 0 });
    const unrestricted = await unlimited.createBank({
        name: "无限词库",
        words: ["甲", "乙", "丙"],
    });
    assert.equal(unrestricted.words.length, 3);
}

const COMMAND_GROUP_ID = "command-group-openid";
const LISTENER_GROUP_ID = "listener-group-openid";

type FakeSession = CommandSession & {
    message_type: "group" | "private";
    sub_type: string;
    group_id?: string;
    user_id: string;
    sender: {
        user_id: string;
        user_openid: string;
        user_name: string;
        member_nickname: string;
        permissions: string[];
    };
};

function createFakeSession(options: {
    readonly kind?: "group" | "private";
    readonly subType?: string;
    readonly role?: "owner" | "admin" | "member";
    readonly userId?: string;
}): { readonly session: FakeSession; readonly replies: unknown[] } {
    const replies: unknown[] = [];
    const userId = options.userId ?? "u1";
    return {
        replies,
        session: {
            message_type: options.kind ?? "group",
            sub_type:
                options.subType ??
                (options.kind === "private" ? "friend" : "normal"),
            group_id: COMMAND_GROUP_ID,
            user_id: userId,
            sender: {
                user_id: userId,
                user_openid: userId,
                user_name: "测试群友",
                member_nickname: "测试群友",
                permissions: [options.role ?? "member"],
            },
            reply: (message) => {
                replies.push(message);
            },
        },
    };
}

function replyText(value: unknown): string {
    if (typeof value === "string") {
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => replyText(item)).join("");
    }
    if (value !== null && typeof value === "object") {
        const element = value as {
            type?: string;
            data?: { content?: string; text?: string };
        };
        if (element.type === "markdown") {
            return element.data?.content ?? "";
        }
        if (element.type === "text") {
            return element.data?.text ?? "";
        }
        if (element.type === "reply") {
            return "";
        }
    }
    return JSON.stringify(value);
}

async function testCommands(
    store: GuessWordStore
): Promise<CommandRegistry> {
    const cmd: CommandRegistry = createCommandRegistry({
        caseSensitive: false,
    });
    const game = new GuessWordGame({
        store,
        scorer: stubScorer,
        now: () => new Date("2026-12-04T10:00:00.000Z"),
        randomInt: () => 0,
    });
    const hintRefreshes: string[] = [];
    const hintAttempts: string[] = [];
    registerGuessWordCommands({
        cmd,
        game,
        hints: {
            intervalMinutes: 10,
            refresh: (groupId) => {
                hintRefreshes.push(groupId);
            },
            onGuessAttempt: (groupId) => {
                hintAttempts.push(groupId);
            },
        },
    });
    assert.equal(cmd.match("猜词分数"), undefined);
    assert.equal(cmd.match("猜词字数"), undefined);

    await store.createBank({
        name: "命令词库",
        words: ["苹果", "香蕉", "橘子"],
    });
    const manager = createFakeSession({ role: "owner" });
    const member = createFakeSession({ role: "member" });

    const helpSession = createFakeSession({ role: "member" });
    await cmd.dispatch("猜词", helpSession.session);
    const helpReply = helpSession.replies.at(-1) as {
        type?: string;
        data?: { content?: string };
    };
    assert.equal(helpReply.type, "markdown");
    const helpContent = helpReply.data?.content ?? "";
    assert.match(helpContent, /## 猜词玩法帮助/u);
    for (const command of [
        "/猜词 开启",
        "/猜词 关闭",
        "/猜词 跳过",
        "/猜词 提示",
        "/猜词 词库",
        "/猜词 分数",
        "/猜词 字数",
        "/猜词 topk",
        "/猜词 日榜",
        "/猜词 总榜",
        "/提交猜词",
    ]) {
        assert.ok(
            helpContent.includes(command),
            `help should list ${command}`
        );
    }
    assert.ok(helpContent.includes("@机器人 /提交猜词"));

    const flakyHelp = createFakeSession({ role: "member" });
    flakyHelp.session.reply = (message) => {
        if (typeof message === "object" && message !== null) {
            return Promise.reject(new Error("Markdown is not supported"));
        }
        flakyHelp.replies.push(message);
        return Promise.resolve();
    };
    await cmd.dispatch("猜词", flakyHelp.session);
    const plainHelp = replyText(flakyHelp.replies.at(-1));
    assert.match(plainHelp, /猜词玩法帮助/u);
    assert.match(plainHelp, /\/猜词 分数/u);
    assert.match(plainHelp, /\/猜词 字数/u);
    assert.match(plainHelp, /\/提交猜词/u);
    assert.doesNotMatch(plainHelp, /^## /u);

    await cmd.dispatch("猜词 词库", manager.session);
    assert.match(replyText(manager.replies.at(-1)), /命令词库/u);

    await cmd.dispatch("猜词 开启 命令词库", manager.session);
    assert.match(replyText(manager.replies.at(-1)), /已加入词库/u);
    assert.match(replyText(manager.replies.at(-1)), /参与方式/u);
    assert.ok(await game.getCurrentRound(COMMAND_GROUP_ID));

    await cmd.dispatch("猜词 开启 命令词库", member.session);
    assert.match(replyText(member.replies.at(-1)), /只有群主或管理员/u);

    const roundBeforeSkip = await game.getCurrentRound(COMMAND_GROUP_ID);
    assert.ok(roundBeforeSkip !== undefined);
    await game.feedback(COMMAND_GROUP_ID, roundBeforeSkip.id, "随便聊聊");
    await cmd.dispatch("猜词 topk", member.session);
    assert.match(replyText(member.replies.at(-1)), /Top10/u);
    assert.match(replyText(member.replies.at(-1)), /50\.0/u);
    await cmd.dispatch("猜词 跳过", member.session);
    assert.match(replyText(member.replies.at(-1)), /只有群主或管理员/u);
    await cmd.dispatch("猜词 跳过", manager.session);
    const skipText = replyText(manager.replies.at(-1));
    assert.match(skipText, /已跳过/u);
    assert.ok(skipText.includes(roundBeforeSkip.word));
    assert.match(skipText, /参与方式/u);
    const roundAfterSkip = await game.getCurrentRound(COMMAND_GROUP_ID);
    assert.ok(roundAfterSkip !== undefined);
    assert.notEqual(roundAfterSkip.id, roundBeforeSkip.id);
    await cmd.dispatch("猜词 topk", member.session);
    assert.match(replyText(member.replies.at(-1)), /还没有/u);

    await cmd.dispatch("猜词 分数", member.session);
    assert.equal(replyText(member.replies.at(-1)), "你今天 0 分，累计 0 分。");

    const round = await game.getCurrentRound(COMMAND_GROUP_ID);
    assert.ok(round !== undefined);
    await cmd.dispatch("猜词 字数", member.session);
    assert.match(replyText(member.replies.at(-1)), /本轮词语有/u);

    await cmd.dispatch(`提交猜词 ${round.word}`, member.session);
    assert.ok(hintAttempts.includes(COMMAND_GROUP_ID));
    assert.match(replyText(member.replies.at(-1)), /猜对了/u);
    assert.match(replyText(member.replies.at(-1)), /参与方式/u);

    await cmd.dispatch("猜词 分数", member.session);
    assert.equal(replyText(member.replies.at(-1)), "你今天 1 分，累计 1 分。");

    await cmd.dispatch("提交猜词 完全不对", member.session);
    assert.equal(replyText(member.replies.at(-1)), "没猜中，再试试。");

    await cmd.dispatch("猜词 日榜", member.session);
    assert.match(replyText(member.replies.at(-1)), /测试群友/u);

    const flaky = createFakeSession({ role: "member" });
    flaky.session.reply = (message) => {
        if (typeof message === "object" && message !== null) {
            return Promise.reject(new Error("Markdown is not supported"));
        }
        flaky.replies.push(message);
        return Promise.resolve();
    };
    await cmd.dispatch("猜词 日榜", flaky.session);
    const fallback = replyText(flaky.replies.at(-1));
    assert.match(fallback, /测试群友/u);
    assert.doesNotMatch(fallback, /^## /u);

    const sanitized = leaderboardMarkdown("daily", [
        {
            rank: 1,
            userOpenid: "markdown-user",
            userName: "*坏*名字[#]|>",
            score: 3,
        },
    ]);
    const sanitizedRow = sanitized
        .split("\n")
        .find((line) => line.includes("坏名字"));
    assert.ok(sanitizedRow !== undefined);
    assert.doesNotMatch(sanitizedRow, /[*[\]|>]/u);

    await cmd.dispatch("猜词 开启 不存在的词库", manager.session);
    assert.match(replyText(manager.replies.at(-1)), /没有找到词库/u);

    const atSession = createFakeSession({ subType: "at" });
    await cmd.dispatch("猜词 词库", atSession.session);
    assert.match(replyText(atSession.replies.at(-1)), /请用 \/猜词/u);

    const privateSession = createFakeSession({ kind: "private" });
    await cmd.dispatch("猜词 词库", privateSession.session);
    assert.equal(
        replyText(privateSession.replies.at(-1)),
        "该命令只能在群聊中使用。"
    );

    const quoted = createFakeSession({ role: "member" });
    Object.assign(quoted.session, {
        message_id: "quote-message",
        msg_idx: "REFIDX_QUOTE",
    });
    await cmd.dispatch("猜词 分数", quoted.session);
    const quotedReply = quoted.replies.at(-1);
    assert.ok(Array.isArray(quotedReply));
    const quotedElement = quotedReply[0] as {
        type: string;
        data: { id: string; ref_idx: string };
    };
    assert.equal(quotedElement.type, "reply");
    assert.equal(quotedElement.data.id, "quote-message");
    assert.equal(quotedElement.data.ref_idx, "REFIDX_QUOTE");

    await cmd.dispatch("猜词 提示", member.session);
    assert.equal(
        replyText(member.replies.at(-1)),
        "只有群主或管理员可以操作猜词。"
    );
    assert.equal((await game.getGroup(COMMAND_GROUP_ID))?.hints_enabled, 1);
    await cmd.dispatch("猜词 提示", manager.session);
    assert.equal(replyText(manager.replies.at(-1)), "定时提示已关闭。");
    assert.equal((await game.getGroup(COMMAND_GROUP_ID))?.hints_enabled, 0);
    await cmd.dispatch("猜词 提示", manager.session);
    assert.match(replyText(manager.replies.at(-1)), /定时提示已开启/u);
    assert.match(replyText(manager.replies.at(-1)), /10 分钟/u);
    assert.equal((await game.getGroup(COMMAND_GROUP_ID))?.hints_enabled, 1);
    assert.equal(hintRefreshes.length, 2);
    assert.equal(hintRefreshes[0], COMMAND_GROUP_ID);

    await cmd.dispatch("猜词 关闭", manager.session);
    assert.equal(await game.getCurrentRound(COMMAND_GROUP_ID), undefined);
    return cmd;
}

type FakeGroupEvent = GroupMessageEvent & {
    readonly replies: unknown[];
};

let messageSequence = 0;

function createFakeGroupEvent(text: string, subType = "normal"): FakeGroupEvent {
    messageSequence += 1;
    const replies: unknown[] = [];
    return {
        replies,
        message_type: "group",
        sub_type: subType,
        group_id: LISTENER_GROUP_ID,
        message_id: `message-${messageSequence}`,
        msg_idx: `REFIDX_${messageSequence}`,
        user_id: "u1",
        sender: {
            user_id: "u1",
            user_openid: "u1",
            user_name: "测试群友",
            member_nickname: "测试群友",
            permissions: ["member"],
        },
        message: [{ type: "text", data: { text } }],
        reply: (message: unknown) => {
            replies.push(message);
        },
    } as unknown as FakeGroupEvent;
}

async function testListener(
    store: GuessWordStore,
    cmd: CommandRegistry
): Promise<void> {
    const game = new GuessWordGame({
        store,
        scorer: stubScorer,
        now: () => new Date("2026-12-04T10:00:00.000Z"),
        randomInt: () => 0,
    });
    const bank = await store.createBank({
        name: "监听词库",
        words: ["苹果", "香蕉", "橘子"],
    });
    await game.addBank(LISTENER_GROUP_ID, bank.id);
    const bot = { on: () => null } as unknown as Bot;
    const activities: string[] = [];
    const handler = attachGuessWordListener({
        bot,
        cmd,
        game,
        hints: {
            onGuessAttempt: (groupId) => {
                activities.push(groupId);
            },
        },
    });

    await store.deleteCurrentRound(LISTENER_GROUP_ID);
    const lazyEvent = createFakeGroupEvent("大家好啊");
    await handler(lazyEvent);
    const lazyText = replyText(lazyEvent.replies.at(-1));
    assert.match(lazyText, /新一轮开始/u);
    assert.match(lazyText, /参与方式/u);
    assert.ok(await game.getCurrentRound(LISTENER_GROUP_ID));

    const hintEvent = createFakeGroupEvent("随便说点什么");
    await handler(hintEvent);
    assert.match(replyText(hintEvent.replies.at(-1)), /👀50.0分/u);
    const quotedHint = hintEvent.replies.at(-1);
    assert.ok(Array.isArray(quotedHint));
    const quotedHintElement = quotedHint[0] as {
        type: string;
        data: { id: string; ref_idx: string };
    };
    assert.equal(quotedHintElement.type, "reply");
    assert.equal(quotedHintElement.data.id, hintEvent.message_id);
    assert.equal(quotedHintElement.data.ref_idx, hintEvent.msg_idx);

    await handler(hintEvent);
    assert.equal(
        hintEvent.replies.length,
        1,
        "duplicate message id must be ignored"
    );

    const imageEvent = createFakeGroupEvent("");
    imageEvent.message = [{ type: "image", data: { file_image: "x" } }];
    await handler(imageEvent);
    assert.equal(imageEvent.replies.length, 0);

    const placeholderTextEvent = createFakeGroupEvent(
        "暂不能查看该消息内容"
    );
    await handler(placeholderTextEvent);
    assert.match(replyText(placeholderTextEvent.replies.at(-1)), /👀50.0分/u);

    const unsupportedEvent = createFakeGroupEvent("随便说点什么");
    Object.assign(unsupportedEvent, { content_type: 102 });
    await handler(unsupportedEvent);
    assert.equal(unsupportedEvent.replies.length, 0);

    const atQuery = createFakeGroupEvent("猜词 字数", "at");
    await handler(atQuery);
    assert.equal(atQuery.replies.length, 0, "commands are left to dispatcher");

    const atWrong = createFakeGroupEvent("完全不对", "at");
    await handler(atWrong);
    assert.equal(replyText(atWrong.replies.at(-1)), "没猜中，再试试。");

    const round = await game.getCurrentRound(LISTENER_GROUP_ID);
    assert.ok(round !== undefined);
    const winEvent = createFakeGroupEvent(round.word);
    await handler(winEvent);
    assert.match(replyText(winEvent.replies.at(-1)), /猜对了/u);
    assert.match(replyText(winEvent.replies.at(-1)), /参与方式/u);
    assert.equal(
        (await game.getLeaderboard(LISTENER_GROUP_ID, "total")).length,
        1
    );
    assert.ok(activities.length > 0);
}

async function main(): Promise<void> {
    const { db, store } = await createStore();

    const attachedTables = await db.introspection.getTables();
    const tables = new Set(attachedTables.map((table) => table.name));
    for (const table of [
        "guess_word_banks",
        "guess_word_bank_words",
        "guess_word_bank_vectors",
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
    await testTopK(store);
    await testBankLimits(db);
    await testBankVectors(store);
    await testBankVectorizer(db, store);
    testHintSelection();
    testTopKHelpers();
    await testHintsData(store);
    await testDailyWords(store);
    await testHintBankData(store);
    await testDailySelection(store);
    await testHintBankGame(store);
    await testHintGame(store);
    await testHintScheduler();

    const commandRegistry = await testCommands(store);
    await testListener(store, commandRegistry);

    console.log("guess-word smoke test passed");
}

await main();
