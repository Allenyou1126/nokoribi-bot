import type { Context, Hono } from "hono";

import { getDatabase } from "@/libs/database";
import { getLogger } from "@/libs/logger";

import { requireRole, tokenAuth } from "./middleware";
import { badRequest, conflict, notFound, unauthorized } from "./responses";
import {
    LastAdminError,
    ensureBootstrapAdmin,
    getUserSummary,
    listRoles,
    listUserSummaries,
    loadRoles,
    revokeToken,
    setUserRoles,
    setUserSuperUser,
} from "./service";
import type { UserSummary } from "./service";
import { maskOpenId } from "./tokens";
import type { AuthContext, AuthTokenInfo, AuthUser } from "./types";

const ROLE_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/u;
const MAX_ROLES_PER_USER = 32;

function serializeUser(
    user: AuthUser,
    roles: readonly string[]
): Record<string, unknown> {
    return {
        id: user.id,
        appId: user.appId,
        openidHint: maskOpenId(user.openid),
        source: user.source,
        superUser: user.superUser,
        roles,
    };
}

function serializeToken(token: AuthTokenInfo): AuthTokenInfo {
    return token;
}

function serializeAuth(auth: AuthContext): Record<string, unknown> {
    return {
        user: serializeUser(auth.user, auth.roles),
        token: serializeToken(auth.token),
    };
}

function serializeSummary(summary: UserSummary): Record<string, unknown> {
    return {
        ...serializeUser(summary.user, summary.roles),
        token: summary.token,
        createdAt: summary.createdAt,
        updatedAt: summary.updatedAt,
    };
}

function normalizeRole(value: unknown): string | undefined {
    if (typeof value !== "string") {
        return undefined;
    }
    const role = value.trim().toLowerCase();
    return ROLE_PATTERN.test(role) ? role : undefined;
}

function parseRoles(body: unknown): string[] | undefined {
    if (typeof body !== "object" || body === null) {
        return undefined;
    }
    const raw = (body as Record<string, unknown>).roles;
    if (!Array.isArray(raw)) {
        return undefined;
    }

    const roles = new Set<string>();
    for (const item of raw) {
        const role = normalizeRole(item);
        if (role === undefined) {
            return undefined;
        }
        roles.add(role);
    }
    return roles.size > MAX_ROLES_PER_USER ? undefined : [...roles];
}

async function readRolesBody(c: Context): Promise<string[] | undefined> {
    let body: unknown;
    try {
        body = await c.req.json();
    } catch {
        return undefined;
    }
    return parseRoles(body);
}

function parseSuperUser(body: unknown): boolean | undefined {
    if (typeof body !== "object" || body === null) {
        return undefined;
    }
    const value = (body as Record<string, unknown>).superUser;
    return typeof value === "boolean" ? value : undefined;
}

async function readSuperUserBody(c: Context): Promise<boolean | undefined> {
    try {
        return parseSuperUser(await c.req.json());
    } catch {
        return undefined;
    }
}

function authFromContext(c: Context): AuthContext | undefined {
    return c.get("auth");
}

// oxlint-disable-next-line max-statements -- 角色更新 handler 的校验、事务错误映射集中在一处，拆分反而降低可读性
async function updateUserRoles(c: Context): Promise<Response> {
    const auth = c.get("auth");
    if (auth === undefined) {
        return unauthorized(c);
    }
    const userId = c.req.param("id");
    if (userId === undefined || userId.trim() === "") {
        return badRequest(c, "Missing user id.");
    }

    const roles = await readRolesBody(c);
    if (roles === undefined) {
        return badRequest(c, "Invalid roles.");
    }

    try {
        const updated = await setUserRoles(getDatabase().db, {
            userId,
            roles,
            grantedBy: auth.user.id,
        });
        if (updated === undefined) {
            return notFound(c, "User not found.");
        }
        return c.json(serializeSummary(updated));
    } catch (error) {
        if (error instanceof LastAdminError) {
            return conflict(c, "cannot_remove_last_admin");
        }
        throw error;
    }
}

async function updateUserSuperUser(c: Context): Promise<Response> {
    const userId = c.req.param("id");
    if (userId === undefined || userId.trim() === "") {
        return badRequest(c, "Missing user id.");
    }

    const superUser = await readSuperUserBody(c);
    if (superUser === undefined) {
        return badRequest(c, "Invalid superUser.");
    }

    const updated = await setUserSuperUser(getDatabase().db, {
        userId,
        superUser,
    });
    if (updated === undefined) {
        return notFound(c, "User not found.");
    }
    return c.json(serializeSummary(updated));
}

/** 注册 `/api/auth/*` 路由。 */
export function registerAuthRoutes(api: Hono): void {
    api.post("/auth/login", tokenAuth(), async (c) => {
        const auth = c.get("auth");
        if (auth === undefined) {
            return unauthorized(c);
        }

        const database = getDatabase().db;
        const bootstrapped = await ensureBootstrapAdmin(database, auth.user.id);
        if (bootstrapped) {
            getLogger("auth").info(
                `Bootstrap admin granted to ${maskOpenId(auth.user.openid)}.`
            );
        }
        const roles = bootstrapped
            ? await loadRoles(database, auth.user.id)
            : auth.roles;
        return c.json(serializeAuth({ ...auth, roles }));
    });

    api.get("/auth/me", tokenAuth(), (c) => {
        const auth = authFromContext(c);
        if (auth === undefined) {
            return unauthorized(c);
        }
        return c.json(serializeAuth(auth));
    });

    api.delete("/auth/token", tokenAuth(), async (c) => {
        const auth = c.get("auth");
        if (auth === undefined) {
            return unauthorized(c);
        }
        const database = getDatabase().db;
        await revokeToken(database, auth.user.appId, auth.user.openid);
        return c.body(null, 204);
    });

    api.get("/auth/users", tokenAuth(), requireRole("admin"), async (c) => {
        const users = await listUserSummaries(getDatabase().db);
        return c.json({
            users: users.map((summary) => serializeSummary(summary)),
        });
    });

    api.put(
        "/auth/users/:id/roles",
        tokenAuth(),
        requireRole("admin"),
        (c) => updateUserRoles(c)
    );

    api.put(
        "/auth/users/:id/super-user",
        tokenAuth(),
        requireRole("admin"),
        (c) => updateUserSuperUser(c)
    );

    api.get(
        "/auth/roles",
        tokenAuth(),
        requireRole("admin"),
        async (c) => {
            const roles = await listRoles(getDatabase().db);
            return c.json({ roles });
        }
    );

    api.get(
        "/auth/users/:id",
        tokenAuth(),
        requireRole("admin"),
        async (c) => {
            const userId = c.req.param("id");
            if (userId === undefined || userId.trim() === "") {
                return badRequest(c, "Missing user id.");
            }
            const user = await getUserSummary(getDatabase().db, userId);
            if (user === undefined) {
                return notFound(c, "User not found.");
            }
            return c.json(serializeSummary(user));
        }
    );
}
