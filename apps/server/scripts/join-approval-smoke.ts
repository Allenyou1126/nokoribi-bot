/* oxlint-disable no-console, max-lines, max-lines-per-function, import/max-dependencies, eslint/max-statements -- 冒烟脚本集中验证 join-approval 的配置、判定、API 与审批调用 */

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import SQLite from "better-sqlite3";
import type { Hono } from "hono";
import { Kysely, SqliteDialect } from "kysely";
import type { Bot, GroupInfo, GroupMemberRole } from "qq-official-bot";

import { createApp } from "../src/app";
import { registerAuthSchema } from "../src/libs/auth/schema";
import { issueToken } from "../src/libs/auth/service";
import { initConfig } from "../src/libs/config";
import { closeDatabase, initDatabase } from "../src/libs/database";
import type { DatabaseSchema } from "../src/libs/database/schema";
import { SchemaRegistry } from "../src/libs/database/schema";
import { getLogger, setupLogger } from "../src/libs/logger";
import { registerJoinApprovalRoutes } from "../src/plugins/join-approval/api";
import { JoinApprovalDirectory } from "../src/plugins/join-approval/directory";
import { JoinApprovalConfigError } from "../src/plugins/join-approval/errors";
import {
    evaluateJoinRequest,
    extractJoinRequestNote,
} from "../src/plugins/join-approval/evaluator";
import { JoinApprovalProcessor } from "../src/plugins/join-approval/processor";
import type { JoinApprovalEvent } from "../src/plugins/join-approval/processor";
import {
    JoinApprovalStore,
    registerJoinApprovalSchema,
} from "../src/plugins/join-approval/store";
import { JOIN_APPROVAL_DEFAULTS } from "../src/plugins/join-approval/types";
import type { JoinApprovalConfig } from "../src/plugins/join-approval/types";
import { api } from "../src/routes/api";

const APP_ID = "test-app";
const FAILING_GROUP_ID = "failing-group-openid-123";
const GROUP_ID = "group-openid";
const MEMBER_OPENID = "member-openid";
const OWNER_OPENID = "owner-openid";
const SUPER_OPENID = "super-openid";
const UNKNOWN_GROUP_ID = "unknown-group-openid-123";

type ApproveOptions = {
    readonly op: "approve" | "decline";
    readonly join_request_id?: string;
};

type ApproveCall = {
    readonly groupId: string;
    readonly memberOpenid: string;
    readonly options: ApproveOptions;
};

type GroupPayload = {
    readonly groupId: string;
    readonly name: string;
    readonly configured: boolean;
    readonly enabled: boolean;
    readonly updatedAt: string;
};

type GroupsResponse = {
    readonly groups: GroupPayload[];
    readonly permissionErrors: number;
};

type RequestOptions = {
    readonly method?: string;
    readonly token?: string;
    readonly body?: unknown;
    readonly rawBody?: string;
};

function createFakeBot(): {
    readonly bot: Bot;
    readonly approvals: ApproveCall[];
    readonly groupInfoCalls: string[];
} {
    const roles = new Map<string, GroupMemberRole>([
        [`${GROUP_ID}:${OWNER_OPENID}`, "owner"],
        [`${GROUP_ID}:${MEMBER_OPENID}`, "member"],
    ]);
    const approvals: ApproveCall[] = [];
    const groupInfoCalls: string[] = [];
    const bot = {
        getGroupMemberInfo(groupId: string, memberId: string) {
            if (groupId === FAILING_GROUP_ID) {
                throw new Error("permission query failed");
            }
            return {
                member_openid: memberId,
                username: memberId,
                member_role: roles.get(`${groupId}:${memberId}`) ?? "member",
                bot: false,
                joined_at: new Date(0).toISOString(),
            };
        },
        getGroupInfo(groupId: string): GroupInfo {
            groupInfoCalls.push(groupId);
            if (groupId === UNKNOWN_GROUP_ID) {
                throw new Error("group info unavailable");
            }
            const groupName =
                groupId === FAILING_GROUP_ID ? "失败群" : "测试群";
            return {
                group_openid: groupId,
                group_name: groupName,
                group_finger_memo: "",
                group_class_text: "",
                group_tags: [],
                group_member_num: 3,
            };
        },
        approveGroupJoinRequest(
            groupId: string,
            memberOpenid: string,
            options: ApproveOptions
        ): void {
            approvals.push({ groupId, memberOpenid, options });
            if (options.join_request_id === "join-fail") {
                throw new Error("approval failed");
            }
        },
    } as unknown as Bot;

    return { bot, approvals, groupInfoCalls };
}

function request(
    app: Hono,
    pathname: string,
    options: RequestOptions = {}
): Promise<Response> {
    const headers = new Headers();
    if (options.token !== undefined) {
        headers.set("Authorization", `Bearer ${options.token}`);
    }

    let body: string | undefined;
    if (options.rawBody !== undefined) {
        headers.set("Content-Type", "application/json");
        body = options.rawBody;
    } else if (options.body !== undefined) {
        headers.set("Content-Type", "application/json");
        body = JSON.stringify(options.body);
    }

    return app.request(pathname, {
        method: options.method ?? "GET",
        headers,
        body,
    });
}

function assertStatus(response: Response, expected: number): void {
    assert.equal(
        response.status,
        expected,
        `Expected HTTP ${expected}, got ${response.status}`
    );
}

async function readJson<T>(response: Response): Promise<T> {
    return (await response.json()) as T;
}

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

    assert.deepEqual(evaluateJoinRequest(makeConfig({ enabled: false }), {}), {
        approved: false,
        reason: "disabled",
    });
    assert.deepEqual(
        evaluateJoinRequest(makeConfig({ keywordsEnabled: false }), {
            verify_info: { method: "verify_message", verify_message: "ICPC" },
        }),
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

async function testApiProcessorDirectory(): Promise<void> {
    const tempDir = await mkdtemp(
        path.join(tmpdir(), "nokoribi-join-approval-")
    );
    await writeFile(
        path.join(tempDir, "nokoribi.config.json"),
        JSON.stringify({
            logLevel: "error",
            database: { file: ":memory:" },
            qq: { appId: APP_ID, appSecret: "test-secret" },
            auth: { tokenTtlDays: 90 },
            plugins: {},
        })
    );
    process.chdir(tempDir);
    await initConfig();
    setupLogger();
    const database = await initDatabase();
    registerAuthSchema(database.schemas);
    registerJoinApprovalSchema(database.schemas);
    await database.migrate();

    try {
        const fake = createFakeBot();
        const logger = getLogger("join-approval-smoke");
        const store = new JoinApprovalStore(database.db);
        const directory = new JoinApprovalDirectory({
            bot: fake.bot,
            db: database.db,
            logger,
        });
        registerJoinApprovalRoutes(api, { store, directory, logger });
        const app = createApp(fake.bot);

        const owner = await issueToken(database.db, {
            appId: APP_ID,
            openid: OWNER_OPENID,
            ttlDays: 90,
        });
        const member = await issueToken(database.db, {
            appId: APP_ID,
            openid: MEMBER_OPENID,
            ttlDays: 90,
        });
        const superUser = await issueToken(database.db, {
            appId: APP_ID,
            openid: SUPER_OPENID,
            ttlDays: 90,
        });
        await database.db
            .updateTable("auth_users")
            .set({ super_user: 1 })
            .where("openid", "=", SUPER_OPENID)
            .execute();

        await directory.observe(GROUP_ID);
        await directory.observe(GROUP_ID);
        assert.equal(
            fake.groupInfoCalls.filter((groupId) => groupId === GROUP_ID)
                .length,
            1
        );
        await directory.observe(UNKNOWN_GROUP_ID);
        await directory.observe(FAILING_GROUP_ID);

        const known = await directory.list();
        assert.equal(
            known.find((row) => row.group_id === GROUP_ID)?.group_name,
            "测试群"
        );
        assert.equal(
            known.find((row) => row.group_id === UNKNOWN_GROUP_ID)?.group_name,
            null
        );
        assert.equal(
            known.find((row) => row.group_id === FAILING_GROUP_ID)?.group_name,
            "失败群"
        );

        const configPath = `/api/join-approval/${GROUP_ID}`;
        assertStatus(await request(app, configPath), 401);
        assertStatus(
            await request(app, configPath, { token: member.token }),
            403
        );
        assertStatus(
            await request(app, configPath, { token: owner.token }),
            404
        );
        assertStatus(
            await request(app, configPath, {
                method: "PUT",
                token: owner.token,
                rawBody: "{",
            }),
            400
        );
        assertStatus(
            await request(app, configPath, {
                method: "PUT",
                token: owner.token,
                body: { keywords: "not-an-array" },
            }),
            400
        );

        const created = await request(app, configPath, {
            method: "PUT",
            token: owner.token,
            body: { keywords: [" 广告 ", "广告", "Spam", "spam"] },
        });
        assertStatus(created, 200);
        const createdConfig = await readJson<JoinApprovalConfig>(created);
        assert.equal(createdConfig.groupId, GROUP_ID);
        assert.equal(createdConfig.enabled, false);
        assert.equal(createdConfig.keywordsEnabled, true);
        assert.deepEqual(createdConfig.keywords, ["广告", "Spam"]);

        const fetched = await request(app, configPath, {
            token: owner.token,
        });
        assertStatus(fetched, 200);
        assert.deepEqual(
            await readJson<JoinApprovalConfig>(fetched),
            createdConfig
        );

        const enabled = await request(app, configPath, {
            method: "PUT",
            token: owner.token,
            body: { enabled: true },
        });
        assertStatus(enabled, 200);
        const enabledConfig = await readJson<JoinApprovalConfig>(enabled);
        assert.equal(enabledConfig.enabled, true);

        assertStatus(
            await request(app, configPath, {
                method: "PUT",
                token: owner.token,
                body: { keywordsEnabled: false },
            }),
            400
        );
        assertStatus(
            await request(app, configPath, {
                method: "PUT",
                token: owner.token,
                body: { keywords: [] },
            }),
            400
        );
        assertStatus(
            await request(app, configPath, {
                method: "PUT",
                token: owner.token,
                body: { keywords: ["x".repeat(101)] },
            }),
            400
        );
        assertStatus(
            await request(app, configPath, {
                method: "PUT",
                token: owner.token,
                body: {
                    keywords: Array.from(
                        { length: 201 },
                        (_, index) => `k${index}`
                    ),
                },
            }),
            400
        );

        const conflictBaseResponse = await request(app, configPath, {
            token: owner.token,
        });
        assertStatus(conflictBaseResponse, 200);
        const conflictBase =
            await readJson<JoinApprovalConfig>(conflictBaseResponse);
        await new Promise((resolve) => {
            setTimeout(resolve, 5);
        });

        const firstConflictSave = await request(app, configPath, {
            method: "PUT",
            token: owner.token,
            body: {
                enabled: false,
                expectedUpdatedAt: conflictBase.updatedAt,
            },
        });
        assertStatus(firstConflictSave, 200);
        const firstConflictConfig =
            await readJson<JoinApprovalConfig>(firstConflictSave);

        assertStatus(
            await request(app, configPath, {
                method: "PUT",
                token: owner.token,
                body: {
                    enabled: true,
                    expectedUpdatedAt: conflictBase.updatedAt,
                },
            }),
            409
        );

        const currentConflictSave = await request(app, configPath, {
            method: "PUT",
            token: owner.token,
            body: {
                enabled: true,
                expectedUpdatedAt: firstConflictConfig.updatedAt,
            },
        });
        assertStatus(currentConflictSave, 200);
        const currentConflictConfig =
            await readJson<JoinApprovalConfig>(currentConflictSave);

        const off = await request(app, configPath, {
            method: "PUT",
            token: owner.token,
            body: {
                enabled: false,
                keywordsEnabled: false,
                keywords: [],
                expectedUpdatedAt: currentConflictConfig.updatedAt,
            },
        });
        assertStatus(off, 200);
        const offConfig = await readJson<JoinApprovalConfig>(off);
        assert.equal(offConfig.enabled, false);
        assert.equal(offConfig.keywordsEnabled, false);
        assert.deepEqual(offConfig.keywords, []);

        const ownerGroupsResponse = await request(
            app,
            "/api/join-approval/groups",
            { token: owner.token }
        );
        assertStatus(ownerGroupsResponse, 200);
        const ownerGroupsBody =
            await readJson<GroupsResponse>(ownerGroupsResponse);
        const ownerGroups = ownerGroupsBody.groups;
        assert.equal(ownerGroups.length, 1);
        assert.equal(ownerGroupsBody.permissionErrors, 1);
        assert.equal(ownerGroups[0].groupId, GROUP_ID);
        assert.equal(ownerGroups[0].name, "测试群");
        assert.equal(ownerGroups[0].configured, true);
        assert.equal(ownerGroups[0].enabled, false);

        const memberGroupsResponse = await request(
            app,
            "/api/join-approval/groups",
            { token: member.token }
        );
        assertStatus(memberGroupsResponse, 200);
        const memberGroupsBody =
            await readJson<GroupsResponse>(memberGroupsResponse);
        assert.deepEqual(memberGroupsBody.groups, []);
        assert.equal(memberGroupsBody.permissionErrors, 1);

        const superGroupsResponse = await request(
            app,
            "/api/join-approval/groups",
            { token: superUser.token }
        );
        assertStatus(superGroupsResponse, 200);
        const superGroupsBody =
            await readJson<GroupsResponse>(superGroupsResponse);
        const superGroups = superGroupsBody.groups;
        assert.equal(superGroupsBody.permissionErrors, 0);
        assert.equal(superGroups.length, 3);
        const failingGroup = superGroups.find(
            (group) => group.groupId === FAILING_GROUP_ID
        );
        assert.equal(failingGroup?.name, "失败群");
        assert.equal(failingGroup?.configured, false);
        const unknownGroup = superGroups.find(
            (group) => group.groupId === UNKNOWN_GROUP_ID
        );
        assert.equal(unknownGroup?.configured, false);
        assert.equal(unknownGroup?.enabled, false);
        assert.match(unknownGroup?.name ?? "", /^群 /u);

        await store.upsert({
            groupId: GROUP_ID,
            enabled: true,
            keywordsEnabled: true,
            keywords: ["ICPC"],
        });
        const processor = new JoinApprovalProcessor({
            bot: fake.bot,
            store,
            logger,
        });
        const baseEvent: JoinApprovalEvent = {
            group_id: GROUP_ID,
            user_id: "applicant-openid",
            join_request_id: "join-1",
            verify_info: {
                method: "verify_message",
                verify_message: "我想加入 ICPC 群",
            },
        };
        await processor.handle(baseEvent);
        assert.equal(fake.approvals.length, 1);
        assert.deepEqual(fake.approvals[0], {
            groupId: GROUP_ID,
            memberOpenid: "applicant-openid",
            options: { op: "approve", join_request_id: "join-1" },
        });

        await processor.handle({
            ...baseEvent,
            join_request_id: "join-2",
            auto_approved: { strategy_id: "st_x" },
        });
        assert.equal(fake.approvals.length, 1);
        await processor.handle({
            ...baseEvent,
            join_request_id: "join-3",
            verify_info: {
                method: "verify_message",
                verify_message: "无关备注",
            },
        });
        assert.equal(fake.approvals.length, 1);
        await processor.handle({
            ...baseEvent,
            join_request_id: "join-4",
            verify_info: { method: "verify_message", verify_message: "   " },
        });
        assert.equal(fake.approvals.length, 1);

        await store.upsert({ groupId: GROUP_ID, enabled: false });
        await processor.handle({
            ...baseEvent,
            join_request_id: "join-5",
        });
        assert.equal(fake.approvals.length, 1);

        await store.upsert({ groupId: GROUP_ID, enabled: true });
        await assert.doesNotReject(() =>
            processor.handle({
                ...baseEvent,
                join_request_id: "join-fail",
            })
        );
        assert.equal(fake.approvals.length, 2);
    } finally {
        await closeDatabase();
        process.chdir(tmpdir());
        await rm(tempDir, { recursive: true, force: true });
    }
}

async function main(): Promise<void> {
    await testStore();
    testEvaluator();
    await testApiProcessorDirectory();
    console.log("join-approval smoke test passed");
}

await main();
