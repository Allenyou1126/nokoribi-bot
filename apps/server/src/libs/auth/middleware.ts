import type { Context, MiddlewareHandler } from "hono";

import { getDatabase } from "@/libs/database";
import { getLogger } from "@/libs/logger";

import { forbidden, unauthorized } from "./responses";
import { findAuthByToken } from "./service";
import type { AuthContext } from "./types";

const BEARER_PATTERN = /^Bearer\s+(\S+)$/iu;

/** 只接受 `Authorization: Bearer <token>`，认证成功后注入 openId 与 auth。 */
export function tokenAuth(): MiddlewareHandler {
    const logger = getLogger("auth");

    return async function tokenAuthMiddleware(c, next) {
        const header = c.req.header("authorization");
        if (header === undefined) {
            return unauthorized(c);
        }

        const match = BEARER_PATTERN.exec(header.trim());
        if (match === null) {
            return unauthorized(c);
        }

        const auth = await findAuthByToken(getDatabase().db, match[1]);
        if (auth === undefined) {
            logger.debug(`Invalid token rejected on ${c.req.path}.`);
            return unauthorized(c);
        }

        c.set("openId", auth.user.openid);
        c.set("auth", auth);
        await next();
    };
}

/** 把角色名统一成 DB 中保存的小写形式。 */
export function normalizeRoles(roles: readonly string[]): string[] {
    const normalized = new Set<string>();
    for (const role of roles) {
        const value = role.trim().toLowerCase();
        if (value !== "") {
            normalized.add(value);
        }
    }
    return [...normalized];
}

/** 守卫的公共前置检查：没有 tokenAuth 时返回 401 并记录警告。 */
export function requireAuthenticatedContext(
    c: Context,
    guard: string
): Response | undefined {
    if (c.get("auth") !== undefined) {
        return undefined;
    }
    getLogger("auth").warn(
        `${guard} used on ${c.req.path} without tokenAuth().`
    );
    return unauthorized(c);
}

/** 返回认证上下文；未认证或缺少 tokenAuth 时返回 401 响应。 */
export function authenticateForGuard(
    c: Context,
    guard: string
): AuthContext | Response {
    const missing = requireAuthenticatedContext(c, guard);
    if (missing !== undefined) {
        return missing;
    }
    const auth = c.get("auth");
    return auth === undefined ? unauthorized(c) : auth;
}

/** 要求用户拥有任意一个指定角色。 */
export function requireRole(...roles: string[]): MiddlewareHandler {
    const required = normalizeRoles(roles);
    if (required.length === 0) {
        throw new Error("requireRole() requires at least one role.");
    }

    return async function requireRoleMiddleware(c, next) {
        const auth = authenticateForGuard(c, "requireRole");
        if (auth instanceof Response) {
            return auth;
        }
        if (auth.user.superUser) {
            await next();
            return;
        }
        if (!required.some((role) => auth.roles.includes(role))) {
            return forbidden(c);
        }
        await next();
    };
}

/** 要求用户拥有全部指定角色。 */
export function requireAllRoles(...roles: string[]): MiddlewareHandler {
    const required = normalizeRoles(roles);
    if (required.length === 0) {
        throw new Error("requireAllRoles() requires at least one role.");
    }

    return async function requireAllRolesMiddleware(c, next) {
        const auth = authenticateForGuard(c, "requireAllRoles");
        if (auth instanceof Response) {
            return auth;
        }
        if (auth.user.superUser) {
            await next();
            return;
        }
        if (!required.every((role) => auth.roles.includes(role))) {
            return forbidden(c);
        }
        await next();
    };
}
