/* oxlint-disable no-console, eslint/max-statements -- 冒烟脚本集中验证 join-approval 的配置、判定、API 与审批调用 */

import assert from "node:assert/strict";

import SQLite from "better-sqlite3";
import { Kysely, SqliteDialect } from "kysely";

import type { DatabaseSchema } from "../src/libs/database/schema";
import { SchemaRegistry } from "../src/libs/database/schema";
import { JoinApprovalConfigError } from "../src/plugins/join-approval/errors";
import {
    evaluateJoinRequest,
    extractJoinRequestNote,
} from "../src/plugins/join-approval/evaluator";
import {
    JoinApprovalStore,
    registerJoinApprovalSchema,
} from "../src/plugins/join-approval/store";
import { JOIN_APPROVAL_DEFAULTS } from "../src/plugins/join-approval/types";
import type { JoinApprovalConfig } from "../src/plugins/join-approval/types";

const GROUP_ID = "group-openid";

type TestContext = {
    readonly db: Kysely<DatabaseSchema>;
    readonly store: JoinApprovalStore;
};

async function createContext(): Promise<TestContext> {
    const sqlite = new SQLite(":memory:");
    const db = new Kysely<DatabaseSchema>({
        dialect: new SqliteDialect({ database: sqlite }),
    });
    const schemas = new SchemaRegistry(db);
    registerJoinApprovalSchema(schemas);
    await schemas.migrateToLatest();
    return { db, store: new JoinApprovalStore(db) };
}

async function testStore(): Promise<void> {
    const { db, store } = await createContext();
    try {
        assert.equal(await store.get(GROUP_ID), undefined);

        const created = await store.upsert({
            groupId: GROUP_ID,
            keywords: ["  ICPC ", "icpc", "XCPC", ""],
        });
        assert.equal(created.groupId, GROUP_ID);
        assert.equal(created.enabled, JOIN_APPROVAL_DEFAULTS.enabled);
        assert.equal(
            created.keywordsEnabled,
            JOIN_APPROVAL_DEFAULTS.keywordsEnabled
        );
        assert.deepEqual(created.keywords, ["ICPC", "XCPC"]);
        assert.equal(typeof created.createdAt, "string");
        assert.equal(typeof created.updatedAt, "string");

        assert.deepEqual(await store.get(GROUP_ID), created);

        const updated = await store.upsert({
            groupId: GROUP_ID,
            keywords: [" 省赛 "],
        });
        assert.deepEqual(updated.keywords, ["省赛"]);
        assert.equal(updated.enabled, false);
        assert.equal(updated.keywordsEnabled, true);
        assert.equal(updated.createdAt, created.createdAt);

        const enabled = await store.upsert({
            groupId: GROUP_ID,
            enabled: true,
        });
        assert.equal(enabled.enabled, true);
        assert.deepEqual(enabled.keywords, ["省赛"]);

        await assert.rejects(
            () => store.upsert({ groupId: GROUP_ID, keywordsEnabled: false }),
            JoinApprovalConfigError
        );
        await assert.rejects(
            () =>
                store.upsert({
                    groupId: GROUP_ID,
                    keywords: [],
                    keywordsEnabled: true,
                }),
            JoinApprovalConfigError
        );

        const disabled = await store.upsert({
            groupId: GROUP_ID,
            enabled: false,
            keywordsEnabled: false,
            keywords: [],
        });
        assert.equal(disabled.enabled, false);
        assert.equal(disabled.keywordsEnabled, false);
        assert.deepEqual(disabled.keywords, []);

        await assert.rejects(
            () =>
                store.upsert({
                    groupId: GROUP_ID,
                    keywords: ["x".repeat(101)],
                }),
            JoinApprovalConfigError
        );
        await assert.rejects(
            () =>
                store.upsert({
                    groupId: GROUP_ID,
                    keywords: Array.from(
                        { length: 201 },
                        (_, index) => `keyword-${index}`
                    ),
                }),
            JoinApprovalConfigError
        );
        await assert.rejects(
            () => store.upsert({ groupId: "   " }),
            JoinApprovalConfigError
        );

        const deduped = await store.upsert({
            groupId: GROUP_ID,
            enabled: false,
            keywordsEnabled: true,
            keywords: ["Spam", "spam", "SPAM"],
        });
        assert.deepEqual(deduped.keywords, ["Spam"]);
    } finally {
        await db.destroy();
    }
}

function makeConfig(
    overrides: Partial<JoinApprovalConfig> = {}
): JoinApprovalConfig {
    return {
        groupId: GROUP_ID,
        enabled: true,
        keywordsEnabled: true,
        keywords: ["ICPC"],
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
        ...overrides,
    };
}

function testEvaluator(): void {
    assert.equal(
        extractJoinRequestNote({
            verify_info: {
                method: "verify_message",
                verify_message: "  想参加 ICPC  ",
            },
        }),
        "想参加 ICPC"
    );
    assert.equal(
        extractJoinRequestNote({
            verify_info: {
                method: "admin_review_qa",
                review_qa_list: [
                    { question: "为什么加群？", answer: "参加省赛" },
                    { question: "备注？", answer: "  " },
                ],
            },
        }),
        "参加省赛"
    );

    assert.deepEqual(
        evaluateJoinRequest(makeConfig({ enabled: false }), {}),
        { approved: false, reason: "disabled" }
    );
    assert.deepEqual(
        evaluateJoinRequest(
            makeConfig({ keywordsEnabled: false }),
            { verify_info: { method: "verify_message", verify_message: "ICPC" } }
        ),
        { approved: false, reason: "no-active-condition" }
    );
    assert.deepEqual(
        evaluateJoinRequest(makeConfig({ keywords: [] }), {
            verify_info: { method: "verify_message", verify_message: "ICPC" },
        }),
        { approved: false, reason: "no-active-condition" }
    );
    assert.deepEqual(
        evaluateJoinRequest(makeConfig(), {
            verify_info: { method: "verify_message", verify_message: "  " },
        }),
        { approved: false, reason: "empty-note" }
    );
    assert.deepEqual(
        evaluateJoinRequest(makeConfig({ keywords: ["省赛"] }), {
            verify_info: {
                method: "admin_review_qa",
                review_qa_list: [
                    { question: "为什么加群？", answer: "参加省赛" },
                ],
            },
        }),
        { approved: true, matchedKeyword: "省赛" }
    );
    assert.deepEqual(
        evaluateJoinRequest(makeConfig(), {
            verify_info: {
                method: "verify_message",
                verify_message: "我想参加 icpc 比赛",
            },
        }),
        { approved: true, matchedKeyword: "ICPC" }
    );
    assert.deepEqual(
        evaluateJoinRequest(makeConfig(), {
            verify_info: {
                method: "verify_message",
                verify_message: "无关备注",
            },
        }),
        { approved: false, reason: "keyword-miss" }
    );
}

async function main(): Promise<void> {
    await testStore();
    testEvaluator();
    console.log("join-approval smoke test passed");
}

await main();
