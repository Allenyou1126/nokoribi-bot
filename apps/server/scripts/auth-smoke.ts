/* oxlint-disable no-console, max-lines, max-lines-per-function, import/max-dependencies, eslint/max-statements -- 冒烟脚本集中验证认证、super user、角色与群权限路径 */

import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Hono } from "hono";
import type { Bot, GroupMemberRole } from "qq-official-bot";

import { createApp } from "../src/app";
import {
    AUTH_USER_READ_ROLE,
    GroupPermission,
    requireGroupPermission,
    requireRole,
    tokenAuth,
} from "../src/libs/auth";
import { registerAuthCommands } from "../src/libs/auth/commands";
import { registerAuthSchema } from "../src/libs/auth/schema";
import { issueToken } from "../src/libs/auth/service";
import { createCommandRegistry } from "../src/libs/command";
import { initConfig } from "../src/libs/config";
import { closeDatabase, initDatabase } from "../src/libs/database";
import { setupLogger } from "../src/libs/logger";
import { api } from "../src/routes/api";

const APP_ID = "test-app";
const GROUP_ID = "group-1";
const USER_A = "user-a-openid";
const USER_B = "user-b-openid";

type AuthPayload = {
    user: {
        id: string;
        openidHint: string;
        superUser: boolean;
        roles: string[];
    };
    token: {
        hint: string;
    };
};

type UsersPayload = {
    users: AuthPayload["user"][];
};

type RolesPayload = {
    roles: string[];
};

type OpenIdPayload = {
    openId: string;
};

type RequestOptions = {
    readonly method?: string;
    readonly token?: string;
    readonly body?: unknown;
};

const groupRoles = new Map<string, GroupMemberRole>([
    [`${GROUP_ID}:${USER_A}`, "owner"],
    [`${GROUP_ID}:${USER_B}`, "admin"],
]);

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
    if (options.body !== undefined) {
        headers.set("Content-Type", "application/json");
    }
    return app.request(pathname, {
        method: options.method ?? "GET",
        headers,
        body:
            options.body === undefined
                ? undefined
                : JSON.stringify(options.body),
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

function createTestApp(): Hono {
    api.get("/test/openid", tokenAuth(), (c) =>
        c.json({ openId: c.get("openId") })
    );
    api.get(
        "/test/role-only",
        tokenAuth(),
        requireRole("nonexistent-role"),
        (c) => c.json({ ok: true })
    );
    api.get(
        "/test/group-path/:groupOpenId",
        tokenAuth(),
        requireGroupPermission({
            source: { kind: "path", name: "groupOpenId" },
            min: GroupPermission.Admin,
        }),
        (c) => c.json({ ok: true })
    );
    api.get(
        "/test/group-query",
        tokenAuth(),
        requireGroupPermission({
            source: { kind: "query", name: "groupOpenId" },
            min: GroupPermission.Admin,
        }),
        (c) => c.json({ ok: true })
    );
    api.post(
        "/test/group-body",
        tokenAuth(),
        requireGroupPermission({
            source: { kind: "body", name: "groupOpenId" },
            min: GroupPermission.Admin,
        }),
        (c) => c.json({ ok: true })
    );
    return createApp(createFakeBot());
}

async function main(): Promise<void> {
    const tempDir = await mkdtemp(path.join(tmpdir(), "nokoribi-auth-"));
    await writeFile(
        path.join(tempDir, "nokoribi.config.json"),
        JSON.stringify({
            logLevel: "error",
            server: { listen: "127.0.0.1", port: 15999 },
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
    await database.migrate();

    const commands = createCommandRegistry({ caseSensitive: false });
    registerAuthCommands(commands);
    assert.ok(commands.match("token") !== undefined);
    assert.ok(commands.match("token new") !== undefined);
    assert.ok(commands.match("token revoke") !== undefined);
    assert.ok(commands.match("token status") !== undefined);
    assert.ok(commands.match("令牌 new") !== undefined);
    assert.ok(commands.match("whoami") !== undefined);
    assert.equal(commands.match("token nope"), undefined);

    const app = createTestApp();
    const { db } = database;
    const userA = await issueToken(db, {
        appId: APP_ID,
        openid: USER_A,
        ttlDays: 90,
    });
    const userB = await issueToken(db, {
        appId: APP_ID,
        openid: USER_B,
        ttlDays: 90,
    });

    assertStatus(await request(app, "/api/health"), 200);
    assertStatus(await request(app, "/api/auth/me"), 401);

    const meBefore = await request(app, "/api/auth/me", {
        token: userA.token,
    });
    assertStatus(meBefore, 200);
    const meBeforePayload = await readJson<AuthPayload>(meBefore);
    assert.deepEqual(meBeforePayload.user.roles, []);
    assert.equal(meBeforePayload.user.superUser, false);

    const openIdResponse = await request(app, "/api/test/openid", {
        token: userA.token,
    });
    assertStatus(openIdResponse, 200);
    const openIdPayload = await readJson<OpenIdPayload>(openIdResponse);
    assert.equal(openIdPayload.openId, USER_A);

    const loginA = await request(app, "/api/auth/login", {
        method: "POST",
        token: userA.token,
    });
    assertStatus(loginA, 200);
    const loginAPayload = await readJson<AuthPayload>(loginA);
    assert.equal(loginAPayload.user.superUser, true);
    assert.deepEqual(loginAPayload.user.roles, []);

    const loginB = await request(app, "/api/auth/login", {
        method: "POST",
        token: userB.token,
    });
    assertStatus(loginB, 200);
    const loginBPayload = await readJson<AuthPayload>(loginB);
    assert.equal(loginBPayload.user.superUser, false);
    assert.deepEqual(loginBPayload.user.roles, []);

    assertStatus(
        await request(app, "/api/test/role-only", { token: userA.token }),
        200
    );
    assertStatus(
        await request(app, "/api/test/role-only", { token: userB.token }),
        403
    );
    assertStatus(
        await request(app, "/api/test/group-path/group-2", {
            token: userA.token,
        }),
        200
    );
    assertStatus(
        await request(app, "/api/test/group-path/group-2", {
            token: userB.token,
        }),
        403
    );
    assertStatus(
        await request(app, "/api/test/group-query", { token: userA.token }),
        200
    );
    assertStatus(
        await request(app, "/api/test/group-query", { token: userB.token }),
        400
    );

    const usersForSuper = await request(app, "/api/auth/users", {
        token: userA.token,
    });
    assertStatus(usersForSuper, 200);
    const superUsersPayload = await readJson<UsersPayload>(usersForSuper);
    assert.equal(superUsersPayload.users.length, 2);
    const userASummary = superUsersPayload.users.find(
        (user) => user.id === loginAPayload.user.id
    );
    assert.equal(userASummary?.superUser, true);

    assertStatus(
        await request(app, "/api/auth/users", { token: userB.token }),
        403
    );
    assertStatus(
        await request(
            app,
            `/api/auth/users/${loginBPayload.user.id}/super-user`,
            {
                method: "PUT",
                token: userB.token,
                body: { superUser: true },
            }
        ),
        403
    );
    assertStatus(
        await request(
            app,
            `/api/auth/users/${loginBPayload.user.id}/roles`,
            {
                method: "PUT",
                token: userB.token,
                body: { roles: [AUTH_USER_READ_ROLE] },
            }
        ),
        403
    );
    assertStatus(
        await request(app, "/api/auth/roles", { token: userB.token }),
        403
    );

    const grantB = await request(
        app,
        `/api/auth/users/${loginBPayload.user.id}/roles`,
        {
            method: "PUT",
            token: userA.token,
            body: { roles: [AUTH_USER_READ_ROLE] },
        }
    );
    assertStatus(grantB, 200);
    const grantBPayload = await readJson<{ roles: string[] }>(grantB);
    assert.deepEqual(grantBPayload.roles, [AUTH_USER_READ_ROLE]);

    assertStatus(
        await request(app, "/api/auth/users", { token: userB.token }),
        200
    );
    assertStatus(
        await request(
            app,
            `/api/auth/users/${loginBPayload.user.id}/roles`,
            {
                method: "PUT",
                token: userB.token,
                body: { roles: [AUTH_USER_READ_ROLE] },
            }
        ),
        403
    );

    assertStatus(
        await request(app, `/api/test/group-path/${GROUP_ID}`, {
            token: userA.token,
        }),
        200
    );
    assertStatus(
        await request(app, `/api/test/group-path/${GROUP_ID}`, {
            token: userB.token,
        }),
        200
    );
    assertStatus(
        await request(
            app,
            `/api/test/group-query?groupOpenId=${GROUP_ID}`,
            { token: userB.token }
        ),
        200
    );
    assertStatus(
        await request(app, "/api/test/group-body", {
            method: "POST",
            token: userB.token,
            body: { groupOpenId: GROUP_ID },
        }),
        200
    );
    assertStatus(
        await request(app, "/api/test/group-query", { token: userB.token }),
        400
    );
    assertStatus(
        await request(app, "/api/test/group-body", {
            method: "POST",
            token: userB.token,
            body: {},
        }),
        400
    );
    assertStatus(
        await request(app, `/api/test/group-path/${GROUP_ID}`),
        401
    );

    const removeLastSuper = await request(
        app,
        `/api/auth/users/${loginAPayload.user.id}/super-user`,
        {
            method: "PUT",
            token: userA.token,
            body: { superUser: false },
        }
    );
    assertStatus(removeLastSuper, 409);

    const promoteB = await request(
        app,
        `/api/auth/users/${loginBPayload.user.id}/super-user`,
        {
            method: "PUT",
            token: userA.token,
            body: { superUser: true },
        }
    );
    assertStatus(promoteB, 200);

    const demoteA = await request(
        app,
        `/api/auth/users/${loginAPayload.user.id}/super-user`,
        {
            method: "PUT",
            token: userA.token,
            body: { superUser: false },
        }
    );
    assertStatus(demoteA, 200);

    assertStatus(
        await request(app, "/api/test/role-only", { token: userA.token }),
        403
    );
    assertStatus(
        await request(app, "/api/test/group-path/group-2", {
            token: userA.token,
        }),
        403
    );

    const removeLastSuperB = await request(
        app,
        `/api/auth/users/${loginBPayload.user.id}/super-user`,
        {
            method: "PUT",
            token: userB.token,
            body: { superUser: false },
        }
    );
    assertStatus(removeLastSuperB, 409);

    const promoteA = await request(
        app,
        `/api/auth/users/${loginAPayload.user.id}/super-user`,
        {
            method: "PUT",
            token: userB.token,
            body: { superUser: true },
        }
    );
    assertStatus(promoteA, 200);

    assertStatus(
        await request(app, "/api/test/role-only", { token: userA.token }),
        200
    );

    const invalidRole = await request(
        app,
        `/api/auth/users/${loginBPayload.user.id}/roles`,
        {
            method: "PUT",
            token: userA.token,
            body: { roles: ["Bad Role!"] },
        }
    );
    assertStatus(invalidRole, 400);

    const rotatedA = await issueToken(db, {
        appId: APP_ID,
        openid: USER_A,
        ttlDays: 90,
    });
    assertStatus(
        await request(app, "/api/auth/me", { token: userA.token }),
        401
    );
    assertStatus(
        await request(app, "/api/auth/me", { token: rotatedA.token }),
        200
    );

    assertStatus(
        await request(app, "/api/auth/token", {
            method: "DELETE",
            token: userB.token,
        }),
        204
    );
    assertStatus(
        await request(app, "/api/auth/me", { token: userB.token }),
        401
    );

    const rolesResponse = await request(app, "/api/auth/roles", {
        token: rotatedA.token,
    });
    assertStatus(rolesResponse, 200);
    const rolesPayload = await readJson<RolesPayload>(rolesResponse);
    assert.deepEqual(rolesPayload.roles, [AUTH_USER_READ_ROLE]);

    await closeDatabase();
    process.chdir(tmpdir());
    await rm(tempDir, { recursive: true, force: true });
    console.log("auth smoke test passed");
}

await main();
