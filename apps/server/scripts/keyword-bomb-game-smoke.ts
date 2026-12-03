/* oxlint-disable no-console, max-lines, eslint/max-statements -- 冒烟脚本集中验证猜词命令的游戏逻辑、消息与命令分支 */

import assert from "node:assert/strict";

import SQLite from "better-sqlite3";
import { Kysely, SqliteDialect } from "kysely";
import type { Logger } from "log4js";

import { createCommandRegistry } from "../src/libs/command";
import type { DatabaseSchema } from "../src/libs/database/schema";
import { SchemaRegistry } from "../src/libs/database/schema";
import { registerKeywordBombCommands } from "../src/plugins/keyword-bomb/commands";
import { KeywordBombGame } from "../src/plugins/keyword-bomb/game";
import {
    buildCorrectMarkdown,
    buildPlainCorrect,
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

type FakeSession = {
    message_type: "group" | "private";
    sub_type: "normal";
    group_id: string;
    user_id: string;
    sender: {
        user_id: string;
        user_openid: string;
        permissions: string[];
    };
    reply: (message: unknown) => Promise<unknown>;
};

const testLogger = {
    debug() {},
    info() {},
    warn() {},
    error() {},
} as unknown as Logger;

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
    const plainCorrect = buildPlainCorrect("秘密");
    assert.ok(plainCorrect.includes("秘密"));
    assert.ok(!plainCorrect.includes("**"));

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

function createSession(
    options: {
        readonly messageType?: "group" | "private";
        readonly permissions?: string[];
        readonly memberOpenid?: string;
        readonly replyMode?:
            | "normal"
            | "reject-markdown"
            | "reject-all";
    } = {}
): { readonly session: FakeSession; readonly replies: unknown[] } {
    const replies: unknown[] = [];
    const memberOpenid = options.memberOpenid ?? "member-1";
    const session: FakeSession = {
        message_type: options.messageType ?? "group",
        sub_type: "normal",
        group_id: GROUP_ID,
        user_id: memberOpenid,
        sender: {
            user_id: memberOpenid,
            user_openid: memberOpenid,
            permissions: options.permissions ?? ["normal"],
        },
        reply: (message) => {
            if (options.replyMode === "reject-all") {
                return Promise.reject(new Error("reply rejected"));
            }
            if (
                options.replyMode === "reject-markdown" &&
                isMarkdownMessage(message)
            ) {
                return Promise.reject(new Error("markdown rejected"));
            }
            replies.push(message);
            return Promise.resolve();
        },
    };
    return { session, replies };
}

function isMarkdownMessage(message: unknown): boolean {
    if (Array.isArray(message)) {
        return message.some((item) => isMarkdownMessage(item));
    }
    return (
        typeof message === "object" &&
        message !== null &&
        "type" in message &&
        (message as { type?: unknown }).type === "markdown"
    );
}

function assertTextReply(replies: unknown[], expected: string): void {
    const last = replies.at(-1);
    assert.equal(typeof last, "string");
    assert.ok((last as string).includes(expected));
}

async function testCommands(store: KeywordBombStore): Promise<void> {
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
    const cmd = createCommandRegistry({ caseSensitive: false });
    registerKeywordBombCommands({ cmd, game, logger: testLogger });

    const privateStart = createSession({ messageType: "private" });
    await cmd.dispatch("keyword-bomb-start", privateStart.session);
    assertTextReply(privateStart.replies, "群聊");

    const normalStart = createSession();
    await cmd.dispatch("keyword-bomb-start", normalStart.session);
    assertTextReply(normalStart.replies, "群主或管理员");

    const managerWithoutConfig = createSession({ permissions: ["admin"] });
    await cmd.dispatch("keyword-bomb-start", managerWithoutConfig.session);
    assertTextReply(managerWithoutConfig.replies, "炸弹词");

    await seedConfig(store);
    const managerStart = createSession({ permissions: ["admin"] });
    await cmd.dispatch("keyword-bomb-start", managerStart.session);
    assert.equal(managerStart.replies.length, 1);
    const [startMessage] = managerStart.replies;
    assert.ok(Array.isArray(startMessage));
    const markdown = startMessage[0] as {
        type: string;
        data: { content: string };
    };
    const button = startMessage[1] as {
        type: string;
        data: { action: Record<string, unknown> };
    };
    assert.equal(markdown.type, "markdown");
    assert.ok(markdown.data.content.includes("5–15 秒"));
    assert.ok(markdown.data.content.includes("600 秒（10 分钟）"));
    assert.equal(button.type, "button");
    assert.equal(button.data.action.data, "/keyword-bomb-answer ");
    assert.equal(button.data.action.enter, false);

    const repeatedStart = createSession({ permissions: ["owner"] });
    await cmd.dispatch("keyword-bomb-start", repeatedStart.session);
    assert.equal(repeatedStart.replies.length, 0);

    const emptyAnswer = createSession();
    await cmd.dispatch("keyword-bomb-answer", emptyAnswer.session);
    assertTextReply(emptyAnswer.replies, "猜测");

    const wrongAnswer = createSession({ memberOpenid: "member-2" });
    await cmd.dispatch("keyword-bomb-answer 错误", wrongAnswer.session);
    assert.deepEqual(muteCalls, [
        { groupId: GROUP_ID, memberOpenid: "member-2", seconds: 60 },
    ]);
    assertTextReply(wrongAnswer.replies, "禁言 1 分钟");

    const managerWrong = createSession({
        permissions: ["admin"],
        memberOpenid: "owner-2",
    });
    await cmd.dispatch("keyword-bomb-answer 错误", managerWrong.session);
    assert.equal(muteCalls.length, 1);
    assertTextReply(managerWrong.replies, "群主/管理员");

    const correctAnswer = createSession({ memberOpenid: "member-3" });
    await cmd.dispatch("keyword-bomb-answer 秘密", correctAnswer.session);
    assert.equal(await store.get(GROUP_ID), undefined);
    assert.deepEqual(cancelCalls, [GROUP_ID]);
    const [correctMessage] = correctAnswer.replies as {
        type: string;
        data: { content: string };
    }[];
    assert.equal(correctMessage.type, "markdown");
    assert.ok(correctMessage.data.content.includes("秘密"));

    const answerAfterClose = createSession();
    await cmd.dispatch("keyword-bomb-answer 秘密", answerAfterClose.session);
    assertTextReply(answerAfterClose.replies, "未开启");
}

async function testCorrectFallback(store: KeywordBombStore): Promise<void> {
    await seedConfig(store);
    const cancelCalls: string[] = [];
    const game = new KeywordBombGame({
        store,
        cancelGroup: (groupId) => {
            cancelCalls.push(groupId);
        },
        muteMember: () => Promise.resolve(),
    });
    const cmd = createCommandRegistry({ caseSensitive: false });
    registerKeywordBombCommands({ cmd, game, logger: testLogger });

    const session = createSession({
        memberOpenid: "member-fallback",
        replyMode: "reject-markdown",
    });
    await cmd.dispatch("keyword-bomb-answer 秘密", session.session);

    assert.equal(await store.get(GROUP_ID), undefined);
    assert.deepEqual(cancelCalls, [GROUP_ID]);
    assertTextReply(session.replies, "秘密");
}

async function testStartFallbacks(store: KeywordBombStore): Promise<void> {
    await seedConfig(store);
    const game = new KeywordBombGame({
        store,
        cancelGroup: () => {
            // 该用例不验证取消任务。
        },
        muteMember: () => Promise.resolve(),
    });
    const cmd = createCommandRegistry({ caseSensitive: false });
    registerKeywordBombCommands({ cmd, game, logger: testLogger });

    const markdownFails = createSession({
        permissions: ["admin"],
        replyMode: "reject-markdown",
    });
    await cmd.dispatch("keyword-bomb-start", markdownFails.session);
    assert.equal(markdownFails.replies.length, 1);
    assertTextReply(markdownFails.replies, "5–15 秒");

    const repeated = createSession({ permissions: ["admin"] });
    await cmd.dispatch("keyword-bomb-start", repeated.session);
    assert.equal(repeated.replies.length, 0);

    game.resetAnnouncement(GROUP_ID);
    const allFail = createSession({
        permissions: ["admin"],
        replyMode: "reject-all",
    });
    await cmd.dispatch("keyword-bomb-start", allFail.session);
    assert.equal(allFail.replies.length, 0);

    const retry = createSession({ permissions: ["admin"] });
    await cmd.dispatch("keyword-bomb-start", retry.session);
    assert.equal(retry.replies.length, 1);
}

async function testMissingMemberAndMuteFailure(
    store: KeywordBombStore
): Promise<void> {
    await seedConfig(store);
    const muteCalls: MuteCall[] = [];
    const game = new KeywordBombGame({
        store,
        cancelGroup: () => {
            // 该用例不验证取消任务。
        },
        muteMember: (groupId, memberOpenid, seconds) => {
            muteCalls.push({ groupId, memberOpenid, seconds });
            return Promise.reject(new Error("mute rejected"));
        },
    });
    const cmd = createCommandRegistry({ caseSensitive: false });
    registerKeywordBombCommands({ cmd, game, logger: testLogger });

    const missingMember = createSession({ memberOpenid: "" });
    await cmd.dispatch("keyword-bomb-answer 秘密", missingMember.session);
    assertTextReply(missingMember.replies, "无法识别");
    assert.equal(muteCalls.length, 0);
    assert.notEqual(await store.get(GROUP_ID), undefined);

    const muteFailure = createSession({ memberOpenid: "member-fail" });
    await cmd.dispatch("keyword-bomb-answer 错误", muteFailure.session);
    assertTextReply(muteFailure.replies, "禁言失败");
    assert.equal(muteCalls.length, 1);
    assert.notEqual(await store.get(GROUP_ID), undefined);
}

async function main(): Promise<void> {
    testMessages();
    const { db, store } = await createStore();
    await testGame(store);
    await testCommands(store);
    await testCorrectFallback(store);
    await testStartFallbacks(store);
    await testMissingMemberAndMuteFailure(store);
    await testMuteFailure(store);
    await db.destroy();
    console.log("keyword-bomb game smoke test passed");
}

await main();
