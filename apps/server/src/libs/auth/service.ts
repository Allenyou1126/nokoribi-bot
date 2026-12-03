/* oxlint-disable max-lines -- 用户、Token 与角色操作共享同一事务边界，拆分只会增加跨文件跳转 */

import { randomUUID } from "node:crypto";

import type { Kysely } from "kysely";

import type { DatabaseSchema } from "@/libs/database";

import type { AuthTokenRow, AuthUserRoleRow, AuthUserRow } from "./schema";
import {
    addDaysIso,
    createTokenHint,
    createTokenValue,
    hashToken,
    isExpired,
    nowIso,
} from "./tokens";
import type { AuthContext, AuthTokenInfo, AuthUser } from "./types";

const SOURCE_C2C = "c2c";
/** 历史 key 名；从首个 Admin 时代沿用，现在指向首个 super user。 */
const BOOTSTRAP_SUPERUSER_KEY = "bootstrap_admin_user_id";
const LAST_USED_UPDATE_INTERVAL_MS = 5 * 60 * 1000;

/** 尝试移除最后一个 super user 时抛出的错误。 */
export class LastSuperUserError extends Error {
    constructor() {
        super("Cannot remove the last super user.");
        this.name = "LastSuperUserError";
    }
}

/** 用户列表/详情中的聚合信息。 */
export type UserSummary = {
    readonly user: AuthUser;
    readonly roles: readonly string[];
    readonly token: AuthTokenInfo | null;
    readonly createdAt: string;
    readonly updatedAt: string;
};

/** 新签发 Token 的结果。 */
export type IssuedToken = {
    readonly token: string;
    readonly user: AuthUser;
    readonly createdAt: string;
    readonly expiresAt: string | null;
};

export type IssueTokenOptions = {
    readonly appId: string;
    readonly openid: string;
    readonly ttlDays: number;
};

export type SetUserRolesOptions = {
    readonly userId: string;
    readonly roles: readonly string[];
    readonly grantedBy: string;
};

type ReplaceRolesOptions = {
    readonly userId: string;
    readonly roles: readonly string[];
    readonly grantedBy: string;
    readonly timestamp: string;
};

function toAuthUser(row: AuthUserRow): AuthUser {
    return {
        id: row.id,
        appId: row.qq_app_id,
        openid: row.openid,
        source: row.source,
        superUser: row.super_user === 1,
    };
}

function toTokenInfo(row: AuthTokenRow): AuthTokenInfo {
    return {
        hint: row.token_hint,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        lastUsedAt: row.last_used_at,
    };
}

function normalizeRoles(roles: readonly string[]): string[] {
    const normalized = new Set<string>();
    for (const role of roles) {
        const value = role.trim().toLowerCase();
        if (value !== "") {
            normalized.add(value);
        }
    }
    return [...normalized];
}

function toUserSummary(
    user: AuthUserRow,
    roles: readonly string[],
    token: AuthTokenRow | undefined
): UserSummary {
    return {
        user: toAuthUser(user),
        roles,
        token: token === undefined ? null : toTokenInfo(token),
        createdAt: user.created_at,
        updatedAt: user.updated_at,
    };
}

function findUserByIdentity(
    db: Kysely<DatabaseSchema>,
    appId: string,
    openid: string
): Promise<AuthUserRow | undefined> {
    return db
        .selectFrom("auth_users")
        .selectAll()
        .where("qq_app_id", "=", appId)
        .where("openid", "=", openid)
        .where("source", "=", SOURCE_C2C)
        .executeTakeFirst();
}

async function findOrCreateUser(
    db: Kysely<DatabaseSchema>,
    appId: string,
    openid: string
): Promise<AuthUserRow> {
    const timestamp = nowIso();
    await db
        .insertInto("auth_users")
        .values({
            id: randomUUID(),
            qq_app_id: appId,
            openid,
            source: SOURCE_C2C,
            super_user: 0,
            created_at: timestamp,
            updated_at: timestamp,
        })
        .onConflict((conflict) =>
            conflict.columns(["qq_app_id", "openid", "source"]).doNothing()
        )
        .execute();

    const user = await findUserByIdentity(db, appId, openid);
    if (user === undefined) {
        throw new Error("Failed to load auth user after insertion.");
    }
    return user;
}

/** 读取用户的角色列表。 */
export async function loadRoles(
    db: Kysely<DatabaseSchema>,
    userId: string
): Promise<string[]> {
    const rows = await db
        .selectFrom("auth_user_roles")
        .select("role")
        .where("user_id", "=", userId)
        .orderBy("role")
        .execute();
    return rows.map((row) => row.role);
}

async function touchLastUsed(
    db: Kysely<DatabaseSchema>,
    token: AuthTokenRow
): Promise<void> {
    const now = Date.now();
    const lastUsed = token.last_used_at;
    const parsed = lastUsed === null ? Number.NaN : Date.parse(lastUsed);
    if (
        Number.isFinite(parsed) &&
        now - parsed < LAST_USED_UPDATE_INTERVAL_MS
    ) {
        return;
    }

    await db
        .updateTable("auth_tokens")
        .set({ last_used_at: new Date(now).toISOString() })
        .where("user_id", "=", token.user_id)
        .execute();
}

/**
 * 签发或重签 Token。
 *
 * 同一个用户始终只有一行 `auth_tokens`；UPSERT 会让旧 Token 立即失效。
 */
export async function issueToken(
    db: Kysely<DatabaseSchema>,
    options: IssueTokenOptions
): Promise<IssuedToken> {
    const { appId, openid, ttlDays } = options;
    const user = await findOrCreateUser(db, appId, openid);
    const token = createTokenValue();
    const tokenHash = hashToken(token);
    const tokenHint = createTokenHint(token);
    const createdAt = nowIso();
    const expiresAt = addDaysIso(ttlDays);

    await db
        .insertInto("auth_tokens")
        .values({
            user_id: user.id,
            token_hash: tokenHash,
            token_hint: tokenHint,
            created_at: createdAt,
            expires_at: expiresAt,
            last_used_at: null,
        })
        .onConflict((conflict) =>
            conflict.column("user_id").doUpdateSet({
                token_hash: tokenHash,
                token_hint: tokenHint,
                created_at: createdAt,
                expires_at: expiresAt,
                last_used_at: null,
            })
        )
        .execute();

    return { token, user: toAuthUser(user), createdAt, expiresAt };
}

/** 通过明文 Token 解析认证上下文；无效或过期时返回 undefined。 */
export async function findAuthByToken(
    db: Kysely<DatabaseSchema>,
    token: string
): Promise<AuthContext | undefined> {
    const tokenRow = await db
        .selectFrom("auth_tokens")
        .selectAll()
        .where("token_hash", "=", hashToken(token))
        .executeTakeFirst();
    if (tokenRow === undefined || isExpired(tokenRow.expires_at)) {
        return undefined;
    }

    const userRow = await db
        .selectFrom("auth_users")
        .selectAll()
        .where("id", "=", tokenRow.user_id)
        .executeTakeFirst();
    if (userRow === undefined) {
        return undefined;
    }

    const roles = await loadRoles(db, userRow.id);
    await touchLastUsed(db, tokenRow);

    return {
        user: toAuthUser(userRow),
        roles,
        token: toTokenInfo(tokenRow),
    };
}

/** 查询用户当前 Token 的脱敏状态；没有 Token 时返回 undefined。 */
export async function getTokenStatus(
    db: Kysely<DatabaseSchema>,
    appId: string,
    openid: string
): Promise<AuthTokenInfo | undefined> {
    const user = await findUserByIdentity(db, appId, openid);
    if (user === undefined) {
        return undefined;
    }

    const token = await db
        .selectFrom("auth_tokens")
        .selectAll()
        .where("user_id", "=", user.id)
        .executeTakeFirst();
    return token === undefined ? undefined : toTokenInfo(token);
}

/** 吊销用户当前 Token；没有 Token 时返回 false。 */
export async function revokeToken(
    db: Kysely<DatabaseSchema>,
    appId: string,
    openid: string
): Promise<boolean> {
    const user = await findUserByIdentity(db, appId, openid);
    if (user === undefined) {
        return false;
    }

    const result = await db
        .deleteFrom("auth_tokens")
        .where("user_id", "=", user.id)
        .executeTakeFirst();
    return Number(result.numDeletedRows) > 0;
}

/**
 * 首个登录用户成为 super user。
 *
 * marker 的插入与 super_user 标记在同一事务中完成；只有插入 marker
 * 成功的请求才会获得该权限。
 */
export function ensureBootstrapSuperUser(
    db: Kysely<DatabaseSchema>,
    userId: string
): Promise<boolean> {
    return db.transaction().execute(async (transaction) => {
        const inserted = await transaction
            .insertInto("auth_system_state")
            .values({
                key: BOOTSTRAP_SUPERUSER_KEY,
                value: userId,
                updated_at: nowIso(),
            })
            .onConflict((conflict) => conflict.column("key").doNothing())
            .returning("key")
            .executeTakeFirst();
        if (inserted === undefined) {
            return false;
        }

        await transaction
            .updateTable("auth_users")
            .set({ super_user: 1, updated_at: nowIso() })
            .where("id", "=", userId)
            .execute();
        return true;
    });
}

export type SetUserSuperUserOptions = {
    readonly userId: string;
    readonly superUser: boolean;
};

/** 设置/取消用户的 super user 标记。 */
export async function setUserSuperUser(
    db: Kysely<DatabaseSchema>,
    options: SetUserSuperUserOptions
): Promise<UserSummary | undefined> {
    const { userId, superUser } = options;
    const changed = await db.transaction().execute(async (transaction) => {
        const user = await transaction
            .selectFrom("auth_users")
            .selectAll()
            .where("id", "=", userId)
            .executeTakeFirst();
        if (user === undefined) {
            return false;
        }

        if (!superUser && user.super_user === 1) {
            const otherSuperUsers = await transaction
                .selectFrom("auth_users")
                .select((expression) =>
                    expression.fn.countAll().as("count")
                )
                .where("super_user", "=", 1)
                .where("id", "!=", userId)
                .executeTakeFirstOrThrow();
            if (Number(otherSuperUsers.count) === 0) {
                throw new LastSuperUserError();
            }
        }

        await transaction
            .updateTable("auth_users")
            .set({
                super_user: superUser ? 1 : 0,
                updated_at: nowIso(),
            })
            .where("id", "=", userId)
            .execute();
        return true;
    });

    return changed ? getUserSummary(db, userId) : undefined;
}

/** 通过用户 ID 重新加载完整认证上下文。 */
export async function getAuthContextByUserId(
    db: Kysely<DatabaseSchema>,
    userId: string
): Promise<AuthContext | undefined> {
    const user = await db
        .selectFrom("auth_users")
        .selectAll()
        .where("id", "=", userId)
        .executeTakeFirst();
    if (user === undefined) {
        return undefined;
    }

    const token = await db
        .selectFrom("auth_tokens")
        .selectAll()
        .where("user_id", "=", userId)
        .executeTakeFirst();
    if (token === undefined) {
        return undefined;
    }

    const roles = await loadRoles(db, userId);
    return {
        user: toAuthUser(user),
        roles,
        token: toTokenInfo(token),
    };
}

/** 查询单个用户的聚合信息。 */
export async function getUserSummary(
    db: Kysely<DatabaseSchema>,
    userId: string
): Promise<UserSummary | undefined> {
    const user = await db
        .selectFrom("auth_users")
        .selectAll()
        .where("id", "=", userId)
        .executeTakeFirst();
    if (user === undefined) {
        return undefined;
    }

    const roles = await loadRoles(db, userId);
    const token = await db
        .selectFrom("auth_tokens")
        .selectAll()
        .where("user_id", "=", userId)
        .executeTakeFirst();
    return toUserSummary(user, roles, token);
}

/** 列出全部用户、角色与 Token 脱敏状态。 */
export async function listUserSummaries(
    db: Kysely<DatabaseSchema>
): Promise<UserSummary[]> {
    const users = await db
        .selectFrom("auth_users")
        .selectAll()
        .orderBy("created_at", "asc")
        .execute();
    const roleRows = await db
        .selectFrom("auth_user_roles")
        .selectAll()
        .execute();
    const tokenRows = await db.selectFrom("auth_tokens").selectAll().execute();

    const rolesByUser = new Map<string, string[]>();
    for (const row of roleRows) {
        const roles = rolesByUser.get(row.user_id) ?? [];
        roles.push(row.role);
        rolesByUser.set(row.user_id, roles);
    }
    const tokensByUser = new Map<string, AuthTokenRow>();
    for (const row of tokenRows) {
        tokensByUser.set(row.user_id, row);
    }

    return users.map((user) =>
        toUserSummary(
            user,
            rolesByUser.get(user.id) ?? [],
            tokensByUser.get(user.id)
        )
    );
}

/** 列出去重后的角色名。 */
export async function listRoles(db: Kysely<DatabaseSchema>): Promise<string[]> {
    const rows = await db
        .selectFrom("auth_user_roles")
        .select("role")
        .distinct()
        .orderBy("role")
        .execute();
    return rows.map((row) => row.role);
}

async function replaceRoles(
    db: Kysely<DatabaseSchema>,
    options: ReplaceRolesOptions
): Promise<void> {
    const { userId, roles, grantedBy, timestamp } = options;
    await db
        .deleteFrom("auth_user_roles")
        .where("user_id", "=", userId)
        .execute();

    if (roles.length === 0) {
        return;
    }

    const rows: AuthUserRoleRow[] = roles.map((role) => ({
        user_id: userId,
        role,
        granted_by: grantedBy,
        granted_at: timestamp,
    }));
    await db.insertInto("auth_user_roles").values(rows).execute();
}

/** 替换用户角色。 */
export function setUserRoles(
    db: Kysely<DatabaseSchema>,
    options: SetUserRolesOptions
): Promise<UserSummary | undefined> {
    const { userId, roles, grantedBy } = options;
    const nextRoles = normalizeRoles(roles);

    return db.transaction().execute(async (transaction) => {
        const user = await transaction
            .selectFrom("auth_users")
            .selectAll()
            .where("id", "=", userId)
            .executeTakeFirst();
        if (user === undefined) {
            return;
        }

        const timestamp = nowIso();
        await replaceRoles(transaction, {
            userId,
            roles: nextRoles,
            grantedBy,
            timestamp,
        });

        await transaction
            .updateTable("auth_users")
            .set({ updated_at: timestamp })
            .where("id", "=", userId)
            .execute();

        const token = await transaction
            .selectFrom("auth_tokens")
            .selectAll()
            .where("user_id", "=", userId)
            .executeTakeFirst();

        return toUserSummary(
            { ...user, updated_at: timestamp },
            nextRoles,
            token
        );
    });
}
