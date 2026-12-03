import type { Hono } from "hono";
import { validator } from "hono/validator";
import type { Logger } from "log4js";
import { z } from "zod";

import {
    getGroupPermissionQuery,
    GroupPermission,
    requireGroupPermission,
    tokenAuth,
} from "@/libs/auth";
import {
    badRequest,
    forbidden,
    notFound,
    unauthorized,
} from "@/libs/auth/responses";

import type { JoinApprovalDirectory } from "./directory";
import { JoinApprovalConfigError, JoinApprovalConflictError } from "./errors";
import type { JoinApprovalStore } from "./store";

async function mapLimited<T, R>(
    items: readonly T[],
    limit: number,
    worker: (item: T) => Promise<R>
): Promise<R[]> {
    const results: R[] = [];
    let next = 0;

    async function run(): Promise<void> {
        while (next < items.length) {
            const index = next;
            next += 1;
            // oxlint-disable-next-line no-await-in-loop -- 每个并发 worker 顺序处理自己的队列，避免无限扇出
            results[index] = await worker(items[index]);
        }
    }

    await Promise.all(
        Array.from({ length: Math.min(limit, items.length) }, () => run())
    );
    return results;
}

function maskGroupId(value: string): string {
    return value.length <= 12
        ? value
        : `${value.slice(0, 6)}…${value.slice(-4)}`;
}

const BASE_PATH = "/join-approval/:groupId";

const ConfigUpdateSchema = z.object({
    enabled: z.boolean().optional(),
    keywordsEnabled: z.boolean().optional(),
    keywords: z.array(z.string()).optional(),
    expectedUpdatedAt: z.string().optional(),
});

export type JoinApprovalApiDependencies = {
    readonly store: JoinApprovalStore;
    readonly directory: JoinApprovalDirectory;
    readonly logger: Logger;
};

/** 注册 `/api/join-approval/*` 下的群级配置 API。 */
export function registerJoinApprovalRoutes(
    api: Hono,
    dependencies: JoinApprovalApiDependencies
): void {
    const authenticate = tokenAuth();
    const requireGroupAdmin = requireGroupPermission({
        source: { kind: "path", name: "groupId" },
        min: GroupPermission.Admin,
    });

    api.get("/join-approval/groups", authenticate, async (c) => {
        const auth = c.get("auth");
        const bot = c.get("bot");
        if (auth === undefined) {
            return unauthorized(c);
        }
        if (bot === undefined) {
            return forbidden(c);
        }

        const known = await dependencies.directory.list();
        let permissionErrors = 0;
        const resolved = await mapLimited(known, 6, async (group) => {
            if (!auth.user.superUser) {
                const result = await getGroupPermissionQuery(
                    bot,
                    group.group_id,
                    auth.user.openid
                );
                if (result.status === "unknown") {
                    permissionErrors += 1;
                    return null;
                }
                if (
                    result.permission !== GroupPermission.Admin &&
                    result.permission !== GroupPermission.Owner
                ) {
                    return null;
                }
            }
            const config = await dependencies.store.get(group.group_id);
            return {
                groupId: group.group_id,
                name:
                    group.group_name?.trim() ||
                    `群 ${maskGroupId(group.group_id)}`,
                configured: config !== undefined,
                enabled: config?.enabled ?? false,
                updatedAt: config?.updatedAt ?? group.last_seen_at,
            };
        });
        const groups = resolved.filter((group) => group !== null);

        return c.json({ groups, permissionErrors });
    });

    api.get(BASE_PATH, authenticate, requireGroupAdmin, async (c) => {
        const groupId = c.req.param("groupId");
        const config = await dependencies.store.get(groupId);
        if (config === undefined) {
            return notFound(c, "Join approval config not found.");
        }
        return c.json(config);
    });

    api.put(
        BASE_PATH,
        authenticate,
        requireGroupAdmin,
        validator("json", (value, c) => {
            const result = ConfigUpdateSchema.safeParse(value);
            if (!result.success) {
                return c.json(
                    {
                        error: "Invalid config.",
                        details: z.prettifyError(result.error),
                    },
                    400
                );
            }
            return result.data;
        }),
        async (c) => {
            const groupId = c.req.param("groupId");
            const update = c.req.valid("json");
            try {
                const config = await dependencies.store.upsert({
                    groupId,
                    ...update,
                });
                dependencies.logger.info(
                    `Updated join approval config for group ${maskGroupId(groupId)} (enabled=${config.enabled}, keywords=${config.keywords.length}).`
                );
                return c.json(config);
            } catch (error) {
                if (error instanceof JoinApprovalConfigError) {
                    return badRequest(c, error.message);
                }
                if (error instanceof JoinApprovalConflictError) {
                    return c.json({ error: error.message }, 409);
                }
                throw error;
            }
        }
    );
}
