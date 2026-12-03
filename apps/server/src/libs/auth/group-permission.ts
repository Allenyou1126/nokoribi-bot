import type { Context, MiddlewareHandler } from "hono";
import type { Bot } from "qq-official-bot";

import { getLogger } from "@/libs/logger";

import { authenticateForGuard } from "./middleware";
import { badRequest, forbidden } from "./responses";
import { maskOpenId } from "./tokens";

const GROUP_PERMISSION_CACHE_TTL_MS = 60_000;

/** 用户在 QQ 群内的权限等级。 */
export enum GroupPermission {
    Member = "member",
    Admin = "admin",
    Owner = "owner",
}

const GROUP_PERMISSION_RANK: Record<GroupPermission, number> = {
    [GroupPermission.Member]: 0,
    [GroupPermission.Admin]: 1,
    [GroupPermission.Owner]: 2,
};

/** 群 ID 在请求中的位置。 */
export type GroupIdSource =
    | { readonly kind: "path"; readonly name: string }
    | { readonly kind: "query"; readonly name: string }
    | { readonly kind: "body"; readonly name: string };

export type RequireGroupPermissionOptions = {
    readonly source: GroupIdSource;
    readonly min: GroupPermission;
    /** 默认 at-least；exact 表示权限必须完全相等。 */
    readonly mode?: "at-least" | "exact";
};

/** 权限查询结果；unknown 表示 QQ 接口失败，不能当作“不是管理员”。 */
export type GroupPermissionQuery =
    | { readonly status: "ok"; readonly permission: GroupPermission }
    | { readonly status: "unknown" };

type GroupPermissionCacheEntry = {
    readonly permission: GroupPermission;
    readonly expiresAt: number;
};

type GroupPermissionTarget = {
    readonly groupOpenId: string;
    readonly bot: Bot;
};

const groupPermissionCache = new Map<string, GroupPermissionCacheEntry>();
const groupPermissionPending = new Map<string, Promise<GroupPermissionQuery>>();

function toGroupPermission(role: string): GroupPermission | undefined {
    switch (role) {
        case GroupPermission.Member: {
            return GroupPermission.Member;
        }
        case GroupPermission.Admin: {
            return GroupPermission.Admin;
        }
        case GroupPermission.Owner: {
            return GroupPermission.Owner;
        }
        default: {
            return undefined;
        }
    }
}

function satisfiesPermission(
    actual: GroupPermission,
    required: GroupPermission,
    mode: "at-least" | "exact"
): boolean {
    if (mode === "exact") {
        return actual === required;
    }
    return GROUP_PERMISSION_RANK[actual] >= GROUP_PERMISSION_RANK[required];
}

function cacheKey(groupOpenId: string, memberOpenId: string): string {
    return `${groupOpenId}\u0000${memberOpenId}`;
}

async function queryGroupPermission(
    bot: Bot,
    groupOpenId: string,
    memberOpenId: string
): Promise<GroupPermission | undefined> {
    try {
        const member = await bot.getGroupMemberInfo(groupOpenId, memberOpenId);
        return toGroupPermission(member.member_role);
    } catch (error) {
        getLogger("auth").debug(
            `Failed to query group member ${maskOpenId(memberOpenId)} in ${maskOpenId(groupOpenId)}: ${
                error instanceof Error ? error.message : String(error)
            }`
        );
        return undefined;
    }
}

async function resolveGroupPermissionQuery(
    bot: Bot,
    groupOpenId: string,
    memberOpenId: string
): Promise<GroupPermissionQuery> {
    const key = cacheKey(groupOpenId, memberOpenId);
    const cached = groupPermissionCache.get(key);
    if (cached !== undefined && cached.expiresAt > Date.now()) {
        return { status: "ok", permission: cached.permission };
    }
    if (cached !== undefined) {
        groupPermissionCache.delete(key);
    }

    const pending = groupPermissionPending.get(key);
    if (pending !== undefined) {
        return pending;
    }

    const request = (async (): Promise<GroupPermissionQuery> => {
        const permission = await queryGroupPermission(
            bot,
            groupOpenId,
            memberOpenId
        );
        if (permission !== undefined) {
            groupPermissionCache.set(key, {
                permission,
                expiresAt: Date.now() + GROUP_PERMISSION_CACHE_TTL_MS,
            });
            return { status: "ok", permission };
        }
        return { status: "unknown" };
    })();
    groupPermissionPending.set(key, request);
    try {
        return await request;
    } finally {
        groupPermissionPending.delete(key);
    }
}

/** 读取用户在群内的权限；供需要逐群过滤的列表接口复用缓存。 */
export function getGroupPermission(
    bot: Bot,
    groupOpenId: string,
    memberOpenId: string
): Promise<GroupPermission | undefined> {
    return resolveGroupPermissionQuery(bot, groupOpenId, memberOpenId).then(
        (result) => (result.status === "ok" ? result.permission : undefined)
    );
}

/**
 * 读取用户在群内的权限，并区分“无权限”与“查询失败”。
 *
 * 逐群过滤的列表接口用它把 QQ 接口失败与真正无权限分开，避免把
 * 查询失败的管理员群静默丢掉。
 */
export function getGroupPermissionQuery(
    bot: Bot,
    groupOpenId: string,
    memberOpenId: string
): Promise<GroupPermissionQuery> {
    return resolveGroupPermissionQuery(bot, groupOpenId, memberOpenId);
}

async function readGroupOpenId(
    c: Context,
    source: GroupIdSource
): Promise<string | undefined> {
    if (source.kind === "path") {
        return c.req.param(source.name);
    }
    if (source.kind === "query") {
        return c.req.query(source.name);
    }

    let body: unknown;
    try {
        body = await c.req.raw.clone().json();
    } catch {
        return undefined;
    }
    if (typeof body !== "object" || body === null) {
        return undefined;
    }
    const value = (body as Record<string, unknown>)[source.name];
    return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

async function resolveGroupPermissionTarget(
    c: Context,
    source: GroupIdSource
): Promise<GroupPermissionTarget | Response> {
    const groupOpenId = await readGroupOpenId(c, source);
    if (groupOpenId === undefined) {
        return badRequest(c, "Missing group_openid.");
    }

    const bot = c.get("bot");
    if (bot === undefined) {
        getLogger("auth").error(
            `requireGroupPermission used on ${c.req.path} without bot context.`
        );
        return forbidden(c);
    }

    return { groupOpenId, bot };
}

/**
 * 要求用户在指定群中达到 `min` 指定的 GroupPermission。
 *
 * 必须放在 `tokenAuth()` 之后。群成员信息查询失败、机器人不在群或平台
 * 权限不足时一律 fail closed。
 */
export function requireGroupPermission(
    options: RequireGroupPermissionOptions
): MiddlewareHandler {
    const mode = options.mode ?? "at-least";

    return async function requireGroupPermissionMiddleware(c, next) {
        const auth = authenticateForGuard(c, "requireGroupPermission");
        if (auth instanceof Response) {
            return auth;
        }
        if (auth.user.superUser) {
            await next();
            return;
        }

        const target = await resolveGroupPermissionTarget(c, options.source);
        if (target instanceof Response) {
            return target;
        }

        const result = await resolveGroupPermissionQuery(
            target.bot,
            target.groupOpenId,
            auth.user.openid
        );
        if (
            result.status === "unknown" ||
            !satisfiesPermission(result.permission, options.min, mode)
        ) {
            return forbidden(c);
        }

        await next();
    };
}

/** 仅用于测试/诊断：清空群权限缓存。 */
export function clearGroupPermissionCache(): void {
    groupPermissionCache.clear();
    groupPermissionPending.clear();
}
