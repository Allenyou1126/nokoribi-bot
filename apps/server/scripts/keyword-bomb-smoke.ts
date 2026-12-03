/* oxlint-disable no-console, max-lines, max-lines-per-function, import/max-dependencies, eslint/max-statements -- 冒烟脚本集中验证 keyword-bomb API 的认证、配置读写与错误处理 */

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Hono } from "hono";
import type { Kysely } from "kysely";
import type { Bot, GroupMemberRole } from "qq-official-bot";

import { createApp } from "../src/app";
import { registerAuthSchema } from "../src/libs/auth/schema";
import { issueToken } from "../src/libs/auth/service";
import { initConfig } from "../src/libs/config";
import { closeDatabase, initDatabase } from "../src/libs/database";
import { getLogger, setupLogger } from "../src/libs/logger";
import { registerKeywordBombRoutes } from "../src/plugins/keyword-bomb/api";
import { KeywordBombGame } from "../src/plugins/keyword-bomb/game";
import {
    KeywordBombStore,
    registerKeywordBombSchema,
} from "../src/plugins/keyword-bomb/store";
import type { KeywordBombGroupRow } from "../src/plugins/keyword-bomb/types";
import { api } from "../src/routes/api";

const APP_ID = "test-app";
const GROUP_ID = "group-1";
const LEGACY_GROUP_ID = "legacy-group-1";
const OWNER_OPENID = "owner-openid";
const MEMBER_OPENID = "member-openid";

type ConfigPayload = {
    groupId: string;
    keywords: string[];
    delayMinSeconds: number;
    delayMaxSeconds: number;
    muteSeconds: number;
    createdAt: string;
    updatedAt: string;
};

type RequestOptions = {
    readonly method?: string;
    readonly token?: string;
    readonly body?: unknown;
    readonly rawBody?: string;
};

const groupRoles = new Map<string, GroupMemberRole>([
    [`${GROUP_ID}:${OWNER_OPENID}`, "owner"],
    [`${GROUP_ID}:${MEMBER_OPENID}`, "member"],
]);

type LegacyDatabase = {
    keyword_mute_groups: KeywordBombGroupRow;
};

function createFakeBot(): Bot {
    return {
        getGroupMemberInfo: (groupId: string, memberId: string) => ({
            member_openid: memberId,
            username: memberId,
            member_role: groupRoles.get(`${groupId}:${memberId}`) ?? "member",
            bot: false,
            joined_at: new Date(0).toISOString(),
        }),
    } as unknown as Bot;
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

async function readJson<T>(response: Response): Promise<T> {
    return (await response.json()) as T;
}

function assertStatus(response: Response, expected: number): void {
    assert.equal(
        response.status,
        expected,
        `Expected HTTP ${expected}, got ${response.status}`
    );
}

async function main(): Promise<void> {
    const tempDir = await mkdtemp(
        path.join(tmpdir(), "nokoribi-keyword-bomb-")
    );
    await writeFile(
        path.join(tempDir, "nokoribi.config.json"),
        JSON.stringify({
            logLevel: "error",
            server: { listen: "127.0.0.1", port: 15998 },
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
    await database.db.schema
        .createTable("keyword_mute_groups")
        .addColumn("group_id", "text", (column) => column.primaryKey())
        .addColumn("keywords", "text", (column) => column.notNull())
        .addColumn("delay_min_seconds", "integer", (column) => column.notNull())
        .addColumn("delay_max_seconds", "integer", (column) => column.notNull())
        .addColumn("mute_seconds", "integer", (column) => column.notNull())
        .addColumn("created_at", "text", (column) => column.notNull())
        .addColumn("updated_at", "text", (column) => column.notNull())
        .execute();
    const legacyDb = database.db as unknown as Kysely<LegacyDatabase>;
    await legacyDb
        .insertInto("keyword_mute_groups")
        .values({
            group_id: LEGACY_GROUP_ID,
            keywords: JSON.stringify(["旧版关键词"]),
            delay_min_seconds: 1,
            delay_max_seconds: 2,
            mute_seconds: 300,
            created_at: new Date(0).toISOString(),
            updated_at: new Date(0).toISOString(),
        })
        .execute();

    registerAuthSchema(database.schemas);
    registerKeywordBombSchema(database.schemas);
    await database.migrate();

    const store = new KeywordBombStore(database.db);
    const migrated = await store.get(LEGACY_GROUP_ID);
    assert.deepEqual(migrated?.keywords, ["旧版关键词"]);
    assert.equal(migrated?.muteSeconds, 300);

    const canceled: string[] = [];
    const resetAnnouncements: string[] = [];
    const game = new KeywordBombGame({
        store,
        cancelGroup: (groupId: string) => {
            canceled.push(groupId);
        },
        muteMember: () => Promise.resolve(),
    });
    registerKeywordBombRoutes(api, {
        store,
        cancelGroup(groupId: string) {
            canceled.push(groupId);
        },
        resetAnnouncement(groupId: string) {
            resetAnnouncements.push(groupId);
            game.resetAnnouncement(groupId);
        },
        logger: getLogger("keyword-bomb-smoke"),
    });

    const fakeBot = createFakeBot();
    const app = createApp(fakeBot);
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
    const configPath = `/api/keyword-bomb/${GROUP_ID}`;

    assertStatus(await request(app, configPath), 401);
    assertStatus(await request(app, configPath, { token: member.token }), 403);
    assertStatus(await request(app, configPath, { token: owner.token }), 404);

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
        body: {
            keywords: [" 广告 ", "广告", "Spam", "spam"],
            delayMinSeconds: 0,
            delayMaxSeconds: 0,
            muteSeconds: 60,
        },
    });
    assertStatus(created, 200);
    const createdConfig = await readJson<ConfigPayload>(created);
    assert.deepEqual(createdConfig.keywords, ["广告", "Spam"]);
    assert.equal(createdConfig.delayMinSeconds, 0);
    assert.equal(createdConfig.delayMaxSeconds, 0);
    assert.equal(createdConfig.muteSeconds, 60);
    assert.equal(createdConfig.groupId, GROUP_ID);
    assert.equal(typeof createdConfig.createdAt, "string");
    assert.equal(typeof createdConfig.updatedAt, "string");
    assert.deepEqual(canceled, [GROUP_ID]);
    assert.deepEqual(resetAnnouncements, [GROUP_ID]);
    const startedAfterCreate = await game.start(GROUP_ID);
    assert.equal(startedAfterCreate.status, "ready");

    const fetched = await request(app, configPath, { token: owner.token });
    assertStatus(fetched, 200);
    assert.deepEqual(await readJson<ConfigPayload>(fetched), createdConfig);

    const updated = await request(app, configPath, {
        method: "PUT",
        token: owner.token,
        body: { muteSeconds: 120 },
    });
    assertStatus(updated, 200);
    const updatedConfig = await readJson<ConfigPayload>(updated);
    assert.deepEqual(updatedConfig.keywords, ["广告", "Spam"]);
    assert.equal(updatedConfig.delayMinSeconds, 0);
    assert.equal(updatedConfig.delayMaxSeconds, 0);
    assert.equal(updatedConfig.muteSeconds, 120);
    assert.equal(updatedConfig.createdAt, createdConfig.createdAt);
    assert.notEqual(updatedConfig.updatedAt, createdConfig.updatedAt);
    assert.deepEqual(canceled, [GROUP_ID, GROUP_ID]);
    assert.deepEqual(resetAnnouncements, [GROUP_ID, GROUP_ID]);
    const startedAfterUpdate = await game.start(GROUP_ID);
    assert.equal(startedAfterUpdate.status, "ready");

    assertStatus(
        await request(app, configPath, {
            method: "PUT",
            token: owner.token,
            body: { delayMinSeconds: 10 },
        }),
        400
    );

    const delayed = await request(app, configPath, {
        method: "PUT",
        token: owner.token,
        body: { delayMinSeconds: 1, delayMaxSeconds: 2 },
    });
    assertStatus(delayed, 200);
    const delayedConfig = await readJson<ConfigPayload>(delayed);
    assert.equal(delayedConfig.delayMinSeconds, 1);
    assert.equal(delayedConfig.delayMaxSeconds, 2);
    assert.equal(delayedConfig.muteSeconds, 120);
    assert.deepEqual(resetAnnouncements, [GROUP_ID, GROUP_ID, GROUP_ID]);

    assertStatus(
        await request(app, configPath, {
            method: "DELETE",
            token: member.token,
        }),
        403
    );

    assertStatus(
        await request(app, configPath, {
            method: "DELETE",
            token: owner.token,
        }),
        204
    );
    assert.deepEqual(await game.start(GROUP_ID), {
        status: "not-configured",
    });
    assertStatus(await request(app, configPath, { token: owner.token }), 404);
    assertStatus(
        await request(app, configPath, {
            method: "DELETE",
            token: owner.token,
        }),
        204
    );
    assert.deepEqual(await game.start(GROUP_ID), {
        status: "not-configured",
    });
    assert.deepEqual(canceled, [
        GROUP_ID,
        GROUP_ID,
        GROUP_ID,
        GROUP_ID,
        GROUP_ID,
    ]);
    assert.deepEqual(resetAnnouncements, [
        GROUP_ID,
        GROUP_ID,
        GROUP_ID,
        GROUP_ID,
        GROUP_ID,
    ]);

    await closeDatabase();
    process.chdir(tmpdir());
    await rm(tempDir, { recursive: true, force: true });
    console.log("keyword-bomb smoke test passed");
}

await main();
