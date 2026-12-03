/* oxlint-disable no-console, eslint/max-statements -- 冒烟脚本集中验证猜词命令的游戏逻辑、消息与命令分支 */

import assert from "node:assert/strict";

import SQLite from "better-sqlite3";
import { Kysely, SqliteDialect } from "kysely";

import type { DatabaseSchema } from "../src/libs/database/schema";
import { SchemaRegistry } from "../src/libs/database/schema";
import { KeywordBombGame } from "../src/plugins/keyword-bomb/game";
import {
    buildCorrectMarkdown,
    buildPlainRules,
    buildRulesMarkdown,
    buildSubmitAnswerButton,
} from "../src/plugins/keyword-bomb/messages";
import {
    KeywordBombStore,
    registerKeywordBombSchema,
} from "../src/plugins/keyword-bomb/store";

const GROUP_ID = "group-openid";

type MuteCall = {
    readonly groupId: string;
    readonly memberOpenid: string;
    readonly seconds: number;
};

async function createStore(): Promise<{
    readonly db: Kysely<DatabaseSchema>;
    readonly store: KeywordBombStore;
}> {
    const sqlite = new SQLite(":memory:");
    const db = new Kysely<DatabaseSchema>({
        dialect: new SqliteDialect({ database: sqlite }),
    });
    const schemas = new SchemaRegistry(db);
    registerKeywordBombSchema(schemas);
    await schemas.migrateToLatest();
    return { db, store: new KeywordBombStore(db) };
}

async function seedConfig(store: KeywordBombStore): Promise<void> {
    await store.upsert({
        groupId: GROUP_ID,
        keywords: ["炸弹", "秘密"],
        delayMinSeconds: 5,
        delayMaxSeconds: 15,
        muteSeconds: 600,
    });
}

function testMessages(): void {
    const rulesConfig = {
        delayMinSeconds: 3,
        delayMaxSeconds: 8,
        muteSeconds: 120,
    };
    const rules = buildRulesMarkdown(rulesConfig);
    assert.ok(rules.includes("3–8 秒"), "rules must use the configured delay");
    assert.ok(
        rules.includes("120 秒（2 分钟）"),
        "rules must use the configured mute duration"
    );
    assert.ok(
        rules.includes("随机等待") && rules.includes("延迟"),
        "rules must describe the delayed mute"
    );
    assert.ok(
        rules.includes("/keyword-bomb-answer"),
        "rules must show the answer command"
    );
    assert.ok(
        !rules.includes("5–15 秒") && !rules.includes("600 秒"),
        "rules must not use default values"
    );

    const plainRules = buildPlainRules(rulesConfig);
    assert.ok(plainRules.includes("3–8 秒"));
    assert.ok(plainRules.includes("120 秒（2 分钟）"));
    assert.ok(plainRules.includes("/keyword-bomb-answer"));
    assert.ok(!plainRules.includes("**"), "plain fallback must not use bold");

    const correct = buildCorrectMarkdown("秘密");
    assert.ok(correct.includes("秘密"));
    assert.ok(correct.includes("关闭"));

    const button = buildSubmitAnswerButton();
    assert.equal(button.type, "button");
    const action = button.data.action as Record<string, unknown>;
    assert.equal(action.type, 2);
    assert.deepEqual(action.permission, { type: 2 });
    assert.equal(action.data, "/keyword-bomb-answer ");
    assert.equal(action.enter, false);
}

async function testGame(store: KeywordBombStore): Promise<void> {
    const muteCalls: MuteCall[] = [];
    const cancelCalls: string[] = [];
    const game = new KeywordBombGame({
        store,
        cancelGroup: (groupId) => {
            cancelCalls.push(groupId);
        },
        muteMember: (groupId, memberOpenid, seconds) => {
            muteCalls.push({ groupId, memberOpenid, seconds });
            return Promise.resolve();
        },
    });

    assert.deepEqual(await game.start(GROUP_ID), {
        status: "not-configured",
    });

    await seedConfig(store);

    const started = await game.start(GROUP_ID);
    assert.equal(started.status, "ready");
    if (started.status === "ready") {
        assert.deepEqual(started.config.keywords, ["炸弹", "秘密"]);
        assert.equal(started.config.delayMinSeconds, 5);
        assert.equal(started.config.delayMaxSeconds, 15);
        assert.equal(started.config.muteSeconds, 600);
    }
    assert.deepEqual(await game.start(GROUP_ID), {
        status: "already-running",
    });

    game.resetAnnouncement(GROUP_ID);
    const restarted = await game.start(GROUP_ID);
    assert.equal(restarted.status, "ready");

    assert.deepEqual(
        await game.answer({
            groupId: GROUP_ID,
            memberOpenid: "member-1",
            guess: "   ",
            isManager: false,
        }),
        { status: "empty-guess" }
    );

    const wrong = await game.answer({
        groupId: GROUP_ID,
        memberOpenid: "member-1",
        guess: "错误答案",
        isManager: false,
    });
    assert.deepEqual(wrong, { status: "wrong", muted: true });
    assert.deepEqual(muteCalls, [
        { groupId: GROUP_ID, memberOpenid: "member-1", seconds: 60 },
    ]);

    const managerWrong = await game.answer({
        groupId: GROUP_ID,
        memberOpenid: "owner-1",
        guess: "错误答案",
        isManager: true,
    });
    assert.deepEqual(managerWrong, { status: "manager-wrong" });
    assert.equal(muteCalls.length, 1);

    const correct = await game.answer({
        groupId: GROUP_ID,
        memberOpenid: "member-2",
        guess: "  秘密  ",
        isManager: false,
    });
    assert.deepEqual(correct, { status: "correct", keyword: "秘密" });
    assert.equal(await store.get(GROUP_ID), undefined);
    assert.deepEqual(cancelCalls, [GROUP_ID]);

    assert.deepEqual(
        await game.answer({
            groupId: GROUP_ID,
            memberOpenid: "member-2",
            guess: "秘密",
            isManager: false,
        }),
        { status: "not-configured" }
    );

    await store.upsert({ groupId: "empty-group", keywords: [] });
    assert.deepEqual(await game.start("empty-group"), {
        status: "not-configured",
    });
}

async function testMuteFailure(store: KeywordBombStore): Promise<void> {
    await seedConfig(store);
    const game = new KeywordBombGame({
        store,
        cancelGroup: () => {
            // 该用例只验证 mute 失败结果。
        },
        muteMember: () => Promise.reject(new Error("mute rejected")),
    });
    assert.deepEqual(
        await game.answer({
            groupId: GROUP_ID,
            memberOpenid: "member-3",
            guess: "错误",
            isManager: false,
        }),
        { status: "wrong", muted: false, error: "mute rejected" }
    );
}

async function main(): Promise<void> {
    testMessages();
    const { db, store } = await createStore();
    await testGame(store);
    await testMuteFailure(store);
    await db.destroy();
    console.log("keyword-bomb game smoke test passed");
}

await main();
